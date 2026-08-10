/**
 * Shared PDF drawing helpers used by both exports.
 *
 * pdf-lib is deliberately low-level — it draws text at a point and nothing
 * else — so wrapping, pagination, and a consistent visual language live here
 * rather than being reinvented in each exporter.
 */
import { PDFDocument, PDFFont, PDFPage, StandardFonts, rgb, type RGB } from 'pdf-lib'

export const PAGE_WIDTH = 612 // US Letter, points
export const PAGE_HEIGHT = 792
export const MARGIN = 54

export const INK = {
  text: rgb(0.09, 0.11, 0.16),
  muted: rgb(0.42, 0.46, 0.54),
  faint: rgb(0.62, 0.66, 0.72),
  rule: rgb(0.85, 0.87, 0.91),
  accent: rgb(0.16, 0.44, 0.9),
  praise: rgb(0.05, 0.55, 0.45),
  deduction: rgb(0.83, 0.22, 0.36),
  suggestion: rgb(0.85, 0.55, 0.06)
} as const

export const HIGHLIGHT = {
  praise: rgb(0.35, 0.85, 0.72),
  deduction: rgb(1, 0.55, 0.62),
  suggestion: rgb(1, 0.82, 0.35)
} as const

export interface Fonts {
  regular: PDFFont
  bold: PDFFont
  italic: PDFFont
  serif: PDFFont
}

export async function loadFonts(doc: PDFDocument): Promise<Fonts> {
  return {
    regular: await doc.embedFont(StandardFonts.Helvetica),
    bold: await doc.embedFont(StandardFonts.HelveticaBold),
    italic: await doc.embedFont(StandardFonts.HelveticaOblique),
    serif: await doc.embedFont(StandardFonts.TimesRoman)
  }
}

/**
 * A page the caller writes down: `cursor` tracks the baseline, and the writer
 * adds a fresh page whenever the content would run past the bottom margin.
 */
export class DocWriter {
  private page: PDFPage
  private cursor: number

  constructor(
    private readonly doc: PDFDocument,
    private readonly fonts: Fonts,
    private readonly onNewPage?: (page: PDFPage) => void
  ) {
    this.page = this.addPage()
    this.cursor = PAGE_HEIGHT - MARGIN
  }

  private addPage(): PDFPage {
    const page = this.doc.addPage([PAGE_WIDTH, PAGE_HEIGHT])
    this.onNewPage?.(page)
    return page
  }

  get currentPage(): PDFPage {
    return this.page
  }

  get y(): number {
    return this.cursor
  }

  /** Ensures `height` points remain, starting a new page if they don't. */
  ensure(height: number): void {
    if (this.cursor - height >= MARGIN) return
    this.page = this.addPage()
    this.cursor = PAGE_HEIGHT - MARGIN
  }

  space(points: number): void {
    this.cursor -= points
  }

  rule(color: RGB = INK.rule): void {
    this.ensure(12)
    this.cursor -= 6
    this.page.drawLine({
      start: { x: MARGIN, y: this.cursor },
      end: { x: PAGE_WIDTH - MARGIN, y: this.cursor },
      thickness: 0.75,
      color
    })
    this.cursor -= 10
  }

  text(
    content: string,
    options: {
      font?: PDFFont
      size?: number
      color?: RGB
      indent?: number
      lineGap?: number
      maxWidth?: number
    } = {}
  ): void {
    const font = options.font ?? this.fonts.regular
    const size = options.size ?? 10
    const color = options.color ?? INK.text
    const indent = options.indent ?? 0
    const lineHeight = size * 1.42 + (options.lineGap ?? 0)
    const maxWidth = options.maxWidth ?? PAGE_WIDTH - MARGIN * 2 - indent

    for (const paragraph of content.split('\n')) {
      if (!paragraph.trim()) {
        this.cursor -= lineHeight * 0.6
        continue
      }
      for (const line of wrapText(paragraph, font, size, maxWidth)) {
        this.ensure(lineHeight)
        this.cursor -= lineHeight
        this.page.drawText(line, {
          x: MARGIN + indent,
          y: this.cursor,
          size,
          font,
          color
        })
      }
    }
  }

  heading(content: string, size = 16): void {
    this.ensure(size * 2)
    this.space(6)
    this.text(content, { font: this.fonts.bold, size, color: INK.text })
    this.space(4)
  }

  label(content: string): void {
    this.text(content.toUpperCase(), {
      font: this.fonts.bold,
      size: 7.5,
      color: INK.faint
    })
    this.space(2)
  }

  /** A left-edge colored bar, used to set comments apart from body text. */
  calloutBar(height: number, color: RGB): void {
    this.page.drawRectangle({
      x: MARGIN,
      y: this.cursor - height + 10,
      width: 2.5,
      height,
      color
    })
  }
}

/** Greedy word wrap against real glyph widths, splitting words too long to fit. */
export function wrapText(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const sanitized = sanitize(text)
  const words = sanitized.split(/\s+/).filter(Boolean)
  if (words.length === 0) return []

  const lines: string[] = []
  let line = ''

  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word
    if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
      line = candidate
      continue
    }

    if (line) lines.push(line)

    if (font.widthOfTextAtSize(word, size) <= maxWidth) {
      line = word
      continue
    }

    // A single unbreakable token wider than the column (a URL, a long
    // hyphenless string) — chop it at the character level.
    let chunk = ''
    for (const char of word) {
      if (font.widthOfTextAtSize(chunk + char, size) > maxWidth) {
        lines.push(chunk)
        chunk = char
      } else {
        chunk += char
      }
    }
    line = chunk
  }

  if (line) lines.push(line)
  return lines
}

/**
 * The standard PDF fonts are WinAnsi-encoded and throw on anything outside it.
 * Student essays are full of smart quotes and em dashes, so map the common
 * offenders down and drop whatever is left rather than failing the export.
 */
export function sanitize(text: string): string {
  return text
    .replace(/[‘’‚‛]/g, "'")
    .replace(/[“”„‟]/g, '"')
    .replace(/[–—―]/g, '-')
    .replace(/…/g, '...')
    .replace(/[   ]/g, ' ')
    .replace(/[•]/g, '-')
    .replace(/\t/g, '    ')
    .replace(/[^\x20-\x7E¡-ÿ\n]/g, '')
}

export function letterGrade(percent: number): string {
  if (percent >= 97) return 'A+'
  if (percent >= 93) return 'A'
  if (percent >= 90) return 'A-'
  if (percent >= 87) return 'B+'
  if (percent >= 83) return 'B'
  if (percent >= 80) return 'B-'
  if (percent >= 77) return 'C+'
  if (percent >= 73) return 'C'
  if (percent >= 70) return 'C-'
  if (percent >= 67) return 'D+'
  if (percent >= 63) return 'D'
  if (percent >= 60) return 'D-'
  return 'F'
}
