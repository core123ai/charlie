import { useEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Button, IconButton } from './Button'
import { cn } from './utils'

export interface ModalProps {
  open: boolean
  onClose: () => void
  title?: ReactNode
  description?: ReactNode
  size?: 'sm' | 'md' | 'lg' | 'xl'
  footer?: ReactNode
  /** Suppresses close-on-backdrop-click for destructive confirmations. */
  dismissible?: boolean
  children?: ReactNode
}

export function Modal({
  open,
  onClose,
  title,
  description,
  size = 'md',
  footer,
  dismissible = true,
  children
}: ModalProps): JSX.Element | null {
  const panelRef = useRef<HTMLDivElement>(null)

  // Escape closes; focus moves into the dialog so the keyboard doesn't stay
  // stranded on the element behind the overlay.
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && dismissible) {
        e.stopPropagation()
        onClose()
      }
    }
    document.addEventListener('keydown', onKey)
    const focusTimer = setTimeout(() => {
      const target = panelRef.current?.querySelector<HTMLElement>(
        'input, textarea, select, button:not([aria-label="Close"])'
      )
      target?.focus()
    }, 60)
    return () => {
      document.removeEventListener('keydown', onKey)
      clearTimeout(focusTimer)
    }
  }, [open, dismissible, onClose])

  if (!open) return null

  return createPortal(
    <div
      className="cx-overlay"
      onMouseDown={(e) => {
        if (dismissible && e.target === e.currentTarget) onClose()
      }}
    >
      <div
        ref={panelRef}
        className={cn('cx-modal', 'cx-gloss', size !== 'md' && `cx-modal--${size}`)}
        role="dialog"
        aria-modal="true"
      >
        {(title || dismissible) && (
          <header className="cx-modal__header">
            <div style={{ minWidth: 0, flex: 1 }}>
              {title && <div className="cx-modal__title">{title}</div>}
              {description && <div className="cx-modal__description">{description}</div>}
            </div>
            {dismissible && (
              <IconButton icon="x" label="Close" onClick={onClose} className="cx-modal__close" />
            )}
          </header>
        )}
        <div className="cx-modal__body cx-scroll">{children}</div>
        {footer && <footer className="cx-modal__footer">{footer}</footer>}
      </div>
    </div>,
    document.body
  )
}

export interface DrawerProps {
  open: boolean
  onClose: () => void
  width?: number
  children?: ReactNode
}

/** Right-hand slide-over, used for the grading review pane. */
export function Drawer({ open, onClose, width, children }: DrawerProps): JSX.Element | null {
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null

  return createPortal(
    <div
      className="cx-overlay"
      style={{ padding: 0, justifyContent: 'flex-end' }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <aside
        className="cx-drawer cx-gloss"
        role="dialog"
        aria-modal="true"
        style={width ? { width: `min(100%, ${width}px)` } : undefined}
      >
        {children}
      </aside>
    </div>,
    document.body
  )
}

export interface ConfirmProps {
  open: boolean
  title: string
  message: ReactNode
  confirmLabel?: string
  cancelLabel?: string
  destructive?: boolean
  busy?: boolean
  onConfirm: () => void
  onCancel: () => void
}

/** Shared confirmation dialog so destructive actions look identical everywhere. */
export function Confirm({
  open,
  title,
  message,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  destructive = false,
  busy = false,
  onConfirm,
  onCancel
}: ConfirmProps): JSX.Element {
  return (
    <Modal
      open={open}
      onClose={onCancel}
      title={title}
      size="sm"
      dismissible={!busy}
      footer={
        <>
          <Button variant="ghost" onClick={onCancel} disabled={busy}>
            {cancelLabel}
          </Button>
          <Button
            variant={destructive ? 'danger' : 'primary'}
            onClick={onConfirm}
            busy={busy}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div style={{ fontSize: 'var(--text-sm)', color: 'var(--text-secondary)', lineHeight: 'var(--leading-normal)' }}>
        {message}
      </div>
    </Modal>
  )
}
