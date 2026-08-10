import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { PDFDocument } from 'pdf-lib'
import { storageDir } from '../db'
import { getClass, listStudents } from '../db/repos/classes'
import { listAssignments } from '../db/repos/assignments'
import { assignmentAnalytics, studentGrowth } from '../db/repos/analytics'
import { getSettings } from '../db/repos/settings'
import { PDFFont } from 'pdf-lib'
import { DocWriter, INK, MARGIN, PAGE_WIDTH, letterGrade, loadFonts, sanitize } from './pdfKit'

/**
 * Trims a cell to its column, marking the cut with an ellipsis. Uses three
 * dots rather than U+2026 so it round-trips through the WinAnsi-encoded
 * standard fonts without needing an embedded font.
 */
function fitCell(text: string, font: PDFFont, size: number, width: number): string {
  let value = sanitize(text)
  if (font.widthOfTextAtSize(value, size) <= width) return value
  while (value.length > 1 && font.widthOfTextAtSize(`${value}...`, size) > width) {
    value = value.slice(0, -1)
  }
  return `${value.trimEnd()}...`
}

/**
 * The end-of-year class report: what was assigned, how the class did, where
 * the recurring weaknesses were, and a per-student line with their trend.
 * Written to be printed and filed, so it stays black-and-white legible.
 */
export async function buildYearSummary(classId: number, destination?: string): Promise<string> {
  const classRecord = getClass(classId)
  if (!classRecord) throw new Error(`Class ${classId} not found`)

  const settings = getSettings()
  const assignments = listAssignments(classId)
  const students = listStudents(classId)

  const doc = await PDFDocument.create()
  const fonts = await loadFonts(doc)
  const writer = new DocWriter(doc, fonts)

  // --- Cover --------------------------------------------------------------
  writer.text(sanitize(classRecord.name), { font: fonts.bold, size: 24 })
  writer.space(4)
  writer.text(
    sanitize(
      [classRecord.subject, classRecord.period ? `Period ${classRecord.period}` : null, classRecord.term]
        .filter(Boolean)
        .join('  ·  ')
    ),
    { size: 11, color: INK.muted }
  )
  writer.space(2)
  writer.text(
    sanitize(
      [
        settings.teacherName || null,
        settings.schoolYear || null,
        `Generated ${new Date().toLocaleDateString()}`
      ]
        .filter(Boolean)
        .join('  ·  ')
    ),
    { size: 9, color: INK.faint }
  )
  writer.rule()

  // --- Headline numbers ---------------------------------------------------
  const analytics = assignments.map((a) => assignmentAnalytics(a.id))
  const graded = analytics.filter((a) => a.gradedCount > 0)
  const classAverage =
    graded.length > 0
      ? graded.reduce((sum, a) => sum + (a.averagePercent ?? 0), 0) / graded.length
      : null

  writer.label('At a glance')
  writer.space(4)
  writer.text(
    [
      `${assignments.length} assignment${assignments.length === 1 ? '' : 's'}`,
      `${students.length} student${students.length === 1 ? '' : 's'}`,
      `${graded.reduce((sum, a) => sum + a.gradedCount, 0)} essays graded`,
      classAverage != null
        ? `class average ${classAverage.toFixed(1)}% (${letterGrade(classAverage)})`
        : 'no grades recorded yet'
    ].join('   ·   '),
    { size: 10.5 }
  )
  writer.rule()

  // --- Assignment table ---------------------------------------------------
  writer.label('Assignments')
  writer.space(6)

  const columns = [
    { header: 'Assignment', width: 220 },
    { header: 'Due', width: 70 },
    { header: 'Graded', width: 52 },
    { header: 'Average', width: 62 },
    { header: 'Letter', width: 46 }
  ]

  const drawRow = (cells: string[], bold = false): void => {
    writer.ensure(16)
    writer.space(13)
    let x = MARGIN
    const page = writer.currentPage
    cells.forEach((cell, index) => {
      const column = columns[index]
      const font = bold ? fonts.bold : fonts.regular
      const size = bold ? 8 : 9.5
      const text = fitCell(cell, font, size, column.width - 8)
      page.drawText(text, {
        x,
        y: writer.y,
        size,
        font,
        color: bold ? INK.faint : INK.text
      })
      x += column.width
    })
  }

  drawRow(columns.map((c) => c.header.toUpperCase()), true)
  writer.space(3)

  for (const item of analytics) {
    drawRow([
      item.assignment.title,
      item.assignment.dueDate ?? '—',
      `${item.gradedCount}/${item.assignment.rosterCount}`,
      item.averagePercent != null ? `${item.averagePercent.toFixed(1)}%` : '—',
      item.averagePercent != null ? letterGrade(item.averagePercent) : '—'
    ])
  }

  writer.space(8)
  writer.rule()

  // --- Recurring growth areas --------------------------------------------
  // Aggregate weak-spot frequency across every assignment so the report says
  // what the class struggled with all year, not just on one essay.
  const weakness = new Map<string, { total: number; count: number }>()
  for (const item of analytics) {
    for (const stat of item.criterionStats) {
      const entry = weakness.get(stat.criterionName) ?? { total: 0, count: 0 }
      entry.total += stat.weakShare
      entry.count += 1
      weakness.set(stat.criterionName, entry)
    }
  }

  const growthAreas = [...weakness.entries()]
    .map(([name, { total, count }]) => ({ name, share: total / count }))
    .sort((a, b) => b.share - a.share)

  writer.label('Common growth areas')
  writer.space(4)

  if (growthAreas.length === 0) {
    writer.text('Not enough graded work to identify patterns.', { size: 9.5, color: INK.muted })
  } else {
    for (const area of growthAreas.slice(0, 5)) {
      writer.space(4)
      writer.text(
        `${area.name} — ${Math.round(area.share * 100)}% of scores across the year fell in the lower half of this criterion.`,
        { size: 9.5 }
      )
    }
  }

  writer.rule()

  // --- Per-student roster -------------------------------------------------
  writer.label('Students')
  writer.space(6)

  // Widths sum to the 504pt content column. Trend gets the most slack because
  // its text is the longest and truncating it loses the sign and magnitude.
  const studentColumns = [
    { header: 'Student', width: 160 },
    { header: 'Essays', width: 46 },
    { header: 'Average', width: 60 },
    { header: 'Trend', width: 110 },
    { header: 'Focus area', width: 128 }
  ]

  const drawStudentRow = (cells: string[], bold = false): void => {
    writer.ensure(16)
    writer.space(13)
    let x = MARGIN
    const page = writer.currentPage
    cells.forEach((cell, index) => {
      const column = studentColumns[index]
      const font = bold ? fonts.bold : fonts.regular
      const size = bold ? 8 : 9.5
      const text = fitCell(cell, font, size, column.width - 8)
      page.drawText(text, { x, y: writer.y, size, font, color: bold ? INK.faint : INK.text })
      x += column.width
    })
  }

  drawStudentRow(studentColumns.map((c) => c.header.toUpperCase()), true)
  writer.space(3)

  for (const student of students) {
    const growth = studentGrowth(student.id)
    // Kept terse so it survives the column width; the unit is points per essay.
    const trend =
      growth.trendSlope == null
        ? '—'
        : growth.trendSlope > 0.8
          ? `improving +${growth.trendSlope.toFixed(1)}`
          : growth.trendSlope < -0.8
            ? `declining ${growth.trendSlope.toFixed(1)}`
            : 'steady'

    drawStudentRow([
      `${student.lastName}, ${student.firstName}`,
      String(growth.points.length),
      growth.averagePercent != null ? `${growth.averagePercent.toFixed(1)}%` : '—',
      trend,
      growth.weakest?.criterionName ?? '—'
    ])
  }

  const path = destination ?? defaultPath(classRecord.name, settings.schoolYear)
  await writeFile(path, await doc.save())
  return path
}

function defaultPath(className: string, schoolYear: string): string {
  const safe = `${className} ${schoolYear}`.replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '-')
  return join(storageDir('exports'), `${safe}-year-summary.pdf`.slice(0, 180))
}

/** Kept for callers that want the drawing width without importing pdfKit. */
export const CONTENT_WIDTH = PAGE_WIDTH - MARGIN * 2
