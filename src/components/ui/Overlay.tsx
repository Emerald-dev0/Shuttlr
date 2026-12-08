import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import { cn } from '@/lib/cn'
import { Icon, type IconName } from './Icon'
import { Button } from './Button'

/* ------------------------------------------------------------------ */
/* Toasts                                                              */
/* ------------------------------------------------------------------ */

export interface ToastAction {
  label: string
  onClick: () => void
}

export interface ToastOptions {
  tone?: 'neutral' | 'success' | 'error' | 'brand'
  title: string
  description?: string
  action?: ToastAction
  duration?: number
}

interface ToastItem extends Required<Pick<ToastOptions, 'tone' | 'title'>> {
  id: number
  description?: string
  action?: ToastAction
}

interface ToastContextValue {
  toast: (options: ToastOptions) => void
  dismiss: (id: number) => void
}

const ToastContext = createContext<ToastContextValue | null>(null)

const toneStyles: Record<NonNullable<ToastOptions['tone']>, { wrap: string; icon: IconName }> = {
  neutral: { wrap: 'bg-ink text-cream', icon: 'info' },
  success: { wrap: 'bg-success-soft text-success-ink border border-success/30', icon: 'success' },
  error: { wrap: 'bg-danger-soft text-danger-ink border border-danger/25', icon: 'error' },
  brand: { wrap: 'bg-brand text-ink', icon: 'zap' },
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([])
  const idRef = useRef(0)

  const dismiss = useCallback((id: number) => {
    setToasts((list) => list.filter((t) => t.id !== id))
  }, [])

  const toast = useCallback(
    (options: ToastOptions) => {
      const id = ++idRef.current
      const item: ToastItem = {
        id,
        tone: options.tone ?? 'neutral',
        title: options.title,
        description: options.description,
        action: options.action,
      }
      setToasts((list) => [...list.slice(-2), item])
      const duration = options.duration ?? (options.action ? 7000 : 4200)
      window.setTimeout(() => dismiss(id), duration)
    },
    [dismiss],
  )

  const value = useMemo(() => ({ toast, dismiss }), [toast, dismiss])

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        className="pointer-events-none fixed inset-x-0 top-0 z-[80] flex flex-col items-center gap-2 px-4 pt-[max(0.875rem,env(safe-area-inset-top))]"
        aria-live="polite"
        aria-atomic="false"
      >
        {toasts.map((t) => {
          const style = toneStyles[t.tone]
          return (
            <div
              key={t.id}
              className={cn(
                'pointer-events-auto flex w-full max-w-[420px] items-start gap-3 rounded-xl px-4 py-3 shadow-pop animate-slide-up',
                style.wrap,
              )}
            >
              <Icon name={style.icon} size={18} className="mt-0.5 shrink-0" />
              <div className="min-w-0 flex-1">
                <p className="text-[15px] font-semibold leading-snug">{t.title}</p>
                {t.description && (
                  <p
                    className={cn(
                      'mt-0.5 text-[13px] leading-snug',
                      t.tone === 'neutral' ? 'text-cream/70' : 'opacity-75',
                    )}
                  >
                    {t.description}
                  </p>
                )}
              </div>
              {t.action && (
                <button
                  type="button"
                  onClick={() => {
                    t.action?.onClick()
                    dismiss(t.id)
                  }}
                  className="shrink-0 self-center rounded-full px-2.5 py-1 text-[13px] font-bold underline underline-offset-2"
                >
                  {t.action.label}
                </button>
              )}
              <button
                type="button"
                onClick={() => dismiss(t.id)}
                aria-label="Dismiss notification"
                className="-mr-1 shrink-0 rounded-full p-1 opacity-60 hover:opacity-100"
              >
                <Icon name="close" size={14} />
              </button>
            </div>
          )
        })}
      </div>
    </ToastContext.Provider>
  )
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext)
  if (!ctx) throw new Error('useToast must be used within ToastProvider')
  return ctx
}

/* ------------------------------------------------------------------ */
/* Bottom sheet                                                        */
/* ------------------------------------------------------------------ */

export interface SheetProps {
  open: boolean
  onClose: () => void
  title?: ReactNode
  children: ReactNode
  /** Hide the default close affordance when the sheet is a forced step. */
  hideClose?: boolean
  className?: string
}

export function Sheet({ open, onClose, title, children, hideClose, className }: SheetProps) {
  const panelRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    panelRef.current?.focus()
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = prevOverflow
    }
  }, [open, onClose])

  if (!open) return null

  return createPortal(
    <div className="fixed inset-0 z-[70]" role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : undefined}>
      <button
        type="button"
        aria-label="Close"
        onClick={onClose}
        className="absolute inset-0 bg-ink/40 animate-fade-in"
        tabIndex={-1}
      />
      <div
        ref={panelRef}
        tabIndex={-1}
        className={cn(
          'absolute inset-x-0 bottom-0 max-h-[88dvh] overflow-y-auto rounded-t-[28px] bg-surface shadow-float outline-none',
          'pb-[max(1.25rem,env(safe-area-inset-bottom))] animate-slide-up',
          className,
        )}
      >
        <div className="sticky top-0 z-10 flex items-center justify-between gap-3 bg-surface px-5 pb-2 pt-3">
          <div className="mx-auto absolute left-1/2 top-1.5 h-1 w-9 -translate-x-1/2 rounded-full bg-line" aria-hidden />
          {title && <h2 className="pt-2 text-h3">{title}</h2>}
          {!hideClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="ml-auto mt-1 grid h-9 w-9 shrink-0 place-items-center rounded-full bg-cream-deep text-ink hover:bg-line"
            >
              <Icon name="close" size={16} />
            </button>
          )}
        </div>
        <div className="px-5 pb-2">{children}</div>
      </div>
    </div>,
    document.body,
  )
}

/* ------------------------------------------------------------------ */
/* Confirm dialog                                                      */
/* ------------------------------------------------------------------ */

export interface ConfirmDialogProps {
  open: boolean
  title: ReactNode
  description?: ReactNode
  confirmLabel?: string
  cancelLabel?: string
  tone?: 'default' | 'danger'
  loading?: boolean
  onConfirm: () => void
  onCancel: () => void
  children?: ReactNode
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  tone = 'default',
  loading = false,
  onConfirm,
  onCancel,
  children,
}: ConfirmDialogProps) {
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !loading) onCancel()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open, loading, onCancel])

  if (!open) return null

  return createPortal(
    <div className="fixed inset-0 z-[75] grid place-items-center px-6" role="dialog" aria-modal="true">
      <button
        type="button"
        aria-label="Cancel"
        onClick={onCancel}
        tabIndex={-1}
        className="absolute inset-0 bg-ink/45 animate-fade-in"
      />
      <div className="relative w-full max-w-[400px] rounded-card bg-surface p-5 shadow-pop animate-scale-in">
        <h2 className="text-h3">{title}</h2>
        {description && <p className="mt-2 text-caption">{description}</p>}
        {children && <div className="mt-4">{children}</div>}
        <div className="mt-5 flex flex-col-reverse gap-2.5 sm:flex-row-reverse">
          <Button
            variant={tone === 'danger' ? 'danger' : 'primary'}
            size="md"
            loading={loading}
            onClick={onConfirm}
            fullWidth
            className="sm:flex-1"
          >
            {confirmLabel}
          </Button>
          <Button variant="soft" size="md" onClick={onCancel} disabled={loading} fullWidth className="sm:flex-1">
            {cancelLabel}
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  )
}

/** Convenience wrapper around ConfirmDialog for imperative use. */
export function useConfirm() {
  const [state, setState] = useState<{
    open: boolean
    title: string
    description?: string
    confirmLabel?: string
    tone?: 'default' | 'danger'
    resolve?: (value: boolean) => void
  }>({ open: false, title: '' })

  const confirm = useCallback(
    (options: Omit<typeof state, 'open' | 'resolve'>) =>
      new Promise<boolean>((resolve) => {
        setState({ ...options, open: true, resolve })
      }),
    [],
  )

  const handleConfirm = () => {
    state.resolve?.(true)
    setState((s) => ({ ...s, open: false }))
  }
  const handleCancel = () => {
    state.resolve?.(false)
    setState((s) => ({ ...s, open: false }))
  }

  const dialog = (
    <ConfirmDialog
      open={state.open}
      title={state.title}
      description={state.description}
      confirmLabel={state.confirmLabel}
      tone={state.tone}
      onConfirm={handleConfirm}
      onCancel={handleCancel}
    />
  )

  return { confirm, dialog }
}
