import type { HTMLAttributes, ReactNode } from 'react'
import { Icon, type IconName } from './Icon'
import { cn } from './utils'

// ---------------------------------------------------------------------------
// Panel — the structural container every screen is built from.
// ---------------------------------------------------------------------------

// `title` is a rich node here, not the DOM's tooltip string attribute.
export interface PanelProps extends Omit<HTMLAttributes<HTMLDivElement>, 'title'> {
  title?: ReactNode
  subtitle?: ReactNode
  icon?: IconName
  actions?: ReactNode
  footer?: ReactNode
  /** Removes body padding for tables and calendars that manage their own. */
  flush?: boolean
  /** Makes the body the scroll container instead of the page. */
  scrollBody?: boolean
  children?: ReactNode
}

export function Panel({
  title,
  subtitle,
  icon,
  actions,
  footer,
  flush = false,
  scrollBody = false,
  className,
  children,
  ...rest
}: PanelProps): JSX.Element {
  return (
    <section className={cn('cx-panel', 'cx-gloss', className)} {...rest}>
      {(title || actions) && (
        <header className="cx-panel__header">
          {icon && (
            <span style={{ display: 'flex', color: 'var(--accent)' }}>
              <Icon name={icon} size={17} />
            </span>
          )}
          <div style={{ minWidth: 0 }}>
            {title && <div className="cx-panel__title cx-truncate">{title}</div>}
            {subtitle && <div className="cx-panel__subtitle cx-truncate">{subtitle}</div>}
          </div>
          {actions && <div className="cx-panel__actions">{actions}</div>}
        </header>
      )}
      <div
        className={cn(
          'cx-panel__body',
          flush && 'cx-panel__body--flush',
          scrollBody && 'cx-scroll'
        )}
      >
        {children}
      </div>
      {footer && <footer className="cx-panel__footer">{footer}</footer>}
    </section>
  )
}

// ---------------------------------------------------------------------------
// Card
// ---------------------------------------------------------------------------

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  interactive?: boolean
  selected?: boolean
  /** Draws a glowing color bar down the leading edge (class color coding). */
  accentColor?: string
  children?: ReactNode
}

export function Card({
  interactive = false,
  selected = false,
  accentColor,
  className,
  style,
  children,
  ...rest
}: CardProps): JSX.Element {
  return (
    <div
      className={cn(
        'cx-card',
        'cx-gloss',
        interactive && 'cx-card--interactive cx-sheen',
        selected && 'cx-card--selected',
        accentColor && 'cx-card--accented',
        className
      )}
      style={accentColor ? { ...style, ['--card-accent' as string]: accentColor } : style}
      {...rest}
    >
      {children}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Small shared bits
// ---------------------------------------------------------------------------

export type BadgeTone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger' | 'violet'

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone
  /** Prefixes a glowing dot — useful for status ("Grading", "Finalized"). */
  dot?: boolean
  children?: ReactNode
}

export function Badge({
  tone = 'neutral',
  dot = false,
  className,
  children,
  ...rest
}: BadgeProps): JSX.Element {
  return (
    <span
      className={cn('cx-badge', tone !== 'neutral' && `cx-badge--${tone}`, className)}
      {...rest}
    >
      {dot && <span className="cx-badge__dot" />}
      {children}
    </span>
  )
}

export interface ChipProps {
  children: ReactNode
  onRemove?: () => void
  className?: string
}

export function Chip({ children, onRemove, className }: ChipProps): JSX.Element {
  return (
    <span className={cn('cx-chip', className)}>
      {children}
      {onRemove && (
        <button type="button" className="cx-chip__close" onClick={onRemove} aria-label="Remove filter">
          <Icon name="x" size={10} strokeWidth={2.2} />
        </button>
      )}
    </span>
  )
}

export function SectionLabel({ children }: { children: ReactNode }): JSX.Element {
  return <div className="cx-section-label">{children}</div>
}

export function Divider({ vertical = false }: { vertical?: boolean }): JSX.Element {
  return <hr className={cn('cx-divider', vertical && 'cx-divider--vertical')} />
}

// ---------------------------------------------------------------------------
// Stat readout
// ---------------------------------------------------------------------------

export interface StatProps {
  label: ReactNode
  value: ReactNode
  /** Signed change; renders a colored arrow and the magnitude. */
  delta?: number | null
  deltaSuffix?: string
  /** Inverts delta coloring for metrics where lower is better (e.g. cost). */
  lowerIsBetter?: boolean
}

export function Stat({
  label,
  value,
  delta,
  deltaSuffix = '',
  lowerIsBetter = false
}: StatProps): JSX.Element {
  const dir = delta == null || Math.abs(delta) < 0.05 ? 'flat' : delta > 0 ? 'up' : 'down'
  const good = lowerIsBetter ? dir === 'down' : dir === 'up'
  const toneClass = dir === 'flat' ? 'flat' : good ? 'up' : 'down'

  return (
    <div className="cx-stat">
      <div className="cx-stat__value">{value}</div>
      <div className="cx-row" style={{ gap: 'var(--space-2)' }}>
        <span className="cx-stat__label">{label}</span>
        {delta != null && dir !== 'flat' && (
          <span className={cn('cx-stat__delta', `cx-stat__delta--${toneClass}`)}>
            <Icon name={dir === 'up' ? 'trendingUp' : 'trendingDown'} size={12} />
            {Math.abs(delta).toFixed(1)}
            {deltaSuffix}
          </span>
        )}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Empty state & skeleton
// ---------------------------------------------------------------------------

export interface EmptyStateProps {
  icon?: IconName
  title: string
  message?: ReactNode
  action?: ReactNode
}

export function EmptyState({ icon = 'fileText', title, message, action }: EmptyStateProps): JSX.Element {
  return (
    <div className="cx-empty cx-fade">
      <div className="cx-empty__glyph">
        <Icon name={icon} size={26} />
      </div>
      <div className="cx-empty__title">{title}</div>
      {message && <div className="cx-empty__message">{message}</div>}
      {action && <div style={{ marginTop: 'var(--space-2)' }}>{action}</div>}
    </div>
  )
}

export function Skeleton({
  width = '100%',
  height = 14,
  radius
}: {
  width?: number | string
  height?: number | string
  radius?: number | string
}): JSX.Element {
  return <div className="cx-skeleton" style={{ width, height, borderRadius: radius }} />
}
