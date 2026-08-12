/**
 * Builds build/icon.ico from the source artwork.
 *
 * Two things worth knowing:
 *
 * - The source is a 3D render of an app tile floating on a dark backdrop with
 *   a reflection underneath. Used as-is it would be a mostly-empty icon with a
 *   smudge at the bottom, so this crops to the tile's own bounds (plus a small
 *   margin for its glow) and drops the reflection.
 * - Downscaling ~1000px straight to 16px aliases badly — thin details like the
 *   pen nib turn to noise. Each size is reached by repeated halving instead,
 *   which is what makes the 16px taskbar icon legible.
 */
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { writeFileSync, mkdirSync } from 'node:fs'

const SRC = process.argv[2]
const OUT = process.argv[3] ?? 'build/icon.ico'
const SIZES = [16, 24, 32, 48, 64, 128, 256]

const img = await loadImage(SRC)
const w = img.width
const h = img.height

const probe = createCanvas(w, h)
const pctx = probe.getContext('2d')
pctx.drawImage(img, 0, 0)
const { data } = pctx.getImageData(0, 0, w, h)
const lum = (i) => 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]

// --- locate the tile ------------------------------------------------------
// The backdrop is a dark gradient, so an absolute threshold separates the lit
// tile from it far more reliably than comparing against a corner sample.
const T = 110
const rows = new Int32Array(h)
const cols = new Int32Array(w)
for (let y = 0; y < h; y++) {
  for (let x = 0; x < w; x++) {
    if (lum((y * w + x) * 4) > T) { rows[y]++; cols[x]++ }
  }
}

// Ignore rows/columns holding only a wisp of glow (or the reflection), so the
// bounds land on the tile itself.
const MIN = Math.max(...rows) * 0.06
const firstIdx = (a) => a.findIndex((v) => v >= MIN)
const lastIdx = (a) => { for (let i = a.length - 1; i >= 0; i--) if (a[i] >= MIN) return i; return -1 }

const x0 = firstIdx(cols), x1 = lastIdx(cols)
const y0 = firstIdx(rows), y1 = lastIdx(rows)
const tileW = x1 - x0 + 1
const tileH = y1 - y0 + 1

// Square crop centred on the tile, with headroom so the glow is not clipped.
const side = Math.round(Math.max(tileW, tileH) * 1.06)
const cx = Math.round((x0 + x1) / 2)
const cy = Math.round((y0 + y1) / 2)
const sx = Math.max(0, Math.min(w - side, cx - Math.round(side / 2)))
const sy = Math.max(0, Math.min(h - side, cy - Math.round(side / 2)))

console.log(`source ${w}x${h}`)
console.log(`tile   x ${x0}..${x1}  y ${y0}..${y1}  (${tileW}x${tileH})`)
console.log(`crop   ${side}x${side} at (${sx},${sy})`)

// --- render each size via repeated halving --------------------------------
function renderAt(target) {
  let cur = createCanvas(side, side)
  let ctx = cur.getContext('2d')
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(img, sx, sy, side, side, 0, 0, side, side)

  let size = side
  while (size > target * 2) {
    const next = Math.max(target, Math.round(size / 2))
    const c = createCanvas(next, next)
    const cctx = c.getContext('2d')
    cctx.imageSmoothingEnabled = true
    cctx.imageSmoothingQuality = 'high'
    cctx.drawImage(cur, 0, 0, size, size, 0, 0, next, next)
    cur = c
    size = next
  }

  const out = createCanvas(target, target)
  const octx = out.getContext('2d')
  octx.imageSmoothingEnabled = true
  octx.imageSmoothingQuality = 'high'
  octx.drawImage(cur, 0, 0, size, size, 0, 0, target, target)
  return out.toBuffer('image/png')
}

const pngs = SIZES.map((s) => ({ size: s, buf: renderAt(s) }))
for (const p of pngs) console.log(`  ${String(p.size).padStart(3)}px  ${String(p.buf.length).padStart(7)} bytes`)

// --- assemble the .ico ----------------------------------------------------
// Entries hold PNG data directly (supported since Vista, and what modern
// tooling emits). Header is 6 bytes, then one 16-byte directory entry each.
const header = Buffer.alloc(6)
header.writeUInt16LE(0, 0) // reserved
header.writeUInt16LE(1, 2) // 1 = icon
header.writeUInt16LE(pngs.length, 4)

const entries = []
let offset = 6 + pngs.length * 16
for (const { size, buf } of pngs) {
  const e = Buffer.alloc(16)
  e.writeUInt8(size >= 256 ? 0 : size, 0) // 0 means 256
  e.writeUInt8(size >= 256 ? 0 : size, 1)
  e.writeUInt8(0, 2) // palette count
  e.writeUInt8(0, 3) // reserved
  e.writeUInt16LE(1, 4) // colour planes
  e.writeUInt16LE(32, 6) // bits per pixel
  e.writeUInt32LE(buf.length, 8)
  e.writeUInt32LE(offset, 12)
  entries.push(e)
  offset += buf.length
}

mkdirSync(OUT.replace(/[/\\][^/\\]+$/, ''), { recursive: true })
writeFileSync(OUT, Buffer.concat([header, ...entries, ...pngs.map((p) => p.buf)]))
console.log(`\nwrote ${OUT} (${Buffer.concat([header, ...entries, ...pngs.map((p) => p.buf)]).length} bytes, ${pngs.length} sizes)`)
