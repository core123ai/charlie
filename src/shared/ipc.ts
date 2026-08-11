/**
 * The single source of truth for the main <-> renderer surface.
 *
 * `CharlieApi` is implemented by handlers in `src/main/ipc` and exposed on
 * `window.charlie` by the preload bridge. Both sides import this type, so a
 * signature change is a compile error on whichever side lags behind.
 */

import type { ProviderId } from './llm'
import type {
  AppSettings,
  Assignment,
  AssignmentAnalytics,
  AssignmentWithStats,
  CalendarEvent,
  ClassProgress,
  ClassRecord,
  CostSummary,
  CsvFormat,
  Essay,
  EssayPrompt,
  EssayStage,
  EssayWithContext,
  Grade,
  GradeWithContext,
  Rubric,
  RubricVersion,
  RubricWithVersion,
  Student,
  StudentGrowth,
  SubmissionState,
  Subject,
  Tone
} from './types'

// ---------------------------------------------------------------------------
// Request payloads
// ---------------------------------------------------------------------------

export interface ClassInput {
  name: string
  subject: Subject
  period?: string | null
  color?: string
  term?: string | null
  tone?: Tone | null
}

export interface StudentInput {
  classId: number
  firstName: string
  lastName: string
  externalId?: string | null
  email?: string | null
  aliases?: string[]
}

export interface RubricInput {
  name: string
  subject: Subject
  description?: string | null
  criteria: RubricVersion['criteria']
  notes?: string | null
}

export interface AssignmentInput {
  classId: number
  title: string
  promptText?: string | null
  promptId?: number | null
  rubricId?: number | null
  dueDate?: string | null
  assignedDate?: string | null
  pointsPossible?: number | null
  stage?: EssayStage
  tone?: Tone | null
  notes?: string | null
}

export interface ImportEssayRequest {
  assignmentId: number
  /** Absolute paths chosen through the file dialog. */
  filePaths: string[]
  stage: EssayStage
}

export interface PasteEssayRequest {
  assignmentId: number
  stage: EssayStage
  studentId: number | null
  studentName?: string | null
  text: string
  title?: string | null
}

export interface GradeRequest {
  essayIds: number[]
  /** Overrides the assignment/class/global tone chain when set. */
  tone?: Tone
  /** Marks the resulting grades as calibration samples. */
  calibration?: boolean
  /** Free-text steering the teacher wrote during calibration review. */
  calibrationNotes?: string | null
}

export interface GradeEdit {
  gradeId: number
  criterionScores?: { criterionId: string; editedScore?: number | null; editedFeedback?: string | null }[]
  editedOverallFeedback?: string | null
  annotations?: Grade['annotations']
}

export interface BinderQuery {
  search?: string
  classIds?: number[]
  assignmentIds?: number[]
  studentIds?: number[]
  subject?: Subject
  stage?: EssayStage
  /** e.g. { criterionName: 'Argumentation', op: 'lte', value: 3 } */
  criterionFilter?: { criterionName: string; op: 'lte' | 'gte' | 'eq'; value: number }
  percentMin?: number
  percentMax?: number
  dateFrom?: string
  dateTo?: string
  submissionState?: SubmissionState
  limit?: number
  offset?: number
}

export interface BinderResult {
  rows: GradeWithContext[]
  total: number
}

export interface SyllabusParseRequest {
  classId: number
  text: string
  /** Anchors relative dates like "Week 3" when the syllabus lacks real dates. */
  schoolYearStart: string
}

export interface ParsedSyllabusItem {
  title: string
  dueDate: string | null
  description: string | null
  confidence: number
}

export interface CsvExportRequest {
  assignmentIds: number[]
  formatId: string
  /** Prompted save path; when omitted a dialog is shown. */
  destination?: string
}

export interface ProgressEvent {
  /** Correlates with the batch that started the work. */
  jobId: string
  kind: 'parse' | 'ocr' | 'grade' | 'export' | 'syllabus'
  current: number
  total: number
  label: string
  /** Present on the terminal event. */
  done?: boolean
  error?: string
}

/** What the UI knows about updates. Every failure lands here, not in a dialog. */
export interface UpdateStatus {
  state: 'idle' | 'checking' | 'downloading' | 'ready' | 'unsupported'
  currentVersion: string
  /** Set once a newer version has been seen. */
  availableVersion: string | null
  downloadPercent: number | null
  /** Last failure, for the Settings screen only — never surfaced unprompted. */
  message: string | null
}

export interface DialogFileFilter {
  name: string
  extensions: string[]
}

// ---------------------------------------------------------------------------
// The API surface
// ---------------------------------------------------------------------------

export interface CharlieApi {
  app: {
    version(): Promise<string>
    openPath(path: string): Promise<void>
    showItemInFolder(path: string): Promise<void>
  }

  settings: {
    get(): Promise<AppSettings>
    update(patch: Partial<Omit<AppSettings, 'hasApiKey'>>): Promise<AppSettings>
    /** Stored per provider, so several keys can be saved and switched between. */
    setApiKey(provider: ProviderId, key: string): Promise<AppSettings>
    clearApiKey(provider: ProviderId): Promise<AppSettings>
    /** Round-trips a minimal completion to prove the active provider's key works. */
    testApiKey(): Promise<{ ok: boolean; message: string }>
    listCsvFormats(): Promise<CsvFormat[]>
    saveCsvFormat(format: CsvFormat): Promise<CsvFormat[]>
    deleteCsvFormat(id: string): Promise<CsvFormat[]>
  }

  classes: {
    list(includeArchived?: boolean): Promise<ClassRecord[]>
    create(input: ClassInput): Promise<ClassRecord>
    update(id: number, patch: Partial<ClassInput>): Promise<ClassRecord>
    archive(id: number, archived: boolean): Promise<void>
    remove(id: number): Promise<void>
    progress(): Promise<ClassProgress[]>
  }

  students: {
    listByClass(classId: number): Promise<Student[]>
    create(input: StudentInput): Promise<Student>
    update(id: number, patch: Partial<StudentInput>): Promise<Student>
    remove(id: number): Promise<void>
    /** Bulk roster paste: one student per line, "Last, First" or "First Last". */
    importRoster(classId: number, text: string): Promise<Student[]>
    growth(studentId: number): Promise<StudentGrowth>
  }

  rubrics: {
    list(subject?: Subject, includeArchived?: boolean): Promise<RubricWithVersion[]>
    get(id: number): Promise<RubricWithVersion | null>
    create(input: RubricInput): Promise<RubricWithVersion>
    /** Saving criteria changes always mints a new immutable version. */
    saveVersion(rubricId: number, criteria: RubricVersion['criteria'], notes?: string | null): Promise<RubricWithVersion>
    updateMeta(rubricId: number, patch: { name?: string; subject?: Subject; description?: string | null }): Promise<RubricWithVersion>
    listVersions(rubricId: number): Promise<RubricVersion[]>
    getVersion(versionId: number): Promise<RubricVersion | null>
    /** Points `currentVersionId` back at an older version. */
    restoreVersion(rubricId: number, versionId: number): Promise<RubricWithVersion>
    duplicate(rubricId: number, name: string): Promise<RubricWithVersion>
    archive(rubricId: number, archived: boolean): Promise<void>
    remove(rubricId: number): Promise<void>
  }

  prompts: {
    list(subject?: Subject): Promise<EssayPrompt[]>
    create(input: Omit<EssayPrompt, 'id' | 'createdAt' | 'updatedAt'>): Promise<EssayPrompt>
    update(id: number, patch: Partial<EssayPrompt>): Promise<EssayPrompt>
    remove(id: number): Promise<void>
    /** Saves an existing assignment (prompt + rubric + date) as a reusable package. */
    saveFromAssignment(assignmentId: number, title: string): Promise<EssayPrompt>
    /** One-click reuse: creates an assignment from the package in a target class/date. */
    instantiate(promptId: number, classId: number, dueDate: string): Promise<Assignment>
  }

  assignments: {
    list(classId?: number): Promise<AssignmentWithStats[]>
    get(id: number): Promise<AssignmentWithStats | null>
    create(input: AssignmentInput): Promise<AssignmentWithStats>
    update(id: number, patch: Partial<AssignmentInput>): Promise<AssignmentWithStats>
    remove(id: number): Promise<void>
    /** Roster members with no essay for this assignment. */
    missing(assignmentId: number): Promise<Student[]>
    setSubmissionState(essayId: number, state: SubmissionState): Promise<Essay>
    analytics(assignmentId: number): Promise<AssignmentAnalytics>
  }

  calendar: {
    range(from: string, to: string): Promise<CalendarEvent[]>
    /** Drag-and-drop reschedule; moves the assignment's due date too. */
    move(eventId: number, date: string): Promise<CalendarEvent>
    create(event: Omit<CalendarEvent, 'id' | 'createdAt'>): Promise<CalendarEvent>
    remove(eventId: number): Promise<void>
    /** Essays-due-per-day counts feeding the grading-load heat indicator. */
    load(from: string, to: string): Promise<{ date: string; essays: number; assignments: number }[]>
    /** Assignments whose due date has passed with essays still ungraded. */
    reminders(): Promise<{ assignment: AssignmentWithStats; pending: number; daysOverdue: number }[]>
    parseSyllabus(req: SyllabusParseRequest): Promise<ParsedSyllabusItem[]>
    commitSyllabus(classId: number, items: ParsedSyllabusItem[], rubricId: number | null): Promise<AssignmentWithStats[]>
  }

  essays: {
    listByAssignment(assignmentId: number): Promise<EssayWithContext[]>
    get(id: number): Promise<EssayWithContext | null>
    /** Opens a file dialog and returns the chosen paths. */
    pickFiles(filters?: DialogFileFilter[]): Promise<string[]>
    pickFolder(): Promise<string | null>
    /** Parses/OCRs each file, matches to roster, and stores the essays. */
    importFiles(req: ImportEssayRequest): Promise<{ jobId: string }>
    importFolder(assignmentId: number, folder: string, stage: EssayStage): Promise<{ jobId: string }>
    paste(req: PasteEssayRequest): Promise<EssayWithContext>
    assignStudent(essayId: number, studentId: number | null): Promise<EssayWithContext>
    updateText(essayId: number, text: string): Promise<EssayWithContext>
    remove(id: number): Promise<void>
    /** Draft/final pair for the same student+assignment lineage. */
    comparison(essayId: number): Promise<{ draft: EssayWithContext | null; final: EssayWithContext | null }>
  }

  grading: {
    /** Kicks off grading; progress arrives via onProgress, results via getGrade. */
    run(req: GradeRequest): Promise<{ jobId: string }>
    cancel(jobId: string): Promise<void>
    getGrade(essayId: number): Promise<Grade | null>
    saveEdits(edit: GradeEdit): Promise<Grade>
    finalize(gradeIds: number[]): Promise<Grade[]>
    unfinalize(gradeId: number): Promise<Grade>
    /** Cost estimate for a batch before it runs. */
    estimate(essayIds: number[]): Promise<{ essays: number; estimatedTokens: number; estimatedUsd: number }>
  }

  updates: {
    status(): Promise<UpdateStatus>
    /** Manual check. Resolves to the status afterwards; never rejects. */
    check(): Promise<UpdateStatus>
    /** Quits and installs a downloaded update. False when nothing is ready. */
    install(): Promise<boolean>
  }

  binder: {
    search(query: BinderQuery): Promise<BinderResult>
    /** Distinct criterion names across all rubric versions, for filter dropdowns. */
    criterionNames(): Promise<string[]>
  }

  analytics: {
    costs(from?: string, to?: string): Promise<CostSummary>
  }

  exports: {
    annotatedPdf(essayId: number, destination?: string): Promise<{ path: string }>
    annotatedPdfBatch(assignmentId: number, folder?: string): Promise<{ jobId: string }>
    csv(req: CsvExportRequest): Promise<{ path: string }>
    yearSummaryPdf(classId: number, destination?: string): Promise<{ path: string }>
  }

  /** Long-running work streams progress here. Returns an unsubscribe function. */
  onProgress(handler: (event: ProgressEvent) => void): () => void
  /** Fires when main mutates data the renderer may be showing. */
  onDataChanged(handler: (topic: DataTopic) => void): () => void
}

export type DataTopic =
  | 'classes'
  | 'students'
  | 'rubrics'
  | 'prompts'
  | 'assignments'
  | 'calendar'
  | 'essays'
  | 'grades'
  | 'settings'
  | 'costs'
  | 'update'

/**
 * Channel names. Handlers are registered from a flat map so main and preload
 * cannot drift: preload walks `IPC_CHANNELS` to build `window.charlie`.
 */
export const IPC_CHANNELS = [
  'app:version',
  'app:openPath',
  'app:showItemInFolder',

  'settings:get',
  'settings:update',
  'settings:setApiKey',
  'settings:clearApiKey',
  'settings:testApiKey',
  'settings:listCsvFormats',
  'settings:saveCsvFormat',
  'settings:deleteCsvFormat',

  'classes:list',
  'classes:create',
  'classes:update',
  'classes:archive',
  'classes:remove',
  'classes:progress',

  'students:listByClass',
  'students:create',
  'students:update',
  'students:remove',
  'students:importRoster',
  'students:growth',

  'rubrics:list',
  'rubrics:get',
  'rubrics:create',
  'rubrics:saveVersion',
  'rubrics:updateMeta',
  'rubrics:listVersions',
  'rubrics:getVersion',
  'rubrics:restoreVersion',
  'rubrics:duplicate',
  'rubrics:archive',
  'rubrics:remove',

  'prompts:list',
  'prompts:create',
  'prompts:update',
  'prompts:remove',
  'prompts:saveFromAssignment',
  'prompts:instantiate',

  'assignments:list',
  'assignments:get',
  'assignments:create',
  'assignments:update',
  'assignments:remove',
  'assignments:missing',
  'assignments:setSubmissionState',
  'assignments:analytics',

  'calendar:range',
  'calendar:move',
  'calendar:create',
  'calendar:remove',
  'calendar:load',
  'calendar:reminders',
  'calendar:parseSyllabus',
  'calendar:commitSyllabus',

  'essays:listByAssignment',
  'essays:get',
  'essays:pickFiles',
  'essays:pickFolder',
  'essays:importFiles',
  'essays:importFolder',
  'essays:paste',
  'essays:assignStudent',
  'essays:updateText',
  'essays:remove',
  'essays:comparison',

  'grading:run',
  'grading:cancel',
  'grading:getGrade',
  'grading:saveEdits',
  'grading:finalize',
  'grading:unfinalize',
  'grading:estimate',

  'updates:status',
  'updates:check',
  'updates:install',

  'binder:search',
  'binder:criterionNames',

  'analytics:costs',

  'exports:annotatedPdf',
  'exports:annotatedPdfBatch',
  'exports:csv',
  'exports:yearSummaryPdf'
] as const

export type IpcChannel = (typeof IPC_CHANNELS)[number]

export const EVENT_PROGRESS = 'charlie:progress'
export const EVENT_DATA_CHANGED = 'charlie:data-changed'
