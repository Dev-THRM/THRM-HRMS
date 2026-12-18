import { Router, Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { pool, getDbStatus } from '../config/db';
import { signAuthToken } from '../config/jwt';
import { requireAdmin } from '../middleware/auth';
import { loadManageableAccount } from '../utils/accountControl';
import { describeMailError, sendEmailChangedAlert, sendVerificationCodeEmail } from '../utils/mailer';
import { clearFailures, lockedMinutesRemaining, recordFailure } from '../utils/rateLimit';
import { maskEmail } from '../utils/resetLinks';
import { isValidEmail } from '../utils/validation';

/**
 * Changing an account's sign-in email. Mounted at /api/company (directors only).
 *
 * The email is the sign-in name and where password resets go, so whoever controls it controls the
 * account. A change therefore needs the director's own password and a code sent to the NEW address,
 * and the old address is told about it.
 *
 * The owner's email lives in both `companies` and `employees` (same id); both are updated together.
 */
export const emailChangeRouter = Router();

interface PendingChange {
  actorId: string;
  newEmail: string;
  codeHash: string;
  expires: number;
  attempts: number;
  sentAt: number;
}

const CODE_TTL_MS = 10 * 60 * 1000;
const RESEND_AFTER_MS = 60 * 1000;
const MAX_CODE_ATTEMPTS = 5;

/** Waiting for their code, by the id of the account being changed (in memory, like registration codes). */
const pendingChanges = new Map<string, PendingChange>();
setInterval(() => {
  for (const [id, p] of pendingChanges) if (p.expires < Date.now()) pendingChanges.delete(id);
}, CODE_TTL_MS).unref();

const hashCode = (code: string) => crypto.createHash('sha256').update(code).digest('hex');

async function emailTaken(email: string, exceptId: string): Promise<boolean> {
  const [rows]: any = await pool.query(
    `SELECT 1 FROM employees WHERE LOWER(email) = ? AND id <> ?
     UNION SELECT 1 FROM companies WHERE LOWER(admin_email) = ? AND id <> ? LIMIT 1`,
    [email, exceptId, email, exceptId]
  );
  return Boolean(rows && rows.length > 0);
}

async function passwordMatches(actorId: string, password: string): Promise<boolean> {
  // The owner signs in with the password on the company record
  const [compRows]: any = await pool.query('SELECT password_hash FROM companies WHERE id = ? LIMIT 1', [actorId]);
  const [empRows]: any = await pool.query('SELECT password_hash FROM employees WHERE id = ? LIMIT 1', [actorId]);
  const hash = compRows?.[0]?.password_hash || empRows?.[0]?.password_hash;
  return hash ? bcrypt.compare(password, hash) : false;
}

/**
 * Step 1: check the director's password and send a code to the new address. Nothing changes yet.
 * POST /api/company/employees/:employeeId/email-change   body: { newEmail, password }
 */
emailChangeRouter.post('/employees/:employeeId/email-change', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  try {
    if (!getDbStatus()) {
      res.status(503).json({ success: false, message: 'Database is unavailable. Please try again shortly.' });
      return;
    }
    const actor = req.authUser!;
    const newEmail = String(req.body?.newEmail || '').trim().toLowerCase();
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    const { target, status, message } = await loadManageableAccount(actor, String(req.params.employeeId));
    if (!target) {
      res.status(status!).json({ success: false, message });
      return;
    }
    // 150 = size of the email columns
    if (!isValidEmail(newEmail) || newEmail.length > 150) {
      res.status(400).json({ success: false, message: 'Enter a valid email address.' });
      return;
    }
    if (newEmail === target.email) {
      res.status(400).json({ success: false, message: 'This is already the current email.' });
      return;
    }

    const passwordKey = `email-change-password:${actor.id}`;
    const lockedFor = lockedMinutesRemaining(passwordKey);
    if (lockedFor > 0) {
      res.status(429).json({ success: false, message: `Too many failed attempts. Try again in ${lockedFor} minute(s).` });
      return;
    }
    if (!password || !(await passwordMatches(actor.id, password))) {
      recordFailure(passwordKey);
      // Not 401: the app treats 401 as an expired session
      res.status(403).json({ success: false, message: 'Your password is incorrect.' });
      return;
    }
    clearFailures(passwordKey);

    if (await emailTaken(newEmail, target.id)) {
      res.status(400).json({ success: false, message: 'Another account already uses this email.' });
      return;
    }

    const previous = pendingChanges.get(target.id);
    if (previous && Date.now() - previous.sentAt < RESEND_AFTER_MS) {
      res.status(429).json({ success: false, message: 'A code was just sent. Please wait a minute before requesting another.' });
      return;
    }
    const sendKey = `email-change-send:${actor.id}`;
    if (lockedMinutesRemaining(sendKey) > 0) {
      res.status(429).json({ success: false, message: 'Too many codes requested. Please try again in 15 minutes.' });
      return;
    }
    recordFailure(sendKey);

    const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
    try {
      await sendVerificationCodeEmail(newEmail, target.name, code, 'change the email of your THRM HRMS account');
    } catch (err: any) {
      res.status(502).json({ success: false, message: `Could not send the code: ${describeMailError(err)}. The email was not changed.` });
      return;
    }
    pendingChanges.set(target.id, {
      actorId: actor.id,
      newEmail,
      codeHash: hashCode(code),
      expires: Date.now() + CODE_TTL_MS,
      attempts: 0,
      sentAt: Date.now(),
    });
    res.json({ success: true, message: `We sent a 6-digit code to ${newEmail}. It expires in 10 minutes.` });
  } catch (err: any) {
    console.error('Email change request error:', err);
    res.status(500).json({ success: false, message: 'Server error starting the email change.' });
  }
});

/**
 * Step 2: check the code and change the email. Unused password-reset links stop working and the account
 * is signed out everywhere, except the device a director is changing their own email from.
 * POST /api/company/employees/:employeeId/email-change/confirm   body: { code }
 */
emailChangeRouter.post('/employees/:employeeId/email-change/confirm', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  try {
    if (!getDbStatus()) {
      res.status(503).json({ success: false, message: 'Database is unavailable. Please try again shortly.' });
      return;
    }
    const actor = req.authUser!;
    const code = String(req.body?.code || '').trim();

    // Checked again: roles may have changed since the code was sent
    const { target, status, message } = await loadManageableAccount(actor, String(req.params.employeeId));
    if (!target) {
      res.status(status!).json({ success: false, message });
      return;
    }
    const pending = pendingChanges.get(target.id);
    if (!pending || pending.actorId !== actor.id || pending.expires < Date.now()) {
      res.status(400).json({ success: false, message: 'The code has expired. Please request a new one.' });
      return;
    }
    if (pending.attempts >= MAX_CODE_ATTEMPTS) {
      pendingChanges.delete(target.id);
      res.status(429).json({ success: false, message: 'Too many wrong attempts. Please request a new code.' });
      return;
    }
    if (!/^\d{6}$/.test(code) || hashCode(code) !== pending.codeHash) {
      pending.attempts += 1;
      res.status(400).json({ success: false, message: 'Incorrect code. Please check the email and try again.' });
      return;
    }
    pendingChanges.delete(target.id); // single use

    const { newEmail } = pending;
    if (await emailTaken(newEmail, target.id)) {
      res.status(400).json({ success: false, message: 'Another account already uses this email.' });
      return;
    }

    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      await conn.query('UPDATE employees SET email = ?, sessions_valid_after = ? WHERE id = ?', [newEmail, new Date(), target.id]);
      await conn.query('UPDATE companies SET admin_email = ? WHERE id = ?', [newEmail, target.id]);
      await conn.query('UPDATE password_reset_tokens SET used = 1 WHERE employee_id = ? AND used = 0', [target.id]);
      await conn.query('DELETE FROM employee_sessions WHERE employee_id = ? AND device_id <> ?', [
        target.id,
        target.isSelf ? actor.deviceId || '' : '',
      ]);
      await conn.commit();
    } catch (err: any) {
      await conn.rollback().catch(() => {});
      if (err?.code === 'ER_DUP_ENTRY') {
        res.status(400).json({ success: false, message: 'Another account already uses this email.' });
        return;
      }
      throw err;
    } finally {
      conn.release();
    }

    if (target.email) void sendEmailChangedAlert(target.email, target.name, maskEmail(newEmail), target.isSelf ? null : actor.name);

    res.json({
      success: true,
      email: newEmail,
      // Every earlier session was just ended, so this device needs a new one
      token: target.isSelf
        ? signAuthToken({ id: target.id, companyId: actor.companyId, email: newEmail, deviceId: actor.deviceId })
        : undefined,
      message: target.isSelf
        ? `Your email is now ${newEmail}. Use it the next time you sign in. Your other devices were signed out.`
        : `${target.name}'s email is now ${newEmail}. They were signed out and need to sign in again.`,
    });
  } catch (err: any) {
    console.error('Email change confirm error:', err);
    res.status(500).json({ success: false, message: 'Server error changing the email. Please request a new code.' });
  }
});
