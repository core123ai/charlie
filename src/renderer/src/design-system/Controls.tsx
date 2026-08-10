import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Icon, type IconName } from './Icon'
import { cn } from './utils'

// ---------------------------------------------------------------------------
// Segmented control — the sliding-pill toggle used for tone, views, ranges.
// ---------------------------------------------------------------------------

export interface SegmentedOption<T extends string> {
  value: T
  label: ReactNode
  icon?: IconName
}

export interface SegmentedProps<T extends string> {
  options: SegmentedOption<T>[]
  value: T
  onChange: (value: T) => void
  className?: string
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  className
}: SegmentedProps<T>): JSX.Element {
  const containerRef = useRef<HTMLDivElement>(null)
  const [thumb, setThumb] = useState<{ left: number; width: number } | null>(null)

  // The pill is positioned from measured DOM rather than flex math so it lands
  // exactly on labels of differing widths.
  useLayoutEffect(() => {
    const container = containerRef.current
    if (!container) return
    const index = options.findIndex((o) => o.value === value)
    const active = container.querySelectorAll<HTMLButtonElement>('.cx-segmented__option')[index]
    if (!active) return
    setThumb({ left: active.offsetLeft, width: active.offsetWidth })
  }, [value, options])

  return (
    <div ref={containerRef} className={cn('cx-segmented', className)} role="tablist">
      {thumb && (
        <span className="cx-segmented__thumb" style={{ left: thumb.left, width: thumb.width }} />
      )}
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="tab"
          aria-selected={option.value === value}
          className={cn(
            'cx-segmented__option',
            option.value === value && 'cx-segmented__option--active'
          )}
          onClick={() => onChange(option.value)}
        >
          {option.icon && <Icon name={option.icon} size={13} />}
          {option.label}
        </button>
      ))}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Tabs
// ---------------------------------------------------------------------------

export interface TabsProps<T extends string> {
  tabs: { value: T; label: ReactNode; badge?: ReactNode }[]
  value: T
  onChange: (value: T) => void
  className?: string
}

export function Tabs<T extends string>({ tabs, value, onChange, className }: TabsProps<T>): JSX.Element {
  return (
    <div className={cn('cx-tabs', className)} role="tablist">
      {tabs.map((tab) => (
        <button
          key={tab.value}
          type="button"
          role="tab"
          aria-selected={tab.value === value}
          className={cn('cx-tab', tab.value === value && 'cx-tab--active')}
          onClick={() => onChange(tab.value)}
        >
          {tab.label}
          {tab.badge != null && (
            <span style={{ marginLeft: 'var(--space-2)', color: 'var(--text-tertiary)' }}>
              {tab.badge}
            </span>
          )}
        </button>
      ))}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Progress
// ---------------------------------------------------------------------------

export interface ProgressProps {
  /** 0-1. */
  value: number
  tone?: 'accent' | 'success' | 'warning'
  /** Adds the travelling shimmer used while a batch is running. */
  active?: boolean
  large?: boolean
  className?: string
}

export function Progress({
  value,
  tone = 'accent',
  active = false,
  large = false,
  className
}: ProgressProps): JSX.Element {
  const pct = Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0)) * 100
  return (
    <div
      className={cn(
        'cx-progress',
        tone !== 'accent' && `cx-progress--${tone}`,
        active && 'cx-progress--active',
        large && 'cx-progress--lg',
        className
      )}
      role="progressbar"
      aria-valuenow={Math.round(pct)}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <div className="cx-progress__fill" style={{ width: `${pct}%` }} />
    </div>
  )
}

export interface ProgressRingProps {
  /** 0-1. */
  value: number
  size?: number
  thickness?: number
  color?: string
  children?: ReactNode
}

/** Circular progress with the value rendered in the middle. */
export function ProgressRing({
  value,
  size = 68,
  thickness = 6,
  color,
  children
}: ProgressRingProps): JSX.Element {
  const pct = Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0))
  const radius = (size - thickness) / 2
  const circumference = 2 * Math.PI * radius

  return (
    <div style={{ position: 'relative', width: size, height: size, flex: 'none' }}>
      <svg className="cx-ring" width={size} height={size}>
        <circle
          className="cx-ring__track"
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          strokeWidth={thickness}
        />
        <circle
          className="cx-ring__fill"
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          strokeWidth={thickness}
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - pct)}
          style={color ? { stroke: color, filter: `drop-shadow(0 0 5px ${color}66)` } : undefined}
        />
      </svg>
      <div
        style={{
          position: 'absolute',
          inset: 0,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          flexDirection: 'column',
          fontSize: 'var(--text-sm)',
          fontWeight: 'var(--weight-semibold)',
          color: 'var(--text-strong)'
        }}
      >
        {children ?? `${Math.round(pct * 100)}%`}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Tooltip — hover/focus, positioned against the viewport.
// ---------------------------------------------------------------------------

export interface TooltipProps {
  content: ReactNode
  children: ReactNode
  placement?: 'top' | 'bottom'
  delay?: number
}

export function Tooltip({ content, children, placement = 'top', delay = 320 }: TooltipProps): JSX.Element {
  const wrapRef = useRef<HTMLSpanElement>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout>>()
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null)

  useEffect(() => () => clearTimeout(timerRef.current), [])

  const show = (): void => {
    timerRef.current = setTimeout(() => {
      const rect = wrapRef.current?.getBoundingClientRect()
      if (!rect) return
      setPos({
        top: placement === 'top' ? rect.top - 8 : rect.bottom + 8,
        left: rect.left + rect.width / 2
      })
    }, delay)
  }

  const hide = (): void => {
    clearTimeout(timerRef.current)
    setPos(null)
  }

  return (
    <>
      <span
        ref={wrapRef}
        onMouseEnter={show}
        onMouseLeave={hide}
        onFocus={show}
        onBlur={hide}
        style={{ display: 'inline-flex', minWidth: 0 }}
      >
        {children}
      </span>
      {pos && (
        <div
          role="tooltip"
          className="cx-tooltip"
          style={{
            top: pos.top,
            left: pos.left,
            transform: `translate(-50%, ${placement === 'top' ? '-100%' : '0'})`
          }}
        >
          {content}
        </div>
      )}
    </>
  )
}
