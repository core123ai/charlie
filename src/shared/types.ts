/**
 * Charlie — shared domain types.
 * Used by main (SQLite repositories) and renderer (UI) alike, so keep this file
 * free of any Node or DOM imports.
 */

import type { ProviderId } from './llm'

export type { ProviderId }

export type Subject = 'Economics' | 'Personal Finance' | 'Government' | string

export type Tone = 'encouraging' | 'balanced' | 'rigorous'

export type EssaySource = 'pdf' | 'image' | 'docx' | 'paste' | 'drive'

export type EssayStage = 'draft' | 'final'

export type EssayStatus =
  | 'uploaded' // raw file stored, no text yet
  | 'parsing' // extraction/OCR in flight
  | 'ready' // text extracted, awaiting grading
  | 'grading' // AI call in flight
  | 'graded' // AI grade exists, not yet approved
  | 'finalized' // teacher approved
  | 'failed'

export type SubmissionState = 'submitted' | 'late' | 'missing' | 'excused'

// ---------------------------------------------------------------------------
// Classes & students
// ---------------------------------------------------------------------------

export interface ClassRecord {
  id: number
  name: string
  subject: Subject
  period: string | null
  /** Hex color driving calendar tiles and class chips. */
  color: string
  term: string | null
  tone: Tone | null // per-class override of the global tone
  archived: 0 | 1
  createdAt: string
  updatedAt: string
}

export interface Student {
  id: number
  classId: number
  firstName: string
  lastName: string
  /** School SIS / gradebook identifier, used for CSV export matching. */
  externalId: string | null
  email: string | null
  /** Extra spellings/nicknames used by roster matching, JSON string array. */
  aliases: string[]
  archived: 0 | 1
  createdAt: string
  updatedAt: string
}

// ---------------------------------------------------------------------------
// Rubrics
// ---------------------------------------------------------------------------

/** One score level within a criterion, e.g. "4 — Thesis is arguable and precise". */
export interface RubricLevel {
  score: number
  label: string
  descriptor: string
}

export interface RubricCriterion {
  id: string // stable uuid so grades survive rubric edits
  name: string // "Thesis", "Argumentation", ...
  description: string
  /** Relative weight; the UI normalizes these to percentages. */
  weight: number
  maxScore: number
  levels: RubricLevel[]
}

/**
 * A rubric is a stable identity (`rubricId`) plus an ordered set of immutable
 * versions. Grades always reference a specific version so historical scores
 * never shift when a rubric is edited.
 */
export interface Rubric {
  id: number
  name: string
  subject: Subject
  description: string | null
  currentVersionId: number | null
  archived: 0 | 1
  createdAt: string
  updatedAt: string
}

export interface RubricVersion {
  id: number
  rubricId: number
  version: number
  criteria: RubricCriterion[]
  /** Sum of criterion maxScore * weight, cached for display. */
  totalPoints: number
  notes: string | null
  createdAt: string
}

export interface RubricWithVersion extends Rubric {
  currentVersion: RubricVersion | null
  versionCount: number
}

// ---------------------------------------------------------------------------
// Prompts (reusable assignment packages)
// ---------------------------------------------------------------------------

export interface EssayPrompt {
  id: number
  title: string
  subject: Subject
  promptText: string
  /** Default rubric to pair with this prompt when reused. */
  rubricId: number | null
  /** Day offset within the school year, used when cloning into a new year. */
  suggestedMonth: number | null
  suggestedDay: number | null
  instructions: string | null
  tags: string[]
  createdAt: string
  updatedAt: string
}

// ---------------------------------------------------------------------------
// Assignments & calendar
// ---------------------------------------------------------------------------

export interface Assignment {
  id: number
  classId: number
  title: string
  promptText: string | null
  promptId: number | null
  rubricId: number | null
  rubricVersionId: number | null
  /** ISO date (YYYY-MM-DD) the essay is due — drives the calendar. */
  dueDate: string | null
  assignedDate: string | null
  /** Points the assignment is worth in the teacher's gradebook. */
  pointsPossible: number | null
  stage: EssayStage
  tone: Tone | null // per-assignment override
  notes: string | null
  archived: 0 | 1
  createdAt: string
  updatedAt: string
}

export interface AssignmentWithStats extends Assignment {
  className: string
  classColor: string
  subject: Subject
  rosterCount: number
  essayCount: number
  gradedCount: number
  finalizedCount: number
  averagePercent: number | null
}

export interface CalendarEvent {
  id: number
  assignmentId: number | null
  classId: number | null
  title: string
  date: string // YYYY-MM-DD
  kind: 'due' | 'assigned' | 'note'
  color: string | null
  createdAt: string
}

// ---------------------------------------------------------------------------
// Essays
// ---------------------------------------------------------------------------

/**
 * A single text run located on a PDF page. Captured at parse time so annotation
 * can map a quoted excerpt back to page coordinates without re-parsing.
 */
export interface TextSpan {
  page: number
  /** Character offset of this span within the full extracted text. */
  start: number
  end: number
  x: number
  y: number
  width: number
  height: number
}

export interface EssayLayout {
  pageCount: number
  pageSizes: { width: number; height: number }[]
  spans: TextSpan[]
}

export interface Essay {
  id: number
  assignmentId: number
  studentId: number | null
  stage: EssayStage
  source: EssaySource
  /** Absolute path to the stored original inside userData/essays. */
  originalPath: string | null
  originalName: string | null
  text: string
  /** Page/coordinate map for PDFs; null for OCR and pasted text. */
  layout: EssayLayout | null
  wordCount: number
  status: EssayStatus
  submissionState: SubmissionState
  submittedAt: string | null
  /** Confidence 0-1 from OCR, null when text came from a digital source. */
  ocrConfidence: number | null
  /** Name Charlie read off the document before roster matching. */
  detectedName: string | null
  error: string | null
  createdAt: string
  updatedAt: string
}

export interface EssayWithContext extends Essay {
  studentName: string | null
  assignmentTitle: string
  classId: number
  className: string
  classColor: string
}

// ---------------------------------------------------------------------------
// Grades
// ---------------------------------------------------------------------------

/**
 * One comment anchored to a span of the essay text. `quote` is what the model
 * cited; `start`/`end` are resolved against the essay text by the anchoring
 * pass, and may be -1 when the quote could not be located verbatim.
 */
export interface Annotation {
  id: string
  criterionId: string | null
  quote: string
  start: number
  end: number
  comment: string
  kind: 'praise' | 'deduction' | 'suggestion'
}

export interface CriterionScore {
  criterionId: string
  criterionName: string
  score: number
  maxScore: number
  /** AI's explanation, always citing the rubric level it matched. */
  rationale: string
  /** The rubric level descriptor the AI matched against — the "explain this grade" citation. */
  citedLevel: string
  citedLevelScore: number
  feedback: string
  /** Teacher's edit of `feedback`; null while untouched. */
  editedFeedback: string | null
  /** Teacher's edit of `score`; null while untouched. */
  editedScore: number | null
}

export interface Grade {
  id: number
  essayId: number
  rubricVersionId: number
  criterionScores: CriterionScore[]
  annotations: Annotation[]
  overallFeedback: string
  editedOverallFeedback: string | null
  /** Weighted raw points earned and possible, from effective (edited) scores. */
  pointsEarned: number
  pointsPossible: number
  percent: number
  tone: Tone
  model: string
  promptTokens: number
  completionTokens: number
  costUsd: number
  /** Set once the teacher approves; grades are read-only afterwards. */
  finalizedAt: string | null
  /** True when this grade was produced during calibration. */
  isCalibration: 0 | 1
  createdAt: string
  updatedAt: string
}

export interface GradeWithContext extends Grade {
  essay: EssayWithContext
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

export interface AppSettings {
  /** Which provider grading runs against. */
  provider: ProviderId
  /**
   * Which providers have an encrypted key on disk. Keys themselves never
   * leave main — this is the only thing the renderer sees, and it is what
   * lets the teacher switch provider without re-entering anything.
   */
  keys: Record<ProviderId, boolean>
  /** Scoped to `provider` — a model id is only meaningful alongside one. */
  model: string
  defaultTone: Tone
  teacherName: string
  schoolYear: string
  /** Warn before a batch whose estimated cost exceeds this, in USD. */
  costWarningThreshold: number
  /** Number of essays graded in calibration before the batch runs. */
  calibrationCount: number
  /** Grading-load heat thresholds: essays due within a week. */
  heatWarn: number
  heatHigh: number
  csvFormatId: string
  driveFolderPath: string | null
}

export interface CsvFormat {
  id: string
  name: string
  /** Ordered column definitions; `field` is resolved per row. */
  columns: { header: string; field: CsvField }[]
  delimiter: ',' | '\t' | ';'
  includeHeader: boolean
}

export type CsvField =
  | 'studentFirstName'
  | 'studentLastName'
  | 'studentFullName'
  | 'studentExternalId'
  | 'studentEmail'
  | 'className'
  | 'assignmentTitle'
  | 'dueDate'
  | 'pointsEarned'
  | 'pointsPossible'
  | 'percent'
  | 'letterGrade'
  | 'submissionState'
  | 'overallFeedback'
  | `criterion:${string}`

// ---------------------------------------------------------------------------
// Analytics
// ---------------------------------------------------------------------------

export interface CriterionStat {
  criterionId: string
  criterionName: string
  maxScore: number
  average: number
  /** Share of the class scoring at or below 60% of max on this criterion. */
  weakShare: number
  distribution: { score: number; count: number }[]
}

export interface AssignmentAnalytics {
  assignment: AssignmentWithStats
  gradedCount: number
  averagePercent: number | null
  medianPercent: number | null
  criterionStats: CriterionStat[]
  /** Human-readable weak spots, strongest signal first. */
  weakSpots: { criterionName: string; share: number; message: string }[]
  scoreHistogram: { bucket: string; count: number }[]
}

export interface StudentTrendPoint {
  assignmentId: number
  assignmentTitle: string
  date: string | null
  percent: number
  classAverage: number | null
  criterionPercents: Record<string, number>
}

export interface StudentGrowth {
  student: Student
  points: StudentTrendPoint[]
  averagePercent: number | null
  /** Slope of a least-squares fit over percent, per assignment. */
  trendSlope: number | null
  strongest: { criterionName: string; average: number } | null
  weakest: { criterionName: string; average: number } | null
}

export interface ClassProgress {
  classRecord: ClassRecord
  assignmentCount: number
  essaysExpected: number
  essaysReceived: number
  essaysGraded: number
  essaysFinalized: number
  averagePercent: number | null
  pendingGrading: number
  lateCount: number
  missingCount: number
}

export interface CostEntry {
  id: number
  scope: 'grade' | 'syllabus' | 'calibration'
  refId: number | null
  /** Recorded alongside the model: a model id only prices correctly under its provider. */
  provider: ProviderId
  model: string
  promptTokens: number
  completionTokens: number
  costUsd: number
  createdAt: string
}

export interface CostSummary {
  totalUsd: number
  totalPromptTokens: number
  totalCompletionTokens: number
  byDay: { date: string; costUsd: number }[]
  byModel: { model: string; costUsd: number; calls: number }[]
  /** Populated once the teacher has graded on more than one provider. */
  byProvider: { provider: ProviderId; costUsd: number; calls: number }[]
  recent: CostEntry[]
}
