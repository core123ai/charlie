import type { Essay, EssayLayout, EssayStage, EssayStatus, EssayWithContext, SubmissionState } from '@shared/types'
import { getDb, now } from '../index'
import { toEssay, type EssayRow } from '../mappers'

const E =
  'e.id, e.assignment_id, e.student_id, e.stage, e.source, e.original_path, e.original_name, e.text, e.layout, e.word_count, e.status, e.submission_state, e.submitted_at, e.ocr_confidence, e.detected_name, e.error, e.created_at, e.updated_at'

interface EssayContextRow extends EssayRow {
  student_first: string | null
  student_last: string | null
  assignment_title: string
  class_id: number
  class_name: string
  class_color: string
}

const CONTEXT_SELECT = `
  SELECT ${E},
    s.first_name AS student_first,
    s.last_name  AS student_last,
    a.title      AS assignment_title,
    a.class_id   AS class_id,
    c.name       AS class_name,
    c.color      AS class_color
  FROM essays e
  JOIN assignments a ON a.id = e.assignment_id
  JOIN classes c     ON c.id = a.class_id
  LEFT JOIN students s ON s.id = e.student_id
`

export function toEssayWithContext(row: EssayContextRow): EssayWithContext {
  const name = [row.student_first, row.student_last].filter(Boolean).join(' ').trim()
  return {
    ...toEssay(row),
    studentName: name || null,
    assignmentTitle: row.assignment_title,
    classId: row.class_id,
    className: row.class_name,
    classColor: row.class_color
  }
}

export function listEssaysByAssignment(assignmentId: number): EssayWithContext[] {
  return getDb()
    .prepare<[number], EssayContextRow>(
      `${CONTEXT_SELECT} WHERE e.assignment_id = ?
       ORDER BY s.last_name COLLATE NOCASE, s.first_name COLLATE NOCASE, e.id`
    )
    .all(assignmentId)
    .map(toEssayWithContext)
}

export function getEssay(id: number): EssayWithContext | null {
  const row = getDb().prepare<[number], EssayContextRow>(`${CONTEXT_SELECT} WHERE e.id = ?`).get(id)
  return row ? toEssayWithContext(row) : null
}

export interface NewEssay {
  assignmentId: number
  studentId: number | null
  stage: EssayStage
  source: Essay['source']
  originalPath?: string | null
  originalName?: string | null
  text: string
  layout?: EssayLayout | null
  status?: EssayStatus
  ocrConfidence?: number | null
  detectedName?: string | null
  submissionState?: SubmissionState
  error?: string | null
}

export function countWords(text: string): number {
  const trimmed = text.trim()
  return trimmed ? trimmed.split(/\s+/).length : 0
}

export function createEssay(input: NewEssay): EssayWithContext {
  const ts = now()
  const result = getDb()
    .prepare(
      `INSERT INTO essays (assignment_id, student_id, stage, source, original_path, original_name, text,
         layout, word_count, status, submission_state, submitted_at, ocr_confidence, detected_name, error,
         created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      input.assignmentId,
      input.studentId,
      input.stage,
      input.source,
      input.originalPath ?? null,
      input.originalName ?? null,
      input.text,
      input.layout ? JSON.stringify(input.layout) : null,
      countWords(input.text),
      input.status ?? 'ready',
      input.submissionState ?? 'submitted',
      ts,
      input.ocrConfidence ?? null,
      input.detectedName ?? null,
      input.error ?? null,
      ts,
      ts
    )
  return getEssay(Number(result.lastInsertRowid))!
}

export function setEssayStatus(id: number, status: EssayStatus, error?: string | null): void {
  getDb()
    .prepare('UPDATE essays SET status = ?, error = ?, updated_at = ? WHERE id = ?')
    .run(status, error ?? null, now(), id)
}

export function assignStudent(essayId: number, studentId: number | null): EssayWithContext {
  getDb()
    .prepare('UPDATE essays SET student_id = ?, updated_at = ? WHERE id = ?')
    .run(studentId, now(), essayId)
  const essay = getEssay(essayId)
  if (!essay) throw new Error(`Essay ${essayId} not found`)
  return essay
}

/**
 * Editing the text invalidates the PDF coordinate map — offsets recorded at
 * parse time no longer line up — so annotation falls back to text-only mode.
 */
export function updateEssayText(essayId: number, text: string): EssayWithContext {
  getDb()
    .prepare('UPDATE essays SET text = ?, word_count = ?, layout = NULL, updated_at = ? WHERE id = ?')
    .run(text, countWords(text), now(), essayId)
  const essay = getEssay(essayId)
  if (!essay) throw new Error(`Essay ${essayId} not found`)
  return essay
}

export function setSubmissionState(essayId: number, state: SubmissionState): Essay {
  getDb()
    .prepare('UPDATE essays SET submission_state = ?, updated_at = ? WHERE id = ?')
    .run(state, now(), essayId)
  const essay = getEssay(essayId)
  if (!essay) throw new Error(`Essay ${essayId} not found`)
  return essay
}

export function deleteEssay(id: number): void {
  getDb().prepare('DELETE FROM essays WHERE id = ?').run(id)
}

/**
 * Finds the draft/final pair for an essay: same student, same assignment
 * lineage, opposite stage. Lets the binder show what changed between them.
 */
export function draftFinalPair(essayId: number): {
  draft: EssayWithContext | null
  final: EssayWithContext | null
} {
  const essay = getEssay(essayId)
  if (!essay) return { draft: null, final: null }

  const siblings = essay.studentId
    ? getDb()
        .prepare<[number, number, number], EssayContextRow>(
          `${CONTEXT_SELECT} WHERE e.assignment_id = ? AND e.student_id = ? AND e.id != ? ORDER BY e.created_at`
        )
        .all(essay.assignmentId, essay.studentId, essay.id)
        .map(toEssayWithContext)
    : []

  const pick = (stage: EssayStage): EssayWithContext | null =>
    essay.stage === stage ? essay : (siblings.find((s) => s.stage === stage) ?? null)

  return { draft: pick('draft'), final: pick('final') }
}

/** Roster candidates for name matching, scoped to the essay's class. */
export function rosterForAssignment(
  assignmentId: number
): { id: number; firstName: string; lastName: string; aliases: string[] }[] {
  const rows = getDb()
    .prepare<[number], { id: number; first_name: string; last_name: string; aliases: string }>(
      `SELECT s.id, s.first_name, s.last_name, s.aliases
       FROM students s
       JOIN assignments a ON a.class_id = s.class_id
       WHERE a.id = ? AND s.archived = 0`
    )
    .all(assignmentId)

  return rows.map((r) => ({
    id: r.id,
    firstName: r.first_name,
    lastName: r.last_name,
    aliases: (() => {
      try {
        return JSON.parse(r.aliases) as string[]
      } catch {
        return []
      }
    })()
  }))
}
