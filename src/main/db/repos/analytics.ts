import type {
  AssignmentAnalytics,
  CriterionStat,
  GradeWithContext,
  StudentGrowth,
  StudentTrendPoint
} from '@shared/types'
import type { BinderQuery, BinderResult } from '@shared/ipc'
import { getDb } from '../index'
import { effectiveScore, toGrade, type GradeRow } from '../mappers'
import { toEssayWithContext } from './essays'
import { getAssignment } from './assignments'
import { getStudent } from './classes'
import { getRubricVersion } from './rubrics'

// ---------------------------------------------------------------------------
// Binder search
// ---------------------------------------------------------------------------

interface BinderRow extends GradeRow {
  e_id: number
  e_assignment_id: number
  e_student_id: number | null
  e_stage: string
  e_source: string
  e_original_path: string | null
  e_original_name: string | null
  e_text: string
  e_layout: string | null
  e_word_count: number
  e_status: string
  e_submission_state: string
  e_submitted_at: string | null
  e_ocr_confidence: number | null
  e_detected_name: string | null
  e_error: string | null
  e_created_at: string
  e_updated_at: string
  student_first: string | null
  student_last: string | null
  assignment_title: string
  class_id: number
  class_name: string
  class_color: string
}

function toGradeWithContext(row: BinderRow): GradeWithContext {
  return {
    ...toGrade(row),
    essay: toEssayWithContext({
      id: row.e_id,
      assignment_id: row.e_assignment_id,
      student_id: row.e_student_id,
      stage: row.e_stage,
      source: row.e_source,
      original_path: row.e_original_path,
      original_name: row.e_original_name,
      text: row.e_text,
      layout: row.e_layout,
      word_count: row.e_word_count,
      status: row.e_status,
      submission_state: row.e_submission_state,
      submitted_at: row.e_submitted_at,
      ocr_confidence: row.e_ocr_confidence,
      detected_name: row.e_detected_name,
      error: row.e_error,
      created_at: row.e_created_at,
      updated_at: row.e_updated_at,
      student_first: row.student_first,
      student_last: row.student_last,
      assignment_title: row.assignment_title,
      class_id: row.class_id,
      class_name: row.class_name,
      class_color: row.class_color
    })
  }
}

const BINDER_SELECT = `
  SELECT
    g.id, g.essay_id, g.rubric_version_id, g.criterion_scores, g.annotations, g.overall_feedback,
    g.edited_overall_feedback, g.points_earned, g.points_possible, g.percent, g.tone, g.model,
    g.prompt_tokens, g.completion_tokens, g.cost_usd, g.finalized_at, g.is_calibration,
    g.created_at, g.updated_at,
    e.id AS e_id, e.assignment_id AS e_assignment_id, e.student_id AS e_student_id, e.stage AS e_stage,
    e.source AS e_source, e.original_path AS e_original_path, e.original_name AS e_original_name,
    e.text AS e_text, e.layout AS e_layout, e.word_count AS e_word_count, e.status AS e_status,
    e.submission_state AS e_submission_state, e.submitted_at AS e_submitted_at,
    e.ocr_confidence AS e_ocr_confidence, e.detected_name AS e_detected_name, e.error AS e_error,
    e.created_at AS e_created_at, e.updated_at AS e_updated_at,
    s.first_name AS student_first, s.last_name AS student_last,
    a.title AS assignment_title, a.class_id AS class_id,
    c.name AS class_name, c.color AS class_color
  FROM grades g
  JOIN essays e      ON e.id = g.essay_id
  JOIN assignments a ON a.id = e.assignment_id
  JOIN classes c     ON c.id = a.class_id
  LEFT JOIN students s ON s.id = e.student_id
`

/**
 * The binder's query engine. SQL narrows on everything it can index; the
 * criterion filter ("below 3 on Argumentation") is applied in JS because
 * per-criterion scores live inside a JSON column.
 */
export function searchBinder(query: BinderQuery): BinderResult {
  const db = getDb()
  const clauses: string[] = []
  const params: unknown[] = []

  if (query.classIds?.length) {
    clauses.push(`a.class_id IN (${query.classIds.map(() => '?').join(',')})`)
    params.push(...query.classIds)
  }
  if (query.assignmentIds?.length) {
    clauses.push(`e.assignment_id IN (${query.assignmentIds.map(() => '?').join(',')})`)
    params.push(...query.assignmentIds)
  }
  if (query.studentIds?.length) {
    clauses.push(`e.student_id IN (${query.studentIds.map(() => '?').join(',')})`)
    params.push(...query.studentIds)
  }
  if (query.subject) {
    clauses.push('c.subject = ?')
    params.push(query.subject)
  }
  if (query.stage) {
    clauses.push('e.stage = ?')
    params.push(query.stage)
  }
  if (query.submissionState) {
    clauses.push('e.submission_state = ?')
    params.push(query.submissionState)
  }
  if (query.percentMin != null) {
    clauses.push('g.percent >= ?')
    params.push(query.percentMin)
  }
  if (query.percentMax != null) {
    clauses.push('g.percent <= ?')
    params.push(query.percentMax)
  }
  if (query.dateFrom) {
    clauses.push('g.created_at >= ?')
    params.push(query.dateFrom)
  }
  if (query.dateTo) {
    clauses.push('g.created_at <= ?')
    params.push(query.dateTo)
  }

  const search = query.search?.trim()
  if (search) {
    // FTS for essay prose, plus LIKE over the short metadata fields FTS
    // doesn't index (student name, assignment title, teacher's feedback).
    clauses.push(`(
      e.id IN (SELECT rowid FROM essays_fts WHERE essays_fts MATCH ?)
      OR s.first_name LIKE ?
      OR s.last_name LIKE ?
      OR a.title LIKE ?
      OR g.overall_feedback LIKE ?
      OR COALESCE(g.edited_overall_feedback, '') LIKE ?
    )`)
    const like = `%${search}%`
    params.push(toFtsQuery(search), like, like, like, like, like)
  }

  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''
  const needsJsFilter = Boolean(query.criterionFilter)
  const limit = query.limit ?? 100
  const offset = query.offset ?? 0

  // With a criterion filter we must inspect every candidate row, so paging is
  // applied after filtering rather than in SQL.
  const sql = `${BINDER_SELECT} ${where} ORDER BY g.created_at DESC ${
    needsJsFilter ? '' : 'LIMIT ? OFFSET ?'
  }`
  const rows = needsJsFilter
    ? db.prepare<unknown[], BinderRow>(sql).all(...params)
    : db.prepare<unknown[], BinderRow>(sql).all(...params, limit, offset)

  let results = rows.map(toGradeWithContext)

  const cf = query.criterionFilter
  if (cf) {
    const target = cf.criterionName.toLowerCase()
    results = results.filter((row) =>
      row.criterionScores.some((cs) => {
        if (cs.criterionName.toLowerCase() !== target) return false
        const score = effectiveScore(cs)
        if (cf.op === 'lte') return score <= cf.value
        if (cf.op === 'gte') return score >= cf.value
        return score === cf.value
      })
    )
  }

  const total = needsJsFilter
    ? results.length
    : db
        .prepare<unknown[], { count: number }>(
          `SELECT COUNT(*) AS count FROM grades g
           JOIN essays e ON e.id = g.essay_id
           JOIN assignments a ON a.id = e.assignment_id
           JOIN classes c ON c.id = a.class_id
           LEFT JOIN students s ON s.id = e.student_id ${where}`
        )
        .get(...params)!.count

  return {
    rows: needsJsFilter ? results.slice(offset, offset + limit) : results,
    total
  }
}

/**
 * Turns a teacher's plain search box input into a safe FTS5 query. Bare words
 * become a prefix-matched AND; punctuation that FTS treats as syntax is
 * stripped so a stray quote can't produce a parse error.
 */
function toFtsQuery(input: string): string {
  const tokens = input
    .replace(/["*(){}\[\]:^~-]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
  if (tokens.length === 0) return '""'
  return tokens.map((t) => `"${t}"*`).join(' AND ')
}

export function distinctCriterionNames(): string[] {
  const db = getDb()
  const rows = db.prepare<[], { criteria: string }>('SELECT criteria FROM rubric_versions').all()
  const names = new Set<string>()
  for (const row of rows) {
    try {
      for (const c of JSON.parse(row.criteria) as { name: string }[]) {
        if (c?.name) names.add(c.name)
      }
    } catch {
      // A malformed version row shouldn't break the whole filter dropdown.
    }
  }
  return [...names].sort((a, b) => a.localeCompare(b))
}

// ---------------------------------------------------------------------------
// Per-assignment analytics
// ---------------------------------------------------------------------------

/** Scoring at or below this share of a criterion's max counts as a weak spot. */
const WEAK_THRESHOLD = 0.6

export function assignmentAnalytics(assignmentId: number): AssignmentAnalytics {
  const db = getDb()
  const assignment = getAssignment(assignmentId)
  if (!assignment) throw new Error(`Assignment ${assignmentId} not found`)

  const grades = db
    .prepare<[number], GradeRow>(
      `SELECT g.id, g.essay_id, g.rubric_version_id, g.criterion_scores, g.annotations, g.overall_feedback,
              g.edited_overall_feedback, g.points_earned, g.points_possible, g.percent, g.tone, g.model,
              g.prompt_tokens, g.completion_tokens, g.cost_usd, g.finalized_at, g.is_calibration,
              g.created_at, g.updated_at
       FROM grades g JOIN essays e ON e.id = g.essay_id
       WHERE e.assignment_id = ?`
    )
    .all(assignmentId)
    .map(toGrade)

  if (grades.length === 0) {
    return {
      assignment,
      gradedCount: 0,
      averagePercent: null,
      medianPercent: null,
      criterionStats: [],
      weakSpots: [],
      scoreHistogram: emptyHistogram()
    }
  }

  const percents = grades.map((g) => g.percent).sort((a, b) => a - b)
  const average = percents.reduce((s, p) => s + p, 0) / percents.length
  const median =
    percents.length % 2 === 1
      ? percents[(percents.length - 1) / 2]
      : (percents[percents.length / 2 - 1] + percents[percents.length / 2]) / 2

  // Group every criterion score across the class by criterion identity.
  const buckets = new Map<string, { name: string; maxScore: number; scores: number[] }>()
  for (const grade of grades) {
    for (const cs of grade.criterionScores) {
      const entry = buckets.get(cs.criterionId) ?? {
        name: cs.criterionName,
        maxScore: cs.maxScore,
        scores: []
      }
      entry.scores.push(effectiveScore(cs))
      buckets.set(cs.criterionId, entry)
    }
  }

  const criterionStats: CriterionStat[] = [...buckets.entries()].map(([criterionId, entry]) => {
    const avg = entry.scores.reduce((s, v) => s + v, 0) / entry.scores.length
    const weak = entry.scores.filter((s) => s <= entry.maxScore * WEAK_THRESHOLD).length
    const distribution = new Map<number, number>()
    for (const s of entry.scores) distribution.set(s, (distribution.get(s) ?? 0) + 1)

    return {
      criterionId,
      criterionName: entry.name,
      maxScore: entry.maxScore,
      average: avg,
      weakShare: weak / entry.scores.length,
      distribution: [...distribution.entries()]
        .map(([score, count]) => ({ score, count }))
        .sort((a, b) => a.score - b.score)
    }
  })

  const weakSpots = criterionStats
    .filter((c) => c.weakShare >= 0.25)
    .sort((a, b) => b.weakShare - a.weakShare)
    .map((c) => ({
      criterionName: c.criterionName,
      share: c.weakShare,
      message: `${Math.round(c.weakShare * 100)}% of the class lost significant points on ${c.criterionName} (class average ${c.average.toFixed(1)} of ${c.maxScore}).`
    }))

  return {
    assignment,
    gradedCount: grades.length,
    averagePercent: average,
    medianPercent: median,
    criterionStats: criterionStats.sort((a, b) => a.criterionName.localeCompare(b.criterionName)),
    weakSpots,
    scoreHistogram: histogram(percents)
  }
}

const HISTOGRAM_BUCKETS = ['0–59', '60–69', '70–79', '80–89', '90–100']

function emptyHistogram(): { bucket: string; count: number }[] {
  return HISTOGRAM_BUCKETS.map((bucket) => ({ bucket, count: 0 }))
}

function histogram(percents: number[]): { bucket: string; count: number }[] {
  const result = emptyHistogram()
  for (const p of percents) {
    const index = p < 60 ? 0 : p < 70 ? 1 : p < 80 ? 2 : p < 90 ? 3 : 4
    result[index].count += 1
  }
  return result
}

/** Class average for one assignment — surfaced inside individual feedback. */
export function assignmentAverage(assignmentId: number): number | null {
  const row = getDb()
    .prepare<[number], { avg: number | null }>(
      `SELECT AVG(g.percent) AS avg FROM grades g
       JOIN essays e ON e.id = g.essay_id WHERE e.assignment_id = ?`
    )
    .get(assignmentId)
  return row?.avg ?? null
}

// ---------------------------------------------------------------------------
// Per-student growth
// ---------------------------------------------------------------------------

export function studentGrowth(studentId: number): StudentGrowth {
  const db = getDb()
  const student = getStudent(studentId)
  if (!student) throw new Error(`Student ${studentId} not found`)

  const rows = db
    .prepare<[number], GradeRow & { assignment_id: number; assignment_title: string; due_date: string | null }>(
      `SELECT g.id, g.essay_id, g.rubric_version_id, g.criterion_scores, g.annotations, g.overall_feedback,
              g.edited_overall_feedback, g.points_earned, g.points_possible, g.percent, g.tone, g.model,
              g.prompt_tokens, g.completion_tokens, g.cost_usd, g.finalized_at, g.is_calibration,
              g.created_at, g.updated_at,
              a.id AS assignment_id, a.title AS assignment_title, a.due_date AS due_date
       FROM grades g
       JOIN essays e      ON e.id = g.essay_id
       JOIN assignments a ON a.id = e.assignment_id
       WHERE e.student_id = ? AND e.stage = 'final'
       ORDER BY COALESCE(a.due_date, g.created_at)`
    )
    .all(studentId)

  const points: StudentTrendPoint[] = rows.map((row) => {
    const grade = toGrade(row)
    const criterionPercents: Record<string, number> = {}
    for (const cs of grade.criterionScores) {
      criterionPercents[cs.criterionName] =
        cs.maxScore > 0 ? (effectiveScore(cs) / cs.maxScore) * 100 : 0
    }
    return {
      assignmentId: row.assignment_id,
      assignmentTitle: row.assignment_title,
      date: row.due_date ?? row.created_at.slice(0, 10),
      percent: grade.percent,
      classAverage: assignmentAverage(row.assignment_id),
      criterionPercents
    }
  })

  // Average each criterion across the student's whole history to find the
  // consistent strength and the consistent weakness.
  const criterionTotals = new Map<string, { sum: number; count: number }>()
  for (const point of points) {
    for (const [name, pct] of Object.entries(point.criterionPercents)) {
      const entry = criterionTotals.get(name) ?? { sum: 0, count: 0 }
      entry.sum += pct
      entry.count += 1
      criterionTotals.set(name, entry)
    }
  }
  const criterionAverages = [...criterionTotals.entries()]
    .map(([criterionName, { sum, count }]) => ({ criterionName, average: sum / count }))
    .sort((a, b) => b.average - a.average)

  return {
    student,
    points,
    averagePercent: points.length
      ? points.reduce((s, p) => s + p.percent, 0) / points.length
      : null,
    trendSlope: leastSquaresSlope(points.map((p) => p.percent)),
    strongest: criterionAverages[0] ?? null,
    weakest: criterionAverages[criterionAverages.length - 1] ?? null
  }
}

/**
 * Slope of a least-squares line through the scores, in percentage points per
 * assignment. Positive means the student is trending up. Needs at least two
 * points to mean anything.
 */
function leastSquaresSlope(values: number[]): number | null {
  const n = values.length
  if (n < 2) return null

  const meanX = (n - 1) / 2
  const meanY = values.reduce((s, v) => s + v, 0) / n

  let numerator = 0
  let denominator = 0
  for (let i = 0; i < n; i++) {
    numerator += (i - meanX) * (values[i] - meanY)
    denominator += (i - meanX) ** 2
  }

  return denominator === 0 ? null : numerator / denominator
}

/** Criterion names for a rubric version, used when laying out summary tables. */
export function criterionNamesForVersion(rubricVersionId: number): string[] {
  return (getRubricVersion(rubricVersionId)?.criteria ?? []).map((c) => c.name)
}
