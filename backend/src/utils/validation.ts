/** Shared input validation for registration and onboarding forms (mirrors frontend/src/utils/validation.ts). */

export const EMAIL_PATTERN = /^[a-zA-Z0-9](?:[a-zA-Z0-9._%+-]{0,62}[a-zA-Z0-9])?@(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,24}$/;
export const PERSON_NAME_PATTERN = /^[A-Za-z][A-Za-z .'-]{1,59}$/;

export function isValidEmail(value: unknown): boolean {
  const v = String(value || '').trim();
  return v.length <= 254 && EMAIL_PATTERN.test(v) && !v.includes('..');
}

export function isValidPersonName(value: unknown): boolean {
  const v = String(value || '').trim().replace(/\s+/g, ' ');
  return PERSON_NAME_PATTERN.test(v) && /[A-Za-z]{2,}/.test(v);
}

/** Digits only, with an optional leading +; 10 digits (India) up to 15 (E.164). */
export function normalizePhone(value: unknown): string {
  return String(value || '').replace(/[\s()-]/g, '');
}

export function isValidPhone(value: unknown): boolean {
  return /^\+?\d{10,15}$/.test(normalizePhone(value));
}

export function isValidCompanyName(value: unknown): boolean {
  const v = String(value || '').trim();
  return v.length >= 2 && v.length <= 100 && /[A-Za-z]/.test(v) && /^[A-Za-z0-9 &.,'()@\-/]+$/.test(v);
}

export function isValidCompanyCode(value: unknown): boolean {
  return /^[a-z0-9]{3,20}$/.test(String(value || ''));
}

export function isStrongPassword(value: unknown): boolean {
  const v = String(value || '');
  return v.length >= 8 && /[A-Za-z]/.test(v) && /\d/.test(v);
}
