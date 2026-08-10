import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode
} from 'react'
import { createPortal } from 'react-dom'
import { Icon, type IconName } from './Icon'
import { IconButton } from './Button'
import { cn } from './utils'

export type ToastTone = 'info' | 'success' | 'warning' | 'error'

export interface ToastOptions {
  title: string
  message?: ReactNode
  tone?: ToastTone
  /** Milliseconds before auto-dismiss; 0 pins the toast until dismissed. */
  duration?: number
  action?: { label: string; onClick: () => void }
}

interface ToastRecord extends ToastOptions {
  id: number
}

interface ToastApi {
  push: (options: ToastOptions) => number
  dismiss: (id: number) => void
  success: (title: string, message?: ReactNode) => number
  error: (title: string, message?: ReactNode) => number
  info: (title: string, message?: ReactNode) => number
  warning: (title: string, message?: ReactNode) => number
}

const ToastContext = createContext<ToastApi | null>(null)

const TONE_ICON: Record<ToastTone, IconName> = {
  info: 'info',
  success: 'checkCircle',
  warning: 'alert',
  error: 'alert'
}

export function ToastProvider({ children }: { children: ReactNode }): JSX.Element {
  const [toasts, setToasts] = useState<ToastRecord[]>([])
  const nextIdRef = useRef(1)
  const timersRef = useRef(new Map<number, ReturnType<typeof setTimeout>>())

  const dismiss = useCallback((id: number) => {
    const timer = timersRef.current.get(id)
    if (timer) {
      clearTimeout(timer)
      timersRef.current.delete(id)
    }
    setToasts((prev) => prev.filter((t) => t.id !== id))
  }, [])

  const push = useCallback(
    (options: ToastOptions): number => {
      const id = nextIdRef.current++
      // Errors stay up until dismissed — a grading failure shouldn't vanish
      // while the teacher is looking at another pane.
      const duration = options.duration ?? (options.tone === 'error' ? 0 : 4800)
      setToasts((prev) => [...prev.slice(-4), { ...options, id }])
      if (duration > 0) {
        timersRef.current.set(
          id,
          setTimeout(() => dismiss(id), duration)
        )
      }
      return id
    },
    [dismiss]
  )

  const api = useMemo<ToastApi>(
    () => ({
      push,
      dismiss,
      success: (title, message) => push({ title, message, tone: 'success' }),
      error: (title, message) => push({ title, message, tone: 'error' }),
      info: (title, message) => push({ title, message, tone: 'info' }),
      warning: (title, message) => push({ title, message, tone: 'warning' })
    }),
    [push, dismiss]
  )

  return (
    <ToastContext.Provider value={api}>
      {children}
      {createPortal(
        <div className="cx-toaster">
          {toasts.map((toast) => {
            const tone = toast.tone ?? 'info'
            return (
              <div key={toast.id} className={cn('cx-toast', 'cx-gloss', `cx-toast--${tone}`)}>
                <span className="cx-toast__icon">
                  <Icon name={TONE_ICON[tone]} size={17} />
                </span>
                <div className="cx-toast__body">
                  <div className="cx-toast__title">{toast.title}</div>
                  {toast.message && <div className="cx-toast__message">{toast.message}</div>}
                  {toast.action && (
                    <button
                      type="button"
                      onClick={() => {
                        toast.action?.onClick()
                        dismiss(toast.id)
                      }}
                      style={{
                        marginTop: 'var(--space-2)',
                        border: 'none',
                        background: 'none',
                        padding: 0,
                        color: 'var(--accent-text)',
                        fontSize: 'var(--text-xs)',
                        fontWeight: 'var(--weight-semibold)',
                        cursor: 'pointer'
                      }}
                    >
                      {toast.action.label}
                    </button>
                  )}
                </div>
                <IconButton
                  icon="x"
                  size={12}
                  label="Dismiss"
                  onClick={() => dismiss(toast.id)}
                  style={{ width: 22, height: 22, flex: 'none' }}
                />
              </div>
            )
          })}
        </div>,
        document.body
      )}
    </ToastContext.Provider>
  )
}

export function useToast(): ToastApi {
  const ctx = useContext(ToastContext)
  if (!ctx) throw new Error('useToast must be used inside <ToastProvider>')
  return ctx
}
