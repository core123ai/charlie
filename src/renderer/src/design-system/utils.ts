/** Tiny classname joiner — the whole app's styling is plain CSS classes. */
export function cn(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(' ')
}

/** Stable ids for label/aria wiring without pulling in a dependency. */
let idCounter = 0
export function nextId(prefix = 'cx'): string {
  idCounter += 1
  return `${prefix}-${idCounter}`
}

/**
 * Derives a readable text color for an arbitrary class color, so class chips
 * stay legible whether the teacher picked pale yellow or deep navy.
 */
export function readableOn(hex: string): string {
  const h = hex.replace('#', '')
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h
  const r = parseInt(full.slice(0, 2), 16)
  const g = parseInt(full.slice(2, 4), 16)
  const b = parseInt(full.slice(4, 6), 16)
  if ([r, g, b].some(Number.isNaN)) return '#ffffff'
  // Relative luminance, sRGB coefficients.
  const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255
  return lum > 0.62 ? '#101a2e' : '#ffffff'
}

/** `#3b82f6` -> `59 130 246`, for use inside rgb(... / alpha). */
export function hexToRgbTriplet(hex: string): string {
  const h = hex.replace('#', '')
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h
  const r = parseInt(full.slice(0, 2), 16) || 0
  const g = parseInt(full.slice(2, 4), 16) || 0
  const b = parseInt(full.slice(4, 6), 16) || 0
  return `${r} ${g} ${b}`
}

export function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n))
}
