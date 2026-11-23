import crypto from 'crypto';
import { Request } from 'express';
import { pool } from '../config/db';

const DEFAULT_FRONTEND = 'https://hrms.thrmuniverse.in';

function originAllowed(origin: string): boolean {
  try {
    const u = new URL(origin);
    const allowed = new Set<string>(['hrms.thrmuniverse.in', 'localhost', '127.0.0.1']);
    if (process.env.FRONTEND_URL) {
      try {
        allowed.add(new URL(process.env.FRONTEND_URL).hostname);
      } catch {
        // ignore malformed FRONTEND_URL
      }
    }
    return allowed.has(u.hostname) && (u.protocol === 'https:' || u.hostname === 'localhost' || u.hostname === '127.0.0.1');
  } catch {
    return false;
  }
}

/**
 * Base URL of the web app for links in emails. Uses the site the request came from when it is one of
 * our own sites (so links never point at an old domain), otherwise FRONTEND_URL, otherwise the live site.
 * The Origin header is only trusted when it matches the allow-list, so attackers cannot redirect links.
 */
export function frontendBaseUrl(req?: Request): string {
  const origin = req?.get('origin') || '';
  if (origin && originAllowed(origin)) return origin.replace(/\/+$/, '');
  return (process.env.FRONTEND_URL || DEFAULT_FRONTEND).replace(/\/+$/, '');
}

/** Creates a single-use reset token (older unused tokens for the employee are invalidated) and returns the link. */
export async function createResetLink(employeeId: string, hoursValid: number, req?: Request): Promise<string> {
  const token = crypto.randomBytes(32).toString('hex');
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  await pool.query('UPDATE password_reset_tokens SET used = 1 WHERE employee_id = ? AND used = 0', [employeeId]);
  await pool.query('INSERT INTO password_reset_tokens (id, employee_id, token_hash, expires_at) VALUES (?, ?, ?, ?)', [
    `prt-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
    employeeId,
    tokenHash,
    new Date(Date.now() + hoursValid * 60 * 60 * 1000),
  ]);
  return `${frontendBaseUrl(req)}?action=reset-password&token=${token}`;
}

export function maskEmail(email: string): string {
  const [user, domain] = String(email).split('@');
  if (!domain) return '***';
  return `${user.slice(0, 2)}***@${domain}`;
}
