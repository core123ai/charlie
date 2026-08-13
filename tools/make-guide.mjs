/**
 * Generates the setup guide PDF that ships alongside the installer.
 *
 * PDF rather than Word: it opens on anything, looks the same everywhere, and
 * needs no software the reader might not have. Regenerate after changing the
 * download link or the version.
 *
 *   node tools/make-guide.mjs dist/Charlie-Setup-Guide.pdf
 */
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib'
import { writeFileSync, mkdirSync } from 'node:fs'

const OUT = process.argv[2] ?? 'dist/Charlie-Setup-Guide.pdf'

const PAGE = { w: 612, h: 792 }
const M = 64
const INK = rgb(0.11, 0.13, 0.2)
const MUTED = rgb(0.42, 0.45, 0.53)
const ACCENT = rgb(0.16, 0.44, 0.86)
const RULE = rgb(0.85, 0.87, 0.91)
const WARN_BG = rgb(0.99, 0.96, 0.89)
const WARN_EDGE = rgb(0.85, 0.66, 0.24)
const NOTE_BG = rgb(0.93, 0.96, 1)
const NOTE_EDGE = rgb(0.55, 0.72, 0.95)

const doc = await PDFDocument.create()
const F = {
  regular: await doc.embedFont(StandardFonts.Helvetica),
  bold: await doc.embedFont(StandardFonts.HelveticaBold),
  italic: await doc.embedFont(StandardFonts.HelveticaOblique)
}

let page = doc.addPage([PAGE.w, PAGE.h])
let y = PAGE.h - M

function ensure(space) {
  if (y - space < M) {
    page = doc.addPage([PAGE.w, PAGE.h])
    y = PAGE.h - M
  }
}

function wrap(text, font, size, width) {
  const out = []
  for (const para of text.split('\n')) {
    let line = ''
    for (const word of para.split(/\s+/)) {
      const candidate = line ? `${line} ${word}` : word
      if (font.widthOfTextAtSize(candidate, size) > width && line) {
        out.push(line)
        line = word
      } else {
        line = candidate
      }
    }
    out.push(line)
  }
  return out
}

function text(str, opts = {}) {
  const { font = F.regular, size = 10.5, color = INK, indent = 0, leading = 1.45, gap = 0 } = opts
  const width = PAGE.w - M * 2 - indent
  const lines = wrap(str, font, size, width)
  y -= gap
  for (const line of lines) {
    ensure(size * leading)
    y -= size * leading
    page.drawText(line, { x: M + indent, y, size, font, color })
  }
}

function h1(str) {
  ensure(48)
  y -= 26
  page.drawText(str, { x: M, y, size: 21, font: F.bold, color: INK })
  y -= 10
  page.drawRectangle({ x: M, y, width: PAGE.w - M * 2, height: 1.4, color: ACCENT })
  y -= 6
}

function h2(str) {
  ensure(46)
  y -= 22
  page.drawText(str, { x: M, y, size: 13.5, font: F.bold, color: INK })
  y -= 4
}

function step(n, title) {
  ensure(46)
  y -= 22
  page.drawCircle({ x: M + 8, y: y + 4, size: 9.5, color: ACCENT })
  const label = String(n)
  page.drawText(label, {
    x: M + 8 - F.bold.widthOfTextAtSize(label, 10) / 2,
    y: y + 0.5,
    size: 10,
    font: F.bold,
    color: rgb(1, 1, 1)
  })
  page.drawText(title, { x: M + 26, y, size: 13.5, font: F.bold, color: INK })
  y -= 4
}

function bullet(str, opts = {}) {
  const size = opts.size ?? 10.5
  const indent = opts.indent ?? 14
  ensure(size * 1.45)
  const lines = wrap(str, F.regular, size, PAGE.w - M * 2 - indent - 10)
  y -= size * 1.45
  page.drawCircle({ x: M + indent - 6, y: y + 3.2, size: 1.7, color: MUTED })
  page.drawText(lines[0], { x: M + indent + 3, y, size, font: F.regular, color: INK })
  for (const line of lines.slice(1)) {
    ensure(size * 1.45)
    y -= size * 1.45
    page.drawText(line, { x: M + indent + 3, y, size, font: F.regular, color: INK })
  }
}

function callout(title, body, kind = 'note') {
  const bg = kind === 'warn' ? WARN_BG : NOTE_BG
  const edge = kind === 'warn' ? WARN_EDGE : NOTE_EDGE
  const inner = PAGE.w - M * 2 - 26
  const titleLines = wrap(title, F.bold, 10.5, inner)
  const bodyLines = wrap(body, F.regular, 10, inner)
  const h = 14 + titleLines.length * 15 + bodyLines.length * 14 + 6
  ensure(h + 14)
  y -= h + 8
  page.drawRectangle({ x: M, y, width: PAGE.w - M * 2, height: h, color: bg })
  page.drawRectangle({ x: M, y, width: 3.5, height: h, color: edge })
  let ty = y + h - 15
  for (const line of titleLines) {
    page.drawText(line, { x: M + 14, y: ty, size: 10.5, font: F.bold, color: INK })
    ty -= 15
  }
  for (const line of bodyLines) {
    page.drawText(line, { x: M + 14, y: ty, size: 10, font: F.regular, color: INK })
    ty -= 14
  }
}

function link(url) {
  ensure(20)
  y -= 17
  page.drawText(url, { x: M + 14, y, size: 10.5, font: F.bold, color: ACCENT })
}

function rule() {
  ensure(18)
  y -= 12
  page.drawRectangle({ x: M, y, width: PAGE.w - M * 2, height: 0.8, color: RULE })
  y -= 4
}

// ---------------------------------------------------------------------------

page.drawText('Charlie', { x: M, y: y - 30, size: 30, font: F.bold, color: INK })
y -= 34
page.drawText('AI-assisted essay grading — setup guide', {
  x: M, y: y - 16, size: 12.5, font: F.regular, color: MUTED
})
y -= 26
page.drawRectangle({ x: M, y, width: PAGE.w - M * 2, height: 1.4, color: ACCENT })
y -= 8

text(
  'There are two things to do before you can grade: install Charlie, and get an API key so it can ' +
  'talk to an AI service. The whole process takes about ten minutes, and you only do it once.',
  { gap: 6 }
)

step(1, 'Install Charlie')
text('Open this link and click Charlie-1.0.3-setup.exe under "Assets":', { gap: 4 })
link('https://github.com/core123ai/charlie/releases/latest')
text('Run the file once it finishes downloading.', { gap: 6 })

callout(
  'Windows will show a warning — this is expected',
  'You will see "Windows protected your PC". This appears because the installer has not been ' +
  'registered with Microsoft, which is a paid process. Click "More info", then "Run anyway". ' +
  'Charlie installs for your account only and never asks for an administrator password.',
  'warn'
)

step(2, 'Get an API key')
text(
  'Charlie does not include AI of its own. It uses your account with an AI company, and you pay ' +
  'that company directly for what you use. An API key is simply a long password that lets Charlie ' +
  'use your account.',
  { gap: 4 }
)
text('You only need ONE of the three below. If you have no preference, use OpenAI.', {
  gap: 6, font: F.bold
})

h2('Option A — OpenAI (recommended to start)')
bullet('Go to platform.openai.com and create an account, or sign in.')
bullet('Open Settings, then Billing, and add a payment method. Adding about $5 of credit is plenty to begin with.')
bullet('Go to platform.openai.com/api-keys and click "Create new secret key".')
bullet('Copy the key immediately. It is shown only once — if you lose it, delete it and make another.')

h2('Option B — Anthropic (Claude)')
bullet('Go to platform.claude.com and create an account, or sign in.')
bullet('Add credit under Billing.')
bullet('Open Settings, then API keys, and create a key. Copy it straight away.')

h2('Option C — Google (Gemini)')
bullet('Go to aistudio.google.com/apikey and sign in with a Google account.')
bullet('Click "Create API key" and copy it.')
bullet('Google offers a free tier, but please read the privacy note on the next page before using it for student work.')

step(3, 'Put the key into Charlie')
bullet('Open Charlie and go to Settings.')
bullet('Choose your provider from the Provider dropdown.')
bullet('Paste the key into the box and click Save.')
bullet('Click "Test connection". If it says the model is responding, you are finished.')
text(
  'Your key is encrypted and stored only on your own computer. It is never sent anywhere except to ' +
  'the AI company you chose, and Charlie never shows it again after you save it.',
  { gap: 6, size: 10, color: MUTED }
)

h1('What it costs')
text(
  'You pay the AI company per essay graded, not a monthly subscription. Charlie shows a cost ' +
  'estimate before each batch and tracks exactly what you have spent under Analytics.',
  { gap: 4 }
)
bullet('Roughly 1 to 3 cents per essay.')
bullet('A class of 30 essays costs well under a dollar.')
bullet('A full week of five classes is typically a few dollars.')
text(
  'You can set a spending warning in Settings so Charlie asks before running anything unusually ' +
  'large, and every provider lets you cap your monthly spend on their own website.',
  { gap: 6 }
)

h1('Student privacy — worth reading')
text(
  'Essays you grade are sent to the AI company you chose. That matters, because the writing is your ' +
  'students’ work. The three companies treat it differently:',
  { gap: 4 }
)
bullet('OpenAI does not use data sent through its API to train its models.')
bullet('Anthropic does not use API data for training, and deletes it after 7 days.')
bullet(
  'Google DOES allow prompts sent on its free tier to be used for improving its models. ' +
  'Its paid tier does not.'
)

callout(
  'If you use Google, turn on billing first',
  'Google’s free Gemini tier is genuinely free, which is appealing — but free-tier prompts may be ' +
  'used to improve Google’s models, and here the prompts contain student writing. Enabling billing ' +
  'on the same account moves you to the paid tier and stops that. If you would rather not think ' +
  'about it at all, use OpenAI or Anthropic instead.',
  'warn'
)

text(
  'Charlie itself stores everything on your computer. Essays, grades, rubrics and your key never ' +
  'go to any server belonging to Charlie, because there is no such server.',
  { gap: 8, size: 10, color: MUTED }
)

h1('Updates')
text(
  'Charlie keeps itself up to date. When a new version is released it downloads quietly in the ' +
  'background, and an "Update to..." button appears in the top bar. Nothing is installed until you ' +
  'click that button, and clicking it restarts Charlie into the new version. You never need to ' +
  'download an installer again.',
  { gap: 4 }
)

h1('If something goes wrong')
h2('"Windows protected your PC"')
text('Expected. Click "More info", then "Run anyway". See step 1.', { gap: 2, indent: 2 })

h2('"That key was rejected"')
text(
  'The key was copied incompletely, or billing is not set up on the provider’s website. Create a ' +
  'fresh key and check that a payment method is on file.',
  { gap: 2, indent: 2 }
)

h2('"That model is not available on your account"')
text(
  'Some providers restrict newer models until an account has been active or has some credit. Pick a ' +
  'different model from the dropdown in Settings, or add a little credit and try again.',
  { gap: 2, indent: 2 }
)

h2('Grading seems slow')
text(
  'Normal for a large batch — each essay is read individually. Charlie shows progress as it goes, ' +
  'and you can keep using the rest of the app while it works.',
  { gap: 2, indent: 2 }
)

rule()
text(
  'Charlie stores everything locally on your computer. Made for grading Economics, Personal Finance ' +
  'and Government essays.',
  { size: 9, color: MUTED, gap: 4 }
)

mkdirSync(OUT.replace(/[/\\][^/\\]+$/, ''), { recursive: true })
writeFileSync(OUT, await doc.save())
console.log(`wrote ${OUT} (${doc.getPageCount()} pages)`)
