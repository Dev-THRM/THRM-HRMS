/** Form validation shared by company registration and employee onboarding (mirrors backend/src/utils/validation.ts). */

export const EMAIL_PATTERN = /^[a-zA-Z0-9](?:[a-zA-Z0-9._%+-]{0,62}[a-zA-Z0-9])?@(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,24}$/;

export function isValidEmail(value: string): boolean {
  const v = String(value || '').trim();
  return v.length <= 254 && EMAIL_PATTERN.test(v) && !v.includes('..');
}

export function isValidPersonName(value: string): boolean {
  const v = String(value || '').trim().replace(/\s+/g, ' ');
  return /^[A-Za-z][A-Za-z .'-]{1,59}$/.test(v) && /[A-Za-z]{2,}/.test(v);
}

/** Keep only what a phone number may contain while typing (digits, one leading +). */
export function sanitizePhoneInput(value: string): string {
  const cleaned = String(value || '').replace(/[^\d+]/g, '');
  const plus = cleaned.startsWith('+') ? '+' : '';
  return (plus + cleaned.replace(/\+/g, '')).slice(0, 16);
}

export function isValidPhone(value: string): boolean {
  return /^\+?\d{10,15}$/.test(String(value || '').replace(/[\s()-]/g, ''));
}

export function isValidCompanyName(value: string): boolean {
  const v = String(value || '').trim();
  return v.length >= 2 && v.length <= 100 && /[A-Za-z]/.test(v) && /^[A-Za-z0-9 &.,'()@\-/]+$/.test(v);
}

export function isStrongPassword(value: string): boolean {
  return value.length >= 8 && /[A-Za-z]/.test(value) && /\d/.test(value);
}

const COMMON_DOMAINS = [
  'gmail.com', 'yahoo.com', 'yahoo.in', 'outlook.com', 'hotmail.com', 'live.com', 'icloud.com',
  'rediffmail.com', 'protonmail.com', 'zoho.com', 'aol.com',
];

function editDistance(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  return dp[a.length][b.length];
}

/**
 * Catches likely typos in well-known mail domains, e.g. "name@g50mail.com" or "name@gmial.com".
 * Returns the suggested address, or null when the domain looks fine (company domains are left alone).
 */
export function suggestEmailCorrection(email: string): string | null {
  const v = String(email || '').trim().toLowerCase();
  const at = v.lastIndexOf('@');
  if (at < 1) return null;
  const local = v.slice(0, at);
  const domain = v.slice(at + 1);
  if (COMMON_DOMAINS.includes(domain)) return null;
  let best: string | null = null;
  let bestDist = Infinity;
  for (const d of COMMON_DOMAINS) {
    const dist = editDistance(domain, d);
    if (dist < bestDist) {
      bestDist = dist;
      best = d;
    }
  }
  // Digits inside a provider-like name ("g50mail") are never legitimate
  const looksLikeProvider = /^(g|gm|y|ya|out|hot|ic|red)\w*\d+\w*\.(com|in)$/.test(domain);
  if (best && (bestDist <= 2 || (looksLikeProvider && bestDist <= 3))) return `${local}@${best}`;
  return null;
}
