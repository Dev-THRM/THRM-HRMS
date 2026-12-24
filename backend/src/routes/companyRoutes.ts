import { Router, Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { pool, getDbStatus } from '../config/db';
import { signAuthToken } from '../config/jwt';
import { requireAdmin, authCompanyId, canAccessEmployee, requireEmployeeAccess, getCompanyIdOfEmployee } from '../middleware/auth';
import { loadWorkCalendar, classifyDay, classifyCompanyDay } from '../services/workCalendar';
import { recomputeDay } from '../services/attendanceDay';
import { computeLeaveUsage } from '../services/leaveUsage';
import { lockedMinutesRemaining, recordFailure, clearFailures } from '../utils/rateLimit';
import { sendEmployeeOnboardingEmail, sendVerificationCodeEmail } from '../utils/mailer';
import { isValidEmail, isValidPersonName, isValidPhone, normalizePhone, isValidCompanyName, isValidCompanyCode, isStrongPassword } from '../utils/validation';
import { notifyDirectors } from '../utils/directors';
import { ensureOwnerEmployeeRow } from '../utils/owner';
import { nextEmployeeCode } from '../utils/employeeCode';
import { shiftAwareDayRules, parseExtraBreakWindows, activeBreakWindows, resolveShift, getEmployeePolicySettings, type BreakWindow } from '../utils/policy';
import { frontendBaseUrl } from '../utils/resetLinks';
import { getISTDate, formatTo12Hour } from '../utils/timeUtils';
import { recordSession } from './authRoutes';
import { getCompanyLogoVersion } from './companyLogoRoutes';

export const companyRouter = Router();

function setDeviceCookie(res: Response, deviceId: string) {
  res.setHeader('Set-Cookie', `thrm_device_id=${encodeURIComponent(deviceId)}; Max-Age=315360000; Path=/; SameSite=Lax; Secure`);
}

interface EmployeeDeviceSummary {
  registeredDeviceId: string | null;
  registeredDeviceName: string | null;
  registeredDeviceCount: number;
  registeredDevices: { id: string; name: string }[];
}

/**
 * Loads distinct active session devices per employee for a company so the UI reflects every
 * device counted against maxDevicesPerEmployee (even if registered_device_name was NULL).
 */
async function fetchCompanyDeviceMap(companyId: string): Promise<Map<string, { id: string; name: string }[]>> {
  const map = new Map<string, { id: string; name: string }[]>();
  const [rows]: any = await pool
    .query(
      `SELECT s.employee_id, s.device_id,
              COALESCE(
                NULLIF(MAX(CASE WHEN s.device_name IS NOT NULL AND s.device_name <> '' AND s.device_name <> 'PIN Unlock' THEN s.device_name END), ''),
                NULLIF(MAX(s.device_name), ''),
                'Registered Device'
              ) AS device_name
       FROM employee_sessions s
       INNER JOIN employees e ON e.id = s.employee_id
       WHERE e.company_id = ?
         AND s.device_id IS NOT NULL
         AND s.device_id <> ''
         AND s.device_id <> 'unknown'
         AND (s.expires_at IS NULL OR s.expires_at > NOW())
       GROUP BY s.employee_id, s.device_id
       ORDER BY MAX(s.created_at) DESC`,
      [companyId]
    )
    .catch(() => [[]]);

  for (const row of rows || []) {
    const list = map.get(row.employee_id) || [];
    list.push({ id: row.device_id, name: row.device_name || 'Registered Device' });
    map.set(row.employee_id, list);
  }
  return map;
}

function summarizeEmployeeDevices(emp: any, sessionDevices: { id: string; name: string }[] = []): EmployeeDeviceSummary {
  const byId = new Map<string, string>();
  if (emp.registered_device_id) {
    byId.set(emp.registered_device_id, emp.registered_device_name || 'Registered Device');
  }
  for (const dev of sessionDevices) {
    if (!dev.id) continue;
    const existing = byId.get(dev.id);
    if (!existing || existing === 'Registered Device' || existing === 'Trusted Device' || existing === 'PIN Unlock') {
      byId.set(dev.id, dev.name || existing || 'Registered Device');
    }
  }
  const registeredDevices = Array.from(byId.entries()).map(([id, name]) => ({ id, name }));
  const primaryName =
    emp.registered_device_name ||
    registeredDevices[0]?.name ||
    (emp.registered_device_id ? 'Registered Device' : null);

  return {
    registeredDeviceId: emp.registered_device_id || registeredDevices[0]?.id || null,
    registeredDeviceName: primaryName,
    registeredDeviceCount: registeredDevices.length,
    registeredDevices,
  };
}

/** Random temporary password for newly onboarded employees (they set their own via the emailed link). */
function generateTempPassword(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const bytes = crypto.randomBytes(10);
  let out = '';
  for (let i = 0; i < 10; i++) out += alphabet[bytes[i] % alphabet.length];
  return `${out}@1`;
}

/**
 * Lunch + tea windows must fit inside the daily break allowance (e.g. 45m lunch + 15m tea = 60m),
 * and each window must end after it starts. Returns an error message, or null when valid.
 */
/** A company's own tier rows by tier code (falling back to the 'default' company's rows). */
async function loadTierShiftMap(companyId: string): Promise<Record<string, any>> {
  const [rows]: any = await pool
    .query(
      `SELECT company_id, tier_code, shift_start_time, shift_end_time FROM company_policy_tiers
       WHERE company_id = ? OR company_id = 'default'`,
      [companyId]
    )
    .catch(() => [[]]);
  const map: Record<string, any> = {};
  for (const r of rows || []) {
    if (!map[r.tier_code] || r.company_id === companyId) map[r.tier_code] = r;
  }
  return map;
}

/** True when the given HH:mm timings differ from the tier's own (so they are the employee's custom shift). */
function differsFromTier(start: string, end: string, tier: any): boolean {
  if (!tier) return true;
  const t = resolveShift(null, tier);
  return start.substring(0, 5) !== t.start || end.substring(0, 5) !== t.end;
}

/**
 * After an employee's tier or timings change, clears stored LATE marks that are on time under the
 * shift that now applies (own start time + the tier's grace period). Only LATE rows are touched.
 */
async function clearOutdatedLateMarks(employeeId: string): Promise<void> {
  const policy = await getEmployeePolicySettings(employeeId);
  const params: any[] = [employeeId];
  let onTime = '';
  if (!policy.isDirector && policy.shiftType === 'FIXED') {
    const [h, m] = policy.shiftStart.split(':').map(Number);
    // The last grace minute is still on time, so compare with the start of the next one
    onTime = ' AND TIME_TO_SEC(first_check_in) < ?';
    params.push((h * 60 + m + policy.gracePeriodMinutes + 1) * 60);
  }
  await pool.query(
    `UPDATE attendance_records SET status = IF(approval_type = 'WFH', 'WFH', 'PRESENT')
     WHERE employee_id = ? AND status = 'LATE' AND first_check_in IS NOT NULL${onTime}`,
    params
  );
}

function breakWindowError(windows: BreakWindow[], maxTotal: number, breakType: string): string | null {
  const mins = (t: string) => {
    const [h, m] = String(t).split(':').map(Number);
    return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : NaN;
  };
  for (const w of windows) {
    if (!(mins(w.end) - mins(w.start) > 0)) return `${w.label} must end after it starts.`;
  }
  for (let i = 0; i < windows.length; i++) {
    for (let j = i + 1; j < windows.length; j++) {
      const a = windows[i];
      const b = windows[j];
      if (mins(a.start) < mins(b.end) && mins(b.start) < mins(a.end)) return `${a.label} and ${b.label} windows must not overlap.`;
    }
  }
  // In Flexible mode the windows are only suggestions, so they need not fit inside the allowance
  if (breakType !== 'FIXED') return null;
  const total = Number(maxTotal) || 60;
  const sum = windows.reduce((acc, w) => acc + (mins(w.end) - mins(w.start)), 0);
  if (sum > total) {
    const parts = windows.map((w) => `${w.label.replace(/ Break$/, '').toLowerCase()} ${mins(w.end) - mins(w.start)}m`).join(' + ');
    return `Break windows add up to ${sum}m (${parts}) but the allowance is ${total}m. Shorten a window or raise the allowance.`;
  }
  return null;
}

// ── Email verification for company registration ──
// code hash + expiry per email; a verified email may register once within 30 minutes.
const emailCodes = new Map<string, { hash: string; expires: number; attempts: number; sentAt: number }>();
const verifiedEmails = new Map<string, number>();
const hashCode = (code: string) => crypto.createHash('sha256').update(code).digest('hex');

/**
 * Send a 6-digit verification code to the admin's work email.
 * POST /api/company/register/send-code   body: { email, name }
 */
companyRouter.post('/register/send-code', async (req: Request, res: Response): Promise<void> => {
  try {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const name = String(req.body?.name || '').trim();
    if (!isValidEmail(email)) {
      res.status(400).json({ success: false, message: 'Enter a valid work email address.' });
      return;
    }
    // Stop this public endpoint being used to spam inboxes: max 5 codes per 15 minutes per client
    const clientIp = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.ip || 'unknown';
    const ipKey = `send-code-ip:${clientIp}`;
    if (lockedMinutesRemaining(ipKey) > 0) {
      res.status(429).json({ success: false, message: 'Too many verification codes requested. Please try again in 15 minutes.' });
      return;
    }
    recordFailure(ipKey);
    const prev = emailCodes.get(email);
    if (prev && Date.now() - prev.sentAt < 60 * 1000) {
      res.status(429).json({ success: false, message: 'A code was just sent. Please wait a minute before requesting another.' });
      return;
    }
    if (getDbStatus()) {
      const [taken]: any = await pool.query(
        'SELECT 1 FROM companies WHERE LOWER(admin_email) = ? UNION SELECT 1 FROM employees WHERE LOWER(email) = ? LIMIT 1',
        [email, email]
      );
      if (taken && taken.length > 0) {
        res.status(400).json({ success: false, message: 'An account with this email already exists. Please sign in instead.' });
        return;
      }
    }
    const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
    emailCodes.set(email, { hash: hashCode(code), expires: Date.now() + 10 * 60 * 1000, attempts: 0, sentAt: Date.now() });
    await sendVerificationCodeEmail(email, name, code);
    res.json({ success: true, message: `We sent a 6-digit code to ${email}. It expires in 10 minutes.` });
  } catch (err: any) {
    console.error('Send verification code error:', err);
    res.status(500).json({ success: false, message: err?.message?.includes('not configured') ? err.message : 'Could not send the verification email. Please try again.' });
  }
});

/**
 * Check the code.
 * POST /api/company/register/verify-code   body: { email, code }
 */
companyRouter.post('/register/verify-code', (req: Request, res: Response): void => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const code = String(req.body?.code || '').trim();
  const entry = emailCodes.get(email);
  if (!entry || entry.expires < Date.now()) {
    res.status(400).json({ success: false, message: 'The code has expired. Please request a new one.' });
    return;
  }
  if (entry.attempts >= 5) {
    emailCodes.delete(email);
    res.status(429).json({ success: false, message: 'Too many wrong attempts. Please request a new code.' });
    return;
  }
  if (!/^\d{6}$/.test(code) || hashCode(code) !== entry.hash) {
    entry.attempts += 1;
    res.status(400).json({ success: false, message: 'Incorrect code. Please check the email and try again.' });
    return;
  }
  emailCodes.delete(email);
  verifiedEmails.set(email, Date.now() + 30 * 60 * 1000);
  res.json({ success: true, message: 'Email verified.' });
});

/**
 * 1. Register a New Company & Create Primary Admin Account
 * POST /api/company/register
 */
companyRouter.post('/register', async (req: Request, res: Response): Promise<void> => {
  try {
    const { companyName, companyCode, adminName, adminEmail, adminPassword, phone, address, latitude, longitude, radiusMeters } =
      req.body || {};

    if (!companyName || !adminEmail || !adminPassword || !adminName) {
      res.status(400).json({ success: false, message: 'Company name, admin name, work email, and password are required.' });
      return;
    }
    const fieldErrors: string[] = [];
    if (!isValidCompanyName(companyName)) fieldErrors.push('company name (letters, 2–100 characters)');
    if (companyCode && !isValidCompanyCode(String(companyCode).trim().toLowerCase())) fieldErrors.push('company code (3–20 lowercase letters/digits)');
    if (!isValidPersonName(adminName)) fieldErrors.push('admin full name (letters only)');
    if (!isValidEmail(adminEmail)) fieldErrors.push('work email');
    if (!isValidPhone(phone)) fieldErrors.push('mobile number (10–15 digits)');
    if (!isStrongPassword(adminPassword)) fieldErrors.push('password (8+ characters with letters and numbers)');
    const hasLat = latitude !== undefined && latitude !== null && latitude !== '';
    const hasLng = longitude !== undefined && longitude !== null && longitude !== '';
    if (hasLat !== hasLng) fieldErrors.push('GPS coordinates (enter both latitude and longitude)');
    if (hasLat && (!Number.isFinite(Number(latitude)) || Math.abs(Number(latitude)) > 90)) fieldErrors.push('latitude (−90 to 90)');
    if (hasLng && (!Number.isFinite(Number(longitude)) || Math.abs(Number(longitude)) > 180)) fieldErrors.push('longitude (−180 to 180)');
    if (fieldErrors.length > 0) {
      res.status(400).json({ success: false, message: `Please correct: ${fieldErrors.join(', ')}.` });
      return;
    }
    const verifiedUntil = verifiedEmails.get(String(adminEmail).trim().toLowerCase()) || 0;
    if (verifiedUntil < Date.now()) {
      res.status(400).json({ success: false, emailNotVerified: true, message: 'Please verify your work email with the 6-digit code first.' });
      return;
    }
    if (!getDbStatus()) {
      res.status(503).json({ success: false, message: 'Database is unavailable. Please try again shortly.' });
      return;
    }

    const cleanEmail = String(adminEmail).trim().toLowerCase();
    const cleanCode = String(companyCode || String(companyName).replace(/[^a-zA-Z0-9]/g, '').substring(0, 10))
      .trim()
      .toLowerCase();

    const finalLat = latitude !== undefined && latitude !== null && latitude !== '' ? Number(latitude) : Number(process.env.OFFICE_LAT) || 0;
    const finalLng = longitude !== undefined && longitude !== null && longitude !== '' ? Number(longitude) : Number(process.env.OFFICE_LNG) || 0;
    const finalRadius = radiusMeters ? Number(radiusMeters) : 150;
    const finalAddress = String(address || '').trim();
    const finalPhone = normalizePhone(phone);

    const [existing]: any = await pool.query('SELECT id FROM companies WHERE company_code = ? OR LOWER(admin_email) = ? LIMIT 1', [
      cleanCode,
      cleanEmail,
    ]);
    if (existing && existing.length > 0) {
      res.status(400).json({ success: false, message: 'A company with this company code or admin email already exists.' });
      return;
    }
    const [existingEmp]: any = await pool.query('SELECT id FROM employees WHERE LOWER(email) = ? LIMIT 1', [cleanEmail]);
    if (existingEmp && existingEmp.length > 0) {
      res.status(400).json({ success: false, message: 'An account with this email already exists.' });
      return;
    }

    const companyId = `comp-${Date.now()}`;
    const passwordHash = await bcrypt.hash(String(adminPassword), 10);

    // All-or-nothing: a failure part-way used to leave a half-created company that blocked re-registering
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();

      await conn.query(
        `INSERT INTO companies (
          id, company_name, company_code, admin_email, admin_name, password_hash, phone, address, latitude, longitude, radius_meters
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [companyId, String(companyName).trim(), cleanCode, cleanEmail, String(adminName).trim(), passwordHash, finalPhone, finalAddress, finalLat, finalLng, finalRadius]
      );

      await conn.query(
        `INSERT INTO office_locations (id, company_id, name, address, latitude, longitude, radius_meters, wifi_ssid, is_active)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'Corp-WiFi', 1)`,
        [`loc-${Date.now()}`, companyId, `${String(companyName).trim()} Main Office`, finalAddress, finalLat, finalLng, finalRadius]
      );

      await conn.query(
        `INSERT INTO company_settings (id, company_id, office_name, office_address, latitude, longitude, geofence_radius_meters)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE office_name = VALUES(office_name)`,
        [`set-${companyId}`, companyId, `${String(companyName).trim()} Main Office`, finalAddress, finalLat, finalLng, finalRadius]
      );

      // The owner is also an employee row (id = company id) so they can punch, set a PIN and appear on dashboards.
      await ensureOwnerEmployeeRow(
        {
          id: companyId,
          admin_name: String(adminName).trim(),
          admin_email: cleanEmail,
          phone: finalPhone || null,
          password_hash: passwordHash,
        },
        null,
        null,
        conn
      );

      await conn.commit();
    } catch (txErr) {
      await conn.rollback().catch(() => {});
      throw txErr;
    } finally {
      conn.release();
    }

    verifiedEmails.delete(cleanEmail);

    // No session is issued here: the owner signs in from the Admin Sign In page (and sets a PIN there)
    res.status(201).json({
      success: true,
      message: `Company "${String(companyName).trim()}" registered successfully!`,
      company: {
        id: companyId,
        name: String(companyName).trim(),
        code: cleanCode,
        adminEmail: cleanEmail,
        address: finalAddress,
        latitude: finalLat,
        longitude: finalLng,
        radiusMeters: finalRadius,
      },
      admin: { id: companyId, name: String(adminName).trim(), email: cleanEmail, role: 'ADMIN' },
    });
  } catch (err: any) {
    console.error('Company registration error:', err);
    res.status(500).json({ success: false, message: 'Server error during company registration.' });
  }
});

/**
 * 2. Company Administrator Login
 * POST /api/company/login
 */
companyRouter.post('/login', async (req: Request, res: Response): Promise<void> => {
  try {
    const { email, password, deviceId, deviceName } = req.body || {};

    if (!email || !password || typeof email !== 'string' || typeof password !== 'string') {
      res.status(400).json({ success: false, message: 'Admin email and password are required.' });
      return;
    }
    if (!getDbStatus()) {
      res.status(503).json({ success: false, message: 'Database is unavailable. Please try again shortly.' });
      return;
    }

    const cleanEmail = email.trim().toLowerCase();
    const limiterKey = `login:${cleanEmail}`;
    const lockedFor = lockedMinutesRemaining(limiterKey);
    if (lockedFor > 0) {
      res.status(429).json({ success: false, message: `Too many failed attempts. Try again in ${lockedFor} minute(s).` });
      return;
    }

    // 1. Company owner
    const [compRows]: any = await pool.query(
      `SELECT id, company_name, company_code, admin_email, admin_name, password_hash, pin_hash, phone, address, radius_meters
       FROM companies WHERE LOWER(admin_email) = ? LIMIT 1`,
      [cleanEmail]
    );

    if (compRows && compRows.length > 0) {
      const comp = compRows[0];
      const isMatch = comp.password_hash ? await bcrypt.compare(password, comp.password_hash) : false;
      if (!isMatch) {
        recordFailure(limiterKey);
        res.status(401).json({ success: false, message: 'Invalid credentials. Please verify your password.' });
        return;
      }
      clearFailures(limiterKey);

      // Make sure the owner has an employee row (id = company id)
      await ensureOwnerEmployeeRow(comp, deviceId, deviceName);

      if (deviceId) {
        await pool
          .query('UPDATE employees SET registered_device_id = ?, registered_device_name = ?, device_registered_at = NOW() WHERE id = ?', [
            deviceId,
            deviceName || 'Primary Admin Device',
            comp.id,
          ])
          .catch(() => {});
        await pool.query('UPDATE companies SET registered_device_id = ? WHERE id = ?', [deviceId, comp.id]).catch(() => {});
        setDeviceCookie(res, deviceId);
      }

      const [empPin]: any = await pool.query('SELECT pin_hash FROM employees WHERE id = ? LIMIT 1', [comp.id]);
      const token = signAuthToken({ id: comp.id, companyId: comp.id, email: comp.admin_email, deviceId: deviceId || null });
      if (deviceId) await recordSession(comp.id, token, deviceId, deviceName || 'Admin Device');

      res.json({
        success: true,
        message: `Welcome back, ${comp.admin_name}!`,
        token,
        hasPin: Boolean(comp.pin_hash || empPin?.[0]?.pin_hash),
        company: {
          id: comp.id,
          name: comp.company_name,
          code: comp.company_code,
          adminEmail: comp.admin_email,
          address: comp.address,
          radiusMeters: comp.radius_meters,
        },
        admin: { id: comp.id, name: comp.admin_name, email: comp.admin_email, role: 'ADMIN' },
      });
      return;
    }

    // 2. Directors stored as employees
    const [rows]: any = await pool.query(
      `SELECT e.*, c.company_name, c.company_code, c.address as company_address, c.radius_meters
       FROM employees e
       JOIN companies c ON e.company_id = c.id
       WHERE LOWER(e.email) = ? AND e.status = 'ACTIVE' AND (e.role = 'ADMIN' OR e.policy_tier_code = 'DIRECTOR')
       LIMIT 1`,
      [cleanEmail]
    );

    if (rows && rows.length > 0) {
      const user = rows[0];
      const isMatch = user.password_hash ? await bcrypt.compare(password, user.password_hash) : false;
      if (!isMatch) {
        recordFailure(limiterKey);
        res.status(401).json({ success: false, message: 'Invalid credentials. Please verify your password.' });
        return;
      }
      clearFailures(limiterKey);

      const token = signAuthToken({ id: user.id, companyId: user.company_id, email: user.email, deviceId: deviceId || null });
      if (deviceId) await recordSession(user.id, token, deviceId, deviceName || 'Admin Device');
      res.json({
        success: true,
        message: `Welcome back, ${user.name}!`,
        token,
        hasPin: Boolean(user.pin_hash),
        company: {
          id: user.company_id,
          name: user.company_name,
          code: user.company_code,
          address: user.company_address,
          radiusMeters: user.radius_meters,
        },
        admin: { id: user.id, name: user.name, email: user.email, role: 'ADMIN' },
      });
      return;
    }

    recordFailure(limiterKey);
    res.status(401).json({ success: false, message: 'Company administrator account not found.' });
  } catch (err: any) {
    console.error('Company login error:', err);
    res.status(500).json({ success: false, message: 'Server error during company login.' });
  }
});

/**
 * 3. Lookup Company Code (Useful for employee onboarding)
 * GET /api/company/lookup/:code
 */
companyRouter.get('/lookup/:code', async (req: Request, res: Response) => {
  try {
    const { code } = req.params;
    const cleanCode = code.trim().toLowerCase();

    if (getDbStatus()) {
      const [rows]: any = await pool.query(
        'SELECT id, company_name as name, company_code as code, address, radius_meters FROM companies WHERE company_code = ? LIMIT 1',
        [cleanCode]
      );
      if (rows && rows.length > 0) {
        res.json({ success: true, company: rows[0] });
        return;
      }
    }

    res.status(404).json({ success: false, message: 'Company not found.' });
  } catch (err: any) {
    console.error('Company lookup error:', err);
    res.status(500).json({ success: false, message: 'Server error looking up company.' });
  }
});

const DEFAULT_CONFIG = {
  officeName: 'THRM Main Office',
  officeAddress: '',
  latitude: 0,
  longitude: 0,
  geofenceRadiusMeters: 50,
  maxDevicesPerEmployee: 1,
  allowDeviceResetByEmployee: false,
  shiftStartTime: '10:30',
  shiftEndTime: '19:00',
  gracePeriodMinutes: 15,
  maxBreaksPerDay: 2,
  maxBreakMinutesTotal: 60,
  breakType: 'FLEXIBLE',
  lunchBreakStart: '13:30',
  lunchBreakEnd: '14:15',
  teaBreakStart: '16:30',
  teaBreakEnd: '16:45',
  minHalfDayHours: 4.0,
  minFullDayHours: 8.0,
  allowWfh: true,
  maxWfhDaysMonthly: 4,
  requireWfhApproval: true,
  casualLeaveQuota: 8,
  sickLeaveQuota: 6,
  paidLeaveQuota: 12,
  requireDocApprovalBeforePunch: false,
  allowShootMode: true,
  allowWorkModeChoice: false,
};

/**
 * 4. Get Company Configuration
 * GET /api/company/config/:companyId
 */
companyRouter.get('/config/:companyId', async (req: Request, res: Response) => {
  try {
    // Always the signed-in user's own company (the ':companyId' param is ignored)
    const companyId = authCompanyId(req);

    if (getDbStatus()) {
      let [rows]: any = await pool.query('SELECT * FROM company_settings WHERE company_id = ? LIMIT 1', [companyId]);
      if (!rows || rows.length === 0) {
        [rows] = await pool.query("SELECT * FROM company_settings WHERE company_id = 'default' LIMIT 1");
      }
      if (rows && rows.length > 0) {
        const r = rows[0];
        const [nameRows]: any = await pool
          .query('SELECT company_name, company_code FROM companies WHERE id = ? LIMIT 1', [companyId])
          .catch(() => [[]]);
        res.json({
          success: true,
          config: {
            id: r.id,
            companyId: r.company_id,
            companyName: nameRows?.[0]?.company_name || null,
            companyCode: nameRows?.[0]?.company_code || null,
            logoVersion: await getCompanyLogoVersion(companyId),
            officeName: r.office_name,
            officeAddress: r.office_address,
            latitude: Number(r.latitude),
            longitude: Number(r.longitude),
            geofenceRadiusMeters: Number(r.geofence_radius_meters),
            maxDevicesPerEmployee: Number(r.max_devices_per_employee),
            allowDeviceResetByEmployee: Boolean(r.allow_device_reset_by_employee),
            shiftStartTime: String(r.shift_start_time).substring(0, 5),
            shiftEndTime: String(r.shift_end_time).substring(0, 5),
            gracePeriodMinutes: Number(r.grace_period_minutes),
            maxBreaksPerDay: Number(r.max_breaks_per_day),
            maxBreakMinutesTotal: Number(r.max_break_minutes_total),
            breakType: r.break_type || 'FLEXIBLE',
            lunchBreakStart: r.lunch_break_start ? String(r.lunch_break_start).substring(0, 5) : '13:30',
            lunchBreakEnd: r.lunch_break_end ? String(r.lunch_break_end).substring(0, 5) : '14:15',
            teaBreakStart: r.tea_break_start ? String(r.tea_break_start).substring(0, 5) : '16:30',
            teaBreakEnd: r.tea_break_end ? String(r.tea_break_end).substring(0, 5) : '16:45',
            minHalfDayHours: Number(r.min_half_day_hours),
            minFullDayHours: Number(r.min_full_day_hours),
            allowWfh: Boolean(r.allow_wfh),
            maxWfhDaysMonthly: Number(r.max_wfh_days_monthly),
            requireWfhApproval: Boolean(r.require_wfh_approval),
            casualLeaveQuota: Number(r.casual_leave_quota),
            sickLeaveQuota: Number(r.sick_leave_quota),
            paidLeaveQuota: Number(r.paid_leave_quota),
            requireDocApprovalBeforePunch: Boolean(r.require_doc_approval_before_punch),
            allowShootMode: r.allow_shoot_mode == null ? true : Boolean(Number(r.allow_shoot_mode)),
            allowWorkModeChoice: Boolean(Number(r.allow_work_mode_choice)),
          },
        });
        return;
      }
    }

    res.json({ success: true, config: { ...DEFAULT_CONFIG, companyId, logoVersion: getDbStatus() ? await getCompanyLogoVersion(companyId) : null } });
  } catch (err: any) {
    console.error('Get company config error:', err);
    res.status(500).json({ success: false, message: 'Server error loading company configuration.' });
  }
});

/**
 * 5. Update Company Configuration
 * PUT /api/company/config/:companyId
 */
companyRouter.put('/config/:companyId', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  try {
    const companyId = authCompanyId(req);
    const data = req.body;

    const settingId = `set-${companyId}`;
    const officeName = data.officeName?.trim() || DEFAULT_CONFIG.officeName;
    const officeAddress = data.officeAddress?.trim() || DEFAULT_CONFIG.officeAddress;
    const latitude = data.latitude !== undefined && data.latitude !== null ? Number(data.latitude) : DEFAULT_CONFIG.latitude;
    const longitude = data.longitude !== undefined && data.longitude !== null ? Number(data.longitude) : DEFAULT_CONFIG.longitude;
    const geofenceRadiusMeters = data.geofenceRadiusMeters ? Number(data.geofenceRadiusMeters) : 150;
    const maxDevicesPerEmployee = data.maxDevicesPerEmployee ? Number(data.maxDevicesPerEmployee) : 1;
    const allowDeviceReset = data.allowDeviceResetByEmployee ? 1 : 0;
    const shiftStartTime = data.shiftStartTime ? `${data.shiftStartTime}:00` : '09:30:00';
    const shiftEndTime = data.shiftEndTime ? `${data.shiftEndTime}:00` : '18:30:00';
    const gracePeriodMinutes = data.gracePeriodMinutes ? Number(data.gracePeriodMinutes) : 15;
    const maxBreaksPerDay = data.maxBreaksPerDay ? Number(data.maxBreaksPerDay) : 2;
    const maxBreakMinutesTotal = data.maxBreakMinutesTotal ? Number(data.maxBreakMinutesTotal) : 60;
    const breakType = data.breakType === 'FIXED' ? 'FIXED' : 'FLEXIBLE';
    const lunchBreakStart = data.lunchBreakStart ? `${data.lunchBreakStart}:00` : '13:30:00';
    const lunchBreakEnd = data.lunchBreakEnd ? `${data.lunchBreakEnd}:00` : '14:15:00';
    const teaBreakStart = data.teaBreakStart ? `${data.teaBreakStart}:00` : '16:30:00';
    const teaBreakEnd = data.teaBreakEnd ? `${data.teaBreakEnd}:00` : '16:45:00';
    const windowError = breakWindowError(
      activeBreakWindows(Math.min(maxBreaksPerDay, 2), lunchBreakStart, lunchBreakEnd, teaBreakStart, teaBreakEnd, []),
      maxBreakMinutesTotal,
      breakType
    );
    if (windowError) {
      res.status(400).json({ success: false, message: windowError });
      return;
    }
    const minHalfDayHours = data.minHalfDayHours ? Number(data.minHalfDayHours) : 4.0;
    const minFullDayHours = data.minFullDayHours ? Number(data.minFullDayHours) : 8.0;
    const allowWfh = data.allowWfh !== undefined ? (data.allowWfh ? 1 : 0) : 1;
    // 0 is a real setting ("Office Only"), not "unset"
    const maxWfhDaysMonthly =
      data.maxWfhDaysMonthly !== undefined && data.maxWfhDaysMonthly !== null && data.maxWfhDaysMonthly !== '' && !isNaN(Number(data.maxWfhDaysMonthly))
        ? Math.max(0, Number(data.maxWfhDaysMonthly))
        : 4;
    const requireWfhApproval = data.requireWfhApproval !== undefined ? (data.requireWfhApproval ? 1 : 0) : 1;
    const casualLeaveQuota = data.casualLeaveQuota ? Number(data.casualLeaveQuota) : 8;
    const sickLeaveQuota = data.sickLeaveQuota ? Number(data.sickLeaveQuota) : 6;
    const paidLeaveQuota = data.paidLeaveQuota ? Number(data.paidLeaveQuota) : 12;
    const requireDocApprovalBeforePunch = data.requireDocApprovalBeforePunch ? 1 : 0;
    // Left out of the request = keep the saved setting
    const allowShootMode: number | null = data.allowShootMode === undefined || data.allowShootMode === null ? null : data.allowShootMode ? 1 : 0;
    const allowWorkModeChoice: number | null =
      data.allowWorkModeChoice === undefined || data.allowWorkModeChoice === null ? null : data.allowWorkModeChoice ? 1 : 0;

    if (getDbStatus()) {
      await pool.query(
        `INSERT INTO company_settings (
          id, company_id, office_name, office_address, latitude, longitude, geofence_radius_meters,
          max_devices_per_employee, allow_device_reset_by_employee, shift_start_time, shift_end_time, grace_period_minutes,
          max_breaks_per_day, max_break_minutes_total, break_type, lunch_break_start, lunch_break_end, tea_break_start, tea_break_end,
          min_half_day_hours, min_full_day_hours,
          allow_wfh, max_wfh_days_monthly, require_wfh_approval,
          casual_leave_quota, sick_leave_quota, paid_leave_quota, require_doc_approval_before_punch
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
          office_name = VALUES(office_name),
          office_address = VALUES(office_address),
          latitude = VALUES(latitude),
          longitude = VALUES(longitude),
          geofence_radius_meters = VALUES(geofence_radius_meters),
          max_devices_per_employee = VALUES(max_devices_per_employee),
          allow_device_reset_by_employee = VALUES(allow_device_reset_by_employee),
          shift_start_time = VALUES(shift_start_time),
          shift_end_time = VALUES(shift_end_time),
          grace_period_minutes = VALUES(grace_period_minutes),
          max_breaks_per_day = VALUES(max_breaks_per_day),
          max_break_minutes_total = VALUES(max_break_minutes_total),
          break_type = VALUES(break_type),
          lunch_break_start = VALUES(lunch_break_start),
          lunch_break_end = VALUES(lunch_break_end),
          tea_break_start = VALUES(tea_break_start),
          tea_break_end = VALUES(tea_break_end),
          min_half_day_hours = VALUES(min_half_day_hours),
          min_full_day_hours = VALUES(min_full_day_hours),
          allow_wfh = VALUES(allow_wfh),
          max_wfh_days_monthly = VALUES(max_wfh_days_monthly),
          require_wfh_approval = VALUES(require_wfh_approval),
          casual_leave_quota = VALUES(casual_leave_quota),
          sick_leave_quota = VALUES(sick_leave_quota),
          paid_leave_quota = VALUES(paid_leave_quota),
          require_doc_approval_before_punch = VALUES(require_doc_approval_before_punch)`,
        [
          settingId,
          companyId,
          officeName,
          officeAddress,
          latitude,
          longitude,
          geofenceRadiusMeters,
          maxDevicesPerEmployee,
          allowDeviceReset,
          shiftStartTime,
          shiftEndTime,
          gracePeriodMinutes,
          maxBreaksPerDay,
          maxBreakMinutesTotal,
          breakType,
          lunchBreakStart,
          lunchBreakEnd,
          teaBreakStart,
          teaBreakEnd,
          minHalfDayHours,
          minFullDayHours,
          allowWfh,
          maxWfhDaysMonthly,
          requireWfhApproval,
          casualLeaveQuota,
          sickLeaveQuota,
          paidLeaveQuota,
          requireDocApprovalBeforePunch,
        ]
      );

      if (allowShootMode !== null) {
        await pool.query('UPDATE company_settings SET allow_shoot_mode = ? WHERE company_id = ?', [allowShootMode, companyId]);
      }
      if (allowWorkModeChoice !== null) {
        await pool.query('UPDATE company_settings SET allow_work_mode_choice = ? WHERE company_id = ?', [allowWorkModeChoice, companyId]);
      }

      // Sync companies table
      await pool.query(
        `UPDATE companies 
         SET address = COALESCE(?, address), latitude = COALESCE(?, latitude), longitude = COALESCE(?, longitude), radius_meters = ?
         WHERE id = ?`,
        [officeAddress, latitude, longitude, geofenceRadiusMeters, companyId]
      ).catch(() => {});

      // Sync office_locations
      await pool.query(
        `UPDATE office_locations 
         SET name = ?, address = ?, latitude = ?, longitude = ?, radius_meters = ?
         WHERE company_id = ? OR id = 'loc-01'`,
        [officeName, officeAddress, latitude, longitude, geofenceRadiusMeters, companyId]
      ).catch(() => {});

      // Sync policy tiers allowed_radius_meters to avoid stale defaults
      if (geofenceRadiusMeters) {
        await pool.query(
          `UPDATE company_policy_tiers 
           SET allowed_radius_meters = ? 
           WHERE company_id = ? OR company_id = 'default'`,
          [geofenceRadiusMeters, companyId]
        ).catch(() => {});
      }

      // Sync policy tiers breaks to avoid stale defaults
      if (maxBreaksPerDay != null || maxBreakMinutesTotal != null) {
        await pool.query(
          `UPDATE company_policy_tiers 
           SET max_breaks_per_day = ?, max_break_minutes_total = ?, break_type = ?
           WHERE company_id = ? OR company_id = 'default'`,
          [maxBreaksPerDay, maxBreakMinutesTotal, breakType, companyId]
        ).catch(() => {});
      }
    }

    res.json({
      success: true,
      message: 'Company configuration and workplace rules saved successfully!',
      config: {
        companyId,
        officeName,
        officeAddress,
        latitude,
        longitude,
        geofenceRadiusMeters,
        maxDevicesPerEmployee,
        allowDeviceResetByEmployee: Boolean(allowDeviceReset),
        shiftStartTime: shiftStartTime.substring(0, 5),
        shiftEndTime: shiftEndTime.substring(0, 5),
        gracePeriodMinutes,
        maxBreaksPerDay,
        maxBreakMinutesTotal,
        breakType,
        lunchBreakStart: lunchBreakStart.substring(0, 5),
        lunchBreakEnd: lunchBreakEnd.substring(0, 5),
        teaBreakStart: teaBreakStart.substring(0, 5),
        teaBreakEnd: teaBreakEnd.substring(0, 5),
        minHalfDayHours,
        minFullDayHours,
        allowWfh: Boolean(allowWfh),
        maxWfhDaysMonthly,
        requireWfhApproval: Boolean(requireWfhApproval),
        casualLeaveQuota,
        sickLeaveQuota,
        paidLeaveQuota,
        ...(allowShootMode !== null ? { allowShootMode: Boolean(allowShootMode) } : {}),
        ...(allowWorkModeChoice !== null ? { allowWorkModeChoice: Boolean(allowWorkModeChoice) } : {}),
      },
    });
  } catch (err: any) {
    console.error('Update company config error:', err);
    res.status(500).json({ success: false, message: 'Server error saving company configuration.' });
  }
});

// =========================================================================
// 6. MULTI-TIER WORKPLACE POLICIES (Full-Time, Interns/Students, Directors)
// =========================================================================

const DEFAULT_TIERS = [
  {
    tierCode: 'FULL_TIME',
    tierName: 'Regular Full-Time Staff',
    description: 'Standard full-time shift policy with configurable geofence radius and device rules.',
    shiftType: 'FIXED',
    shiftStartTime: '10:30',
    shiftEndTime: '19:00',
    gracePeriodMinutes: 15,
    minHalfDayHours: 4.0,
    minFullDayHours: 8.0,
    geofenceEnforced: true,
    allowedRadiusMeters: 50,
    maxDevicesPerEmployee: 1,
    allowDeviceResetByEmployee: false,
    allowWfh: true,
    maxWfhDaysMonthly: 4,
    requireWfhApproval: true,
    maxBreaksPerDay: 2,
    maxBreakMinutesTotal: 60,
    breakType: 'FLEXIBLE',
    lunchBreakStart: '13:30',
    lunchBreakEnd: '14:15',
    teaBreakStart: '16:30',
    teaBreakEnd: '16:45',
    casualLeaveQuota: 8,
    sickLeaveQuota: 6,
    paidLeaveQuota: 12,
  },
  {
    tierCode: 'INTERN',
    tierName: 'Interns & College Students',
    description: 'Part-time and flexible timings accommodating college lectures, exams, and extended WFH.',
    shiftType: 'FIXED',
    shiftStartTime: '10:30',
    shiftEndTime: '19:00',
    gracePeriodMinutes: 30,
    minHalfDayHours: 2.5,
    minFullDayHours: 5.0,
    geofenceEnforced: true,
    allowedRadiusMeters: 50,
    maxDevicesPerEmployee: 2,
    allowDeviceResetByEmployee: true,
    allowWfh: true,
    maxWfhDaysMonthly: 12,
    requireWfhApproval: true,
    maxBreaksPerDay: 2,
    maxBreakMinutesTotal: 45,
    breakType: 'FLEXIBLE',
    // 30m lunch + 15m tea = 45m allowance
    lunchBreakStart: '13:00',
    lunchBreakEnd: '13:30',
    teaBreakStart: '15:30',
    teaBreakEnd: '15:45',
    casualLeaveQuota: 4,
    sickLeaveQuota: 4,
    paidLeaveQuota: 0,
  },
  {
    tierCode: 'DIRECTOR',
    tierName: 'Directors & Executive Leadership',
    description: 'Leadership tier with geofence exemption, multi-device support, and unlimited auto-approved WFH.',
    shiftType: 'FLEXIBLE',
    shiftStartTime: '10:30',
    shiftEndTime: '19:00',
    gracePeriodMinutes: 60,
    minHalfDayHours: 3.0,
    minFullDayHours: 4.0,
    geofenceEnforced: false,
    allowedRadiusMeters: 50,
    maxDevicesPerEmployee: 3,
    allowDeviceResetByEmployee: true,
    allowWfh: true,
    maxWfhDaysMonthly: 31,
    requireWfhApproval: false,
    maxBreaksPerDay: 2,
    maxBreakMinutesTotal: 60,
    breakType: 'FLEXIBLE',
    // 45m lunch + 15m tea = 60m allowance
    lunchBreakStart: '13:00',
    lunchBreakEnd: '13:45',
    teaBreakStart: '17:00',
    teaBreakEnd: '17:15',
    casualLeaveQuota: 12,
    sickLeaveQuota: 10,
    paidLeaveQuota: 20,
  },
  {
    tierCode: 'REMOTE',
    tierName: 'Remote / WFH-only Staff',
    description: 'Employees who always work from home: every punch-in is a WFH day, with no office geofence and no monthly WFH limit.',
    shiftType: 'FIXED',
    shiftStartTime: '10:30',
    shiftEndTime: '19:00',
    gracePeriodMinutes: 15,
    minHalfDayHours: 4.0,
    minFullDayHours: 8.0,
    geofenceEnforced: false,
    allowedRadiusMeters: 50,
    maxDevicesPerEmployee: 1,
    allowDeviceResetByEmployee: false,
    allowWfh: true,
    maxWfhDaysMonthly: 31,
    requireWfhApproval: false,
    maxBreaksPerDay: 2,
    maxBreakMinutesTotal: 60,
    breakType: 'FLEXIBLE',
    lunchBreakStart: '13:30',
    lunchBreakEnd: '14:15',
    teaBreakStart: '16:30',
    teaBreakEnd: '16:45',
    casualLeaveQuota: 8,
    sickLeaveQuota: 6,
    paidLeaveQuota: 12,
  },
];

/** Inserts one of the DEFAULT_TIERS for a company (no-op if the company already has that tier). */
async function insertDefaultTier(companyId: string, t: (typeof DEFAULT_TIERS)[number]): Promise<void> {
  const tierId = `tier-${companyId}-${t.tierCode.toLowerCase()}`;
  await pool.query(
    `INSERT IGNORE INTO company_policy_tiers (
      id, company_id, tier_code, tier_name, description, shift_type,
      shift_start_time, shift_end_time, grace_period_minutes,
      min_half_day_hours, min_full_day_hours, geofence_enforced, allowed_radius_meters,
      max_devices_per_employee, allow_device_reset_by_employee,
      allow_wfh, max_wfh_days_monthly, require_wfh_approval,
      max_breaks_per_day, max_break_minutes_total, break_type, lunch_break_start, lunch_break_end, tea_break_start, tea_break_end,
      casual_leave_quota, sick_leave_quota, paid_leave_quota
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      tierId,
      companyId,
      t.tierCode,
      t.tierName,
      t.description,
      t.shiftType,
      `${t.shiftStartTime}:00`,
      `${t.shiftEndTime}:00`,
      t.gracePeriodMinutes,
      t.minHalfDayHours,
      t.minFullDayHours,
      t.geofenceEnforced ? 1 : 0,
      t.allowedRadiusMeters,
      t.maxDevicesPerEmployee,
      t.allowDeviceResetByEmployee ? 1 : 0,
      t.allowWfh ? 1 : 0,
      t.maxWfhDaysMonthly,
      t.requireWfhApproval ? 1 : 0,
      t.maxBreaksPerDay,
      t.maxBreakMinutesTotal,
      t.breakType,
      `${t.lunchBreakStart}:00`,
      `${t.lunchBreakEnd}:00`,
      `${t.teaBreakStart}:00`,
      `${t.teaBreakEnd}:00`,
      t.casualLeaveQuota,
      t.sickLeaveQuota,
      t.paidLeaveQuota,
    ]
  );
}

/**
 * 6.1 Get all Policy Tiers for Company
 * GET /api/company/policies/:companyId
 */
companyRouter.get('/policies/:companyId', async (req: Request, res: Response) => {
  try {
    const companyId = authCompanyId(req);

    if (getDbStatus()) {
      // Seed any default tier the company doesn't have yet (new companies get all of them;
      // existing companies pick up tiers added later, such as REMOTE)
      const [existingRows]: any = await pool.query('SELECT tier_code FROM company_policy_tiers WHERE company_id = ?', [companyId]);
      const existingCodes = new Set((existingRows || []).map((r: any) => String(r.tier_code).toUpperCase()));
      for (const t of DEFAULT_TIERS) {
        if (!existingCodes.has(t.tierCode)) await insertDefaultTier(companyId, t);
      }

      const [rows]: any = await pool.query(
        'SELECT * FROM company_policy_tiers WHERE company_id = ? ORDER BY created_at ASC',
        [companyId]
      );

      if (rows && rows.length > 0) {
        const formatted = rows.map((r: any) => ({
          id: r.id,
          companyId: r.company_id,
          tierCode: r.tier_code,
          tierName: r.tier_name,
          description: r.description,
          shiftType: r.shift_type,
          shiftStartTime: String(r.shift_start_time).substring(0, 5),
          shiftEndTime: String(r.shift_end_time).substring(0, 5),
          gracePeriodMinutes: Number(r.grace_period_minutes),
          minHalfDayHours: Number(r.min_half_day_hours),
          minFullDayHours: Number(r.min_full_day_hours),
          geofenceEnforced: Boolean(r.geofence_enforced),
          allowedRadiusMeters: Number(r.allowed_radius_meters),
          maxDevicesPerEmployee: Number(r.max_devices_per_employee),
          allowDeviceResetByEmployee: Boolean(r.allow_device_reset_by_employee),
          allowWfh: Boolean(r.allow_wfh),
          maxWfhDaysMonthly: Number(r.max_wfh_days_monthly),
          requireWfhApproval: Boolean(r.require_wfh_approval),
          maxBreaksPerDay: Number(r.max_breaks_per_day),
          maxBreakMinutesTotal: Number(r.max_break_minutes_total),
          breakType: r.break_type || 'FLEXIBLE',
          lunchBreakStart: r.lunch_break_start ? String(r.lunch_break_start).substring(0, 5) : '13:30',
          lunchBreakEnd: r.lunch_break_end ? String(r.lunch_break_end).substring(0, 5) : '14:15',
          teaBreakStart: r.tea_break_start ? String(r.tea_break_start).substring(0, 5) : '16:30',
          teaBreakEnd: r.tea_break_end ? String(r.tea_break_end).substring(0, 5) : '16:45',
          extraBreakWindows: parseExtraBreakWindows(r.extra_break_windows),
          casualLeaveQuota: Number(r.casual_leave_quota),
          sickLeaveQuota: Number(r.sick_leave_quota),
          paidLeaveQuota: Number(r.paid_leave_quota),
          halfDaysAllowedMonthly: Number(r.half_days_allowed_monthly) || 0,
        }));

        res.json({ success: true, tiers: formatted });
        return;
      }

      // Defaults were seeded above; this only runs if those inserts were rejected
      res.json({
        success: true,
        tiers: DEFAULT_TIERS.map((t) => ({ ...t, companyId, id: `tier-${companyId}-${t.tierCode.toLowerCase()}` })),
      });
      return;
    }

    res.json({ success: true, tiers: DEFAULT_TIERS.map((t) => ({ ...t, companyId })) });
  } catch (err: any) {
    console.error('Get company policies error:', err);
    res.status(500).json({ success: false, message: 'Server error loading workplace policies.' });
  }
});

/**
 * 6.2 Update / Upsert Policy Tier
 * PUT /api/company/policies/:companyId/:tierCode
 */
companyRouter.put('/policies/:companyId/:tierCode', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  try {
    const { tierCode } = req.params;
    const companyId = authCompanyId(req);
    const data = req.body;
    const tierId = `tier-${companyId}-${tierCode.toLowerCase()}`;

    const shiftStartTime = data.shiftStartTime ? `${data.shiftStartTime}:00` : '09:30:00';
    const shiftEndTime = data.shiftEndTime ? `${data.shiftEndTime}:00` : '18:30:00';
    const breakType = data.breakType === 'FIXED' ? 'FIXED' : 'FLEXIBLE';
    const lunchBreakStart = data.lunchBreakStart ? `${data.lunchBreakStart}:00` : '13:30:00';
    const lunchBreakEnd = data.lunchBreakEnd ? `${data.lunchBreakEnd}:00` : '14:15:00';
    const teaBreakStart = data.teaBreakStart ? `${data.teaBreakStart}:00` : '16:30:00';
    const teaBreakEnd = data.teaBreakEnd ? `${data.teaBreakEnd}:00` : '16:45:00';
    const extraBreakWindows = parseExtraBreakWindows(data.extraBreakWindows);
    const tierWindowError = breakWindowError(
      activeBreakWindows(
        Number(data.maxBreaksPerDay ?? 2),
        lunchBreakStart.substring(0, 5),
        lunchBreakEnd.substring(0, 5),
        teaBreakStart.substring(0, 5),
        teaBreakEnd.substring(0, 5),
        extraBreakWindows
      ),
      Number(data.maxBreakMinutesTotal ?? 60),
      breakType
    );
    if (tierWindowError) {
      res.status(400).json({ success: false, message: tierWindowError });
      return;
    }
    // Left out of the request = keep the saved setting
    const halfDaysAllowed: number | null = data.halfDaysAllowedMonthly == null ? null : Number(data.halfDaysAllowedMonthly);
    if (halfDaysAllowed !== null && (!Number.isInteger(halfDaysAllowed) || halfDaysAllowed < 0 || halfDaysAllowed > 31)) {
      res.status(400).json({ success: false, message: 'Half days allowed per month must be a whole number between 0 and 31.' });
      return;
    }

    if (getDbStatus()) {
      await pool.query(
        `INSERT INTO company_policy_tiers (
          id, company_id, tier_code, tier_name, description, shift_type,
          shift_start_time, shift_end_time, grace_period_minutes,
          min_half_day_hours, min_full_day_hours, geofence_enforced, allowed_radius_meters,
          max_devices_per_employee, allow_device_reset_by_employee,
          allow_wfh, max_wfh_days_monthly, require_wfh_approval,
          max_breaks_per_day, max_break_minutes_total, break_type, lunch_break_start, lunch_break_end, tea_break_start, tea_break_end,
          extra_break_windows, casual_leave_quota, sick_leave_quota, paid_leave_quota
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
          tier_name = VALUES(tier_name),
          description = VALUES(description),
          shift_type = VALUES(shift_type),
          shift_start_time = VALUES(shift_start_time),
          shift_end_time = VALUES(shift_end_time),
          grace_period_minutes = VALUES(grace_period_minutes),
          min_half_day_hours = VALUES(min_half_day_hours),
          min_full_day_hours = VALUES(min_full_day_hours),
          geofence_enforced = VALUES(geofence_enforced),
          allowed_radius_meters = VALUES(allowed_radius_meters),
          max_devices_per_employee = VALUES(max_devices_per_employee),
          allow_device_reset_by_employee = VALUES(allow_device_reset_by_employee),
          allow_wfh = VALUES(allow_wfh),
          max_wfh_days_monthly = VALUES(max_wfh_days_monthly),
          require_wfh_approval = VALUES(require_wfh_approval),
          max_breaks_per_day = VALUES(max_breaks_per_day),
          max_break_minutes_total = VALUES(max_break_minutes_total),
          break_type = VALUES(break_type),
          lunch_break_start = VALUES(lunch_break_start),
          lunch_break_end = VALUES(lunch_break_end),
          tea_break_start = VALUES(tea_break_start),
          tea_break_end = VALUES(tea_break_end),
          extra_break_windows = VALUES(extra_break_windows),
          casual_leave_quota = VALUES(casual_leave_quota),
          sick_leave_quota = VALUES(sick_leave_quota),
          paid_leave_quota = VALUES(paid_leave_quota)`,
        [
          tierId,
          companyId,
          tierCode.toUpperCase(),
          data.tierName || tierCode,
          data.description || '',
          data.shiftType || 'FIXED',
          shiftStartTime,
          shiftEndTime,
          data.gracePeriodMinutes ?? 15,
          data.minHalfDayHours ?? 4.0,
          data.minFullDayHours ?? 8.0,
          data.geofenceEnforced !== undefined ? (data.geofenceEnforced ? 1 : 0) : 1,
          data.allowedRadiusMeters ?? 150,
          data.maxDevicesPerEmployee ?? 1,
          data.allowDeviceResetByEmployee ? 1 : 0,
          data.allowWfh !== undefined ? (data.allowWfh ? 1 : 0) : 1,
          data.maxWfhDaysMonthly ?? 4,
          data.requireWfhApproval !== undefined ? (data.requireWfhApproval ? 1 : 0) : 1,
          data.maxBreaksPerDay ?? 2,
          data.maxBreakMinutesTotal ?? 60,
          breakType,
          lunchBreakStart,
          lunchBreakEnd,
          teaBreakStart,
          teaBreakEnd,
          JSON.stringify(extraBreakWindows),
          data.casualLeaveQuota ?? 8,
          data.sickLeaveQuota ?? 6,
          data.paidLeaveQuota ?? 12,
        ]
      );

      if (halfDaysAllowed !== null) {
        await pool.query('UPDATE company_policy_tiers SET half_days_allowed_monthly = ? WHERE company_id = ? AND tier_code = ?', [
          halfDaysAllowed,
          companyId,
          tierCode.toUpperCase(),
        ]);
      }

      // Sync company_settings and companies geofence radius to match tier configuration
      // (Not for the REMOTE tier: it has no office geofence, so its radius must not change the office's)
      if (data.allowedRadiusMeters != null && tierCode.toUpperCase() !== 'REMOTE') {
        const radiusNum = Number(data.allowedRadiusMeters);
        await pool.query(
          `UPDATE company_settings 
           SET geofence_radius_meters = ? 
           WHERE company_id = ? OR company_id = 'default'`,
          [radiusNum, companyId]
        ).catch(() => {});
        await pool.query(
          `UPDATE companies 
           SET radius_meters = ? 
           WHERE id = ?`,
          [radiusNum, companyId]
        ).catch(() => {});
      }

      // Sync company_settings breaks to match tier configuration
      if (data.maxBreaksPerDay != null || data.maxBreakMinutesTotal != null) {
        await pool.query(
          `UPDATE company_settings 
           SET max_breaks_per_day = COALESCE(?, max_breaks_per_day),
               max_break_minutes_total = COALESCE(?, max_break_minutes_total),
               break_type = COALESCE(?, break_type)
           WHERE company_id = ? OR company_id = 'default'`,
          [
            data.maxBreaksPerDay != null ? Number(data.maxBreaksPerDay) : null,
            data.maxBreakMinutesTotal != null ? Number(data.maxBreakMinutesTotal) : null,
            breakType || null,
            companyId,
          ]
        ).catch(() => {});

        // Also sync all policy tiers (FULL_TIME, DIRECTOR, INTERN) so company break policy stays unified
        await pool.query(
          `UPDATE company_policy_tiers 
           SET max_breaks_per_day = ?,
               max_break_minutes_total = ?,
               break_type = ?
           WHERE company_id = ? OR company_id = 'default'`,
          [
            data.maxBreaksPerDay != null ? Number(data.maxBreaksPerDay) : 2,
            data.maxBreakMinutesTotal != null ? Number(data.maxBreakMinutesTotal) : 60,
            breakType,
            companyId,
          ]
        ).catch(() => {});
      }
    }

    res.json({
      success: true,
      message: `Policy tier "${data.tierName || tierCode}" updated successfully!`,
      tier: {
        id: tierId,
        companyId,
        tierCode: tierCode.toUpperCase(),
        tierName: data.tierName || tierCode,
        description: data.description || '',
        shiftType: data.shiftType || 'FIXED',
        shiftStartTime: shiftStartTime.substring(0, 5),
        shiftEndTime: shiftEndTime.substring(0, 5),
        gracePeriodMinutes: data.gracePeriodMinutes ?? 15,
        minHalfDayHours: data.minHalfDayHours ?? 4.0,
        minFullDayHours: data.minFullDayHours ?? 8.0,
        geofenceEnforced: Boolean(data.geofenceEnforced ?? true),
        allowedRadiusMeters: data.allowedRadiusMeters ?? 150,
        maxDevicesPerEmployee: data.maxDevicesPerEmployee ?? 1,
        allowDeviceResetByEmployee: Boolean(data.allowDeviceResetByEmployee),
        allowWfh: Boolean(data.allowWfh ?? true),
        maxWfhDaysMonthly: data.maxWfhDaysMonthly ?? 4,
        requireWfhApproval: Boolean(data.requireWfhApproval ?? true),
        maxBreaksPerDay: data.maxBreaksPerDay ?? 2,
        maxBreakMinutesTotal: data.maxBreakMinutesTotal ?? 60,
        breakType,
        lunchBreakStart: lunchBreakStart.substring(0, 5),
        lunchBreakEnd: lunchBreakEnd.substring(0, 5),
        teaBreakStart: teaBreakStart.substring(0, 5),
        teaBreakEnd: teaBreakEnd.substring(0, 5),
        extraBreakWindows,
        casualLeaveQuota: data.casualLeaveQuota ?? 8,
        sickLeaveQuota: data.sickLeaveQuota ?? 6,
        paidLeaveQuota: data.paidLeaveQuota ?? 12,
        ...(halfDaysAllowed !== null ? { halfDaysAllowedMonthly: halfDaysAllowed } : {}),
      },
    });
  } catch (err: any) {
    console.error('Update policy tier error:', err);
    res.status(500).json({ success: false, message: 'Server error saving policy tier.' });
  }
});

/**
 * 6.3 Get Employees of Company with their Assigned Policy Tier
 * GET /api/company/employees/:companyId
 */
companyRouter.get('/employees/:companyId', requireAdmin, async (req: Request, res: Response) => {
  try {
    const companyId = authCompanyId(req);

    if (getDbStatus()) {
      const query = `
        SELECT id, employee_code, name, email, phone, department, designation, role,
               COALESCE(policy_tier_code, 
                 CASE 
                   WHEN role = 'ADMIN' THEN 'DIRECTOR'
                   WHEN LOWER(designation) LIKE '%intern%' OR LOWER(designation) LIKE '%trainee%' OR LOWER(designation) LIKE '%student%' THEN 'INTERN'
                   ELSE 'FULL_TIME'
                 END
               ) as policy_tier_code,
               shift_name, shift_start, shift_end, shift_custom, registered_device_id, registered_device_name
        FROM employees
        WHERE company_id = ?
        ORDER BY name ASC
      `;

      const [rows]: any = await pool.query(query, [companyId]);
      const deviceMap = await fetchCompanyDeviceMap(companyId);
      const tierShifts = await loadTierShiftMap(companyId);
      res.json({
        success: true,
        employees: rows.map((e: any) => {
          const devSummary = summarizeEmployeeDevices(e, deviceMap.get(e.id));
          return {
            id: e.id,
            employeeCode: e.employee_code,
            name: e.name,
            email: e.email,
            phone: e.phone,
            department: e.department,
            designation: e.designation,
            role: e.role,
            policyTierCode: e.policy_tier_code,
            shiftName: e.shift_name,
            // The shift that actually applies: custom timings, or the tier's
            ...(() => {
              const sh = resolveShift(e, tierShifts[e.policy_tier_code]);
              return { shiftStart: sh.start, shiftEnd: sh.end, customShift: sh.custom };
            })(),
            registeredDeviceId: devSummary.registeredDeviceId,
            registeredDeviceName: devSummary.registeredDeviceName,
            registeredDeviceCount: devSummary.registeredDeviceCount,
            registeredDevices: devSummary.registeredDevices,
          };
        }),
      });
      return;
    }

    res.json({ success: true, employees: [] });
  } catch (err: any) {
    console.error('Get company employees error:', err);
    res.status(500).json({ success: false, message: 'Server error loading company employees.' });
  }
});

/**
 * 6.4 Update Employee Policy Tier & Custom Timings
 * PUT /api/company/employee-policy/:employeeId
 */
companyRouter.put('/employee-policy/:employeeId', requireAdmin, requireEmployeeAccess, async (req: Request, res: Response): Promise<void> => {
  try {
    const { employeeId } = req.params;
    const { policyTierCode, shiftName, shiftStart, shiftEnd, useTierShift } = req.body;

    if (getDbStatus()) {
      const shiftStartTime = shiftStart ? `${String(shiftStart).substring(0, 5)}:00` : null;
      const shiftEndTime = shiftEnd ? `${String(shiftEnd).substring(0, 5)}:00` : null;

      // Timings equal to the tier's own are not custom, so the employee keeps following the tier
      let shiftCustom: number | null = null;
      if (useTierShift) {
        shiftCustom = 0;
      } else if (shiftStartTime && shiftEndTime) {
        const [empCo]: any = await pool.query('SELECT company_id FROM employees WHERE id = ? LIMIT 1', [employeeId]);
        const tierShifts = await loadTierShiftMap(empCo?.[0]?.company_id || 'default');
        shiftCustom = differsFromTier(shiftStartTime, shiftEndTime, tierShifts[(policyTierCode || 'FULL_TIME').toUpperCase()]) ? 1 : 0;
      }

      // The company owner always stays on the Director tier
      if ((policyTierCode || 'FULL_TIME') !== 'DIRECTOR') {
        const [ownerRows]: any = await pool.query('SELECT id FROM companies WHERE id = ? LIMIT 1', [employeeId]);
        if (ownerRows && ownerRows.length > 0) {
          res.status(400).json({ success: false, message: 'The company owner must stay on the Director tier.' });
          return;
        }
      }

      await pool.query(
        `UPDATE employees
         SET policy_tier_code = ?,
             role = CASE 
               WHEN ? = 'DIRECTOR' THEN 'ADMIN' 
               ELSE 'EMPLOYEE' 
             END,
             shift_name = COALESCE(?, shift_name),
             shift_start = COALESCE(?, shift_start),
             shift_end = COALESCE(?, shift_end),
             shift_custom = COALESCE(?, shift_custom)
         WHERE id = ?`,
        [policyTierCode || 'FULL_TIME', policyTierCode || 'FULL_TIME', shiftName || null, shiftStartTime, shiftEndTime, shiftCustom, employeeId]
      );
      await clearOutdatedLateMarks(String(employeeId)).catch((err) =>
        console.warn('Clearing outdated late marks failed:', err?.message)
      );

      res.json({ success: true, message: 'Employee workplace policy updated successfully!' });
      return;
    }

    res.json({ success: true, message: 'Policy updated (simulation).' });
  } catch (err: any) {
    console.error('Update employee policy error:', err);
    res.status(500).json({ success: false, message: 'Server error updating employee policy.' });
  }
});

/**
 * 6.5 Get Effective Policy for an Employee (used by punch clock and dashboard)
 * GET /api/company/employee-effective-policy/:employeeId
 */
companyRouter.get('/employee-effective-policy/:employeeId', requireEmployeeAccess, async (req: Request, res: Response) => {
  try {
    const { employeeId } = req.params;
    const queryCompanyId = authCompanyId(req);

    if (getDbStatus()) {
      let emp: any = null;

      const [empRows]: any = await pool.query(
        `SELECT id, company_id, name, designation, role, policy_tier_code, shift_name, shift_start, shift_end, shift_custom
         FROM employees 
         WHERE id = ? LIMIT 1`,
        [employeeId]
      );

      if (empRows && empRows.length > 0) {
        emp = empRows[0];
      } else {
        // If not in employees, check if the caller is a company founder/admin (whose ID is comp-... or admin-...)
        const targetCompId = employeeId.replace(/^admin-/, '');
        const [compRows]: any = await pool.query(
          `SELECT id, company_name, admin_name, admin_email, latitude, longitude, radius_meters, address 
           FROM companies 
           WHERE id = ? OR id = ? OR id = ? LIMIT 1`,
          [employeeId, targetCompId, queryCompanyId]
        );

        if (compRows && compRows.length > 0) {
          const comp = compRows[0];
          emp = {
            id: employeeId,
            company_id: comp.id,
            name: comp.admin_name || 'Company Director',
            designation: 'Company Director / Founder',
            role: 'ADMIN',
            policy_tier_code: 'DIRECTOR',
            shift_name: 'Flexible Executive Shift',
            shift_start: null,
            shift_end: null,
          };
        }
      }

      if (emp) {
        const companyId = emp.company_id || queryCompanyId || 'default';

        // Determine effective tier code
        let effectiveTierCode = emp.policy_tier_code;
        if (!effectiveTierCode) {
          const desig = (emp.designation || '').toLowerCase();
          if (emp.role === 'ADMIN') {
            effectiveTierCode = 'DIRECTOR';
          } else if (desig.includes('intern') || desig.includes('trainee') || desig.includes('student')) {
            effectiveTierCode = 'INTERN';
          } else {
            effectiveTierCode = 'FULL_TIME';
          }
        }

        // Fetch company settings for baseline customizations
        let [settingRows]: any = await pool.query(
          `SELECT * FROM company_settings 
           WHERE company_id = ? OR company_id = 'default'
           ORDER BY (company_id = ?) DESC
           LIMIT 1`,
          [companyId, companyId]
        );
        if (!settingRows || settingRows.length === 0) {
          [settingRows] = await pool.query('SELECT * FROM company_settings ORDER BY created_at DESC LIMIT 1');
        }
        const companySetting = settingRows && settingRows.length > 0 ? settingRows[0] : null;

        // Fetch policy tier from database (prefer company-specific over default)
        let [tierRows]: any = await pool.query(
          `SELECT * FROM company_policy_tiers 
           WHERE (company_id = ? OR company_id = 'default') AND tier_code = ? 
           ORDER BY (company_id = ?) DESC
           LIMIT 1`,
          [companyId, effectiveTierCode, companyId]
        );
        if (!tierRows || tierRows.length === 0) {
          [tierRows] = await pool.query(
            `SELECT * FROM company_policy_tiers 
             WHERE tier_code = ? 
             ORDER BY created_at DESC 
             LIMIT 1`,
            [effectiveTierCode]
          );
        }
        const tier = tierRows && tierRows.length > 0 ? tierRows[0] : null;
        const baseDefault = DEFAULT_TIERS.find((t) => t.tierCode === effectiveTierCode) || DEFAULT_TIERS[0];

        // Break timings and mode resolution (Tier -> Company Settings -> Default)
        const breakType = tier?.break_type || companySetting?.break_type || baseDefault.breakType || 'FLEXIBLE';
        const lunchBreakStart = tier?.lunch_break_start
          ? String(tier.lunch_break_start).substring(0, 5)
          : companySetting?.lunch_break_start
          ? String(companySetting.lunch_break_start).substring(0, 5)
          : (baseDefault.lunchBreakStart || '13:30');
        const lunchBreakEnd = tier?.lunch_break_end
          ? String(tier.lunch_break_end).substring(0, 5)
          : companySetting?.lunch_break_end
          ? String(companySetting.lunch_break_end).substring(0, 5)
          : (baseDefault.lunchBreakEnd || '14:15');
        const teaBreakStart = tier?.tea_break_start
          ? String(tier.tea_break_start).substring(0, 5)
          : companySetting?.tea_break_start
          ? String(companySetting.tea_break_start).substring(0, 5)
          : (baseDefault.teaBreakStart || '16:30');
        const teaBreakEnd = tier?.tea_break_end
          ? String(tier.tea_break_end).substring(0, 5)
          : companySetting?.tea_break_end
          ? String(companySetting.tea_break_end).substring(0, 5)
          : (baseDefault.teaBreakEnd || '16:45');

        // Break allowance resolution:
        // Prioritize company_settings break limits, and ignore legacy stale 4 breaks / 90m tier defaults
        const rawTierBreaks = tier?.max_breaks_per_day != null ? Number(tier.max_breaks_per_day) : null;
        const rawTierMinutes = tier?.max_break_minutes_total != null ? Number(tier.max_break_minutes_total) : null;
        const isLegacyDirectorDefault = rawTierBreaks === 4 && rawTierMinutes === 90;

        const maxBreaksPerDay = companySetting?.max_breaks_per_day != null && Number(companySetting.max_breaks_per_day) > 0
          ? Number(companySetting.max_breaks_per_day)
          : (!isLegacyDirectorDefault && rawTierBreaks != null && rawTierBreaks !== 4)
          ? rawTierBreaks
          : (baseDefault.maxBreaksPerDay || 2);

        const maxBreakMinutesTotal = companySetting?.max_break_minutes_total != null && Number(companySetting.max_break_minutes_total) > 0
          ? Number(companySetting.max_break_minutes_total)
          : (!isLegacyDirectorDefault && rawTierMinutes != null && rawTierMinutes !== 90)
          ? rawTierMinutes
          : (baseDefault.maxBreakMinutesTotal || 60);

        // Leave quotas resolution (Tier -> Company Settings -> Default)
        const casualLeaveQuota = tier?.casual_leave_quota != null && !isNaN(Number(tier.casual_leave_quota))
          ? Number(tier.casual_leave_quota)
          : companySetting?.casual_leave_quota != null && !isNaN(Number(companySetting.casual_leave_quota))
          ? Number(companySetting.casual_leave_quota)
          : baseDefault.casualLeaveQuota;

        const sickLeaveQuota = tier?.sick_leave_quota != null && !isNaN(Number(tier.sick_leave_quota))
          ? Number(tier.sick_leave_quota)
          : companySetting?.sick_leave_quota != null && !isNaN(Number(companySetting.sick_leave_quota))
          ? Number(companySetting.sick_leave_quota)
          : baseDefault.sickLeaveQuota;

        const paidLeaveQuota = tier?.paid_leave_quota != null && !isNaN(Number(tier.paid_leave_quota))
          ? Number(tier.paid_leave_quota)
          : companySetting?.paid_leave_quota != null && !isNaN(Number(companySetting.paid_leave_quota))
          ? Number(companySetting.paid_leave_quota)
          : baseDefault.paidLeaveQuota;

        const isDirector = effectiveTierCode === 'DIRECTOR';
        const wfhOnly = effectiveTierCode === 'REMOTE';
        const geofenceEnforced = isDirector || wfhOnly ? false : (tier ? Boolean(tier.geofence_enforced) : baseDefault.geofenceEnforced);
        
        // Tier's allowed_radius_meters MUST take strict precedence over default company_settings!
        // (Not for REMOTE: it has no geofence of its own, so an office day uses the office's radius)
        const allowedRadiusMeters =
          (!wfhOnly && tier?.allowed_radius_meters != null && !isNaN(Number(tier.allowed_radius_meters)) && Number(tier.allowed_radius_meters) > 0)
            ? Number(tier.allowed_radius_meters)
            : (companySetting?.geofence_radius_meters != null && !isNaN(Number(companySetting.geofence_radius_meters)) && Number(companySetting.geofence_radius_meters) > 0)
            ? Number(companySetting.geofence_radius_meters)
            : (baseDefault.allowedRadiusMeters || 50);

        const officeInfo = {
          name: companySetting?.office_name || 'THRM Main Office',
          address: companySetting?.office_address || '',
          latitude: Number(companySetting?.latitude) || 0,
          longitude: Number(companySetting?.longitude) || 0,
          radiusMeters: allowedRadiusMeters,
        };

        const policyData: any = {
          tierCode: effectiveTierCode,
          tierName: tier?.tier_name || baseDefault.tierName,
          description: tier?.description || baseDefault.description,
          shiftType: tier?.shift_type || baseDefault.shiftType,
          shiftStartTime: tier?.shift_start_time ? String(tier.shift_start_time).substring(0, 5) : (companySetting?.shift_start_time ? String(companySetting.shift_start_time).substring(0, 5) : baseDefault.shiftStartTime),
          shiftEndTime: tier?.shift_end_time ? String(tier.shift_end_time).substring(0, 5) : (companySetting?.shift_end_time ? String(companySetting.shift_end_time).substring(0, 5) : baseDefault.shiftEndTime),
          gracePeriodMinutes: tier?.grace_period_minutes != null ? Number(tier.grace_period_minutes) : baseDefault.gracePeriodMinutes,
          minHalfDayHours: tier?.min_half_day_hours != null ? Number(tier.min_half_day_hours) : baseDefault.minHalfDayHours,
          minFullDayHours: tier?.min_full_day_hours != null ? Number(tier.min_full_day_hours) : baseDefault.minFullDayHours,
          geofenceEnforced,
          allowedRadiusMeters,
          officeName: officeInfo.name,
          officeAddress: officeInfo.address,
          officeLat: officeInfo.latitude,
          officeLng: officeInfo.longitude,
          office: officeInfo,
          maxDevicesPerEmployee: tier?.max_devices_per_employee != null ? Number(tier.max_devices_per_employee) : baseDefault.maxDevicesPerEmployee,
          allowDeviceResetByEmployee: tier?.allow_device_reset_by_employee != null ? Boolean(tier.allow_device_reset_by_employee) : baseDefault.allowDeviceResetByEmployee,
          allowWfh: tier?.allow_wfh != null ? Boolean(tier.allow_wfh) : baseDefault.allowWfh,
          maxWfhDaysMonthly: tier?.max_wfh_days_monthly != null ? Number(tier.max_wfh_days_monthly) : baseDefault.maxWfhDaysMonthly,
          requireWfhApproval: tier?.require_wfh_approval != null ? Boolean(tier.require_wfh_approval) : baseDefault.requireWfhApproval,
          maxBreaksPerDay,
          maxBreakMinutesTotal,
          breakType,
          lunchBreakStart,
          lunchBreakEnd,
          teaBreakStart,
          teaBreakEnd,
          extraBreakWindows: parseExtraBreakWindows(tier?.extra_break_windows),
          breakWindows: activeBreakWindows(
            maxBreaksPerDay,
            lunchBreakStart,
            lunchBreakEnd,
            teaBreakStart,
            teaBreakEnd,
            parseExtraBreakWindows(tier?.extra_break_windows)
          ),
          casualLeaveQuota,
          sickLeaveQuota,
          paidLeaveQuota,
        };

        // Same shift rule as attendance: custom timings, else tier, else company settings
        {
          const sh = resolveShift(emp, tier, companySetting);
          policyData.shiftStartTime = sh.start;
          policyData.shiftEndTime = sh.end;
          policyData.customShift = sh.custom;
        }

        // A monthly WFH allowance of 0 means "Office Only": don't offer WFH on the punch screen
        if (!isDirector && Number(policyData.maxWfhDaysMonthly) <= 0) policyData.allowWfh = false;

        // Remote (WFH-only) employees: every punch-in is WFH, with no monthly cap (same rule the punch server uses)
        policyData.wfhOnly = wfhOnly;
        policyData.allowShootMode = companySetting?.allow_shoot_mode == null ? true : Boolean(Number(companySetting.allow_shoot_mode));
        policyData.allowWorkModeChoice = Boolean(Number(companySetting?.allow_work_mode_choice));
        if (wfhOnly) {
          policyData.allowWfh = true;
          policyData.maxWfhDaysMonthly = 31;
          if (tier?.require_wfh_approval == null) policyData.requireWfhApproval = false;
        }

        // Full/half-day hours and the late-arrival cutoff follow the employee's own shift (same rule the punch server uses)
        const dayRules = shiftAwareDayRules(policyData.shiftStartTime, policyData.shiftEndTime, policyData.minFullDayHours, policyData.minHalfDayHours);
        policyData.minFullDayHours = dayRules.minFullDayHours;
        policyData.minHalfDayHours = dayRules.minHalfDayHours;
        policyData.halfDayCutoffMins = dayRules.halfDayCutoffMins;

        // Leave used this year: approved leave, plus unmarked absences (which use up each month's PL first)
        const usage = (
          await computeLeaveUsage([employeeId], { paidQuotas: new Map([[employeeId, Number(policyData.paidLeaveQuota) || 0]]) })
        ).get(employeeId);
        const casualTaken = usage?.taken.casual ?? 0;
        const sickTaken = usage?.taken.sick ?? 0;
        const casualLeft = Math.max(0, policyData.casualLeaveQuota - casualTaken);
        const sickLeft = Math.max(0, policyData.sickLeaveQuota - sickTaken);
        // PL is a monthly limit: what is left this month
        const paidLeft = usage?.paidBalance ?? 0;

        const leaveBalances = {
          casual: casualLeft,
          sick: sickLeft,
          paid: paidLeft,
          paidMonthAllowance: usage?.paidMonthAllowance ?? 0,
          total: casualLeft + sickLeft + paidLeft,
          absentDays: usage?.absentDays ?? 0,
          absentCoveredByPaid: usage?.absentCoveredByPaid ?? 0,
          absentUnpaid: usage?.absentUnpaid ?? 0,
          halfDayMonthAllowance: usage?.halfDayAllowance ?? 0,
          halfDaysLeft: usage?.halfDayBalance ?? 0,
          halfDaysUnpaid: usage?.halfDaysUnpaid ?? 0,
        };

        res.json({
          success: true,
          employee: {
            id: emp.id,
            name: emp.name,
            designation: emp.designation,
            role: emp.role,
            tierCode: effectiveTierCode,
          },
          effectivePolicy: {
            ...policyData,
            office: officeInfo,
            leaveBalances,
          },
        });
        return;
      }
    }

    res.json({
      success: true,
      effectivePolicy: {
        ...DEFAULT_TIERS[0],
        breakType: 'FLEXIBLE',
      },
    });
  } catch (err: any) {
    console.error('Get employee effective policy error:', err);
    res.status(500).json({ success: false, message: 'Server error getting employee policy.' });
  }
});

/**
 * 6.6 Onboard New Employee by Company Admin
 * POST /api/company/employees/create
 */
companyRouter.post('/employees/create', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  try {
    const {
      companyId,
      name,
      email,
      phone,
      department,
      designation,
      policyTierCode,
      shiftStart,
      shiftEnd,
      initialPassword,
    } = req.body;

    if (!name || !email) {
      res.status(400).json({ success: false, message: 'Employee full name and work email are required.' });
      return;
    }
    if (!isValidPersonName(name)) {
      res.status(400).json({ success: false, message: 'Enter a valid full name (letters, spaces, . \' - only).' });
      return;
    }
    if (!isValidEmail(email)) {
      res.status(400).json({ success: false, message: 'Enter a valid work email address.' });
      return;
    }
    if (phone && String(phone).trim() && !isValidPhone(phone)) {
      res.status(400).json({ success: false, message: 'Enter a valid phone number (10–15 digits).' });
      return;
    }

    const cleanEmail = email.trim().toLowerCase();
    const cleanName = name.trim();
    const cleanTier = policyTierCode ? policyTierCode.toUpperCase() : 'FULL_TIME';
    const finalDept = department?.trim() || 'Operations';
    const finalDesig = designation?.trim() || (cleanTier === 'INTERN' ? 'Intern' : cleanTier === 'DIRECTOR' ? 'Director' : 'Executive');
    // Never use a shared default password: generate a random one-time password if the admin didn't set one
    const finalPassword = typeof initialPassword === 'string' && initialPassword.trim().length >= 8 ? initialPassword.trim() : generateTempPassword();

    if (getDbStatus()) {
      // 1. Check if email already exists in employees
      const [existingEmp]: any = await pool.query(
        'SELECT id FROM employees WHERE email = ? LIMIT 1',
        [cleanEmail]
      );
      if (existingEmp && existingEmp.length > 0) {
        res.status(400).json({ success: false, message: 'An employee with this work email already exists.' });
        return;
      }

      // 2. Check if email exists in companies table
      const [existingComp]: any = await pool.query(
        'SELECT id FROM companies WHERE admin_email = ? LIMIT 1',
        [cleanEmail]
      );
      if (existingComp && existingComp.length > 0) {
        res.status(400).json({ success: false, message: 'This email is already registered as a Company Admin.' });
        return;
      }

      // 3. New employees always join the signed-in admin's own company (body companyId is ignored)
      void companyId;
      const targetCompanyId = authCompanyId(req);

      // 4. Employee code in the company's own series (THRM-0042, ACME-0001, …)
      const employeeCode = await nextEmployeeCode(targetCompanyId);

      // 5. Phone: keep null if not provided, or save clean phone number if provided
      const cleanPhoneInput = phone && typeof phone === 'string' && phone.trim() ? phone.trim() : null;
      let finalPhone: string | null = cleanPhoneInput;
      if (finalPhone) {
        const [phoneRows]: any = await pool.query('SELECT id FROM employees WHERE phone = ? LIMIT 1', [finalPhone]);
        if (phoneRows && phoneRows.length > 0) {
          res.status(400).json({ success: false, message: 'An employee with this phone number already exists.' });
          return;
        }
      }

      // 6. Set shift timings according to tier or custom (format HH:MM:SS cleanly)
      // No timings (or the tier's own) = the employee follows the tier, also when the tier changes later
      const shiftStartTime = shiftStart ? (shiftStart.length === 5 ? `${shiftStart}:00` : shiftStart) : null;
      const shiftEndTime = shiftEnd ? (shiftEnd.length === 5 ? `${shiftEnd}:00` : shiftEnd) : null;
      const onboardTierShifts = await loadTierShiftMap(authCompanyId(req));
      const shiftCustom =
        shiftStartTime && shiftEndTime && differsFromTier(shiftStartTime, shiftEndTime, onboardTierShifts[cleanTier]) ? 1 : 0;
      const shiftName = cleanTier === 'INTERN' ? 'Intern / Student Shift' : cleanTier === 'DIRECTOR' ? 'Leadership Flexible Shift' : 'General Shift';

      // 7. Role
      const role = cleanTier === 'DIRECTOR' ? 'ADMIN' : 'EMPLOYEE';

      const employeeId = `emp-${Date.now()}`;
      const passwordHash = await bcrypt.hash(finalPassword, 10);
      const initialOnboardingStatus = role === 'ADMIN' ? 'COMPLETED' : 'PENDING_DOCS';

      await pool.query(
        `INSERT INTO employees (
          id, company_id, employee_code, name, email, phone,
          password_hash, department, designation, policy_tier_code,
          role, status, shift_name, shift_start, shift_end, shift_custom,
          registered_device_id, registered_device_name, device_registered_at,
          onboarding_status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?, ?, ?, NULL, NULL, NULL, ?)`,
        [
          employeeId,
          targetCompanyId,
          employeeCode,
          cleanName,
          cleanEmail,
          finalPhone,
          passwordHash,
          finalDept,
          finalDesig,
          cleanTier,
          role,
          shiftName,
          shiftStartTime,
          shiftEndTime,
          shiftCustom,
          initialOnboardingStatus,
        ]
      );

      // 8. Generate a 7-day secure token so the employee can set/change their own password
      let changePasswordUrl = '';
      let emailSent = false;
      let emailError: string | null = null;

      try {
        await pool.query(`
          CREATE TABLE IF NOT EXISTS password_reset_tokens (
            id VARCHAR(36) PRIMARY KEY,
            employee_id VARCHAR(36) NOT NULL,
            token_hash VARCHAR(64) NOT NULL UNIQUE,
            expires_at DATETIME NOT NULL,
            used TINYINT(1) NOT NULL DEFAULT 0,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            INDEX idx_token (token_hash),
            INDEX idx_employee (employee_id)
          ) ENGINE=InnoDB
        `);

        const setupToken = crypto.randomBytes(32).toString('hex');
        const tokenHash = crypto.createHash('sha256').update(setupToken).digest('hex');
        const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000); // 7 days

        await pool.query(
          'INSERT INTO password_reset_tokens (id, employee_id, token_hash, expires_at) VALUES (?, ?, ?, ?)',
          [`prt-${Date.now()}-${Math.floor(Math.random() * 1000)}`, employeeId, tokenHash, expiresAt]
        );

        const requestOrigin = req.get('origin');
        void requestOrigin;
        const frontendUrl = frontendBaseUrl(req);
        changePasswordUrl = `${frontendUrl}?action=reset-password&token=${setupToken}`;
        const loginUrl = frontendUrl;

        // 9. Send welcome onboarding email with credentials & password setup link
        try {
          await sendEmployeeOnboardingEmail({
            toEmail: cleanEmail,
            employeeName: cleanName,
            employeeCode,
            initialPassword: finalPassword,
            department: finalDept,
            designation: finalDesig,
            shiftTiming: `${shiftStartTime.substring(0, 5)} - ${shiftEndTime.substring(0, 5)}`,
            policyTier: cleanTier,
            loginUrl,
            changePasswordUrl,
          });
          emailSent = true;
          console.log(`✉️ [Onboarding] Welcome email with credentials & password link delivered to ${cleanEmail}`);
        } catch (mailErr: any) {
          emailError = mailErr?.message || 'Email delivery failed';
          console.warn(`⚠️ [Onboarding] Welcome email could not be sent to ${cleanEmail}:`, emailError);
        }
      } catch (tokenErr) {
        console.warn('⚠️ [Onboarding] Token setup error:', tokenErr);
      }

      res.status(201).json({
        success: true,
        message: emailSent
          ? `Employee "${cleanName}" onboarded successfully! Welcome email sent to ${cleanEmail}.`
          : `Employee "${cleanName}" onboarded successfully as ${finalDesig}!`,
        emailSent,
        emailError,
        changePasswordUrl: changePasswordUrl || undefined,
        employee: {
          id: employeeId,
          companyId: targetCompanyId,
          employeeCode,
          name: cleanName,
          email: cleanEmail,
          phone: finalPhone,
          department: finalDept,
          designation: finalDesig,
          policyTierCode: cleanTier,
          role,
          shiftName,
          // The shift that applies: custom timings, or the tier's
          ...(() => {
            const sh = resolveShift(
              { shift_start: shiftStartTime, shift_end: shiftEndTime, shift_custom: shiftCustom },
              onboardTierShifts[cleanTier]
            );
            return { shiftStart: sh.start, shiftEnd: sh.end, customShift: sh.custom };
          })(),
          registeredDeviceName: null,
          initialPassword: finalPassword,
        },
      });
      return;
    }

    // In-memory fallback
    const employeeId = `emp-${Date.now()}`;
    const employeeCode = `EMP-${Math.floor(1000 + Math.random() * 9000)}`;
    const setupToken = crypto.randomBytes(32).toString('hex');
    const requestOrigin = req.get('origin');
    void requestOrigin;
    const frontendUrl = frontendBaseUrl(req);
    const changePasswordUrl = `${frontendUrl}?action=reset-password&token=${setupToken}`;

    res.status(201).json({
      success: true,
      message: `Employee "${cleanName}" onboarded (offline simulation)!`,
      emailSent: false,
      changePasswordUrl,
      employee: {
        id: employeeId,
        companyId: companyId || 'comp-default',
        employeeCode,
        name: cleanName,
        email: cleanEmail,
        department: finalDept,
        designation: finalDesig,
        policyTierCode: cleanTier,
        initialPassword: finalPassword,
      },
    });
  } catch (err: any) {
    console.error('Onboard employee error:', err);
    res.status(500).json({ success: false, message: err?.sqlMessage || err?.message || 'Server error onboarding employee.' });
  }
});

/**
 * 6.7 Reset Employee Device Binding (Admin override when employee gets new phone)
 * POST /api/company/employees/reset-device/:employeeId
 */
companyRouter.post('/employees/reset-device/:employeeId', requireAdmin, requireEmployeeAccess, async (req: Request, res: Response): Promise<void> => {
  try {
    const { employeeId } = req.params;

    if (getDbStatus()) {
      await pool.query(
        `UPDATE employees 
         SET registered_device_id = NULL, 
             registered_device_name = NULL, 
             device_registered_at = NULL 
         WHERE id = ?`,
        [employeeId]
      );
      await pool.query('DELETE FROM employee_sessions WHERE employee_id = ?', [employeeId]);

      res.json({ success: true, message: 'All registered devices and active sessions cleared! The employee can now bind a new device on next login.' });
      return;
    }

    res.json({ success: true, message: 'Device reset simulation.' });
  } catch (err: any) {
    console.error('Reset employee device error:', err);
    res.status(500).json({ success: false, message: 'Server error resetting employee device.' });
  }
});

/**
 * 6.8 Delete & Offboard Employee (Admin & Directors only: Fired or Resigned)
 * DELETE /api/company/employees/:employeeId
 * POST /api/company/employees/delete/:employeeId
 */
const handleDeleteEmployee = async (req: Request, res: Response): Promise<void> => {
  try {
    const { employeeId } = req.params;
    const { reason, notes } = req.body || {};

    if (!employeeId) {
      res.status(400).json({ success: false, message: 'Employee ID is required.' });
      return;
    }

    if (getDbStatus()) {
      // 1. Fetch employee to verify existence & check protection
      const [empRows]: any = await pool.query(
        'SELECT id, name, email, employee_code, role, designation FROM employees WHERE id = ? LIMIT 1',
        [employeeId]
      );

      if (!empRows || empRows.length === 0) {
        res.status(404).json({ success: false, message: 'Employee not found or already deleted.' });
        return;
      }

      const emp = empRows[0];
      const cleanEmail = String(emp.email || '').trim().toLowerCase();

      if (req.authUser && req.authUser.ids.includes(emp.id)) {
        res.status(400).json({ success: false, message: 'You cannot delete your own account.' });
        return;
      }

      // 2. Protect primary company owner / admin from deletion
      const [compRows]: any = await pool.query(
        'SELECT id, company_name FROM companies WHERE LOWER(admin_email) = ? LIMIT 1',
        [cleanEmail]
      );
      const [ownerRows]: any = await pool.query('SELECT id FROM companies WHERE id = ? LIMIT 1', [emp.id]);
      if ((compRows && compRows.length > 0) || (ownerRows && ownerRows.length > 0)) {
        res.status(403).json({
          success: false,
          message: 'Protected Account: Cannot delete the Primary Company Founder / Owner account.',
        });
        return;
      }

      // 3. Clean up associated tables to preserve referential integrity
      await pool.query('DELETE FROM employee_sessions WHERE employee_id = ?', [employeeId]).catch(() => {});
      await pool.query('DELETE FROM password_reset_tokens WHERE employee_id = ?', [employeeId]).catch(() => {});
      await pool.query('DELETE FROM attendance_punches WHERE employee_id = ?', [employeeId]).catch(() => {});
      await pool.query('DELETE FROM attendance_records WHERE employee_id = ?', [employeeId]).catch(() => {});
      await pool.query('DELETE FROM employee_leaves WHERE employee_id = ?', [employeeId]).catch(() => {});

      // 4. Delete the employee
      await pool.query('DELETE FROM employees WHERE id = ?', [employeeId]);

      console.log(`[OFFBOARDING] Employee "${emp.name}" (${emp.employee_code}, ${cleanEmail}) deleted. Reason: ${reason || 'N/A'}. Notes: ${notes || 'N/A'}`);

      res.json({
        success: true,
        message: `Employee "${emp.name}" (${emp.employee_code}) has been deleted and offboarded successfully.`,
        deletedEmployee: {
          id: emp.id,
          name: emp.name,
          employeeCode: emp.employee_code,
          email: emp.email,
        },
      });
      return;
    }

    res.json({ success: true, message: 'Employee deleted (simulated).' });
  } catch (err: any) {
    console.error('Delete employee error:', err);
    res.status(500).json({ success: false, message: 'Server error deleting employee: ' + (err.message || 'Unknown error') });
  }
};

companyRouter.delete('/employees/:employeeId', requireAdmin, requireEmployeeAccess, handleDeleteEmployee);
companyRouter.post('/employees/delete/:employeeId', requireAdmin, requireEmployeeAccess, handleDeleteEmployee);

/**
 * 7.1 Company Owner / Admin Dashboard Overview
 * GET /api/company/dashboard/overview/:companyId
 */
companyRouter.get('/dashboard/overview/:companyId', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  try {
    // Always the signed-in admin's own company (the ':companyId' param is ignored)
    const resolvedCompanyId = authCompanyId(req);
    const companyId = resolvedCompanyId;

    if (getDbStatus()) {
      // 1. Fetch all active employees for this company
      const [employees]: any = await pool.query(
        `SELECT e.id, e.employee_code, e.name, e.email, e.phone, e.department, e.designation, e.role,
                e.policy_tier_code, e.shift_name, e.shift_start, e.shift_end, e.shift_custom,
                e.registered_device_name, e.registered_device_id
         FROM employees e
         WHERE e.company_id = ? AND IFNULL(e.status, 'ACTIVE') = 'ACTIVE'
         ORDER BY e.name ASC`,
        [resolvedCompanyId]
      );
      const companyDeviceMap = await fetchCompanyDeviceMap(resolvedCompanyId);

      // 2. Fetch company settings for baseline default quotas
      const [settingRows]: any = await pool.query(
        `SELECT * FROM company_settings 
         WHERE company_id = ? OR company_id = 'default'
         ORDER BY (company_id = ?) DESC 
         LIMIT 1`,
        [resolvedCompanyId, resolvedCompanyId]
      );
      const companySetting = settingRows && settingRows.length > 0 ? settingRows[0] : null;

      // 3. Fetch all policy tiers for this company, prioritizing company-specific over default
      const [tiers]: any = await pool.query(
        `SELECT * FROM company_policy_tiers 
         WHERE company_id = ? OR company_id = 'default'
         ORDER BY (company_id = ?) DESC, created_at ASC`,
        [resolvedCompanyId, resolvedCompanyId]
      );
      const tierMap: Record<string, any> = {};
      tiers.forEach((t: any) => {
        // Prevent 'default' tiers from overwriting company-specific customizations
        if (!tierMap[t.tier_code] || t.company_id === resolvedCompanyId) {
          tierMap[t.tier_code] = t;
        }
      });

      // 3. Fetch attendance records for target date (defaults to today in IST)
      const { dateStr, timeStr24, year, month } = getISTDate();
      const reqDate = typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
        ? req.query.date
        : null;
      const targetDate = reqDate || dateStr;
      const isViewingToday = targetDate === dateStr;

      // Fetch distinct available dates across attendance records, punches, and leaves
      let availableDates: string[] = [dateStr];
      try {
        const [dateRows]: any = await pool.query(
          `SELECT DISTINCT d_str FROM (
             SELECT DATE_FORMAT(work_date, '%Y-%m-%d') as d_str FROM attendance_records WHERE work_date IS NOT NULL
             UNION
             SELECT DATE_FORMAT(punch_timestamp, '%Y-%m-%d') as d_str FROM attendance_punches WHERE punch_timestamp IS NOT NULL
             UNION
             SELECT DATE_FORMAT(start_date, '%Y-%m-%d') as d_str FROM employee_leaves WHERE (company_id = ? OR ? = 'default')
           ) dates_all
           WHERE d_str IS NOT NULL
           ORDER BY d_str DESC
           LIMIT 90`,
          [resolvedCompanyId, resolvedCompanyId]
        );
        if (dateRows && dateRows.length > 0) {
          const fetchedDates = dateRows.map((r: any) => r.d_str).filter(Boolean);
          availableDates = Array.from(new Set([dateStr, targetDate, ...fetchedDates])).sort().reverse();
        }
      } catch (err) {
        console.warn('Could not fetch distinct available dates:', err);
      }

      const [todayRecords]: any = await pool.query(
        `SELECT ar.employee_id, ar.status, ar.status_override,
                DATE_FORMAT(ar.first_check_in, '%h:%i %p') as check_in_formatted,
                ar.first_check_in,
                DATE_FORMAT(ar.last_check_out, '%h:%i %p') as check_out_formatted,
                ar.last_check_out,
                ar.total_work_minutes,
                ar.total_break_minutes,
                ar.in_office_minutes,
                ar.out_of_office_minutes,
                ar.current_work_mode,
                ar.last_mode_switch_time,
                ar.approval_status,
                ar.approval_type
         FROM attendance_records ar
         WHERE ar.work_date = ?`,
        [targetDate]
      );
      const todayRecordMap: Record<string, any> = {};
      todayRecords.forEach((r: any) => {
        todayRecordMap[r.employee_id] = r;
      });

      // 4. Fetch punches for target date in IST.
      // The MySQL session time_zone is already '+05:30' (see config/db.ts), so punch_timestamp
      // is returned in IST. Do NOT wrap it in CONVERT_TZ — that shifts every punch by +5:30
      // (e.g. a 10:30 AM punch showed as 4:00 PM, and a 7:49 PM punch-out leaked into the next day as 1:19 AM).
      const [todayPunches]: any = await pool.query(
        `SELECT ap.employee_id, ap.punch_type, ap.work_mode, ap.device_name, ap.distance_from_office_meters,
                ap.is_remote_exception, ap.exception_reason,
                DATE_FORMAT(ap.punch_timestamp, '%h:%i %p') as punch_time,
                ap.punch_timestamp
         FROM attendance_punches ap
         WHERE DATE(ap.punch_timestamp) = ?
         ORDER BY ap.punch_timestamp DESC, ap.id DESC`,
        [targetDate]
      );
      const latestPunchMap: Record<string, any> = {};
      const firstPunchInMap: Record<string, any> = {};
      const earliestPunchMap: Record<string, any> = {};
      const empPunchesMap: Record<string, any[]> = {};
      todayPunches.forEach((p: any) => {
        if (!latestPunchMap[p.employee_id]) {
          latestPunchMap[p.employee_id] = p;
        }
        earliestPunchMap[p.employee_id] = p; // Since ordered DESC, ending value is the earliest punch of any type
        if (p.punch_type === 'IN' || p.punch_type === 'SHOOT_START') {
          firstPunchInMap[p.employee_id] = p; // Since ordered DESC, ending value is the earliest IN punch
        }
        if (!empPunchesMap[p.employee_id]) {
          empPunchesMap[p.employee_id] = [];
        }
        empPunchesMap[p.employee_id].push(p);
      });

      // 5. Fetch monthly attendance metrics for each employee
      const [monthlyAttendance]: any = await pool.query(
        `SELECT employee_id,
                COUNT(DISTINCT CASE WHEN status <> 'ABSENT' THEN work_date END) as days_present,
                SUM(CASE WHEN status = 'HALF_DAY' OR (status_override IS NULL AND status <> 'ABSENT' AND total_work_minutes > 0 AND total_work_minutes < 300) THEN 1 ELSE 0 END) as half_days,
                ROUND(IFNULL(SUM(total_work_minutes), 0) / 60, 1) as total_hours
         FROM attendance_records
         WHERE MONTH(work_date) = ? AND YEAR(work_date) = ?
         GROUP BY employee_id`,
        [month, year]
      );
      const monthlyAttMap: Record<string, any> = {};
      monthlyAttendance.forEach((m: any) => {
        monthlyAttMap[m.employee_id] = m;
      });

      // 6. Fetch approved & pending leaves for this month and year
      const [leaves]: any = await pool.query(
        `SELECT employee_id, leave_type, is_half_day, half_day_session, days_count, status,
                DATE_FORMAT(start_date, '%Y-%m-%d') as start_date, 
                DATE_FORMAT(end_date, '%Y-%m-%d') as end_date
         FROM employee_leaves
         WHERE (company_id = ? OR ? = 'default')
           AND status IN ('APPROVED', 'PENDING')
           AND YEAR(start_date) = ?`,
        [companyId, companyId, year]
      );
      const leaveStatsMap: Record<string, { casual: number; sick: number; paid: number; unpaid: number; halfDay: number }> = {};
      leaves.forEach((l: any) => {
        if (!leaveStatsMap[l.employee_id]) {
          leaveStatsMap[l.employee_id] = { casual: 0, sick: 0, paid: 0, unpaid: 0, halfDay: 0 };
        }
        const count = Number(l.days_count) || (l.is_half_day ? 0.5 : 1);
        if (l.is_half_day || l.leave_type === 'HALF_DAY') {
          leaveStatsMap[l.employee_id].halfDay += count;
        } else if (l.leave_type === 'CASUAL') {
          leaveStatsMap[l.employee_id].casual += count;
        } else if (l.leave_type === 'SICK') {
          leaveStatsMap[l.employee_id].sick += count;
        } else if (l.leave_type === 'PAID') {
          leaveStatsMap[l.employee_id].paid += count;
        } else if (l.leave_type === 'UNPAID') {
          leaveStatsMap[l.employee_id].unpaid += count;
        }
      });

      // 7. Assemble Employee Roster
      let presentTodayCount = 0;
      let onShootTodayCount = 0;
      let lateTodayCount = 0;
      let halfDaysTodayCount = 0;
      let onLeaveTodayCount = 0;
      let wfhTodayCount = 0;
      let onBreakTodayCount = 0;

      // PL quota as the roster shows it (tier, else company settings, else 12), and the year's PL use
      // including unmarked absences, which count as leave and use up each month's PL first
      const plQuotaOf = (emp: any): number => {
        const t = tierMap[emp.policy_tier_code || 'FULL_TIME'];
        if (t?.paid_leave_quota != null && !isNaN(Number(t.paid_leave_quota))) return Number(t.paid_leave_quota);
        if (companySetting?.paid_leave_quota != null && !isNaN(Number(companySetting.paid_leave_quota))) return Number(companySetting.paid_leave_quota);
        return 12;
      };
      const leaveUsageMap = await computeLeaveUsage(
        employees.map((e: any) => e.id),
        { year, paidQuotas: new Map(employees.map((e: any) => [e.id, plQuotaOf(e)])) }
      ).catch((e: any) => {
        console.warn('Leave usage error:', e?.message);
        return new Map();
      });

      const roster = employees.map((emp: any) => {
        const tierCode = emp.policy_tier_code || 'FULL_TIME';
        const tier = tierMap[tierCode] || DEFAULT_TIERS.find((t) => t.tierCode === tierCode) || DEFAULT_TIERS[0];
        const isDirector = Boolean(
          tierCode === 'DIRECTOR' ||
          emp.role === 'ADMIN' ||
          emp.role === 'DIRECTOR' ||
          tier.shift_type === 'FLEXIBLE' ||
          tier.shiftType === 'FLEXIBLE'
        );
        const todayRec = todayRecordMap[emp.id];
        const latestPunch = latestPunchMap[emp.id];
        const monthly = monthlyAttMap[emp.id] || { days_present: 0, half_days: 0, total_hours: 0 };
        const empLeaves = leaveStatsMap[emp.id] || { casual: 0, sick: 0, paid: 0, unpaid: 0, halfDay: 0 };

        const { start: shiftStart, end: shiftEnd } = resolveShift(emp, tierMap[tierCode], companySetting);

        // Determine today's status
        let todayStatus = 'NOT_IN';
        let isLate = false;
        let isHalfDay = false;
        // A day status set by hand by a director wins over punches, leave, breaks and shoots
        const setByHand: string | null = todayRec?.status_override || null;
        // WFH only when the employee actually chose Work From Home. is_remote_exception is also set for
        // GPS failures, outside-geofence punches and unregistered devices, so it must not be read as WFH.
        const isWfh = setByHand ? setByHand === 'WFH' : Boolean(
          todayRec?.status === 'WFH' ||
          todayRec?.approval_type === 'WFH' ||
          (empPunchesMap[emp.id] || []).some(
            (p: any) => p.work_mode !== 'SHOOT' && /^work from home/i.test(String(p.exception_reason || ''))
          )
        );

        // Check if employee is on leave on targetDate
        const isOnLeave = leaves.some(
          (l: any) => l.employee_id === emp.id && !l.is_half_day && l.leave_type !== 'HALF_DAY' && targetDate >= l.start_date && targetDate <= l.end_date && l.status === 'APPROVED'
        );

        // Check if employee has half-day leave for targetDate
        const hasHalfDayLeave = leaves.some(
          (l: any) => l.employee_id === emp.id && (l.is_half_day || l.leave_type === 'HALF_DAY') && targetDate >= l.start_date && targetDate <= l.end_date
        );

        // Determine clean formatted FIRST check-in of the day in IST
        // Prioritize first_check_in from attendance_records or the first IN punch of the day.
        // NEVER use a break resume punch (latest punch) as the check-in time!
        let checkInDisplay: string | null = todayRec?.check_in_formatted
          ? formatTo12Hour(todayRec.check_in_formatted)
          : firstPunchInMap[emp.id]?.punch_time
          ? formatTo12Hour(firstPunchInMap[emp.id].punch_time)
          : todayRec?.first_check_in
          ? formatTo12Hour(todayRec.first_check_in)
          : earliestPunchMap[emp.id]?.punch_time
          ? formatTo12Hour(earliestPunchMap[emp.id].punch_time)
          : null;

        // Only correct obviously wrong 5 AM timestamps from auto-repair punches (device_id/device_name contains 'auto')
        // Real punches at 5 AM should be left as-is. This covers legacy data from db.ts auto-backfill.
        const empFirstPunch = firstPunchInMap[emp.id] || earliestPunchMap[emp.id];
        const isAutoRepairPunch = empFirstPunch?.device_name && String(empFirstPunch.device_name).toLowerCase().includes('auto');
        if ((checkInDisplay === '5:00 AM' || checkInDisplay === '05:00 AM') && isAutoRepairPunch) {
          checkInDisplay = '10:30 AM';
        }
        let checkOutDisplay: string | null = todayRec?.check_out_formatted 
          ? formatTo12Hour(todayRec.check_out_formatted) 
          : latestPunchMap[emp.id]?.punch_type === 'OUT'
          ? formatTo12Hour(latestPunchMap[emp.id].punch_time)
          : null;

        // In-Office vs Out-of-Office (Shoot) Hours Calculation
        let inOfficeMins = Number(todayRec?.in_office_minutes) || 0;
        let outOfOfficeMins = Number(todayRec?.out_of_office_minutes) || 0;
        let currentWorkMode = todayRec?.current_work_mode || (latestPunch?.work_mode === 'SHOOT' || latestPunch?.punch_type === 'SHOOT_START' ? 'SHOOT' : 'OFFICE');
        // Break minutes taken on the viewed day, including a break still running (from punches below)
        let breakMinsTaken = Number(todayRec?.total_break_minutes) || 0;

        // Reconstruct exact segment breakdown from punches if punches are present
        const empPunches = empPunchesMap[emp.id];
        if (empPunches && empPunches.length > 0) {
          const sorted = [...empPunches].sort((a, b) => new Date(a.punch_timestamp).getTime() - new Date(b.punch_timestamp).getTime());
          let calculatedInOffice = 0;
          let calculatedOutOfOffice = 0;
          let calculatedBreak = 0;
          let mode = 'OFFICE';
          let segStartMins: number | null = null;

          for (const p of sorted) {
            const d = new Date(p.punch_timestamp);
            const istH = (d.getUTCHours() + 5 + Math.floor((d.getUTCMinutes() + 30) / 60)) % 24;
            const istM = (d.getUTCMinutes() + 30) % 60;
            let pMins = istH * 60 + istM;

            if (p.punch_type === 'IN' && (pMins < 8 * 60 || p.punch_time === '05:00 AM' || p.punch_time === '5:00 AM')) {
              pMins = 10 * 60 + 30; // 10:30 AM
            }

            if (segStartMins !== null && mode !== 'OUT') {
              let diff = pMins - segStartMins;
              if (diff < 0) diff += 24 * 60;
              if (mode === 'SHOOT') {
                calculatedOutOfOffice += diff;
              } else if (mode === 'OFFICE' || mode === 'BREAK') {
                // Break time counts toward total working hours
                calculatedInOffice += diff;
                if (mode === 'BREAK') calculatedBreak += diff;
              }
            }

            if (p.punch_type === 'IN') {
              mode = p.work_mode === 'SHOOT' ? 'SHOOT' : 'OFFICE';
              segStartMins = pMins;
            } else if (p.punch_type === 'SHOOT_START') {
              mode = 'SHOOT';
              segStartMins = pMins;
            } else if (p.punch_type === 'SHOOT_END') {
              mode = 'OFFICE';
              segStartMins = pMins;
            } else if (p.punch_type === 'BREAK_START') {
              mode = 'BREAK';
              segStartMins = pMins;
            } else if (p.punch_type === 'BREAK_END') {
              mode = p.work_mode === 'SHOOT' ? 'SHOOT' : 'OFFICE';
              segStartMins = pMins;
            } else if (p.punch_type === 'OUT') {
              mode = 'OUT';
              segStartMins = null;
            }
          }

          if (isViewingToday && mode !== 'OUT' && segStartMins !== null && latestPunch?.punch_type !== 'OUT') {
            const [nowH, nowM] = String(timeStr24).split(':').map(Number);
            let liveDiff = (nowH * 60 + nowM) - segStartMins;
            if (liveDiff < 0) liveDiff += 24 * 60;
            if (mode === 'SHOOT') {
              calculatedOutOfOffice += liveDiff;
            } else {
              calculatedInOffice += liveDiff;
              if (mode === 'BREAK') calculatedBreak += liveDiff;
            }
          }
          breakMinsTaken = Math.max(breakMinsTaken, calculatedBreak);

          // Live mode comes from the punches (the cached record column can lag behind approvals/edits)
          if (latestPunch?.punch_type !== 'OUT') {
            let liveMode = 'OFFICE';
            for (const p of sorted) {
              if (p.punch_type === 'IN') liveMode = p.work_mode === 'SHOOT' ? 'SHOOT' : 'OFFICE';
              else if (p.punch_type === 'SHOOT_START') liveMode = 'SHOOT';
              else if (p.punch_type === 'SHOOT_END') liveMode = 'OFFICE';
            }
            currentWorkMode = liveMode;
          }

          // Reconstructed punch segments already include break time in calculatedInOffice
          inOfficeMins = Math.max(inOfficeMins, calculatedInOffice);
          outOfOfficeMins = Math.max(outOfOfficeMins, calculatedOutOfOffice);
        } else if (isViewingToday && (todayRec?.first_check_in || checkInDisplay) && !todayRec?.last_check_out && latestPunch?.punch_type !== 'OUT') {
          const refTime = todayRec?.last_mode_switch_time || todayRec?.first_check_in;
          if (refTime) {
            const [rH, rM] = String(refTime).split(':').map(Number);
            const [nH, nM] = String(timeStr24).split(':').map(Number);
            let liveSeg = (nH * 60 + nM) - (rH * 60 + rM);
            if (liveSeg < 0) liveSeg += 24 * 60;
            if (currentWorkMode === 'SHOOT') {
              outOfOfficeMins += liveSeg;
            } else {
              inOfficeMins += liveSeg;
            }
          }
          inOfficeMins += Number(todayRec?.total_break_minutes) || 0;
        }

        const totalActiveMinutes = inOfficeMins + outOfOfficeMins;
        const totalHoursWorked = totalActiveMinutes > 0
          ? `${(totalActiveMinutes / 60).toFixed(1)}h`
          : (todayRec?.first_check_in || checkInDisplay)
          ? 'Active'
          : '0h';

        const formatMinutesToHours = (m: number) => {
          const h = Math.floor(m / 60);
          const mins = m % 60;
          return h > 0 ? `${h}h ${mins}m` : `${mins}m`;
        };

        const inOfficeHoursFormatted = formatMinutesToHours(inOfficeMins);
        const outOfOfficeHoursFormatted = formatMinutesToHours(outOfOfficeMins);

        if (setByHand) {
          todayStatus = setByHand as typeof todayStatus;
          isHalfDay = setByHand === 'HALF_DAY';
          if (setByHand === 'ON_LEAVE') onLeaveTodayCount++;
          else if (setByHand !== 'ABSENT') presentTodayCount++;
          if (isHalfDay) halfDaysTodayCount++;
          if (isWfh) wfhTodayCount++;
        } else if (isOnLeave) {
          todayStatus = 'ON_LEAVE';
          onLeaveTodayCount++;
        } else if (todayRec?.first_check_in || checkInDisplay || latestPunchMap[emp.id]) {
          presentTodayCount++;
          if (isWfh) wfhTodayCount++;

          const rawGrace = tier.grace_period_minutes ?? tier.gracePeriodMinutes;
          const grace = rawGrace != null && !isNaN(Number(rawGrace)) ? Number(rawGrace) : 15;
          const [shH, shM] = shiftStart.split(':').map(Number);
          const shiftStartMin = shH * 60 + shM;
          
          let checkInMin = 0;
          if (checkInDisplay) {
            const match = checkInDisplay.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)?$/i);
            if (match) {
              let h = parseInt(match[1], 10);
              const m = parseInt(match[2], 10);
              const ap = match[3]?.toUpperCase();
              if (ap === 'PM' && h < 12) h += 12;
              if (ap === 'AM' && h === 12) h = 0;
              checkInMin = h * 60 + m;
            }
          } else if (todayRec?.first_check_in) {
            const [cinH, cinM] = String(todayRec.first_check_in).split(':').map(Number);
            checkInMin = cinH * 60 + cinM;
          }

          // Afternoon / 2nd-Half Arrival threshold: 1:00 PM (13:00 / 780 mins)
          const afternoonHalfDayCutoff = 13 * 60; // 1:00 PM
          const minFullMin = (Number(tier.min_full_day_hours) || 8) * 60;
          // Full-day hours include allowed break time; use reconstructed active total (already break-inclusive)
          // without double-adding break on top of already-credited DB records.
          const effectiveTodayWork = Math.max(Number(todayRec?.total_work_minutes) || 0, totalActiveMinutes);

          // Determine Half Day vs Late:
          // A. If employee has an active half-day leave for today -> HALF_DAY
          // B. Regular employees: If checked in during afternoon session (>= 1:00 PM) -> HALF_DAY
          //    EXCEPTION: If the check-in has approval_status = PENDING (out-of-geofence exception),
          //    it means the employee submitted from outside office at whatever time — not necessarily a late afternoon arrival.
          //    In that case, treat as PRESENT (pending approval) rather than HALF_DAY.
          // C. Regular employees: If completed work and total_work_minutes < min_full_day_hours -> HALF_DAY
          // D. Directors, Founders & Admins: Completely exempt from late arrival! They only need to complete the
          //    required working hours, which is already applied in the stored status at punch-out.
          const isFinishedShift = Boolean(todayRec?.last_check_out && !isViewingToday);
          const isPendingApproval = todayRec?.approval_status === 'PENDING';
          if (
            hasHalfDayLeave ||
            (todayRec?.status === 'HALF_DAY' && !isPendingApproval) ||
            (!isDirector && !isPendingApproval && checkInMin >= afternoonHalfDayCutoff && checkInMin > 0) ||
            (!isDirector && isFinishedShift && effectiveTodayWork > 0 && effectiveTodayWork < minFullMin)
          ) {
            isHalfDay = true;
            isLate = false; // Half Day is NOT late arrival
            halfDaysTodayCount++;
          } else if (!isDirector && checkInMin > 0 && checkInMin > shiftStartMin + grace) {
            // Full-day morning arrival: late arrival applies ONLY to non-director staff
            isLate = true;
            lateTodayCount++;
          }

          if (latestPunch?.punch_type === 'BREAK_START') {
            todayStatus = 'ON_BREAK';
            onBreakTodayCount++;
          } else if (currentWorkMode === 'SHOOT' && (todayRec?.first_check_in || checkInDisplay) && !todayRec?.last_check_out && latestPunch?.punch_type !== 'OUT') {
            todayStatus = 'ON_SHOOT';
            onShootTodayCount++;
          } else if (isHalfDay) {
            todayStatus = 'HALF_DAY';
          } else if (isWfh) {
            todayStatus = 'WFH';
          } else if (isLate && !isDirector) {
            todayStatus = 'LATE';
          } else {
            todayStatus = 'PRESENT';
          }

          // Once the day is finished, the stored day status (same rules as the employee's Recent Logs
          // and the payroll report) wins, so the snapshot never says "Half Day" for a day logged as Absent
          const storedStatus = String(todayRec?.status || '').toUpperCase();
          const dayFinished = Boolean(todayRec?.last_check_out) || latestPunch?.punch_type === 'OUT';
          const rejectedDay = todayRec?.approval_status === 'REJECTED' && todayRec?.approval_type !== 'SHOOT';
          if (dayFinished && (storedStatus === 'ABSENT' || (!isDirector && rejectedDay))) {
            presentTodayCount = Math.max(0, presentTodayCount - 1);
            if (isWfh) wfhTodayCount = Math.max(0, wfhTodayCount - 1);
            if (isHalfDay) halfDaysTodayCount = Math.max(0, halfDaysTodayCount - 1);
            if (isLate) lateTodayCount = Math.max(0, lateTodayCount - 1);
            isHalfDay = false;
            isLate = false;
            todayStatus = 'ABSENT';
          } else if (dayFinished && storedStatus === 'HALF_DAY' && !isHalfDay) {
            if (isLate) lateTodayCount = Math.max(0, lateTodayCount - 1);
            isLate = false;
            isHalfDay = true;
            halfDaysTodayCount++;
            todayStatus = 'HALF_DAY';
          }
        }

        // Quotas: Give priority to employee tier, fallback to company settings, then defaults
        const defCl = companySetting?.casual_leave_quota != null && !isNaN(Number(companySetting.casual_leave_quota))
          ? Number(companySetting.casual_leave_quota)
          : 8;
        const defSl = companySetting?.sick_leave_quota != null && !isNaN(Number(companySetting.sick_leave_quota))
          ? Number(companySetting.sick_leave_quota)
          : 6;
        const defPl = companySetting?.paid_leave_quota != null && !isNaN(Number(companySetting.paid_leave_quota))
          ? Number(companySetting.paid_leave_quota)
          : 12;

        const clQuota = tier?.casual_leave_quota != null && !isNaN(Number(tier.casual_leave_quota))
          ? Number(tier.casual_leave_quota)
          : defCl;
        const slQuota = tier?.sick_leave_quota != null && !isNaN(Number(tier.sick_leave_quota))
          ? Number(tier.sick_leave_quota)
          : defSl;
        const plQuota = tier?.paid_leave_quota != null && !isNaN(Number(tier.paid_leave_quota))
          ? Number(tier.paid_leave_quota)
          : defPl;

        const usage = leaveUsageMap.get(emp.id);
        // PL used = approved paid leave + absent days paid from PL
        const paidUsed = usage ? usage.taken.paid + usage.absentCoveredByPaid : empLeaves.paid;
        // PL is a monthly limit: what is left this month
        const paidLeft = usage?.paidBalance ?? 0;
        const totalQuota = clQuota + slQuota + plQuota;
        const totalLeavesTaken = empLeaves.casual + empLeaves.sick + paidUsed;
        const remainingLeaves = Math.max(0, clQuota - empLeaves.casual) + Math.max(0, slQuota - empLeaves.sick) + paidLeft;

        const devSummary = summarizeEmployeeDevices(emp, companyDeviceMap.get(emp.id));

        return {
          id: emp.id,
          employeeCode: emp.employee_code,
          name: emp.name,
          email: emp.email,
          phone: emp.phone,
          department: emp.department || 'Operations',
          designation: emp.designation || 'Staff',
          policyTierCode: tierCode,
          tierName: tier.tier_name || tierCode,
          shiftStart,
          shiftEnd,
          registeredDeviceName: devSummary.registeredDeviceName,
          registeredDeviceId: devSummary.registeredDeviceId,
          registeredDeviceCount: devSummary.registeredDeviceCount,
          registeredDevices: devSummary.registeredDevices,
          todayAttendance: {
            status: todayStatus,
            checkIn: checkInDisplay,
            checkOut: checkOutDisplay,
            totalWorkMinutes: totalActiveMinutes || todayRec?.total_work_minutes || 0,
            totalBreakMinutes: breakMinsTaken,
            // Minutes of break beyond the allowance (directors have no limit)
            breakOverMinutes: isDirector
              ? 0
              : Math.max(0, breakMinsTaken - (Number(tier.max_break_minutes_total) || Number(companySetting?.max_break_minutes_total) || 60)),
            inOfficeMinutes: inOfficeMins,
            outOfOfficeMinutes: outOfOfficeMins,
            inOfficeHours: inOfficeHoursFormatted,
            outOfOfficeHours: outOfOfficeHoursFormatted,
            currentWorkMode,
            hoursWorked: totalHoursWorked,
            isLate,
            isHalfDay,
            isWfh,
            deviceUsed: latestPunch?.device_name || emp.registered_device_name || null,
            distanceMeters: latestPunch?.distance_from_office_meters ? Math.round(Number(latestPunch.distance_from_office_meters)) : null,
            breakPolicy: {
              breakType: tier.break_type || companySetting?.break_type || 'FLEXIBLE',
              maxBreaksPerDay: Number(tier.max_breaks_per_day) || Number(companySetting?.max_breaks_per_day) || 2,
              maxBreakMinutesTotal: Number(tier.max_break_minutes_total) || Number(companySetting?.max_break_minutes_total) || 60,
              lunchBreakStart: tier.lunch_break_start ? String(tier.lunch_break_start).substring(0, 5) : companySetting?.lunch_break_start ? String(companySetting.lunch_break_start).substring(0, 5) : '13:30',
              lunchBreakEnd: tier.lunch_break_end ? String(tier.lunch_break_end).substring(0, 5) : companySetting?.lunch_break_end ? String(companySetting.lunch_break_end).substring(0, 5) : '14:15',
              teaBreakStart: tier.tea_break_start ? String(tier.tea_break_start).substring(0, 5) : companySetting?.tea_break_start ? String(companySetting.tea_break_start).substring(0, 5) : '16:30',
              teaBreakEnd: tier.tea_break_end ? String(tier.tea_break_end).substring(0, 5) : companySetting?.tea_break_end ? String(companySetting.tea_break_end).substring(0, 5) : '16:45',
              breakWindows: activeBreakWindows(
                Number(tier.max_breaks_per_day) || Number(companySetting?.max_breaks_per_day) || 2,
                tier.lunch_break_start ? String(tier.lunch_break_start).substring(0, 5) : companySetting?.lunch_break_start ? String(companySetting.lunch_break_start).substring(0, 5) : '13:30',
                tier.lunch_break_end ? String(tier.lunch_break_end).substring(0, 5) : companySetting?.lunch_break_end ? String(companySetting.lunch_break_end).substring(0, 5) : '14:15',
                tier.tea_break_start ? String(tier.tea_break_start).substring(0, 5) : companySetting?.tea_break_start ? String(companySetting.tea_break_start).substring(0, 5) : '16:30',
                tier.tea_break_end ? String(tier.tea_break_end).substring(0, 5) : companySetting?.tea_break_end ? String(companySetting.tea_break_end).substring(0, 5) : '16:45',
                parseExtraBreakWindows(tier.extra_break_windows)
              ),
            },
          },
          monthlyMetrics: {
            daysPresent: Number(monthly.days_present) || (todayRec?.first_check_in && todayStatus !== 'ABSENT' ? 1 : 0),
            halfDaysCount: (Number(monthly.half_days) || 0) + (empLeaves.halfDay || 0),
            totalHours: Number(monthly.total_hours) || 0,
            wfhDaysUsed: isWfh ? 1 : 0,
            maxWfhAllowed: tier.max_wfh_days_monthly != null && !isNaN(Number(tier.max_wfh_days_monthly)) ? Number(tier.max_wfh_days_monthly) : 4,
            leavesTaken: {
              casual: empLeaves.casual,
              sick: empLeaves.sick,
              paid: paidUsed,
              unpaid: empLeaves.unpaid + (usage?.absentUnpaid ?? 0) + (usage?.halfDaysUnpaid ?? 0) * 0.5,
              halfDay: empLeaves.halfDay,
              total: totalLeavesTaken,
              absentDays: usage?.absentDays ?? 0,
              absentCoveredByPaid: usage?.absentCoveredByPaid ?? 0,
              absentUnpaid: usage?.absentUnpaid ?? 0,
            },
            leaveQuotas: {
              casual: clQuota,
              sick: slQuota,
              paid: plQuota,
              paidMonthly: usage?.paidMonthAllowance ?? 0,
              halfDaysMonthly: usage?.halfDayAllowance ?? 0,
              total: totalQuota,
            },
            leaveBalance: {
              casual: Math.max(0, clQuota - empLeaves.casual),
              sick: Math.max(0, slQuota - empLeaves.sick),
              paid: paidLeft,
              halfDays: usage?.halfDayBalance ?? 0,
              total: remainingLeaves,
            },
          },
        };
      });

      const totalEmployees = employees.length;
      const absentTodayCount = Math.max(0, totalEmployees - presentTodayCount - onLeaveTodayCount);

      res.json({
        success: true,
        selectedDate: targetDate,
        dayOff: await classifyCompanyDay(resolvedCompanyId, targetDate),
        isToday: isViewingToday,
        availableDates,
        kpi: {
          totalEmployees,
          presentToday: presentTodayCount,
          onShootToday: onShootTodayCount,
          onBreakToday: onBreakTodayCount,
          lateToday: lateTodayCount,
          halfDaysToday: halfDaysTodayCount,
          onLeaveToday: onLeaveTodayCount,
          wfhToday: wfhTodayCount,
          absentToday: absentTodayCount,
          onTimeRate: presentTodayCount > 0 ? `${Math.round(((presentTodayCount - lateTodayCount) / presentTodayCount) * 100)}%` : '100%',
        },
        roster,
      });
      return;
    }

    const { dateStr: fallbackToday } = getISTDate();
    const reqDate = typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date) ? req.query.date : null;
    const targetDate = reqDate || fallbackToday;
    const isViewingToday = targetDate === fallbackToday;
    const fallbackDates: string[] = [];
    for (let i = 0; i < 7; i++) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      fallbackDates.push(d.toISOString().slice(0, 10));
    }
    if (!fallbackDates.includes(targetDate)) {
      fallbackDates.unshift(targetDate);
    }
    res.json({
      success: true,
      selectedDate: targetDate,
      isToday: isViewingToday,
      availableDates: fallbackDates,
      kpi: {
        totalEmployees: 0,
        presentToday: 0,
        onShootToday: 0,
        onBreakToday: 0,
        lateToday: 0,
        halfDaysToday: 0,
        onLeaveToday: 0,
        wfhToday: 0,
        absentToday: 0,
        onTimeRate: '100%',
      },
      roster: [],
    });
  } catch (err: any) {
    console.error('Company dashboard overview error:', err);
    res.status(500).json({ success: false, message: 'Server error loading admin dashboard.' });
  }
});

/**
 * 7.2 Get Leaves Recorded for Company
 * GET /api/company/leaves/:companyId
 */
companyRouter.get('/leaves/:companyId', async (req: Request, res: Response): Promise<void> => {
  try {
    // Admins see their company's leaves; employees see only their own
    const companyId = authCompanyId(req);
    const isAdmin = req.authUser!.role === 'ADMIN';
    const ownIds = req.authUser!.ids;

    if (getDbStatus()) {
      const [rows]: any = await pool.query(
        `SELECT l.id, l.company_id, l.employee_id, l.leave_type, 
                DATE_FORMAT(l.start_date, '%Y-%m-%d') as start_date,
                DATE_FORMAT(l.end_date, '%Y-%m-%d') as end_date,
                l.days_count, l.is_half_day, l.half_day_session, l.reason, l.status, l.approval_token,
                DATE_FORMAT(l.created_at, '%b %d, %Y') as created_formatted,
                e.name as employee_name, e.employee_code, e.department, e.designation
         FROM employee_leaves l
         JOIN employees e ON l.employee_id = e.id
         WHERE e.company_id = ? AND (? = 1 OR l.employee_id IN (?))
         ORDER BY l.start_date DESC
         LIMIT 200`,
        [companyId, isAdmin ? 1 : 0, ownIds]
      );

      // The approval token works as an anonymous approve link (from the director email):
      // only directors may see it, and never on their own requests
      const leaves = (rows || []).map((l: any) =>
        isAdmin && !ownIds.includes(l.employee_id) ? l : { ...l, approval_token: null }
      );
      res.json({ success: true, leaves });
      return;
    }

    res.json({ success: true, leaves: [] });
  } catch (err: any) {
    console.error('Get company leaves error:', err);
    res.status(500).json({ success: false, message: 'Server error fetching leaves.' });
  }
});

/** Every YYYY-MM-DD date from start to end inclusive (capped at 60 days). */
function eachDate(startDate: string, endDate: string): string[] {
  const out: string[] = [];
  const [sy, sm, sd] = startDate.split('-').map(Number);
  const [ey, em, ed] = endDate.split('-').map(Number);
  const cur = new Date(Date.UTC(sy, sm - 1, sd));
  const end = new Date(Date.UTC(ey, em - 1, ed));
  while (cur <= end && out.length < 60) {
    out.push(cur.toISOString().slice(0, 10));
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return out;
}

/** Marks attendance for every day of an approved leave (Sundays are skipped). */
export async function applyApprovedLeaveToAttendance(
  employeeId: string,
  startDate: string,
  endDate: string,
  isHalfDay: boolean,
  approvedBy: string
): Promise<void> {
  const attStatus = isHalfDay ? 'HALF_DAY' : 'ON_LEAVE';
  const cal = await loadWorkCalendar(await getCompanyIdOfEmployee(employeeId), startDate, endDate);
  for (const day of eachDate(startDate, endDate)) {
    // Weekly offs and company holidays are already paid days off — leave does not use them up
    if (classifyDay(cal, day).off) continue;
    await pool.query(
      `INSERT INTO attendance_records (id, employee_id, work_date, status, approval_status, approved_by, approved_at)
       VALUES (?, ?, ?, ?, 'APPROVED', ?, NOW())
       ON DUPLICATE KEY UPDATE status = VALUES(status), status_override = NULL`,
      [`rec-${employeeId}-${day}`, employeeId, day, attStatus, approvedBy]
    );
  }
}

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const LEAVE_TYPES = ['CASUAL', 'SICK', 'PAID', 'UNPAID', 'HALF_DAY'];

/**
 * 7.3 Request (employee) or record/grant (director) leave or half-day.
 * Employees can only request leave for themselves and it always starts as PENDING.
 * POST /api/company/leaves/record
 */
companyRouter.post('/leaves/record', async (req: Request, res: Response): Promise<void> => {
  try {
    const authUser = req.authUser!;
    const { employeeId, leaveType, startDate, endDate, daysCount, isHalfDay, halfDaySession, reason, status } = req.body || {};

    const targetEmployeeId = String(employeeId || authUser.id);
    if (!startDate || !DATE_PATTERN.test(String(startDate)) || (endDate && !DATE_PATTERN.test(String(endDate)))) {
      res.status(400).json({ success: false, message: 'A valid start date (YYYY-MM-DD) is required.' });
      return;
    }
    const finalEndDate = String(endDate || startDate);
    if (finalEndDate < String(startDate)) {
      res.status(400).json({ success: false, message: 'End date cannot be before start date.' });
      return;
    }
    if (!(await canAccessEmployee(authUser, targetEmployeeId))) {
      res.status(403).json({ success: false, message: 'You can only request leave for yourself.' });
      return;
    }
    if (!getDbStatus()) {
      res.status(503).json({ success: false, message: 'Database is unavailable. Please try again shortly.' });
      return;
    }

    const [empRows]: any = await pool.query(
      'SELECT id, company_id, name, email, employee_code, department, designation, role, policy_tier_code FROM employees WHERE id = ? LIMIT 1',
      [targetEmployeeId]
    );
    const emp = empRows && empRows.length > 0 ? empRows[0] : null;
    if (!emp) {
      res.status(404).json({ success: false, message: 'Employee not found.' });
      return;
    }

    const halfDay = Boolean(isHalfDay) || leaveType === 'HALF_DAY';
    const finalType = LEAVE_TYPES.includes(String(leaveType)) ? String(leaveType) : halfDay ? 'HALF_DAY' : 'CASUAL';
    // Leave only uses up working days: weekly offs and company holidays in the range are not counted
    void daysCount;
    const leaveCal = await loadWorkCalendar(emp.company_id || authCompanyId(req), String(startDate), finalEndDate);
    const workingDaysInRange = eachDate(String(startDate), finalEndDate).filter((d) => !classifyDay(leaveCal, d).off).length;
    if (workingDaysInRange === 0) {
      res.status(400).json({ success: false, message: 'Every selected day is already a holiday or week off — no leave needed.' });
      return;
    }
    const finalDaysCount = halfDay ? 0.5 : workingDaysInRange;

    // Only directors/admins may record a leave as already approved (and never for their own request by accident:
    // a director recording their own leave is auto-approved, which matches the director exemption policy).
    const isAdmin = authUser.role === 'ADMIN';
    const finalStatus = isAdmin ? (status === 'PENDING' ? 'PENDING' : 'APPROVED') : 'PENDING';
    const approvalToken = finalStatus === 'PENDING' ? crypto.randomBytes(24).toString('hex') : null;
    const approvedBy = finalStatus === 'APPROVED' ? authUser.name || 'Director' : null;
    const leaveId = `leave-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;

    await pool.query(
      `INSERT INTO employee_leaves (
        id, company_id, employee_id, leave_type, start_date, end_date,
        days_count, is_half_day, half_day_session, reason, status, approval_token, approved_by, approved_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        leaveId,
        emp.company_id || authCompanyId(req),
        emp.id,
        finalType,
        startDate,
        finalEndDate,
        finalDaysCount,
        halfDay ? 1 : 0,
        halfDaySession || null,
        String(reason || '').trim() || (isAdmin ? 'Recorded by Director' : 'Leave Request'),
        finalStatus,
        approvalToken,
        approvedBy,
        finalStatus === 'APPROVED' ? new Date() : null,
      ]
    );

    if (finalStatus === 'APPROVED') {
      await applyApprovedLeaveToAttendance(emp.id, String(startDate), finalEndDate, halfDay, approvedBy || 'Director');
    } else if (approvalToken) {
      void notifyDirectors(emp.company_id, {
        approvalType: 'LEAVE',
        employeeName: emp.name || 'Employee',
        employeeCode: emp.employee_code || emp.id,
        department: emp.department || '',
        designation: emp.designation || '',
        requestDate: String(startDate),
        leaveDetails: {
          leaveType: finalType,
          startDate: String(startDate),
          endDate: finalEndDate,
          daysCount: finalDaysCount,
          isHalfDay: halfDay,
          halfDaySession: halfDaySession || undefined,
        },
        reason: String(reason || '').trim() || 'Leave Request',
        approvalToken,
      });
    }

    res.status(201).json({
      success: true,
      message:
        finalStatus === 'PENDING'
          ? 'Leave request submitted! Your directors have been notified for approval.'
          : `${halfDay ? 'Half-Day' : finalType + ' Leave'} recorded successfully!`,
      leaveId,
      status: finalStatus,
    });
  } catch (err: any) {
    console.error('Record leave error:', err);
    res.status(500).json({ success: false, message: 'Server error recording leave.' });
  }
});

/**
 * 7.4 Delete / Cancel Leave
 * Directors can remove any leave in their company; employees can only cancel their own pending requests.
 * DELETE /api/company/leaves/:leaveId
 */
companyRouter.delete('/leaves/:leaveId', async (req: Request, res: Response): Promise<void> => {
  try {
    const authUser = req.authUser!;
    const { leaveId } = req.params;

    const [rows]: any = await pool.query(
      `SELECT l.id, l.employee_id, l.status, DATE_FORMAT(l.start_date, '%Y-%m-%d') as start_date,
              DATE_FORMAT(l.end_date, '%Y-%m-%d') as end_date, e.company_id
       FROM employee_leaves l JOIN employees e ON e.id = l.employee_id
       WHERE l.id = ? LIMIT 1`,
      [leaveId]
    );
    if (!rows || rows.length === 0) {
      res.status(404).json({ success: false, message: 'Leave record not found.' });
      return;
    }
    const leave = rows[0];

    const isOwnPending = authUser.ids.includes(leave.employee_id) && leave.status === 'PENDING';
    const isCompanyAdmin = authUser.role === 'ADMIN' && leave.company_id === authUser.companyId;
    if (!isOwnPending && !isCompanyAdmin) {
      res.status(403).json({ success: false, message: 'You can only cancel your own pending leave requests.' });
      return;
    }

    await pool.query('DELETE FROM employee_leaves WHERE id = ?', [leaveId]);

    // Undo the attendance marks this leave created (days with no punches)
    if (leave.status === 'APPROVED') {
      await pool.query(
        `DELETE ar FROM attendance_records ar
         WHERE ar.employee_id = ? AND ar.work_date BETWEEN ? AND ?
           AND ar.status IN ('ON_LEAVE', 'HALF_DAY') AND ar.status_override IS NULL AND ar.first_check_in IS NULL`,
        [leave.employee_id, leave.start_date, leave.end_date]
      );
    }

    res.json({ success: true, message: 'Leave record removed successfully.' });
  } catch (err: any) {
    console.error('Delete leave error:', err);
    res.status(500).json({ success: false, message: 'Server error deleting leave.' });
  }
});

/**
 * 7.5 Edit / Update an existing Leave or Half-Day record (Directors/Admin only)
 * PUT /api/company/leaves/:leaveId
 */
companyRouter.put('/leaves/:leaveId', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  try {
    const authUser = req.authUser!;
    const { leaveId } = req.params;
    const { leaveType, startDate, endDate, isHalfDay, halfDaySession, reason, status } = req.body || {};

    if (!getDbStatus()) {
      res.status(503).json({ success: false, message: 'Database is unavailable. Please try again shortly.' });
      return;
    }

    const [rows]: any = await pool.query(
      `SELECT l.id, l.employee_id, l.status, l.leave_type, l.is_half_day,
              DATE_FORMAT(l.start_date, '%Y-%m-%d') as start_date,
              DATE_FORMAT(l.end_date, '%Y-%m-%d') as end_date, e.company_id
       FROM employee_leaves l JOIN employees e ON e.id = l.employee_id
       WHERE l.id = ? LIMIT 1`,
      [leaveId]
    );
    if (!rows || rows.length === 0) {
      res.status(404).json({ success: false, message: 'Leave record not found.' });
      return;
    }
    const existing = rows[0];
    if (existing.company_id !== authUser.companyId) {
      res.status(403).json({ success: false, message: 'You can only edit leaves in your own company.' });
      return;
    }

    const nextStart = String(startDate || existing.start_date);
    const halfDay = isHalfDay !== undefined ? Boolean(isHalfDay) || leaveType === 'HALF_DAY' : Boolean(existing.is_half_day);
    const nextEnd = halfDay ? nextStart : String(endDate || existing.end_date || nextStart);

    if (!DATE_PATTERN.test(nextStart) || !DATE_PATTERN.test(nextEnd)) {
      res.status(400).json({ success: false, message: 'Valid start and end dates (YYYY-MM-DD) are required.' });
      return;
    }
    if (nextEnd < nextStart) {
      res.status(400).json({ success: false, message: 'End date cannot be before start date.' });
      return;
    }

    const nextType = LEAVE_TYPES.includes(String(leaveType))
      ? String(leaveType)
      : halfDay
      ? 'HALF_DAY'
      : existing.leave_type || 'CASUAL';
    const nextStatus = ['APPROVED', 'PENDING', 'REJECTED'].includes(String(status || '').toUpperCase())
      ? String(status).toUpperCase()
      : existing.status || 'APPROVED';

    const cal = await loadWorkCalendar(existing.company_id || authCompanyId(req), nextStart, nextEnd);
    const workingDaysInRange = eachDate(nextStart, nextEnd).filter((d) => !classifyDay(cal, d).off).length;
    if (workingDaysInRange === 0) {
      res.status(400).json({ success: false, message: 'Every selected day is already a holiday or week off.' });
      return;
    }
    const finalDaysCount = halfDay ? 0.5 : workingDaysInRange;
    const nextSession = halfDay ? halfDaySession || 'FIRST_HALF' : null;
    const nextReason = String(reason ?? '').trim() || (halfDay ? `Half-Day (${nextSession}) updated by Director` : `${nextType} Leave updated by Director`);
    const approvedBy = nextStatus === 'APPROVED' ? authUser.name || 'Director' : null;

    await pool.query(
      `UPDATE employee_leaves
       SET leave_type = ?, start_date = ?, end_date = ?, days_count = ?, is_half_day = ?,
           half_day_session = ?, reason = ?, status = ?, approved_by = ?, approved_at = ?
       WHERE id = ?`,
      [
        nextType,
        nextStart,
        nextEnd,
        finalDaysCount,
        halfDay ? 1 : 0,
        nextSession,
        nextReason,
        nextStatus,
        approvedBy,
        nextStatus === 'APPROVED' ? new Date() : null,
        leaveId,
      ]
    );

    // Undo old empty ON_LEAVE/HALF_DAY rows on previous date range and recompute punched days
    if (existing.status === 'APPROVED') {
      await pool.query(
        `DELETE ar FROM attendance_records ar
         WHERE ar.employee_id = ? AND ar.work_date BETWEEN ? AND ?
           AND ar.status IN ('ON_LEAVE', 'HALF_DAY') AND ar.status_override IS NULL AND ar.first_check_in IS NULL`,
        [existing.employee_id, existing.start_date, existing.end_date]
      );
      for (const d of eachDate(existing.start_date, existing.end_date)) {
        await recomputeDay(existing.employee_id, d);
      }
    }

    if (nextStatus === 'APPROVED') {
      await applyApprovedLeaveToAttendance(existing.employee_id, nextStart, nextEnd, halfDay, approvedBy || 'Director');
    }

    res.json({ success: true, message: 'Leave / Half-Day updated successfully!' });
  } catch (err: any) {
    console.error('Edit leave error:', err);
    res.status(500).json({ success: false, message: 'Server error updating leave.' });
  }
});
