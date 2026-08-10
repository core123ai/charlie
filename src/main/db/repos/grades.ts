import type { Annotation, CostEntry, CostSummary, CriterionScore, Grade, Tone } from '@shared/types'
import type { ProviderId } from '@shared/llm'
import type { GradeEdit } from '@shared/ipc'
import { getDb, now } from '../index'
import { effectiveScore, toCostEntry, toGrade, type CostRow, type GradeRow } from '../mappers'
import { getRubricVersion } from './rubrics'

const G =
  'id, essay_id, rubric_version_id, criterion_scores, annotations, overall_feedback, edited_overall_feedback, points_earned, points_possible, percent, tone, model, prompt_tokens, completion_tokens, cost_usd, finalized_at, is_calibration, created_at, updated_at'

/**
 * Recomputes the weighted total from whatever scores are currently in effect
 * (teacher edits override AI scores). Called on every write so `percent` in the
 * database is never stale relative to `criterion_scores`.
 */
export function recomputeTotals(
  criterionScores: CriterionScore[],
  rubricVersionId: number
): { pointsEarned: number; pointsPossible: number; percent: number } {
  const version = getRubricVersion(rubricVersionId)
  const weightById = new Map((version?.criteria ?? []).map((c) => [c.id, c.weight]))

  let earned = 0
  let possible = 0
  for (const cs of criterionScores) {
    const weight = weightById.get(cs.criterionId) ?? 1
    earned += effectiveScore(cs) * weight
    possible += cs.maxScore * weight
  }

  return {
    pointsEarned: earned,
    pointsPossible: possible,
    percent: possible > 0 ? (earned / possible) * 100 : 0
  }
}

export function getGradeByEssay(essayId: number): Grade | null {
  const row = getDb().prepare<[number], GradeRow>(`SELECT ${G} FROM grades WHERE essay_id = ?`).get(essayId)
  return row ? toGrade(row) : null
}

export function getGrade(id: number): Grade | null {
  const row = getDb().prepare<[number], GradeRow>(`SELECT ${G} FROM grades WHERE id = ?`).get(id)
  return row ? toGrade(row) : null
}

export interface NewGrade {
  essayId: number
  rubricVersionId: number
  criterionScores: CriterionScore[]
  annotations: Annotation[]
  overallFeedback: string
  tone: Tone
  model: string
  promptTokens: number
  completionTokens: number
  costUsd: number
  isCalibration: boolean
}

/**
 * Writes (or replaces) the grade for an essay. Re-grading an essay overwrites
 * the previous attempt but preserves nothing of it — the teacher explicitly
 * asked for a fresh pass.
 */
export function upsertGrade(input: NewGrade): Grade {
  const db = getDb()
  const ts = now()
  const totals = recomputeTotals(input.criterionScores, input.rubricVersionId)

  const write = db.transaction(() => {
    db.prepare('DELETE FROM grades WHERE essay_id = ?').run(input.essayId)
    db.prepare(
      `INSERT INTO grades (essay_id, rubric_version_id, criterion_scores, annotations, overall_feedback,
         edited_overall_feedback, points_earned, points_possible, percent, tone, model, prompt_tokens,
         completion_tokens, cost_usd, finalized_at, is_calibration, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)`
    ).run(
      input.essayId,
      input.rubricVersionId,
      JSON.stringify(input.criterionScores),
      JSON.stringify(input.annotations),
      input.overallFeedback,
      totals.pointsEarned,
      totals.pointsPossible,
      totals.percent,
      input.tone,
      input.model,
      input.promptTokens,
      input.completionTokens,
      input.costUsd,
      input.isCalibration ? 1 : 0,
      ts,
      ts
    )
    db.prepare("UPDATE essays SET status = 'graded', updated_at = ? WHERE id = ?").run(ts, input.essayId)
  })
  write()

  return getGradeByEssay(input.essayId)!
}

/**
 * Applies the teacher's edits. Edits are stored alongside the AI's original
 * values rather than replacing them, so "what did the AI actually say" stays
 * answerable and the analytics can measure how much correction was needed.
 */
export function saveGradeEdits(edit: GradeEdit): Grade {
  const db = getDb()
  const grade = getGrade(edit.gradeId)
  if (!grade) throw new Error(`Grade ${edit.gradeId} not found`)
  if (grade.finalizedAt) {
    throw new Error('This grade is finalized. Reopen it before making changes.')
  }

  const byId = new Map(grade.criterionScores.map((cs) => [cs.criterionId, { ...cs }]))
  for (const patch of edit.criterionScores ?? []) {
    const target = byId.get(patch.criterionId)
    if (!target) continue
    if (patch.editedScore !== undefined) target.editedScore = patch.editedScore
    if (patch.editedFeedback !== undefined) target.editedFeedback = patch.editedFeedback
  }

  const criterionScores = grade.criterionScores.map((cs) => byId.get(cs.criterionId) ?? cs)
  const totals = recomputeTotals(criterionScores, grade.rubricVersionId)

  db.prepare(
    `UPDATE grades SET criterion_scores = ?, annotations = ?, edited_overall_feedback = ?,
       points_earned = ?, points_possible = ?, percent = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    JSON.stringify(criterionScores),
    JSON.stringify(edit.annotations ?? grade.annotations),
    edit.editedOverallFeedback !== undefined ? edit.editedOverallFeedback : grade.editedOverallFeedback,
    totals.pointsEarned,
    totals.pointsPossible,
    totals.percent,
    now(),
    edit.gradeId
  )

  return getGrade(edit.gradeId)!
}

export function finalizeGrades(gradeIds: number[]): Grade[] {
  const db = getDb()
  const ts = now()

  const run = db.transaction(() => {
    const markGrade = db.prepare('UPDATE grades SET finalized_at = ?, updated_at = ? WHERE id = ?')
    const markEssay = db.prepare(
      "UPDATE essays SET status = 'finalized', updated_at = ? WHERE id = (SELECT essay_id FROM grades WHERE id = ?)"
    )
    for (const id of gradeIds) {
      markGrade.run(ts, ts, id)
      markEssay.run(ts, id)
    }
  })
  run()

  return gradeIds.map((id) => getGrade(id)).filter((g): g is Grade => g !== null)
}

export function unfinalizeGrade(gradeId: number): Grade {
  const db = getDb()
  const ts = now()
  const run = db.transaction(() => {
    db.prepare('UPDATE grades SET finalized_at = NULL, updated_at = ? WHERE id = ?').run(ts, gradeId)
    db.prepare(
      "UPDATE essays SET status = 'graded', updated_at = ? WHERE id = (SELECT essay_id FROM grades WHERE id = ?)"
    ).run(ts, gradeId)
  })
  run()

  const grade = getGrade(gradeId)
  if (!grade) throw new Error(`Grade ${gradeId} not found`)
  return grade
}

// ---------------------------------------------------------------------------
// Cost tracking
// ---------------------------------------------------------------------------

export function recordCost(entry: Omit<CostEntry, 'id' | 'createdAt'>): void {
  getDb()
    .prepare(
      `INSERT INTO cost_entries (scope, ref_id, provider, model, prompt_tokens, completion_tokens, cost_usd, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      entry.scope,
      entry.refId ?? null,
      entry.provider,
      entry.model,
      entry.promptTokens,
      entry.completionTokens,
      entry.costUsd,
      now()
    )
}

export function costSummary(from?: string, to?: string): CostSummary {
  const db = getDb()
  const clauses: string[] = []
  const params: unknown[] = []
  if (from) {
    clauses.push('created_at >= ?')
    params.push(from)
  }
  if (to) {
    clauses.push('created_at <= ?')
    params.push(to)
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''

  const totals = db
    .prepare<unknown[], { total: number | null; pt: number | null; ct: number | null }>(
      `SELECT SUM(cost_usd) AS total, SUM(prompt_tokens) AS pt, SUM(completion_tokens) AS ct
       FROM cost_entries ${where}`
    )
    .get(...params)!

  const byDay = db
    .prepare<unknown[], { date: string; costUsd: number }>(
      `SELECT substr(created_at, 1, 10) AS date, SUM(cost_usd) AS costUsd
       FROM cost_entries ${where} GROUP BY date ORDER BY date`
    )
    .all(...params)

  const byModel = db
    .prepare<unknown[], { model: string; costUsd: number; calls: number }>(
      `SELECT model, SUM(cost_usd) AS costUsd, COUNT(*) AS calls
       FROM cost_entries ${where} GROUP BY model ORDER BY costUsd DESC`
    )
    .all(...params)

  // Grouped by provider as well as model: the same spend reads very
  // differently once a teacher has tried more than one vendor.
  const byProvider = db
    .prepare<unknown[], { provider: ProviderId; costUsd: number; calls: number }>(
      `SELECT provider, SUM(cost_usd) AS costUsd, COUNT(*) AS calls
       FROM cost_entries ${where} GROUP BY provider ORDER BY costUsd DESC`
    )
    .all(...params)

  const recent = db
    .prepare<unknown[], CostRow>(
      `SELECT id, scope, ref_id, provider, model, prompt_tokens, completion_tokens, cost_usd, created_at
       FROM cost_entries ${where} ORDER BY created_at DESC LIMIT 50`
    )
    .all(...params)
    .map(toCostEntry)

  return {
    totalUsd: totals.total ?? 0,
    totalPromptTokens: totals.pt ?? 0,
    totalCompletionTokens: totals.ct ?? 0,
    byDay,
    byModel,
    byProvider,
    recent
  }
}
