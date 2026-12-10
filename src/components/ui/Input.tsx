import {
  forwardRef,
  useRef,
  useState,
  type InputHTMLAttributes,
  type ReactNode,
  type TextareaHTMLAttributes,
} from 'react'
import { cn } from '@/lib/cn'
import { Icon, type IconName } from './Icon'

export interface FieldProps {
  label?: string
  hint?: string
  error?: string | null
  children: ReactNode
  className?: string
  htmlFor?: string
  required?: boolean
}

/** Label + control + hint/error wrapper used by every form field. */
export function Field({ label, hint, error, children, className, htmlFor, required }: FieldProps) {
  return (
    <div className={cn('space-y-1.5', className)}>
      {label && (
        <label htmlFor={htmlFor} className="text-label block text-ink">
          {label}
          {required && <span className="ml-0.5 text-danger" aria-hidden>*</span>}
        </label>
      )}
      {children}
      {error ? (
        <p className="text-caption text-danger" role="alert">
          {error}
        </p>
      ) : hint ? (
        <p className="text-caption">{hint}</p>
      ) : null}
    </div>
  )
}

export interface TextInputProps extends InputHTMLAttributes<HTMLInputElement> {
  icon?: IconName
  error?: boolean
  trailing?: ReactNode
  containerClassName?: string
}

export const TextInput = forwardRef<HTMLInputElement, TextInputProps>(function TextInput(
  { icon, error, trailing, className, containerClassName, ...rest },
  ref,
) {
  return (
    <div
      className={cn(
        'flex h-[52px] items-center gap-2.5 rounded-lg border bg-surface px-4 transition-colors',
        'focus-within:border-ink focus-within:ring-2 focus-within:ring-ink/10',
        error ? 'border-danger' : 'border-line hover:border-line-strong',
        containerClassName,
      )}
    >
      {icon && <Icon name={icon} size={19} className={error ? 'text-danger' : 'text-faint'} />}
      <input
        ref={ref}
        className={cn(
          'h-full w-full min-w-0 bg-transparent text-base outline-none placeholder:text-faint',
          'disabled:cursor-not-allowed disabled:text-faint',
          className,
        )}
        {...rest}
      />
      {trailing}
    </div>
  )
})

export interface PasswordInputProps extends Omit<TextInputProps, 'type' | 'trailing'> {
  showLabel?: string
  hideLabel?: string
}

export const PasswordInput = forwardRef<HTMLInputElement, PasswordInputProps>(
  function PasswordInput(props, ref) {
    const [visible, setVisible] = useState(false)
    return (
      <TextInput
        ref={ref}
        type={visible ? 'text' : 'password'}
        trailing={
          <button
            type="button"
            onClick={() => setVisible((v) => !v)}
            className="-mr-1 grid h-9 w-9 shrink-0 place-items-center rounded-full text-muted hover:bg-cream-deep"
            aria-label={visible ? 'Hide password' : 'Show password'}
          >
            <Icon name={visible ? 'eyeOff' : 'eye'} size={19} />
          </button>
        }
        {...props}
      />
    )
  },
)

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(
  function Textarea({ className, ...rest }, ref) {
    return (
      <textarea
        ref={ref}
        className={cn(
          'min-h-[120px] w-full rounded-lg border border-line bg-surface px-4 py-3 text-base outline-none',
          'placeholder:text-faint focus:border-ink focus:ring-2 focus:ring-ink/10',
          className,
        )}
        {...rest}
      />
    )
  },
)

export interface SelectProps extends InputHTMLAttributes<HTMLSelectElement> {
  options: { value: string; label: string }[]
  error?: boolean
}

export function Select({ options, error, className, ...rest }: SelectProps) {
  return (
    <div
      className={cn(
        'relative flex h-[52px] items-center rounded-lg border bg-surface px-4',
        error ? 'border-danger' : 'border-line focus-within:border-ink',
      )}
    >
      <select
        className={cn(
          'h-full w-full appearance-none bg-transparent text-base outline-none',
          className,
        )}
        {...rest}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      <Icon name="chevronDown" size={18} className="pointer-events-none absolute right-4 text-muted" />
    </div>
  )
}

export interface OtpInputProps {
  value: string
  onChange: (value: string) => void
  length?: number
  error?: boolean
  disabled?: boolean
  autoFocus?: boolean
}

/** Digit-by-digit code entry with paste support and auto-advance. */
export function OtpInput({
  value,
  onChange,
  length = 6,
  error = false,
  disabled = false,
  autoFocus = false,
}: OtpInputProps) {
  const refs = useRef<(HTMLInputElement | null)[]>([])
  const digits = Array.from({ length }, (_, i) => value[i] ?? '')

  const setDigit = (index: number, digit: string) => {
    const next = digits.slice()
    next[index] = digit
    onChange(next.join('').slice(0, length))
  }

  const handleChange = (index: number, raw: string) => {
    const digit = raw.replace(/\D/g, '').slice(-1)
    if (!digit && raw) return
    setDigit(index, digit)
    if (digit && index < length - 1) refs.current[index + 1]?.focus()
  }

  const handleKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace' && !digits[index] && index > 0) {
      e.preventDefault()
      setDigit(index - 1, '')
      refs.current[index - 1]?.focus()
    }
    if (e.key === 'ArrowLeft' && index > 0) refs.current[index - 1]?.focus()
    if (e.key === 'ArrowRight' && index < length - 1) refs.current[index + 1]?.focus()
  }

  const handlePaste = (e: React.ClipboardEvent) => {
    e.preventDefault()
    const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, length)
    if (pasted) {
      onChange(pasted)
      refs.current[Math.min(pasted.length, length - 1)]?.focus()
    }
  }

  return (
    <div className="flex gap-2" onPaste={handlePaste}>
      {digits.map((digit, i) => (
        <input
          key={i}
          ref={(el) => {
            refs.current[i] = el
          }}
          inputMode="numeric"
          autoComplete={i === 0 ? 'one-time-code' : 'off'}
          maxLength={1}
          value={digit}
          disabled={disabled}
          autoFocus={autoFocus && i === 0}
          onChange={(e) => handleChange(i, e.target.value)}
          onKeyDown={(e) => handleKeyDown(i, e)}
          onFocus={(e) => e.target.select()}
          aria-label={`Digit ${i + 1}`}
          className={cn(
            'h-[54px] w-full min-w-0 rounded-lg border bg-surface text-center text-xl font-semibold tnum outline-none',
            'focus:border-ink focus:ring-2 focus:ring-ink/10 disabled:opacity-60',
            error ? 'border-danger' : 'border-line',
          )}
        />
      ))}
    </div>
  )
}
