/**
 * A single stroke-consistent icon set drawn inline.
 *
 * Charlie deliberately avoids an icon dependency: a 24px/1.6-stroke grid tuned
 * by hand keeps the glyphs feeling like part of the glass rather than pasted on,
 * and it costs nothing at runtime.
 */
import type { SVGProps } from 'react'

export type IconName =
  | 'dashboard'
  | 'rubric'
  | 'upload'
  | 'binder'
  | 'analytics'
  | 'calendar'
  | 'settings'
  | 'sparkles'
  | 'plus'
  | 'minus'
  | 'search'
  | 'x'
  | 'check'
  | 'checkCircle'
  | 'chevronRight'
  | 'chevronLeft'
  | 'chevronDown'
  | 'chevronUp'
  | 'arrowRight'
  | 'arrowUp'
  | 'arrowDown'
  | 'trash'
  | 'edit'
  | 'copy'
  | 'download'
  | 'printer'
  | 'save'
  | 'refresh'
  | 'play'
  | 'filter'
  | 'more'
  | 'eye'
  | 'externalLink'
  | 'alert'
  | 'info'
  | 'clock'
  | 'user'
  | 'users'
  | 'fileText'
  | 'image'
  | 'folder'
  | 'dollar'
  | 'trendingUp'
  | 'trendingDown'
  | 'grip'
  | 'flag'
  | 'key'
  | 'sun'
  | 'moon'
  | 'scale'
  | 'flame'
  | 'bookOpen'
  | 'listChecks'
  | 'messageSquare'
  | 'split'
  | 'wand'

/** Path data only — the wrapper supplies sizing, stroke, and color. */
const PATHS: Record<IconName, string> = {
  dashboard: 'M3 3h7v8H3zM14 3h7v5h-7zM14 12h7v9h-7zM3 15h7v6H3z',
  rubric: 'M4 5h16M4 12h16M4 19h10M2.5 5l0 0M2.5 12l0 0',
  upload: 'M12 16V4M12 4 7.5 8.5M12 4l4.5 4.5M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3',
  binder: 'M5 4h13a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5zM5 4a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1M8 8h8M8 12h8M8 16h5',
  analytics: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
  calendar: 'M4 6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1zM4 9h16M8 2v4M16 2v4',
  settings:
    'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.6 1.6 0 0 0 .32 1.77l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.6 1.6 0 0 0-1.77-.32 1.6 1.6 0 0 0-1 1.47V21a2 2 0 1 1-4 0v-.1A1.6 1.6 0 0 0 9.1 19.4a1.6 1.6 0 0 0-1.77.32l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.6 1.6 0 0 0 .32-1.77 1.6 1.6 0 0 0-1.47-1H3a2 2 0 1 1 0-4h.1A1.6 1.6 0 0 0 4.6 9.1a1.6 1.6 0 0 0-.32-1.77l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.6 1.6 0 0 0 1.77.32H9.1a1.6 1.6 0 0 0 1-1.47V3a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 1 1.47 1.6 1.6 0 0 0 1.77-.32l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.6 1.6 0 0 0-.32 1.77V9.1a1.6 1.6 0 0 0 1.47 1H21a2 2 0 1 1 0 4h-.1a1.6 1.6 0 0 0-1.47 1z',
  sparkles:
    'M12 3l1.6 4.4L18 9l-4.4 1.6L12 15l-1.6-4.4L6 9l4.4-1.6zM18.5 14.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8zM5 15l.6 1.7L7.3 17l-1.7.6L5 19.3l-.6-1.7L2.7 17l1.7-.6z',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4',
  x: 'M6 6l12 12M18 6L6 18',
  check: 'M4 12.5 9 17.5 20 6.5',
  checkCircle: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM8 12.2l2.8 2.8L16 9.5',
  chevronRight: 'M9 5l7 7-7 7',
  chevronLeft: 'M15 5l-7 7 7 7',
  chevronDown: 'M5 9l7 7 7-7',
  chevronUp: 'M5 15l7-7 7 7',
  arrowRight: 'M4 12h15M13 6l6 6-6 6',
  arrowUp: 'M12 20V5M6 11l6-6 6 6',
  arrowDown: 'M12 4v15M6 13l6 6 6-6',
  trash: 'M4 7h16M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M6 7l1 13a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-13M10 11v6M14 11v6',
  edit: 'M4 20h4L19 9a2.1 2.1 0 0 0-3-3L5 17v3zM14.5 6.5l3 3',
  copy: 'M9 9a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-8a2 2 0 0 1-2-2zM5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1',
  download: 'M12 4v12M7.5 11.5 12 16l4.5-4.5M4 17v2a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-2',
  printer: 'M7 9V4a1 1 0 0 1 1-1h8a1 1 0 0 1 1 1v5M7 18H5a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-2M7 14h10v7H7z',
  save: 'M5 3h11l4 4v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM8 3v6h7V3M8 21v-6h8v6',
  refresh: 'M20 12a8 8 0 1 1-2.6-5.9M20 4v5h-5',
  play: 'M7 4.5 19 12 7 19.5z',
  filter: 'M3 5h18l-7 8v6l-4 2v-8z',
  more: 'M6 12h.01M12 12h.01M18 12h.01',
  eye: 'M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  externalLink: 'M14 4h6v6M20 4l-8.5 8.5M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5',
  alert: 'M12 3.5 22 20H2zM12 10v4M12 17.2h.01',
  info: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v5M12 8h.01',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5.2l3.2 2',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4.5 20a7.5 7.5 0 0 1 15 0',
  users: 'M9 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 20a7 7 0 0 1 14 0M16.5 4.4a4 4 0 0 1 0 7.2M18 13.6a7 7 0 0 1 4 6.4',
  fileText: 'M6 3h8l5 5v13a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM14 3v5h5M8.5 13h7M8.5 17h5',
  image: 'M4 5a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1zM9 10a1.6 1.6 0 1 0 0-3.2A1.6 1.6 0 0 0 9 10zM4 16.5l4.5-4.5L14 17.5M14 17.5 17 14.5l3 3',
  folder: 'M3 6a1 1 0 0 1 1-1h5l2 2.5h8a1 1 0 0 1 1 1V19a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z',
  dollar: 'M12 2v20M16.5 6.5A4 4 0 0 0 13 5h-2a3.2 3.2 0 0 0 0 6.4h2.4a3.3 3.3 0 0 1 0 6.6H11a4 4 0 0 1-3.5-1.5',
  trendingUp: 'M3 17 9.5 10.5 13.5 14.5 21 7M21 7h-5.5M21 7v5.5',
  trendingDown: 'M3 7 9.5 13.5 13.5 9.5 21 17M21 17h-5.5M21 17v-5.5',
  grip: 'M9 6h.01M9 12h.01M9 18h.01M15 6h.01M15 12h.01M15 18h.01',
  flag: 'M5 21V4M5 4h12l-2.5 4L17 12H5',
  key: 'M15.5 13a5 5 0 1 0-4.4-2.6L3 18.5V21h3l1-1v-2h2v-2h2l1.1-1.1c.7.4 1.5.6 2.4.6z',
  sun: 'M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM12 1.5v2.5M12 20v2.5M3.8 3.8l1.8 1.8M18.4 18.4l1.8 1.8M1.5 12H4M20 12h2.5M3.8 20.2l1.8-1.8M18.4 5.6l1.8-1.8',
  moon: 'M20.5 14.5A8.5 8.5 0 0 1 9.5 3.5a8.5 8.5 0 1 0 11 11z',
  scale: 'M12 3v18M7 21h10M4 8h16M4 8l-2.5 6a3.5 3.5 0 0 0 5 0zM20 8l2.5 6a3.5 3.5 0 0 1-5 0zM12 5.5 4 8M12 5.5 20 8',
  flame: 'M12 22a6 6 0 0 0 6-6c0-4-3-5.5-3-9 0 0-3 1.5-3 5 0-1.5-1-3-2.5-4C9.5 10 6 11.5 6 16a6 6 0 0 0 6 6z',
  bookOpen: 'M12 6.5C10.5 5 8 4.5 3 4.5v13c5 0 7.5.5 9 2 1.5-1.5 4-2 9-2v-13c-5 0-7.5.5-9 2zM12 6.5v15',
  listChecks: 'M3 6l2 2 3-3.5M3 13l2 2 3-3.5M3 20l2 2 3-3.5M11 6h10M11 14h10M11 21h7',
  messageSquare: 'M4 5a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9l-5 4z',
  split: 'M6 3v18M18 3v18M11 8l-2.5 4L11 16M13 8l2.5 4L13 16',
  wand: 'M4 20 16 8M14.5 3.5l1 2.5 2.5 1-2.5 1-1 2.5-1-2.5-2.5-1 2.5-1zM20 13l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z'
}

/** Glyphs whose shapes read better filled than stroked. */
const FILLED: Partial<Record<IconName, boolean>> = {
  play: true,
  sparkles: true
}

/** Glyphs drawn as dots, which need round caps and no visible length. */
const DOTTED: Partial<Record<IconName, boolean>> = {
  more: true,
  grip: true
}

export interface IconProps extends Omit<SVGProps<SVGSVGElement>, 'name'> {
  name: IconName
  size?: number
  strokeWidth?: number
}

export function Icon({ name, size = 16, strokeWidth, ...rest }: IconProps): JSX.Element {
  const filled = FILLED[name]
  const dotted = DOTTED[name]
  // Thin strokes disappear at small sizes; scale weight with the glyph.
  const weight = strokeWidth ?? (dotted ? 2.4 : size <= 14 ? 1.75 : size >= 28 ? 1.4 : 1.6)

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth={weight}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      <path d={PATHS[name]} />
    </svg>
  )
}
