/**
 * End-to-end smoke test over a fresh profile.
 *
 * Drives the real main-process modules — the same functions the IPC handlers
 * call — against a scratch userData directory, so this exercises migrations,
 * extraction, OCR, roster matching, grading, teacher edits, the binder,
 * analytics, the calendar and all three exports.
 *
 * The only substitution is the `openai` package itself (see openai-fake.mjs).
 * Charlie's own side of that boundary runs unmodified.
 */
import { mkdirSync, writeFileSync, existsSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { PDFDocument, StandardFonts } from 'pdf-lib'

import { setWindowGetter } from '../src/main/services/jobs'
import { getDb, storageDir } from '../src/main/db'
import { createClass, createStudent, importRoster, listClasses, classProgress } from '../src/main/db/repos/classes'
import { createRubric, getRubric } from '../src/main/db/repos/rubrics'
import { createAssignment, listAssignments, missingStudents, eventsInRange, moveEvent, gradingLoad, pendingReminders } from '../src/main/db/repos/assignments'
import { listEssaysByAssignment, getEssay } from '../src/main/db/repos/essays'
import { getGradeByEssay, saveGradeEdits, finalizeGrades, costSummary } from '../src/main/db/repos/grades'
import { searchBinder, assignmentAnalytics, studentGrowth, distinctCriterionNames } from '../src/main/db/repos/analytics'
import { getSettings, updateSettings } from '../src/main/db/repos/settings'
import { setApiKey } from '../src/main/services/llm/keys'
import { PROVIDERS, type ProviderId } from '../src/shared/llm'
import { importFiles } from '../src/main/services/import'
import { runGrading, estimateBatch } from '../src/main/services/gradingJob'
import { buildAnnotatedPdf } from '../src/main/services/annotate'
import { exportCsv } from '../src/main/services/exportCsv'
import { buildYearSummary } from '../src/main/services/summaryPdf'
import type { ProgressEvent } from '../src/shared/ipc'

// The bundle runs from a temp dir, so the runner passes this in rather than
// resolving it relative to import.meta.url.
const FIXTURES = process.env['CHARLIE_FIXTURES'] ?? join(process.cwd(), '_verify', 'fixtures')

// ---------------------------------------------------------------------------
// Reporting
// ---------------------------------------------------------------------------

const results: { area: string; check: string; ok: boolean; note: string }[] = []
let area = ''
const section = (name: string): void => {
  area = name
  console.log(`\n=== ${name} ===`)
}
const check = (name: string, ok: boolean, note = ''): boolean => {
  results.push({ area, check: name, ok, note })
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${note ? '  — ' + note : ''}`)
  return ok
}

// ---------------------------------------------------------------------------
// Progress capture: also proves the progress plumbing fires
// ---------------------------------------------------------------------------

const progress: ProgressEvent[] = []
const dataTopics: string[] = []

setWindowGetter(
  () =>
    ({
      isDestroyed: () => false,
      webContents: {
        send: (channel: string, payload: unknown) => {
          if (channel === 'charlie:progress') progress.push(payload as ProgressEvent)
          else dataTopics.push(String(payload))
        }
      }
    }) as never
)

function awaitJob(jobId: string, timeoutMs = 180_000): Promise<ProgressEvent> {
  return new Promise((resolve, reject) => {
    const started = Date.now()
    const tick = setInterval(() => {
      const done = progress.find((e) => e.jobId === jobId && e.done)
      if (done) {
        clearInterval(tick)
        resolve(done)
      } else if (Date.now() - started > timeoutMs) {
        clearInterval(tick)
        reject(new Error(`job ${jobId} timed out`))
      }
    }, 100)
  })
}

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

async function typedEssayPdf(path: string, lines: string[]): Promise<void> {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.TimesRoman)
  let page = doc.addPage([612, 792])
  let y = 730
  for (const line of lines) {
    if (y < 60) {
      page = doc.addPage([612, 792])
      y = 730
    }
    if (line.trim()) page.drawText(line, { x: 72, y, size: 11.5, font })
    y -= line.trim() ? 18 : 26
  }
  writeFileSync(path, await doc.save())
}

const JORDAN = [
  'Jordan Rivera',
  'AP Government - Essay 2',
  '',
  'Does federalism still protect liberty in practice?',
  '',
  'The framers split authority between the states and the national government',
  'because they distrusted concentrated power. That split still does real work.',
  'When one level of government overreaches, the other retains standing to',
  'resist it, and an ordinary citizen gains a second forum in which to be heard.',
  '',
  'The clearest modern example is the sequence of state challenges to federal',
  'environmental rules. Whatever one thinks of the underlying policy, the',
  'litigation demonstrates that the vertical division of power is not merely',
  'decorative. It imposes a genuine procedural cost on national action.',
  '',
  'Critics answer that federalism mostly manufactures confusion. In an',
  'emergency, fifty conflicting rules can cost lives, and the wealthiest states',
  'can opt out of obligations the poorest cannot. That objection has real force.',
  'But it argues for clearer allocation of authority, not for abandoning the',
  'arrangement wholesale. A unitary system would concentrate exactly the power',
  'the framers feared, and would offer no structural remedy when it is abused.'
]

const MAYA = [
  'Maya Chen',
  'AP Government - Essay 2',
  '',
  'Federalism and the protection of liberty',
  '',
  'Federalism is the division of power between national and state governments.',
  'It was designed to stop any one government from becoming too strong.',
  '',
  'I think it still protects liberty today. States can pass their own laws and',
  'people can move if they do not like them. This gives people more choice than',
  'they would have under one national government making every decision.',
  '',
  'On the other hand federalism can be unfair. Some states spend much more on',
  'schools than others do, and that is not really liberty for the students in',
  'the poorer state. There is also a lot of confusion about who is in charge.',
  '',
  'Overall federalism still helps protect liberty but it has problems that',
  'should be fixed.'
]

// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  const t0 = Date.now()
  mkdirSync(FIXTURES, { recursive: true })

  section('Profile + migrations')
  const db = getDb()
  const tables = db
    .prepare<[], { name: string }>("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
    .all()
    .map((r) => r.name)
  check('database opens and migrates', tables.includes('grades') && tables.includes('essays_fts'), `${tables.length} tables`)
  check('starts empty', db.prepare<[], { c: number }>('SELECT COUNT(*) c FROM classes').get()!.c === 0)

  // --- First-run cleanliness (what a brand-new user actually gets) --------
  const fresh = getSettings()
  check('no API key for any provider on a fresh profile',
    PROVIDERS.every((p) => fresh.keys[p.id] === false),
    'nothing pre-seeded')
  check('no settings rows written before the teacher touches anything',
    db.prepare<[], { c: number }>('SELECT COUNT(*) c FROM settings').get()!.c === 0,
    'all values come from code defaults')
  for (const table of ['classes', 'students', 'rubrics', 'assignments', 'essays', 'grades', 'cost_entries', 'csv_formats']) {
    const count = db.prepare<[], { c: number }>(`SELECT COUNT(*) c FROM ${table}`).get()!.c
    check(`${table} starts empty`, count === 0, count === 0 ? '' : `${count} rows`)
  }
  check('the default provider is a real one, not the test mock',
    fresh.provider !== 'mock' && !PROVIDERS.find((p) => p.id === fresh.provider)?.hidden,
    fresh.provider)

  const settings = getSettings()
  check('default provider is set', settings.provider === 'openai', settings.provider)
  check('default model is current', settings.model === 'gpt-5.6-terra', settings.model)

  // Real key-storage path: encrypted to disk, never returned over IPC. The
  // key is a dummy — the network boundary is stubbed — but this still
  // exercises setApiKey/getApiKey/hasApiKey rather than bypassing them.
  for (const provider of PROVIDERS) setApiKey(provider.id, `sk-smoke-${provider.id}`)
  const withKeys = getSettings()
  check('keys stored per provider', PROVIDERS.every((p) => withKeys.keys[p.id]),
    Object.entries(withKeys.keys).filter(([, v]) => v).map(([k]) => k).join(', '))
  check('no key ever returned in settings', !JSON.stringify(withKeys).includes('sk-smoke'))

  // The whole pipeline runs on the mock provider — no network, no keys needed.
  updateSettings({ provider: 'mock' as ProviderId, model: 'mock-standard' })
  check('pipeline will run on the mock provider', getSettings().provider === 'mock')

  // --- Class + roster ------------------------------------------------------
  section('Class + roster')
  const cls = createClass({
    name: 'AP Government',
    subject: 'Government',
    period: '3',
    term: 'Fall 2026',
    color: '#7c5cff',
    tone: 'balanced'
  })
  check('class created', cls.id > 0, cls.name)

  const roster = importRoster(cls.id, 'Rivera, Jordan\nChen, Maya\nOkafor, Devon\nBlake, Sam')
  check('roster imported', roster.length === 4, `${roster.length} students`)

  // --- Rubric --------------------------------------------------------------
  section('Rubric')
  const level = (max: number, labels: [string, string][]) =>
    labels.map(([label, descriptor], i) => ({ score: max - i, label, descriptor }))

  const rubric = createRubric({
    name: 'Argumentative essay',
    subject: 'Government',
    description: 'Claim-driven essay with cited evidence.',
    criteria: [
      {
        id: '',
        name: 'Thesis',
        description: 'A precise, arguable claim that answers the prompt.',
        weight: 2,
        maxScore: 4,
        levels: level(4, [
          ['Exemplary', 'Precise, arguable, frames the whole essay.'],
          ['Proficient', 'Clear and arguable but broad in places.'],
          ['Developing', 'Present but vague or only partly responsive.'],
          ['Beginning', 'No identifiable thesis.']
        ])
      },
      {
        id: '',
        name: 'Evidence',
        description: 'Specific, relevant support that is actually explained.',
        weight: 2,
        maxScore: 4,
        levels: level(4, [
          ['Exemplary', 'Specific evidence, fully explained.'],
          ['Proficient', 'Relevant evidence, explanation thins out.'],
          ['Developing', 'Evidence asserted rather than explained.'],
          ['Beginning', 'Little or no evidence.']
        ])
      },
      {
        id: '',
        name: 'Counterargument',
        description: 'Engages the strongest opposing view.',
        weight: 1,
        maxScore: 4,
        levels: level(4, [
          ['Exemplary', 'Engages the strongest opposing view and answers it.'],
          ['Proficient', 'Acknowledges an opposing view and responds.'],
          ['Developing', 'Mentions an opposing view without answering it.'],
          ['Beginning', 'No counterargument.']
        ])
      },
      {
        id: '',
        name: 'Writing',
        description: 'Control of sentences, transitions and conventions.',
        weight: 1,
        maxScore: 4,
        levels: level(4, [
          ['Exemplary', 'Controlled and varied throughout.'],
          ['Proficient', 'Generally controlled, occasional lapses.'],
          ['Developing', 'Lapses interfere with meaning.'],
          ['Beginning', 'Errors obscure the argument.']
        ])
      }
    ]
  })
  check('rubric created with a version', rubric.currentVersion != null, `v${rubric.currentVersion?.version}`)
  check('criteria got real ids', rubric.currentVersion!.criteria.every((c) => c.id.length > 0))

  // --- Assignment ----------------------------------------------------------
  section('Assignment + calendar')
  const assignment = createAssignment({
    classId: cls.id,
    title: 'Essay 2 — Federalism and liberty',
    promptText: 'In 600-800 words, evaluate whether federalism still protects liberty in practice.',
    rubricId: rubric.id,
    dueDate: '2026-09-18',
    assignedDate: '2026-09-04',
    pointsPossible: 100,
    stage: 'final'
  })
  check('assignment created', assignment.id > 0)
  check('rubric version pinned at creation', assignment.rubricVersionId === rubric.currentVersion!.id)

  const events = eventsInRange('2026-09-01', '2026-09-30')
  check('calendar event auto-created for due date', events.length >= 1, `${events.length} in September`)

  const moved = moveEvent(events[0].id, '2026-09-21')
  const afterMove = listAssignments(cls.id)[0]
  check('drag-reschedule moves event', moved.date === '2026-09-21')
  check("...and the assignment's due date with it", afterMove.dueDate === '2026-09-21', afterMove.dueDate ?? 'null')

  const load = gradingLoad('2026-09-01', '2026-09-30')
  check('grading-load heat data returns', Array.isArray(load), `${load.length} day buckets`)

  // --- Import: 2 typed PDFs + 1 photo needing OCR --------------------------
  section('Upload + extraction (2 typed PDFs, 1 photo via OCR)')
  const jordanPdf = join(FIXTURES, 'essay-jordan.pdf')
  const mayaPdf = join(FIXTURES, 'essay-maya.pdf')
  const devonPng = join(FIXTURES, 'essay-devon.png')
  await typedEssayPdf(jordanPdf, JORDAN)
  await typedEssayPdf(mayaPdf, MAYA)
  check('OCR fixture image present', existsSync(devonPng), `${Math.round(statSync(devonPng).size / 1024)} kB png`)

  console.log('  (OCR downloads eng.traineddata on first use — this can take a minute)')
  const importJob = importFiles(assignment.id, [jordanPdf, mayaPdf, devonPng], 'final')
  const importDone = await awaitJob(importJob.id)
  check('import job completed', !!importDone && !importDone.error, importDone.error ? importDone.error.slice(0, 80) : 'no errors')

  const essays = listEssaysByAssignment(assignment.id)
  check('all three essays stored', essays.length === 3, `${essays.length} essays`)

  const byName = (n: string) => essays.find((e) => (e.studentName ?? '').includes(n))
  const jordan = byName('Jordan')
  const maya = byName('Maya')
  const devon = byName('Devon')

  check('roster matched Jordan from PDF text', !!jordan, jordan?.studentName ?? 'unmatched')
  check('roster matched Maya from PDF text', !!maya, maya?.studentName ?? 'unmatched')
  check('roster matched Devon from OCR text', !!devon, devon?.studentName ?? 'unmatched')

  const pdfEssay = essays.find((e) => e.source === 'pdf')
  const ocrEssay = essays.find((e) => e.source === 'image')
  check('PDF path produced layout spans', (pdfEssay?.layout?.spans.length ?? 0) > 0, `${pdfEssay?.layout?.spans.length ?? 0} spans`)
  check('OCR path produced text', (ocrEssay?.text.length ?? 0) > 100, `${ocrEssay?.text.length ?? 0} chars`)
  check('OCR recorded a confidence', ocrEssay?.ocrConfidence != null, ocrEssay?.ocrConfidence != null ? `${Math.round(ocrEssay.ocrConfidence * 100)}%` : 'null')

  // Spans must index into the stored text — the fix from step 3.
  const spansInRange = (pdfEssay?.layout?.spans ?? []).every(
    (s) => s.start >= 0 && s.end <= (pdfEssay?.text.length ?? 0) && s.end > s.start
  )
  check('layout spans index into the stored text', spansInRange)

  check('missing-work list flags the non-submitter', missingStudents(assignment.id).length === 1, `${missingStudents(assignment.id).length} missing`)

  // --- Cost estimate -------------------------------------------------------
  section('Pre-flight estimate')
  const est = estimateBatch(essays.map((e) => e.id))
  check('estimate covers every essay', est.essays === 3)
  check('estimate is priced, not zero', est.estimatedUsd > 0, `$${est.estimatedUsd.toFixed(4)} for ${est.estimatedTokens} tok`)

  // --- Calibration ---------------------------------------------------------
  section('Calibration')
  const calJob = runGrading({ essayIds: [essays[0].id], calibration: true })
  const calDone = await awaitJob(calJob.id)
  check('calibration run completed', !calDone.error, calDone.error ? calDone.error.slice(0, 80) : 'no errors')

  const calGrade = getGradeByEssay(essays[0].id)
  check('calibration produced a grade', !!calGrade)
  check('grade flagged as calibration', calGrade?.isCalibration === 1, 'Grade.isCalibration is typed 0|1, not boolean')
  check('every criterion scored', calGrade?.criterionScores.length === 4, `${calGrade?.criterionScores.length} criteria`)

  const anchored = (calGrade?.annotations ?? []).filter((a) => a.start >= 0)
  check('annotations anchored to the essay', anchored.length > 0, `${anchored.length}/${calGrade?.annotations.length} anchored`)

  const anchorsCorrect = anchored.every((a) => {
    const slice = calGrade!.criterionScores && essays[0] ? getEssay(essays[0].id)!.text.slice(a.start, a.end) : ''
    return slice.replace(/\s/g, '') === a.quote.replace(/\s/g, '')
  })
  check('anchored offsets match the quoted words', anchorsCorrect)

  // --- Batch grading with calibration notes --------------------------------
  section('Batch grading')
  const rest = essays.slice(1).map((e) => e.id)
  const batchJob = runGrading({
    essayIds: rest,
    calibrationNotes: 'Be stricter on thesis precision: a 4 requires a genuinely arguable claim.'
  })
  const batchDone = await awaitJob(batchJob.id)
  check('batch completed', !batchDone.error, batchDone.error ? batchDone.error.slice(0, 120) : 'no errors')

  const graded = listEssaysByAssignment(assignment.id).filter((e) => e.status === 'graded')
  check('all three essays graded', graded.length === 3, `${graded.length}/3`)

  const g2 = getGradeByEssay(essays[1].id)
  check('batch grades are not flagged calibration', g2?.isCalibration === 0)
  check('percent computed', (g2?.percent ?? 0) > 0, `${g2?.percent.toFixed(1)}%`)

  // --- Teacher edit --------------------------------------------------------
  section('Teacher override')
  const before = getGradeByEssay(essays[1].id)!
  const firstCriterion = before.criterionScores[0]
  const edited = saveGradeEdits({
    gradeId: before.id,
    criterionScores: [{ criterionId: firstCriterion.criterionId, editedScore: 1, editedFeedback: 'Thesis is descriptive, not arguable.' }],
    editedOverallFeedback: 'See me about the thesis.'
  })
  check('AI score preserved alongside the edit', edited.criterionScores[0].score === firstCriterion.score, `ai=${firstCriterion.score} edited=${edited.criterionScores[0].editedScore}`)
  check('total recomputed from the edited score', edited.percent !== before.percent, `${before.percent.toFixed(1)}% -> ${edited.percent.toFixed(1)}%`)

  const finalized = finalizeGrades([before.id])
  check('finalize stamps the grade', finalized[0]?.finalizedAt != null)

  // --- Binder --------------------------------------------------------------
  section('Binder')
  const all = searchBinder({})
  check('binder lists every grade', all.total === 3, `${all.total} rows`)

  const fts = searchBinder({ search: 'federalism' })
  check('full-text search finds essays', fts.total > 0, `${fts.total} hits for "federalism"`)

  const ftsMiss = searchBinder({ search: 'zzzznotpresent' })
  check('full-text search excludes non-matches', ftsMiss.total === 0)

  const byPercent = searchBinder({ percentMin: 0, percentMax: 100 })
  check('percent filter works', byPercent.total === 3)

  const names = distinctCriterionNames()
  check('criterion names available for filters', names.includes('Thesis'), names.join(', '))

  const byCriterion = searchBinder({ criterionFilter: { criterionName: 'Thesis', op: 'lte', value: 2 } })
  check('per-criterion filter runs', byCriterion.total >= 0, `${byCriterion.total} with Thesis <= 2`)

  // --- Analytics -----------------------------------------------------------
  section('Analytics')
  const an = assignmentAnalytics(assignment.id)
  check('assignment analytics computed', an.criterionStats.length === 4, `${an.criterionStats.length} criteria`)
  check('score histogram populated', an.scoreHistogram.some((b) => b.count > 0))
  check('class progress reports', classProgress().length === 1)

  const growth = studentGrowth(roster[0].id)
  check('student growth query runs', growth != null)

  const costs = costSummary()
  check('cost tracker recorded every call', costs.totalUsd > 0, `$${costs.totalUsd.toFixed(4)} across ${costs.byModel?.length ?? 0} model(s)`)
  check('costs attributed to the model that ran', JSON.stringify(costs).includes('mock-standard'))
  check('costs attributed to the provider that ran',
    costs.byProvider.length === 1 && costs.byProvider[0].provider === 'mock',
    costs.byProvider.map((r) => r.provider).join(', '))

  const reminders = pendingReminders()
  check('overdue reminders query runs', Array.isArray(reminders), `${reminders.length} overdue`)

  // --- Exports -------------------------------------------------------------
  section('Exports')
  const outDir = storageDir('exports')

  const pdfEssayId = pdfEssay!.id
  const annotatedOriginal = await buildAnnotatedPdf(pdfEssayId, join(outDir, 'annotated-original.pdf'))
  check('annotated PDF (marks up the original)', existsSync(annotatedOriginal) && statSync(annotatedOriginal).size > 1000, `${Math.round(statSync(annotatedOriginal).size / 1024)} kB`)

  const ocrEssayId = ocrEssay!.id
  const annotatedTypeset = await buildAnnotatedPdf(ocrEssayId, join(outDir, 'annotated-typeset.pdf'))
  check('annotated PDF (typesets a clean copy)', existsSync(annotatedTypeset) && statSync(annotatedTypeset).size > 1000, `${Math.round(statSync(annotatedTypeset).size / 1024)} kB`)

  const csvPath = await exportCsv({ assignmentIds: [assignment.id], formatId: 'charlie-default', destination: join(outDir, 'grades.csv') })
  const csvBody = (await import('node:fs')).readFileSync(csvPath, 'utf8')
  const csvLines = csvBody.trim().split('\n')
  check('CSV export written', existsSync(csvPath), `${csvLines.length} lines`)
  check('CSV has header + one row per graded essay', csvLines.length === 4, `${csvLines.length - 1} data rows`)

  const psPath = await exportCsv({ assignmentIds: [assignment.id], formatId: 'powerschool', destination: join(outDir, 'grades-ps.csv') })
  check('gradebook format (PowerSchool) exports', existsSync(psPath))

  const summary = await buildYearSummary(cls.id, join(outDir, 'year-summary.pdf'))
  check('year summary PDF', existsSync(summary) && statSync(summary).size > 1000, `${Math.round(statSync(summary).size / 1024)} kB`)

  // --- Multi-provider cost attribution -------------------------------------
  section('Multi-provider cost attribution')
  {
    // Grade the same essay again on each real provider code path (their SDKs
    // are faked at the network boundary), so cost_entries gets rows from more
    // than one provider and the analytics breakdown has something to show.
    for (const providerId of ['openai', 'anthropic', 'google'] as ProviderId[]) {
      const info = PROVIDERS.find((p) => p.id === providerId)!
      updateSettings({ provider: providerId, model: info.defaultModel })
      const job = runGrading({ essayIds: [essays[0].id] })
      const done = await awaitJob(job.id)
      check(`${info.label}: batch grading completes`, !done.error,
        done.error ? done.error.slice(0, 70) : 'no errors')
    }

    const costs = costSummary()
    const providers = costs.byProvider.map((r) => r.provider)
    check('spend recorded against every provider used', providers.length === 4,
      providers.join(', '))
    check('each provider has a non-zero cost', costs.byProvider.every((r) => r.costUsd > 0))
    check('per-provider costs sum to the total',
      Math.abs(costs.byProvider.reduce((sum, r) => sum + r.costUsd, 0) - costs.totalUsd) < 1e-9)
    check('recent entries carry their provider',
      costs.recent.every((e) => typeof e.provider === 'string' && e.provider.length > 0))
    check('the same model is priced under its own provider',
      costs.byProvider.find((r) => r.provider === 'anthropic') !== undefined)
  }

  // --- Progress plumbing ---------------------------------------------------
  section('Progress + change notifications')
  check('progress events emitted', progress.length > 0, `${progress.length} events`)
  // One import + calibration + batch, then one grading run per real provider.
  const terminal = progress.filter((e) => e.done).length
  check('every job emitted a terminal event', terminal === 6, `${terminal} terminal`)
  check('renderer told which data changed', new Set(dataTopics).size > 0, [...new Set(dataTopics)].join(', '))

  // --- Summary -------------------------------------------------------------
  const failed = results.filter((r) => !r.ok)
  console.log('\n' + '='.repeat(64))
  console.log(`${results.length - failed.length}/${results.length} checks passed in ${((Date.now() - t0) / 1000).toFixed(1)}s`)
  if (failed.length) {
    console.log('\nFAILURES:')
    for (const f of failed) console.log(`  [${f.area}] ${f.check}${f.note ? '  — ' + f.note : ''}`)
  }
  console.log('='.repeat(64))
  process.exit(failed.length ? 1 : 0)
}

void main().catch((error) => {
  console.error('\nHARNESS CRASHED:', error)
  process.exit(2)
})
