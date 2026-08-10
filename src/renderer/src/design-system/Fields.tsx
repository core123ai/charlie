import {
  forwardRef,
  useMemo,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes
} from 'react'
import { Icon } from './Icon'
import { cn, nextId } from './utils'

// ---------------------------------------------------------------------------
// Field wrapper — label + hint + error, shared by every control.
// ---------------------------------------------------------------------------

export interface FieldProps {
  label?: ReactNode
  hint?: ReactNode
  error?: ReactNode
  /** Rendered to the right of the label, e.g. a character counter. */
  aside?: ReactNode
  htmlFor?: string
  children: ReactNode
  className?: string
}

export function Field({
  label,
  hint,
  error,
  aside,
  htmlFor,
  children,
  className
}: FieldProps): JSX.Element {
  return (
    <div className={cn('cx-field', className)}>
      {(label || aside) && (
        <label className="cx-field__label" htmlFor={htmlFor}>
          {label}
          {aside && <span style={{ marginLeft: 'auto', color: 'var(--text-tertiary)' }}>{aside}</span>}
        </label>
      )}
      {children}
      {error ? (
        <div className="cx-field__error">{error}</div>
      ) : (
        hint && <div className="cx-field__hint">{hint}</div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Text input
// ---------------------------------------------------------------------------

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  invalid?: boolean
  small?: boolean
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { invalid, small, className, ...rest },
  ref
) {
  return (
    <input
      ref={ref}
      className={cn('cx-input', invalid && 'cx-input--invalid', small && 'cx-input--sm', className)}
      {...rest}
    />
  )
})

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  invalid?: boolean
}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(function Textarea(
  { invalid, className, ...rest },
  ref
) {
  return (
    <textarea
      ref={ref}
      className={cn('cx-textarea', 'cx-scroll', invalid && 'cx-textarea--invalid', className)}
      {...rest}
    />
  )
})

export interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  children: ReactNode
}

export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select(
  { className, children, ...rest },
  ref
) {
  return (
    <select ref={ref} className={cn('cx-select', className)} {...rest}>
      {children}
    </select>
  )
})

// ---------------------------------------------------------------------------
// Search box
// ---------------------------------------------------------------------------

export interface SearchInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
  onClear?: () => void
}

export function SearchInput({ className, value, onClear, ...rest }: SearchInputProps): JSX.Element {
  return (
    <div className={cn('cx-search', className)}>
      <span className="cx-search__icon">
        <Icon name="search" size={14} />
      </span>
      <input type="search" className="cx-input" value={value} {...rest} />
      {onClear && value ? (
        <button
          type="button"
          className="cx-iconbtn"
          onClick={onClear}
          aria-label="Clear search"
          style={{ position: 'absolute', right: 3, width: 26, height: 26 }}
        >
          <Icon name="x" size={12} />
        </button>
      ) : null}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Switch
// ---------------------------------------------------------------------------

export interface SwitchProps {
  checked: boolean
  onChange: (checked: boolean) => void
  label?: ReactNode
  disabled?: boolean
  id?: string
}

export function Switch({ checked, onChange, label, disabled, id }: SwitchProps): JSX.Element {
  const inputId = useMemo(() => id ?? nextId('switch'), [id])
  return (
    <label className="cx-switch" htmlFor={inputId} data-disabled={disabled || undefined}>
      <input
        id={inputId}
        type="checkbox"
        role="switch"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span className="cx-switch__track">
        <span className="cx-switch__thumb" />
      </span>
      {label && <span className="cx-switch__label">{label}</span>}
    </label>
  )
}

// ---------------------------------------------------------------------------
// Slider
// ---------------------------------------------------------------------------

export interface SliderProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'onChange'> {
  value: number
  onChange: (value: number) => void
}

export function Slider({ value, onChange, className, ...rest }: SliderProps): JSX.Element {
  return (
    <input
      type="range"
      className={cn('cx-slider', className)}
      value={value}
      onChange={(e) => onChange(Number(e.target.value))}
      {...rest}
    />
  )
}

// ---------------------------------------------------------------------------
// Color picker — a row of preset glass swatches plus a native fallback.
// ---------------------------------------------------------------------------

/** Palette tuned so every swatch stays legible as a calendar tile tint. */
export const CLASS_COLORS = [
  '#3b82f6',
  '#6366f1',
  '#8b5cf6',
  '#a855f7',
  '#ec4899',
  '#f43f5e',
  '#f97316',
  '#eab308',
  '#22c55e',
  '#14b8a6',
  '#06b6d4',
  '#64748b'
]

export function ColorPicker({
  value,
  onChange
}: {
  value: string
  onChange: (color: string) => void
}): JSX.Element {
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--space-2)' }}>
      {CLASS_COLORS.map((color) => {
        const active = color.toLowerCase() === value.toLowerCase()
        return (
          <button
            key={color}
            type="button"
            aria-label={`Use color ${color}`}
            aria-pressed={active}
            onClick={() => onChange(color)}
            style={{
              width: 26,
              height: 26,
              borderRadius: 'var(--radius-sm)',
              cursor: 'pointer',
              background: `linear-gradient(150deg, ${color}, ${color}cc)`,
              border: active ? '2px solid var(--text-strong)' : '1px solid var(--edge-soft)',
              boxShadow: active
                ? `var(--shadow-md), 0 0 0 3px ${color}44`
                : 'var(--shadow-xs), var(--inset-gloss)',
              transform: active ? 'scale(1.08)' : undefined,
              transition: 'transform var(--dur-fast) var(--ease-spring), box-shadow var(--dur-fast) var(--ease-glass)'
            }}
          />
        )
      })}
    </div>
  )
}
