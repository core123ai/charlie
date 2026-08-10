import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'
import type { EssayLayout, EssaySource, TextSpan } from '@shared/types'
import { storageDir } from '../db'

export interface ExtractResult {
  text: string
  /** Present only for PDFs; drives excerpt highlighting in the export. */
  layout: EssayLayout | null
  source: EssaySource
  /** 0-1 for OCR, null when the text came from a digital source. */
  confidence: number | null
}

const PDF_EXT = new Set(['.pdf'])
const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.tif', '.tiff', '.gif'])
const DOC_EXT = new Set(['.docx'])
const TEXT_EXT = new Set(['.txt', '.md', '.rtf'])

export const SUPPORTED_EXTENSIONS = [...PDF_EXT, ...IMAGE_EXT, ...DOC_EXT, ...TEXT_EXT]

export function isSupportedFile(path: string): boolean {
  return SUPPORTED_EXTENSIONS.includes(extname(path).toLowerCase())
}

/** Routes a file to the right extractor based on its extension. */
export async function extractFile(path: string): Promise<ExtractResult> {
  const ext = extname(path).toLowerCase()

  if (PDF_EXT.has(ext)) return extractPdf(path)
  if (IMAGE_EXT.has(ext)) return extractImage(path)
  if (DOC_EXT.has(ext)) return extractDocx(path)
  if (TEXT_EXT.has(ext)) {
    const text = await readFile(path, 'utf8')
    return { text: normalizeText(text), layout: null, source: 'paste', confidence: null }
  }

  throw new Error(`Charlie can't read ${ext || 'that file type'} yet.`)
}

/**
 * Tidies extracted prose without destroying paragraph structure: normalizes
 * line endings and Unicode punctuation, collapses runs of blank lines, and
 * strips the trailing spaces PDF extraction tends to leave behind.
 */
export function normalizeText(raw: string): string {
  return normalizeWithMap(raw).text
}

/**
 * `normalizeText`, plus a table mapping every index in `raw` to its index in
 * the normalized result (-1 where the character was dropped).
 *
 * This exists because the PDF extractor records where each run of text sits on
 * the page, keyed by offset into the text it is building. The essay is stored
 * normalized and annotations are anchored against *that* string, so without a
 * remap the two offset spaces disagree: highlights land on the wrong words and
 * drift further with every stripped space down the page.
 *
 * Why a two-pointer walk recovers the alignment exactly: every rule below
 * either swaps a character one-for-one (CR to LF, non-breaking space to space)
 * or deletes one (blanks before a newline, blank-line runs, the leading and
 * trailing trim). Nothing is ever inserted or reordered. Apply the two swaps
 * first and the normalized string is a strict subsequence of what remains, so
 * walking the pair together lines them up with no guessing.
 */
export function normalizeWithMap(raw: string): { text: string; map: Int32Array } {
  // The 1:1 swaps, applied up front so that only deletions remain. U+00A0 is
  // written as an escape rather than the literal it used to be: invisible in a
  // diff, and easy to destroy by accident when editing this line.
  const swapped = raw.replace(/\r/g, '\n').replace(/\u00A0/g, ' ')

  const text = swapped
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()

  const map = new Int32Array(raw.length).fill(-1)
  let j = 0
  for (let i = 0; i < swapped.length && j < text.length; i++) {
    if (swapped[i] === text[j]) map[i] = j++
  }

  return { text, map }
}

/**
 * Re-bases spans recorded against the raw text onto the normalized text.
 * A span whose characters were all dropped (it held only whitespace) is
 * discarded rather than collapsed onto a neighbour.
 */
export function remapSpans(spans: TextSpan[], map: Int32Array): TextSpan[] {
  const out: TextSpan[] = []

  for (const span of spans) {
    const limit = Math.min(span.end, map.length)

    let start = -1
    for (let i = span.start; i < limit; i++) {
      if (map[i] !== -1) {
        start = map[i]
        break
      }
    }
    if (start === -1) continue

    let end = start
    for (let i = limit - 1; i >= span.start; i--) {
      if (map[i] !== -1) {
        end = map[i] + 1
        break
      }
    }
    if (end <= start) continue

    out.push({ ...span, start, end })
  }

  return out
}

// ---------------------------------------------------------------------------
// PDF
// ---------------------------------------------------------------------------

/**
 * Extracts text and, crucially, where each run of text sits on the page.
 * Those coordinates are what let the annotated-PDF export draw a highlight
 * over the exact sentence the AI quoted instead of guessing.
 */
export async function extractPdf(path: string): Promise<ExtractResult> {
  // pdfjs ships an ESM legacy build that runs outside a browser; the default
  // build assumes DOM globals that don't exist in the main process.
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')

  const data = new Uint8Array(await readFile(path))
  const doc = await pdfjs.getDocument({
    data,
    // No worker thread in Electron main — the document is small and the
    // worker plumbing needs a bundler-resolved URL we don't have here.
    useWorkerFetch: false,
    isEvalSupported: false,
    useSystemFonts: true
  }).promise

  const spans: TextSpan[] = []
  const pageSizes: { width: number; height: number }[] = []
  let fullText = ''

  for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber++) {
    const page = await doc.getPage(pageNumber)
    const viewport = page.getViewport({ scale: 1 })
    pageSizes.push({ width: viewport.width, height: viewport.height })

    const content = await page.getTextContent()
    let lastY: number | null = null

    for (const item of content.items) {
      if (!('str' in item)) continue
      const str = item.str
      const transform = item.transform as number[]
      const x = transform[4]
      const y = transform[5]
      const height = Math.abs(transform[3]) || item.height || 10

      // pdfjs emits one item per styled run, with no newlines. A change in
      // baseline means a new line; a big change means a new paragraph.
      if (lastY !== null) {
        const drop = lastY - y
        if (drop > height * 1.8) fullText += '\n\n'
        else if (drop > height * 0.4) fullText += '\n'
        else if (!fullText.endsWith(' ') && str && !str.startsWith(' ')) fullText += ' '
      }
      lastY = y

      if (!str) continue

      const start = fullText.length
      fullText += str
      spans.push({
        page: pageNumber,
        start,
        end: fullText.length,
        x,
        // Convert PDF's bottom-left origin to a top-left one so the annotator
        // and any future preview agree on what "y" means.
        y: viewport.height - y - height,
        width: item.width ?? 0,
        height
      })
    }

    fullText += '\n\n'
    page.cleanup()
  }

  const pageCount = doc.numPages
  await doc.destroy()

  // Normalize first, then re-base the span table onto the normalized string.
  // The essay is stored as `text` and annotations are anchored against it, so
  // the spans have to be indexed against the same string or every highlight in
  // the annotated-PDF export lands slightly to the left of what it quotes.
  const { text, map } = normalizeWithMap(fullText)
  const normalizedSpans = remapSpans(spans, map)

  // A PDF that is really a photo of a page yields almost no text. Fall back to
  // OCR rather than handing the model an empty essay.
  if (text.replace(/\s/g, '').length < 40) {
    try {
      const ocr = await ocrPdfPages(path)
      if (ocr) return ocr
    } catch {
      // OCR is best-effort here; fall through and report what little we have.
    }
  }

  return {
    text,
    layout: { pageCount, pageSizes, spans: normalizedSpans },
    source: 'pdf',
    confidence: null
  }
}

/**
 * Scanned-PDF fallback. Rasterizing a PDF needs a canvas backend we
 * deliberately don't ship, so instead of silently producing a blank essay we
 * report the situation and let the teacher re-upload page photos.
 */
async function ocrPdfPages(_path: string): Promise<ExtractResult | null> {
  throw new Error(
    'This PDF contains no selectable text — it looks like a scan. ' +
      'Upload photos of the pages instead (JPG or PNG) and Charlie will read them with OCR.'
  )
}

// ---------------------------------------------------------------------------
// Images (handwriting / photographed essays)
// ---------------------------------------------------------------------------

let ocrWorker: Awaited<ReturnType<typeof createOcrWorker>> | null = null

async function createOcrWorker() {
  const { createWorker } = await import('tesseract.js')
  // Language data is fetched once and cached beside the database, so later
  // OCR runs work without a network round-trip.
  return createWorker('eng', 1, {
    cachePath: storageDir('ocr-cache'),
    logger: () => undefined
  })
}

/** The worker is expensive to spin up, so a batch of photos reuses one. */
async function getOcrWorker(): Promise<Awaited<ReturnType<typeof createOcrWorker>>> {
  ocrWorker ??= await createOcrWorker()
  return ocrWorker
}

export async function shutdownOcr(): Promise<void> {
  if (!ocrWorker) return
  await ocrWorker.terminate()
  ocrWorker = null
}

export async function extractImage(path: string): Promise<ExtractResult> {
  const worker = await getOcrWorker()
  const { data } = await worker.recognize(path)

  const text = normalizeText(data.text ?? '')
  if (text.replace(/\s/g, '').length < 20) {
    throw new Error(
      'Charlie could not read any text in that image. A flatter, better-lit photo of the page usually fixes it.'
    )
  }

  return {
    text,
    layout: null,
    source: 'image',
    // Tesseract reports 0-100.
    confidence: typeof data.confidence === 'number' ? data.confidence / 100 : null
  }
}

// ---------------------------------------------------------------------------
// Word documents (the usual Google Docs export)
// ---------------------------------------------------------------------------

export async function extractDocx(path: string): Promise<ExtractResult> {
  const mammoth = await import('mammoth')
  const { value } = await mammoth.extractRawText({ path })
  const text = normalizeText(value)

  if (!text) throw new Error('That document appears to be empty.')

  return { text, layout: null, source: 'docx', confidence: null }
}
