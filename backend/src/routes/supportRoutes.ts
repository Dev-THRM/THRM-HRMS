import { Router, Request, Response } from 'express';
import { pool, getDbStatus } from '../config/db';
import { requireAdmin, requireEmployeeAccess } from '../middleware/auth';
import { sendPasswordResetEmail, describeMailError } from '../utils/mailer';
import { createResetLink } from '../utils/resetLinks';
import { loadManageableAccount } from '../utils/accountControl';

/**
 * Director account-support tools. Mounted at /api/company (directors only).
 */
export const supportRouter = Router();

/**
 * Send an employee a password-reset link (valid 24 h). The link is also returned so the director can
 * share it another way (e.g. WhatsApp) if the email does not arrive.
 * Whoever holds the link can take over the account, so loadManageableAccount decides who may create one.
 * POST /api/company/employees/:employeeId/send-reset-link
 */
supportRouter.post('/employees/:employeeId/send-reset-link', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  try {
    if (!getDbStatus()) {
      res.status(503).json({ success: false, message: 'Database is unavailable.' });
      return;
    }
    const { target, status, message } = await loadManageableAccount(req.authUser!, String(req.params.employeeId));
    if (!target) {
      res.status(status!).json({ success: false, message });
      return;
    }
    const [rows]: any = await pool.query("SELECT id, name, email, status FROM employees WHERE id = ? LIMIT 1", [target.id]);
    const emp = rows?.[0];
    if (!emp) {
      res.status(404).json({ success: false, message: 'Employee not found.' });
      return;
    }
    if (emp.status && emp.status !== 'ACTIVE') {
      res.status(400).json({ success: false, message: 'This account is not active.' });
      return;
    }

    const link = await createResetLink(emp.id, 24, req);
    let emailSent = false;
    let emailError: string | null = null;
    try {
      await sendPasswordResetEmail(emp.email, emp.name, link);
      emailSent = true;
    } catch (err: any) {
      emailError = describeMailError(err);
    }

    res.json({
      success: true,
      emailSent,
      emailError,
      link,
      message: emailSent
        ? `Reset link emailed to ${emp.email}. It is valid for 24 hours — ask them to check Spam/Promotions too.`
        : `Could not email the link (${emailError}). Share the link below with ${emp.name} directly.`,
    });
  } catch (err: any) {
    console.error('Send reset link error:', err);
    res.status(500).json({ success: false, message: 'Server error creating the reset link.' });
  }
});

/**
 * Recent emails sent to an employee (reset links, approvals, onboarding) with delivery status.
 * GET /api/company/employees/:employeeId/emails
 */
supportRouter.get('/employees/:employeeId/emails', requireAdmin, requireEmployeeAccess, async (req: Request, res: Response): Promise<void> => {
  try {
    const [rows]: any = await pool.query('SELECT email FROM employees WHERE id = ? LIMIT 1', [req.params.employeeId]);
    const email = String(rows?.[0]?.email || '').trim().toLowerCase();
    if (!email) {
      res.json({ success: true, emails: [] });
      return;
    }
    const [logs]: any = await pool.query(
      `SELECT kind, subject, status, detail, DATE_FORMAT(created_at, '%d %b %Y, %h:%i %p') AS at
       FROM email_log WHERE recipient = ? ORDER BY created_at DESC LIMIT 15`,
      [email]
    );
    res.json({ success: true, email, emails: logs || [] });
  } catch (err: any) {
    console.error('Email log error:', err);
    res.status(500).json({ success: false, message: 'Server error loading the email log.' });
  }
});
