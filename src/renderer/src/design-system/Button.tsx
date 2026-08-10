import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { Icon, type IconName } from './Icon'
import { cn } from './utils'

export type ButtonVariant =
  | 'default'
  | 'primary'
  | 'accent'
  | 'success'
  | 'warning'
  | 'danger'
  | 'ghost'

export type ButtonSize = 'xs' | 'sm' | 'md' | 'lg'

export interface ButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  variant?: ButtonVariant
  size?: ButtonSize
  /** Leading glyph. Pair with `children` omitted for an icon-only button. */
  icon?: IconName
  /** Trailing glyph, e.g. a chevron on a "next" action. */
  trailingIcon?: IconName
  /** Swaps the leading glyph for a spinner and blocks interaction. */
  busy?: boolean
  block?: boolean
  pill?: boolean
  children?: ReactNode
}

/**
 * The app's primary interactive surface: a slab of polished glass that lifts
 * toward the cursor, catches a sheen sweeping across it, and compresses on
 * press. All of that lives in CSS (`.cx-btn`); this component only maps props
 * onto classes and keeps the label above the sheen layer.
 */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = 'default',
    size = 'md',
    icon,
    trailingIcon,
    busy = false,
    block = false,
    pill = false,
    className,
    children,
    disabled,
    ...rest
  },
  ref
) {
  const iconOnly = !children
  const glyphSize = size === 'xs' ? 12 : size === 'sm' ? 13 : size === 'lg' ? 17 : 15

  return (
    <button
      ref={ref}
      type="button"
      disabled={disabled || busy}
      className={cn(
        'cx-btn',
        'cx-gloss',
        'cx-sheen',
        variant !== 'default' && `cx-btn--${variant}`,
        size !== 'md' && `cx-btn--${size}`,
        iconOnly && 'cx-btn--icon',
        block && 'cx-btn--block',
        pill && 'cx-btn--pill',
        busy && 'cx-btn--busy',
        className
      )}
      {...rest}
    >
      <span className="cx-btn__label">
        {busy ? (
          <span className="cx-btn__spinner" />
        ) : (
          icon && (
            <span className="cx-btn__icon">
              <Icon name={icon} size={glyphSize} />
            </span>
          )
        )}
        {children}
        {trailingIcon && !busy && (
          <span className="cx-btn__icon">
            <Icon name={trailingIcon} size={glyphSize} />
          </span>
        )}
      </span>
    </button>
  )
})

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  icon: IconName
  size?: number
  danger?: boolean
  label: string
}

/** A borderless glyph button for toolbars and table rows. */
export function IconButton({
  icon,
  size = 15,
  danger = false,
  label,
  className,
  ...rest
}: IconButtonProps): JSX.Element {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={cn('cx-iconbtn', danger && 'cx-iconbtn--danger', className)}
      {...rest}
    >
      <Icon name={icon} size={size} />
    </button>
  )
}
