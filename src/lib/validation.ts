/** Small dependency-free validators used by every form. */

export type ValidationResult = string | null

const PHONE_RE = /^(\+?234|0)(7|8|9)(0|1)\d{8}$/
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/
const USERNAME_RE = /^[a-z0-9_]{3,20}$/

export function validateName(value: string): ValidationResult {
  const v = value.trim()
  if (!v) return 'Enter your full name'
  if (v.length < 2) return 'That name looks too short'
  if (v.length > 80) return 'That name is too long'
  return null
}

export function validateEmail(value: string): ValidationResult {
  const v = value.trim()
  if (!v) return 'Enter your email address'
  if (!EMAIL_RE.test(v)) return 'Enter a valid email address'
  return null
}

export function validatePhone(value: string): ValidationResult {
  const v = value.replace(/[\s-]/g, '')
  if (!v) return 'Enter your phone number'
  if (!PHONE_RE.test(v)) return 'Enter a valid Nigerian phone number'
  return null
}

export function validateUsername(value: string): ValidationResult {
  const v = value.trim().toLowerCase()
  if (!v) return 'Choose a username'
  if (!USERNAME_RE.test(v)) return 'Use 3–20 letters, numbers or underscores'
  return null
}

export function validatePassword(value: string): ValidationResult {
  if (!value) return 'Create a password'
  if (value.length < 8) return 'Use at least 8 characters'
  if (!/[a-zA-Z]/.test(value) || !/\d/.test(value)) return 'Include at least one letter and one number'
  return null
}

export function validateOtp(value: string, length = 6): ValidationResult {
  const v = value.replace(/\D/g, '')
  if (v.length !== length) return `Enter the ${length}-digit code`
  return null
}

export function validateAmount(value: string, min = 100, max = 500_000): ValidationResult {
  const n = Number(value.replace(/[^\d.]/g, ''))
  if (!value.trim() || Number.isNaN(n)) return 'Enter an amount'
  if (n < min) return `Minimum top-up is ₦${min.toLocaleString()}`
  if (n > max) return `Maximum top-up is ₦${max.toLocaleString()}`
  return null
}

/** Collect the first error from a record of field → error. */
export function firstError<T extends Record<string, ValidationResult>>(fields: T): Partial<T> {
  const errors: Partial<T> = {}
  for (const [key, error] of Object.entries(fields)) {
    if (error) errors[key as keyof T] = error as T[keyof T]
  }
  return errors
}
