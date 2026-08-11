import { BrowserWindow, app, dialog, ipcMain, shell } from 'electron'
import { join } from 'node:path'
import type { CsvFormat, EssayStage, Subject } from '@shared/types'
import type { ProviderId } from '@shared/llm'
import type {
  AssignmentInput,
  BinderQuery,
  ClassInput,
  CsvExportRequest,
  DialogFileFilter,
  GradeEdit,
  GradeRequest,
  ImportEssayRequest,
  ParsedSyllabusItem,
  PasteEssayRequest,
  RubricInput,
  StudentInput,
  SyllabusParseRequest
} from '@shared/ipc'
import type { EssayPrompt, RubricVersion } from '@shared/types'

import { getDb } from '../db'
import {
  archiveClass,
  classProgress,
  createClass,
  createStudent,
  deleteClass,
  deleteStudent,
  importRoster,
  listClasses,
  listStudents,
  updateClass,
  updateStudent
} from '../db/repos/classes'
import {
  archiveRubric,
  createPrompt,
  createRubric,
  deletePrompt,
  deleteRubric,
  duplicateRubric,
  getPrompt,
  getRubric,
  getRubricVersion,
  listPrompts,
  listRubricVersions,
  listRubrics,
  restoreRubricVersion,
  saveRubricVersion,
  updatePrompt,
  updateRubricMeta
} from '../db/repos/rubrics'
import {
  createAssignment,
  createEvent,
  deleteAssignment,
  deleteEvent,
  eventsInRange,
  getAssignment,
  gradingLoad,
  listAssignments,
  missingStudents,
  moveEvent,
  pendingReminders,
  updateAssignment
} from '../db/repos/assignments'
import {
  assignStudent,
  createEssay,
  deleteEssay,
  draftFinalPair,
  getEssay,
  listEssaysByAssignment,
  rosterForAssignment,
  setSubmissionState,
  updateEssayText
} from '../db/repos/essays'
import {
  costSummary,
  finalizeGrades,
  getGradeByEssay,
  saveGradeEdits,
  unfinalizeGrade
} from '../db/repos/grades'
import {
  assignmentAnalytics,
  distinctCriterionNames,
  searchBinder,
  studentGrowth
} from '../db/repos/analytics'
import {
  deleteCsvFormat,
  getSettings,
  listCsvFormats,
  saveCsvFormat,
  updateSettings
} from '../db/repos/settings'
import { clearApiKey, setApiKey } from '../services/llm/keys'

import { emitDataChanged, setWindowGetter, cancelJob, startJob, runBatch } from '../services/jobs'
import { importFiles, importFolder } from '../services/import'
import { estimateBatch, runGrading } from '../services/gradingJob'
import { testApiKey } from '../services/llm'
import { commitSyllabus, parseSyllabus } from '../services/syllabus'
import { buildAnnotatedPdf } from '../services/annotate'
import { exportCsv } from '../services/exportCsv'
import { buildYearSummary } from '../services/summaryPdf'
import { matchStudent } from '../services/roster'
import { checkForUpdates, getUpdateStatus, initUpdater, installUpdate } from '../services/updater'
import { SUPPORTED_EXTENSIONS } from '../services/extract'

type Handler = (...args: never[]) => unknown

/**
 * Every handler runs through here so an exception becomes a clean message in
 * the renderer's toast rather than an unhandled rejection with an Electron
 * stack trace glued to the front.
 */
function handle(channel: string, fn: Handler): void {
  ipcMain.handle(channel, async (_event, ...args) => {
    try {
      return await (fn as (...a: unknown[]) => unknown)(...args)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      throw new Error(message)
    }
  })
}

export function registerIpc(getWindow: () => BrowserWindow | null): void {
  setWindowGetter(getWindow)
  // Opening the database here surfaces migration failures at startup rather
  // than on the first click.
  getDb()

  // --- app ----------------------------------------------------------------

  handle('app:version', () => app.getVersion())
  handle('app:openPath', (path: string) => shell.openPath(path).then(() => undefined))
  handle('app:showItemInFolder', (path: string) => {
    shell.showItemInFolder(path)
  })

  // --- settings -----------------------------------------------------------

  handle('settings:get', () => getSettings())
  handle('settings:update', (patch: Parameters<typeof updateSettings>[0]) => {
    const next = updateSettings(patch)
    emitDataChanged('settings')
    return next
  })
  handle('settings:setApiKey', (provider: ProviderId, key: string) => {
    setApiKey(provider, key)
    emitDataChanged('settings')
    return getSettings()
  })
  handle('settings:clearApiKey', (provider: ProviderId) => {
    clearApiKey(provider)
    emitDataChanged('settings')
    return getSettings()
  })
  handle('settings:testApiKey', () => {
    const settings = getSettings()
    return testApiKey(settings.provider, settings.model)
  })
  handle('settings:listCsvFormats', () => listCsvFormats())
  handle('settings:saveCsvFormat', (format: CsvFormat) => saveCsvFormat(format))
  handle('settings:deleteCsvFormat', (id: string) => deleteCsvFormat(id))

  // --- classes ------------------------------------------------------------

  handle('classes:list', (includeArchived?: boolean) => listClasses(includeArchived))
  handle('classes:create', (input: ClassInput) => {
    const created = createClass(input)
    emitDataChanged('classes')
    return created
  })
  handle('classes:update', (id: number, patch: Partial<ClassInput>) => {
    const updated = updateClass(id, patch)
    emitDataChanged('classes', 'calendar')
    return updated
  })
  handle('classes:archive', (id: number, archived: boolean) => {
    archiveClass(id, archived)
    emitDataChanged('classes')
  })
  handle('classes:remove', (id: number) => {
    deleteClass(id)
    emitDataChanged('classes', 'assignments', 'calendar', 'essays', 'grades')
  })
  handle('classes:progress', () => classProgress())

  // --- students -----------------------------------------------------------

  handle('students:listByClass', (classId: number) => listStudents(classId))
  handle('students:create', (input: StudentInput) => {
    const created = createStudent(input)
    emitDataChanged('students')
    return created
  })
  handle('students:update', (id: number, patch: Partial<StudentInput>) => {
    const updated = updateStudent(id, patch)
    emitDataChanged('students')
    return updated
  })
  handle('students:remove', (id: number) => {
    deleteStudent(id)
    emitDataChanged('students')
  })
  handle('students:importRoster', (classId: number, text: string) => {
    const roster = importRoster(classId, text)
    emitDataChanged('students')
    return roster
  })
  handle('students:growth', (studentId: number) => studentGrowth(studentId))

  // --- rubrics ------------------------------------------------------------

  handle('rubrics:list', (subject?: Subject, includeArchived?: boolean) =>
    listRubrics(subject, includeArchived)
  )
  handle('rubrics:get', (id: number) => getRubric(id))
  handle('rubrics:create', (input: RubricInput) => {
    const created = createRubric(input)
    emitDataChanged('rubrics')
    return created
  })
  handle('rubrics:saveVersion', (rubricId: number, criteria: RubricVersion['criteria'], notes?: string | null) => {
    const saved = saveRubricVersion(rubricId, criteria, notes)
    emitDataChanged('rubrics')
    return saved
  })
  handle('rubrics:updateMeta', (rubricId: number, patch: Parameters<typeof updateRubricMeta>[1]) => {
    const saved = updateRubricMeta(rubricId, patch)
    emitDataChanged('rubrics')
    return saved
  })
  handle('rubrics:listVersions', (rubricId: number) => listRubricVersions(rubricId))
  handle('rubrics:getVersion', (versionId: number) => getRubricVersion(versionId))
  handle('rubrics:restoreVersion', (rubricId: number, versionId: number) => {
    const saved = restoreRubricVersion(rubricId, versionId)
    emitDataChanged('rubrics')
    return saved
  })
  handle('rubrics:duplicate', (rubricId: number, name: string) => {
    const created = duplicateRubric(rubricId, name)
    emitDataChanged('rubrics')
    return created
  })
  handle('rubrics:archive', (rubricId: number, archived: boolean) => {
    archiveRubric(rubricId, archived)
    emitDataChanged('rubrics')
  })
  handle('rubrics:remove', (rubricId: number) => {
    deleteRubric(rubricId)
    emitDataChanged('rubrics')
  })

  // --- prompt library -----------------------------------------------------

  handle('prompts:list', (subject?: Subject) => listPrompts(subject))
  handle('prompts:create', (input: Omit<EssayPrompt, 'id' | 'createdAt' | 'updatedAt'>) => {
    const created = createPrompt(input)
    emitDataChanged('prompts')
    return created
  })
  handle('prompts:update', (id: number, patch: Partial<EssayPrompt>) => {
    const updated = updatePrompt(id, patch)
    emitDataChanged('prompts')
    return updated
  })
  handle('prompts:remove', (id: number) => {
    deletePrompt(id)
    emitDataChanged('prompts')
  })
  handle('prompts:saveFromAssignment', (assignmentId: number, title: string) => {
    const assignment = getAssignment(assignmentId)
    if (!assignment) throw new Error(`Assignment ${assignmentId} not found`)

    // Capture the calendar slot as month/day so the package can be dropped
    // into the same week of any future school year.
    const due = assignment.dueDate ? new Date(`${assignment.dueDate}T00:00:00`) : null

    const created = createPrompt({
      title: title.trim() || assignment.title,
      subject: assignment.subject,
      promptText: assignment.promptText ?? '',
      rubricId: assignment.rubricId,
      suggestedMonth: due ? due.getMonth() + 1 : null,
      suggestedDay: due ? due.getDate() : null,
      instructions: assignment.notes,
      tags: []
    })
    emitDataChanged('prompts')
    return created
  })
  handle('prompts:instantiate', (promptId: number, classId: number, dueDate: string) => {
    const prompt = getPrompt(promptId)
    if (!prompt) throw new Error(`Prompt ${promptId} not found`)

    const created = createAssignment({
      classId,
      title: prompt.title,
      promptText: prompt.promptText,
      promptId: prompt.id,
      rubricId: prompt.rubricId,
      dueDate,
      notes: prompt.instructions
    })
    emitDataChanged('assignments', 'calendar')
    return created
  })

  // --- assignments --------------------------------------------------------

  handle('assignments:list', (classId?: number) => listAssignments(classId))
  handle('assignments:get', (id: number) => getAssignment(id))
  handle('assignments:create', (input: AssignmentInput) => {
    const created = createAssignment(input)
    emitDataChanged('assignments', 'calendar')
    return created
  })
  handle('assignments:update', (id: number, patch: Partial<AssignmentInput>) => {
    const updated = updateAssignment(id, patch)
    emitDataChanged('assignments', 'calendar')
    return updated
  })
  handle('assignments:remove', (id: number) => {
    deleteAssignment(id)
    emitDataChanged('assignments', 'calendar', 'essays', 'grades')
  })
  handle('assignments:missing', (assignmentId: number) => missingStudents(assignmentId))
  handle('assignments:setSubmissionState', (essayId: number, state: Parameters<typeof setSubmissionState>[1]) => {
    const essay = setSubmissionState(essayId, state)
    emitDataChanged('essays')
    return essay
  })
  handle('assignments:analytics', (assignmentId: number) => assignmentAnalytics(assignmentId))

  // --- calendar -----------------------------------------------------------

  handle('calendar:range', (from: string, to: string) => eventsInRange(from, to))
  handle('calendar:move', (eventId: number, date: string) => {
    const moved = moveEvent(eventId, date)
    emitDataChanged('calendar', 'assignments')
    return moved
  })
  handle('calendar:create', (event: Parameters<typeof createEvent>[0]) => {
    const created = createEvent(event)
    emitDataChanged('calendar')
    return created
  })
  handle('calendar:remove', (eventId: number) => {
    deleteEvent(eventId)
    emitDataChanged('calendar')
  })
  handle('calendar:load', (from: string, to: string) => gradingLoad(from, to))
  handle('calendar:reminders', () => pendingReminders())
  handle('calendar:parseSyllabus', (req: SyllabusParseRequest) => parseSyllabus(req))
  handle('calendar:commitSyllabus', (classId: number, items: ParsedSyllabusItem[], rubricId: number | null) => {
    const created = commitSyllabus(classId, items, rubricId)
    emitDataChanged('assignments', 'calendar', 'costs')
    return created
  })

  // --- essays -------------------------------------------------------------

  handle('essays:listByAssignment', (assignmentId: number) => listEssaysByAssignment(assignmentId))
  handle('essays:get', (id: number) => getEssay(id))

  handle('essays:pickFiles', async (filters?: DialogFileFilter[]) => {
    const win = getWindow()
    const options: Electron.OpenDialogOptions = {
      title: 'Choose essays',
      properties: ['openFile', 'multiSelections'],
      filters: filters ?? [
        { name: 'Essays', extensions: SUPPORTED_EXTENSIONS.map((e) => e.replace('.', '')) },
        { name: 'All files', extensions: ['*'] }
      ]
    }
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options)
    return result.canceled ? [] : result.filePaths
  })

  handle('essays:pickFolder', async () => {
    const win = getWindow()
    const options: Electron.OpenDialogOptions = {
      title: 'Choose a folder of essays',
      properties: ['openDirectory']
    }
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options)
    return result.canceled || result.filePaths.length === 0 ? null : result.filePaths[0]
  })

  handle('essays:importFiles', (req: ImportEssayRequest) => {
    const job = importFiles(req.assignmentId, req.filePaths, req.stage)
    return { jobId: job.id }
  })

  handle('essays:importFolder', async (assignmentId: number, folder: string, stage: EssayStage) => {
    const job = await importFolder(assignmentId, folder, stage)
    return { jobId: job.id }
  })

  handle('essays:paste', (req: PasteEssayRequest) => {
    // A pasted essay still gets roster matching when the teacher didn't pick a
    // student — the name is usually sitting in the heading they copied.
    const match =
      req.studentId != null
        ? { studentId: req.studentId, detectedName: req.studentName ?? null }
        : matchStudent(rosterForAssignment(req.assignmentId), req.studentName ?? req.title ?? '', req.text)

    const essay = createEssay({
      assignmentId: req.assignmentId,
      studentId: match.studentId,
      stage: req.stage,
      source: 'paste',
      originalName: req.title ?? null,
      text: req.text,
      status: 'ready',
      detectedName: match.detectedName
    })
    emitDataChanged('essays', 'assignments')
    return essay
  })

  handle('essays:assignStudent', (essayId: number, studentId: number | null) => {
    const essay = assignStudent(essayId, studentId)
    emitDataChanged('essays')
    return essay
  })

  handle('essays:updateText', (essayId: number, text: string) => {
    const essay = updateEssayText(essayId, text)
    emitDataChanged('essays')
    return essay
  })

  handle('essays:remove', (id: number) => {
    deleteEssay(id)
    emitDataChanged('essays', 'assignments', 'grades')
  })

  handle('essays:comparison', (essayId: number) => draftFinalPair(essayId))

  // --- grading ------------------------------------------------------------

  handle('grading:run', (req: GradeRequest) => {
    const job = runGrading(req)
    return { jobId: job.id }
  })
  handle('grading:cancel', (jobId: string) => cancelJob(jobId))
  handle('grading:getGrade', (essayId: number) => getGradeByEssay(essayId))
  handle('grading:saveEdits', (edit: GradeEdit) => {
    const saved = saveGradeEdits(edit)
    emitDataChanged('grades')
    return saved
  })
  handle('grading:finalize', (gradeIds: number[]) => {
    const finalized = finalizeGrades(gradeIds)
    emitDataChanged('grades', 'essays', 'assignments')
    return finalized
  })
  handle('grading:unfinalize', (gradeId: number) => {
    const grade = unfinalizeGrade(gradeId)
    emitDataChanged('grades', 'essays')
    return grade
  })
  handle('grading:estimate', (essayIds: number[]) => estimateBatch(essayIds))

  // --- updates ------------------------------------------------------------

  initUpdater(getWindow, () => emitDataChanged('update'))

  handle('updates:status', () => getUpdateStatus())
  handle('updates:check', () => checkForUpdates())
  handle('updates:install', () => installUpdate())

  // --- binder & analytics -------------------------------------------------

  handle('binder:search', (query: BinderQuery) => searchBinder(query))
  handle('binder:criterionNames', () => distinctCriterionNames())
  handle('analytics:costs', (from?: string, to?: string) => costSummary(from, to))

  // --- exports ------------------------------------------------------------

  handle('exports:annotatedPdf', async (essayId: number, destination?: string) => {
    let target = destination
    if (!target) {
      const essay = getEssay(essayId)
      const suggested = `${essay?.studentName ?? 'essay'} - ${essay?.assignmentTitle ?? ''}.pdf`
        .replace(/[<>:"/\\|?*]/g, '')
        .trim()
      const win = getWindow()
      const result = await dialog.showSaveDialog(win!, {
        title: 'Save annotated essay',
        defaultPath: suggested,
        filters: [{ name: 'PDF', extensions: ['pdf'] }]
      })
      if (result.canceled || !result.filePath) throw new Error('Export cancelled.')
      target = result.filePath
    }
    return { path: await buildAnnotatedPdf(essayId, target) }
  })

  handle('exports:annotatedPdfBatch', async (assignmentId: number, folder?: string) => {
    let target = folder
    if (!target) {
      const win = getWindow()
      const result = await dialog.showOpenDialog(win!, {
        title: 'Choose a folder for the annotated PDFs',
        properties: ['openDirectory', 'createDirectory']
      })
      if (result.canceled || result.filePaths.length === 0) throw new Error('Export cancelled.')
      target = result.filePaths[0]
    }

    const essays = listEssaysByAssignment(assignmentId).filter(
      (e) => e.status === 'graded' || e.status === 'finalized'
    )
    if (essays.length === 0) throw new Error('No graded essays to export for this assignment.')

    const job = startJob()
    const outputFolder = target

    void runBatch(
      job,
      'export',
      essays,
      (essay) => essay.studentName ?? essay.originalName ?? `Essay ${essay.id}`,
      async (essay) => {
        const name = `${essay.studentName ?? `essay-${essay.id}`} - ${essay.assignmentTitle}.pdf`
          .replace(/[<>:"/\\|?*]/g, '')
          .trim()
        await buildAnnotatedPdf(essay.id, join(outputFolder, name))
      }
    )

    return { jobId: job.id }
  })

  handle('exports:csv', async (req: CsvExportRequest) => {
    let destination = req.destination
    if (!destination) {
      const win = getWindow()
      const result = await dialog.showSaveDialog(win!, {
        title: 'Export gradebook CSV',
        defaultPath: 'charlie-grades.csv',
        filters: [{ name: 'CSV', extensions: ['csv'] }]
      })
      if (result.canceled || !result.filePath) throw new Error('Export cancelled.')
      destination = result.filePath
    }
    return { path: await exportCsv({ ...req, destination }) }
  })

  handle('exports:yearSummaryPdf', async (classId: number, destination?: string) => {
    let target = destination
    if (!target) {
      const win = getWindow()
      const result = await dialog.showSaveDialog(win!, {
        title: 'Save year summary',
        defaultPath: 'year-summary.pdf',
        filters: [{ name: 'PDF', extensions: ['pdf'] }]
      })
      if (result.canceled || !result.filePath) throw new Error('Export cancelled.')
      target = result.filePath
    }
    return { path: await buildYearSummary(classId, target) }
  })
}
