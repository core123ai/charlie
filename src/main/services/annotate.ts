import { readFile, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { extname, join } from 'node:path'
import { PDFDocument, rgb, type PDFPage } from 'pdf-lib'
import type { Annotation, EssayWithContext, Grade, RubricVersion } from '@shared/types'
import { storageDir } from '../db'
import { effectiveFeedback, effectiveOverall, effectiveScore } from '../db/mappers'
import { getEssay } from '../db/repos/essays'
import { getGradeByEssay } from '../db/repos/grades'
import { getRubricVersion } from '../db/repos/rubrics'
import { assignmentAverage } from '../db/repos/analytics'
import {
  DocWriter,
  HIGHLIGHT,
  INK,
  MARGIN,
  PAGE_HEIGHT,
  PAGE_WIDTH,
  letterGrade,
  loadFonts,
  sanitize,
  wrapText,
  type Fonts
} from './pdfKit'

const KIND_COLOR = {
  praise: HIGHLIGHT.praise,
  deduction: HIGHLIGHT.deduction,
  suggestion: HIGHLIGHT.suggestion
} as const

const KIND_INK = {
  praise: INK.praise,
  deduction: INK.deduction,
  suggestion: INK.suggestion
} as const

const KIND_LABEL = {
  praise: 'Strength',
  deduction: 'Lost points',
  suggestion: 'Try this'
} as const

/** Only annotations that resolved to a real span can be drawn on the page. */
function anchored(annotations: Annotation[]): Annotation[] {
  return annotations.filter((a) => a.start >= 0 && a.end > a.start)
}

/**
 * Produces the marked-up copy the student actually receives: the essay with
 * highlighted excerpts and numbered margin markers, followed by the numbered
 * comments and the rubric breakdown.
 *
 * When the upload was a PDF we mark up the original so the student sees their
 * own document. Otherwise (OCR, paste, Word) we typeset a clean copy.
 */
export async function buildAnnotatedPdf(essayId: number, destination?: string): Promise<string> {
  const essay = getEssay(essayId)
  if (!essay) throw new Error(`Essay ${essayId} not found`)

  const grade = getGradeByEssay(essayId)
  if (!grade) throw new Error('This essay has not been graded yet.')

  const rubricVersion = getRubricVersion(grade.rubricVersionId)

  const canMarkOriginal =
    essay.layout != null &&
    essay.originalPath != null &&
    extname(essay.originalPath).toLowerCase() === '.pdf' &&
    existsSync(essay.originalPath)

  const bytes = canMarkOriginal
    ? await markUpOriginal(essay, grade, rubricVersion)
    : await typesetAnnotatedCopy(essay, grade, rubricVersion)

  const path = destination ?? defaultExportPath(essay)
  await writeFile(path, bytes)
  return path
}

function defaultExportPath(essay: EssayWithContext): string {
  const who = (essay.studentName ?? essay.originalName ?? `essay-${essay.id}`)
    .replace(/\.[a-z0-9]+$/i, '')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
  const what = essay.assignmentTitle.replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '-')
  return join(storageDir('exports'), `${who}-${what}-graded.pdf`.slice(0, 180))
}

// ---------------------------------------------------------------------------
// Path A — mark up the student's original PDF
// ---------------------------------------------------------------------------

async function markUpOriginal(
  essay: EssayWithContext,
  grade: Grade,
  rubricVersion: RubricVersion | null
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(await readFile(essay.originalPath!))
  const fonts = await loadFonts(doc)
  const layout = essay.layout!
  const pages = doc.getPages()
  const notes = anchored(grade.annotations)

  notes.forEach((annotation, index) => {
    // A quote usually spans several text runs; highlight each overlapping one.
    const overlapping = layout.spans.filter(
      (span) => span.start < annotation.end && span.end > annotation.start
    )

    for (const span of overlapping) {
      const page = pages[span.page - 1]
      if (!page) continue

      const { height: pageHeight } = page.getSize()
      const spanLength = span.end - span.start || 1

      // Slice the run proportionally when the quote covers only part of it.
      const fromChar = Math.max(0, annotation.start - span.start)
      const toChar = Math.min(spanLength, annotation.end - span.start)
      const x = span.x + (span.width * fromChar) / spanLength
      const width = (span.width * (toChar - fromChar)) / spanLength
      if (width <= 0.5) continue

      // Spans were stored with a top-left origin; PDF draws from bottom-left.
      const y = pageHeight - span.y - span.height

      page.drawRectangle({
        x,
        y: y - span.height * 0.12,
        width,
        height: span.height * 1.08,
        color: KIND_COLOR[annotation.kind],
        opacity: 0.32
      })
    }

    // Numbered marker in the margin, tied to the comment list at the back.
    const first = overlapping[0]
    if (first) {
      const page = pages[first.page - 1]
      if (page) drawMarker(page, fonts, index + 1, first, annotation.kind)
    }
  })

  // Feedback is appended rather than squeezed into the student's own margins.
  const writer = new DocWriter(doc, fonts)
  writeFeedbackSection(writer, fonts, essay, grade, rubricVersion, notes)

  return doc.save()
}

function drawMarker(
  page: PDFPage,
  fonts: Fonts,
  number: number,
  span: { x: number; y: number; height: number },
  kind: Annotation['kind']
): void {
  const { height: pageHeight, width: pageWidth } = page.getSize()
  const y = pageHeight - span.y - span.height

  // Prefer the left margin; fall back to the right if the text runs to the edge.
  const inLeftMargin = span.x > 34
  const cx = inLeftMargin ? Math.max(16, span.x - 20) : Math.min(pageWidth - 16, pageWidth - 20)

  page.drawCircle({
    x: cx,
    y: y + span.height * 0.34,
    size: 7.5,
    color: KIND_INK[kind],
    opacity: 0.92
  })

  const label = String(number)
  page.drawText(label, {
    x: cx - fonts.bold.widthOfTextAtSize(label, 7) / 2,
    y: y + span.height * 0.34 - 2.5,
    size: 7,
    font: fonts.bold,
    color: rgb(1, 1, 1)
  })
}

// ---------------------------------------------------------------------------
// Path B — typeset a clean annotated copy (OCR, pasted, Word)
// ---------------------------------------------------------------------------

const BODY_SIZE = 10.5
const BODY_LEADING = BODY_SIZE * 1.6

async function typesetAnnotatedCopy(
  essay: EssayWithContext,
  grade: Grade,
  rubricVersion: RubricVersion | null
): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  const fonts = await loadFonts(doc)
  const notes = anchored(grade.annotations)

  let page = doc.addPage([PAGE_WIDTH, PAGE_HEIGHT])
  let cursor = PAGE_HEIGHT - MARGIN

  // Header
  page.drawText(sanitize(essay.studentName ?? 'Unnamed student'), {
    x: MARGIN,
    y: cursor,
    size: 15,
    font: fonts.bold,
    color: INK.text
  })
  cursor -= 17
  page.drawText(sanitize(`${essay.assignmentTitle} · ${essay.className}`), {
    x: MARGIN,
    y: cursor,
    size: 9.5,
    font: fonts.regular,
    color: INK.muted
  })
  cursor -= 20

  const bodyWidth = PAGE_WIDTH - MARGIN * 2 - 26 // leave a marker gutter
  const bodyX = MARGIN + 26

  /**
   * Lay the essay out line by line while tracking how far through the source
   * text we are, so a highlight can be placed on exactly the characters the
   * annotation covers.
   */
  let offset = 0
  for (const paragraph of essay.text.split('\n')) {
    if (!paragraph.trim()) {
      offset += paragraph.length + 1
      cursor -= BODY_LEADING * 0.5
      continue
    }

    const lines = wrapText(paragraph, fonts.serif, BODY_SIZE, bodyWidth)
    let searchFrom = 0

    for (const line of lines) {
      if (cursor - BODY_LEADING < MARGIN) {
        page = doc.addPage([PAGE_WIDTH, PAGE_HEIGHT])
        cursor = PAGE_HEIGHT - MARGIN
      }
      cursor -= BODY_LEADING

      // Map this wrapped line back onto the source paragraph. Wrapping
      // collapsed whitespace, so we locate the line's first and last word.
      const lineStartInPara = findFrom(paragraph, line, searchFrom)
      const lineStart = offset + (lineStartInPara >= 0 ? lineStartInPara : searchFrom)
      const lineEnd = lineStart + line.length
      if (lineStartInPara >= 0) searchFrom = lineStartInPara + line.length

      for (const [index, annotation] of notes.entries()) {
        if (annotation.start >= lineEnd || annotation.end <= lineStart) continue

        const fromChar = Math.max(0, annotation.start - lineStart)
        const toChar = Math.min(line.length, annotation.end - lineStart)
        if (toChar <= fromChar) continue

        const prefixWidth = fonts.serif.widthOfTextAtSize(line.slice(0, fromChar), BODY_SIZE)
        const width = fonts.serif.widthOfTextAtSize(line.slice(fromChar, toChar), BODY_SIZE)

        page.drawRectangle({
          x: bodyX + prefixWidth,
          y: cursor - BODY_SIZE * 0.22,
          width,
          height: BODY_SIZE * 1.24,
          color: KIND_COLOR[annotation.kind],
          opacity: 0.34
        })

        // Marker on the line where the annotation begins.
        if (annotation.start >= lineStart) {
          page.drawCircle({
            x: MARGIN + 9,
            y: cursor + BODY_SIZE * 0.3,
            size: 7.5,
            color: KIND_INK[annotation.kind]
          })
          const label = String(index + 1)
          page.drawText(label, {
            x: MARGIN + 9 - fonts.bold.widthOfTextAtSize(label, 7) / 2,
            y: cursor + BODY_SIZE * 0.3 - 2.5,
            size: 7,
            font: fonts.bold,
            color: rgb(1, 1, 1)
          })
        }
      }

      page.drawText(sanitize(line), {
        x: bodyX,
        y: cursor,
        size: BODY_SIZE,
        font: fonts.serif,
        color: INK.text
      })
    }

    offset += paragraph.length + 1
    cursor -= BODY_LEADING * 0.45
  }

  const writer = new DocWriter(doc, fonts)
  writeFeedbackSection(writer, fonts, essay, grade, rubricVersion, notes)

  return doc.save()
}

/** Finds `line` in `paragraph` at or after `from`, tolerating collapsed spaces. */
function findFrom(paragraph: string, line: string, from: number): number {
  const direct = paragraph.indexOf(line, from)
  if (direct !== -1) return direct

  // Wrapping normalized runs of whitespace; match on the first word instead.
  const firstWord = line.split(' ')[0]
  return firstWord ? paragraph.indexOf(firstWord, from) : -1
}

// ---------------------------------------------------------------------------
// The feedback pages, shared by both paths
// ---------------------------------------------------------------------------

function writeFeedbackSection(
  writer: DocWriter,
  fonts: Fonts,
  essay: EssayWithContext,
  grade: Grade,
  rubricVersion: RubricVersion | null,
  notes: Annotation[]
): void {
  const percent = grade.percent
  const classAverage = assignmentAverage(essay.assignmentId)

  writer.heading('Feedback', 18)
  writer.text(sanitize(`${essay.assignmentTitle} · ${essay.className}`), {
    size: 9.5,
    color: INK.muted
  })
  writer.space(10)

  // --- Score line ---------------------------------------------------------
  writer.text(
    `${grade.pointsEarned.toFixed(1)} / ${grade.pointsPossible.toFixed(1)}   ·   ${percent.toFixed(
      1
    )}%   ·   ${letterGrade(percent)}`,
    { font: fonts.bold, size: 13 }
  )

  if (classAverage != null) {
    const delta = percent - classAverage
    const comparison =
      Math.abs(delta) < 1
        ? 'right at the class average'
        : `${Math.abs(delta).toFixed(1)} points ${delta > 0 ? 'above' : 'below'} the class average of ${classAverage.toFixed(1)}%`
    writer.space(3)
    writer.text(`This is ${comparison}.`, { size: 9, color: INK.muted, font: fonts.italic })
  }

  writer.rule()

  // --- Per-criterion breakdown -------------------------------------------
  writer.label('Rubric breakdown')
  writer.space(4)

  const weightById = new Map((rubricVersion?.criteria ?? []).map((c) => [c.id, c.weight]))

  for (const cs of grade.criterionScores) {
    const score = effectiveScore(cs)
    const weight = weightById.get(cs.criterionId) ?? 1
    const edited = cs.editedScore != null && cs.editedScore !== cs.score

    writer.ensure(60)
    writer.space(6)
    writer.text(
      `${cs.criterionName}  —  ${score} / ${cs.maxScore}${weight !== 1 ? `  (weight ×${weight})` : ''}`,
      { font: fonts.bold, size: 10.5 }
    )

    if (cs.citedLevel) {
      writer.space(2)
      writer.text(`Rubric level: ${cs.citedLevel}`, {
        size: 8.5,
        color: INK.muted,
        font: fonts.italic,
        indent: 10
      })
    }

    const feedback = effectiveFeedback(cs)
    if (feedback) {
      writer.space(3)
      writer.text(feedback, { size: 9.5, indent: 10 })
    }

    // The rationale is the "explain this grade" citation; it belongs on the
    // copy the student keeps, not just on the teacher's screen.
    if (cs.rationale && !edited) {
      writer.space(3)
      writer.text(`Why this level: ${cs.rationale}`, {
        size: 8.5,
        color: INK.muted,
        indent: 10
      })
    }
  }

  // --- Numbered comments --------------------------------------------------
  if (notes.length > 0) {
    writer.rule()
    writer.label('Comments on the essay')
    writer.space(4)

    notes.forEach((annotation, index) => {
      writer.ensure(52)
      writer.space(7)
      writer.text(`${index + 1}.  ${KIND_LABEL[annotation.kind]}`, {
        font: fonts.bold,
        size: 9.5,
        color: KIND_INK[annotation.kind]
      })
      writer.space(2)
      writer.text(`"${annotation.quote.trim()}"`, {
        size: 9,
        font: fonts.italic,
        color: INK.muted,
        indent: 12
      })
      writer.space(2)
      writer.text(annotation.comment, { size: 9.5, indent: 12 })
    })
  }

  // --- Overall ------------------------------------------------------------
  const overall = effectiveOverall(grade)
  if (overall.trim()) {
    writer.rule()
    writer.label('Overall')
    writer.space(4)
    writer.text(overall, { size: 10 })
  }
}
