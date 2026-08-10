import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { CsvField, CsvFormat } from '@shared/types'
import type { CsvExportRequest } from '@shared/ipc'
import { getDb, storageDir } from '../db'
import { effectiveOverall, effectiveScore, toGrade, type GradeRow } from '../db/mappers'
import { getAssignment } from '../db/repos/assignments'
import { getCsvFormat } from '../db/repos/settings'
import { letterGrade } from './pdfKit'

interface ExportRow extends GradeRow {
  first_name: string | null
  last_name: string | null
  external_id: string | null
  email: string | null
  submission_state: string
  assignment_title: string
  due_date: string | null
  class_name: string
  points_possible_assignment: number | null
}

/**
 * Escapes a single CSV cell. Anything containing the delimiter, a quote, or a
 * newline is quoted, with embedded quotes doubled — the format every
 * spreadsheet and gradebook importer agrees on.
 */
function escapeCell(value: string, delimiter: string): string {
  if (value === '') return ''
  if (value.includes(delimiter) || value.includes('"') || /[\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`
  }
  return value
}

function resolveField(field: CsvField, row: ExportRow): string {
  const grade = toGrade(row)

  switch (field) {
    case 'studentFirstName':
      return row.first_name ?? ''
    case 'studentLastName':
      return row.last_name ?? ''
    case 'studentFullName':
      return [row.first_name, row.last_name].filter(Boolean).join(' ')
    case 'studentExternalId':
      return row.external_id ?? ''
    case 'studentEmail':
      return row.email ?? ''
    case 'className':
      return row.class_name
    case 'assignmentTitle':
      return row.assignment_title
    case 'dueDate':
      return row.due_date ?? ''
    case 'pointsEarned':
      // Scale the rubric total onto the assignment's own point value when the
      // teacher set one, so the number lands in the gradebook as expected.
      return scaledPoints(grade.percent, row.points_possible_assignment, grade.pointsEarned)
    case 'pointsPossible':
      return String(row.points_possible_assignment ?? round(grade.pointsPossible))
    case 'percent':
      return grade.percent.toFixed(1)
    case 'letterGrade':
      return letterGrade(grade.percent)
    case 'submissionState':
      return row.submission_state
    case 'overallFeedback':
      return effectiveOverall(grade)
    default: {
      // `criterion:<Name>` — the effective score for one rubric line.
      if (field.startsWith('criterion:')) {
        const name = field.slice('criterion:'.length).toLowerCase()
        const match = grade.criterionScores.find((cs) => cs.criterionName.toLowerCase() === name)
        return match ? String(effectiveScore(match)) : ''
      }
      return ''
    }
  }
}

function scaledPoints(percent: number, assignmentPoints: number | null, rawEarned: number): string {
  if (assignmentPoints == null || assignmentPoints <= 0) return round(rawEarned)
  return round((percent / 100) * assignmentPoints)
}

function round(value: number): string {
  return (Math.round(value * 100) / 100).toString()
}

export async function exportCsv(req: CsvExportRequest): Promise<string> {
  if (req.assignmentIds.length === 0) throw new Error('Pick at least one assignment to export.')

  const format = getCsvFormat(req.formatId)
  const db = getDb()

  const placeholders = req.assignmentIds.map(() => '?').join(',')
  const rows = db
    .prepare<number[], ExportRow>(
      `SELECT
         g.id, g.essay_id, g.rubric_version_id, g.criterion_scores, g.annotations, g.overall_feedback,
         g.edited_overall_feedback, g.points_earned, g.points_possible, g.percent, g.tone, g.model,
         g.prompt_tokens, g.completion_tokens, g.cost_usd, g.finalized_at, g.is_calibration,
         g.created_at, g.updated_at,
         s.first_name, s.last_name, s.external_id, s.email,
         e.submission_state,
         a.title AS assignment_title, a.due_date, a.points_possible AS points_possible_assignment,
         c.name AS class_name
       FROM grades g
       JOIN essays e      ON e.id = g.essay_id
       JOIN assignments a ON a.id = e.assignment_id
       JOIN classes c     ON c.id = a.class_id
       LEFT JOIN students s ON s.id = e.student_id
       WHERE e.assignment_id IN (${placeholders})
       ORDER BY c.name, a.due_date, s.last_name COLLATE NOCASE, s.first_name COLLATE NOCASE`
    )
    .all(...req.assignmentIds)

  if (rows.length === 0) {
    throw new Error('None of the selected assignments have graded essays yet.')
  }

  const lines: string[] = []
  if (format.includeHeader) {
    lines.push(format.columns.map((c) => escapeCell(c.header, format.delimiter)).join(format.delimiter))
  }
  for (const row of rows) {
    lines.push(
      format.columns
        .map((c) => escapeCell(resolveField(c.field, row), format.delimiter))
        .join(format.delimiter)
    )
  }

  const path = req.destination ?? defaultPath(req, format)
  // A BOM so Excel opens UTF-8 names (accents, apostrophes) correctly.
  await writeFile(path, `﻿${lines.join('\r\n')}\r\n`, 'utf8')
  return path
}

function defaultPath(req: CsvExportRequest, format: CsvFormat): string {
  const first = getAssignment(req.assignmentIds[0])
  const base =
    req.assignmentIds.length === 1 && first
      ? `${first.className}-${first.title}`
      : `charlie-grades-${new Date().toISOString().slice(0, 10)}`
  const safe = base.replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '-')
  return join(storageDir('exports'), `${safe}-${format.id}.csv`.slice(0, 180))
}
