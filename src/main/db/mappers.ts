/**
 * snake_case SQLite rows -> camelCase domain objects.
 *
 * Every read path funnels through here so JSON columns are parsed in exactly
 * one place and a schema rename shows up as a single compile error.
 */
import type {
  Annotation,
  Assignment,
  CalendarEvent,
  ClassRecord,
  CostEntry,
  CriterionScore,
  Essay,
  EssayLayout,
  EssayPrompt,
  Grade,
  Rubric,
  RubricCriterion,
  RubricVersion,
  Student
} from '@shared/types'
import { parseJson } from './index'

export interface ClassRow {
  id: number
  name: string
  subject: string
  period: string | null
  color: string
  term: string | null
  tone: string | null
  archived: number
  created_at: string
  updated_at: string
}

export function toClass(row: ClassRow): ClassRecord {
  return {
    id: row.id,
    name: row.name,
    subject: row.subject,
    period: row.period,
    color: row.color,
    term: row.term,
    tone: (row.tone as ClassRecord['tone']) ?? null,
    archived: row.archived ? 1 : 0,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

export interface StudentRow {
  id: number
  class_id: number
  first_name: string
  last_name: string
  external_id: string | null
  email: string | null
  aliases: string
  archived: number
  created_at: string
  updated_at: string
}

export function toStudent(row: StudentRow): Student {
  return {
    id: row.id,
    classId: row.class_id,
    firstName: row.first_name,
    lastName: row.last_name,
    externalId: row.external_id,
    email: row.email,
    aliases: parseJson<string[]>(row.aliases, []),
    archived: row.archived ? 1 : 0,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

export interface RubricRow {
  id: number
  name: string
  subject: string
  description: string | null
  current_version_id: number | null
  archived: number
  created_at: string
  updated_at: string
}

export function toRubric(row: RubricRow): Rubric {
  return {
    id: row.id,
    name: row.name,
    subject: row.subject,
    description: row.description,
    currentVersionId: row.current_version_id,
    archived: row.archived ? 1 : 0,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

export interface RubricVersionRow {
  id: number
  rubric_id: number
  version: number
  criteria: string
  total_points: number
  notes: string | null
  created_at: string
}

export function toRubricVersion(row: RubricVersionRow): RubricVersion {
  return {
    id: row.id,
    rubricId: row.rubric_id,
    version: row.version,
    criteria: parseJson<RubricCriterion[]>(row.criteria, []),
    totalPoints: row.total_points,
    notes: row.notes,
    createdAt: row.created_at
  }
}

export interface PromptRow {
  id: number
  title: string
  subject: string
  prompt_text: string
  rubric_id: number | null
  suggested_month: number | null
  suggested_day: number | null
  instructions: string | null
  tags: string
  created_at: string
  updated_at: string
}

export function toPrompt(row: PromptRow): EssayPrompt {
  return {
    id: row.id,
    title: row.title,
    subject: row.subject,
    promptText: row.prompt_text,
    rubricId: row.rubric_id,
    suggestedMonth: row.suggested_month,
    suggestedDay: row.suggested_day,
    instructions: row.instructions,
    tags: parseJson<string[]>(row.tags, []),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

export interface AssignmentRow {
  id: number
  class_id: number
  title: string
  prompt_text: string | null
  prompt_id: number | null
  rubric_id: number | null
  rubric_version_id: number | null
  due_date: string | null
  assigned_date: string | null
  points_possible: number | null
  stage: string
  tone: string | null
  notes: string | null
  archived: number
  created_at: string
  updated_at: string
}

export function toAssignment(row: AssignmentRow): Assignment {
  return {
    id: row.id,
    classId: row.class_id,
    title: row.title,
    promptText: row.prompt_text,
    promptId: row.prompt_id,
    rubricId: row.rubric_id,
    rubricVersionId: row.rubric_version_id,
    dueDate: row.due_date,
    assignedDate: row.assigned_date,
    pointsPossible: row.points_possible,
    stage: (row.stage as Assignment['stage']) ?? 'final',
    tone: (row.tone as Assignment['tone']) ?? null,
    notes: row.notes,
    archived: row.archived ? 1 : 0,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

export interface CalendarEventRow {
  id: number
  assignment_id: number | null
  class_id: number | null
  title: string
  date: string
  kind: string
  color: string | null
  created_at: string
}

export function toCalendarEvent(row: CalendarEventRow): CalendarEvent {
  return {
    id: row.id,
    assignmentId: row.assignment_id,
    classId: row.class_id,
    title: row.title,
    date: row.date,
    kind: (row.kind as CalendarEvent['kind']) ?? 'due',
    color: row.color,
    createdAt: row.created_at
  }
}

export interface EssayRow {
  id: number
  assignment_id: number
  student_id: number | null
  stage: string
  source: string
  original_path: string | null
  original_name: string | null
  text: string
  layout: string | null
  word_count: number
  status: string
  submission_state: string
  submitted_at: string | null
  ocr_confidence: number | null
  detected_name: string | null
  error: string | null
  created_at: string
  updated_at: string
}

export function toEssay(row: EssayRow): Essay {
  return {
    id: row.id,
    assignmentId: row.assignment_id,
    studentId: row.student_id,
    stage: (row.stage as Essay['stage']) ?? 'final',
    source: (row.source as Essay['source']) ?? 'pdf',
    originalPath: row.original_path,
    originalName: row.original_name,
    text: row.text,
    layout: row.layout ? parseJson<EssayLayout | null>(row.layout, null) : null,
    wordCount: row.word_count,
    status: (row.status as Essay['status']) ?? 'uploaded',
    submissionState: (row.submission_state as Essay['submissionState']) ?? 'submitted',
    submittedAt: row.submitted_at,
    ocrConfidence: row.ocr_confidence,
    detectedName: row.detected_name,
    error: row.error,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

export interface GradeRow {
  id: number
  essay_id: number
  rubric_version_id: number
  criterion_scores: string
  annotations: string
  overall_feedback: string
  edited_overall_feedback: string | null
  points_earned: number
  points_possible: number
  percent: number
  tone: string
  model: string
  prompt_tokens: number
  completion_tokens: number
  cost_usd: number
  finalized_at: string | null
  is_calibration: number
  created_at: string
  updated_at: string
}

export function toGrade(row: GradeRow): Grade {
  return {
    id: row.id,
    essayId: row.essay_id,
    rubricVersionId: row.rubric_version_id,
    criterionScores: parseJson<CriterionScore[]>(row.criterion_scores, []),
    annotations: parseJson<Annotation[]>(row.annotations, []),
    overallFeedback: row.overall_feedback,
    editedOverallFeedback: row.edited_overall_feedback,
    pointsEarned: row.points_earned,
    pointsPossible: row.points_possible,
    percent: row.percent,
    tone: (row.tone as Grade['tone']) ?? 'balanced',
    model: row.model,
    promptTokens: row.prompt_tokens,
    completionTokens: row.completion_tokens,
    costUsd: row.cost_usd,
    finalizedAt: row.finalized_at,
    isCalibration: row.is_calibration ? 1 : 0,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

export interface CostRow {
  id: number
  scope: string
  ref_id: number | null
  provider: string
  model: string
  prompt_tokens: number
  completion_tokens: number
  cost_usd: number
  created_at: string
}

export function toCostEntry(row: CostRow): CostEntry {
  return {
    id: row.id,
    scope: (row.scope as CostEntry['scope']) ?? 'grade',
    refId: row.ref_id,
    // Rows written before Charlie was multi-provider carry the column default.
    provider: (row.provider as CostEntry['provider']) ?? 'openai',
    model: row.model,
    promptTokens: row.prompt_tokens,
    completionTokens: row.completion_tokens,
    costUsd: row.cost_usd,
    createdAt: row.created_at
  }
}

/**
 * The teacher's edits win over the AI's numbers everywhere a score is shown.
 * Centralised so no screen can accidentally display the raw AI value.
 */
export function effectiveScore(cs: CriterionScore): number {
  return cs.editedScore ?? cs.score
}

export function effectiveFeedback(cs: CriterionScore): string {
  return cs.editedFeedback ?? cs.feedback
}

export function effectiveOverall(grade: Grade): string {
  return grade.editedOverallFeedback ?? grade.overallFeedback
}
