import { Router, Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { pool, getDbStatus } from '../config/db';
import { signAuthToken } from '../config/jwt';
import { resolveEffectiveRole } from '../middleware/auth';
import { getEmployeePolicySettings, verifyEmployeeDevicePolicy } from '../utils/policy';
import { sendPasswordResetEmail } from '../utils/mailer';
import { lockedMinutesRemaining, recordFailure, clearFailures } from '../utils/rateLimit';
import { ensureOwnerEmployeeRow } from '../utils/owner';
import { createResetLink, maskEmail } from '../utils/resetLinks';

export const authRouter = Router();

// Re-exported for existing imports
export { resolveEffectiveRole };

const PIN_PATTERN = /^\d{4}$/;
const DEVICE_COOKIE_MAX_AGE = 315360000; // 10 years

function setDeviceCookie(res: Response, deviceId: string) {
  res.setHeader(
    'Set-Cookie',
    `thrm_device_id=${encodeURIComponent(deviceId)}; Max-Age=${DEVICE_COOKIE_MAX_AGE}; Path=/; SameSite=Lax; Secure`
  );
}

function avatarText(name: string): string {
  return String(name || 'EM')
    .split(' ')
    .filter(Boolean)
    .map((n) => n[0])
    .join('')
    .substring(0, 2)
    .toUpperCase();
}

function toEmployeeDto(user: any) {
  return {
    id: user.id,
    companyId: user.company_id,
    role: resolveEffectiveRole(user),
    policyTierCode: user.policy_tier_code || 'FULL_TIME',
    employeeCode: user.employee_code,
    name: user.name,
    email: user.email,
    phone: user.phone || null,
    department: user.department,
    designation: user.designation,
    avatarText: avatarText(user.name),
    onboardingStatus: user.onboarding_status || 'COMPLETED',
    registeredDevice: {
      id: user.registered_device_id || null,
      name: user.registered_device_name || null,
    },
  };
}

export async function recordSession(employeeId: string, token: string, deviceId: string | null, deviceName: string) {
  const sessionId = `sess-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
  await pool
    .query(
      'INSERT INTO employee_sessions (id, employee_id, refresh_token, device_id, device_name, expires_at) VALUES (?, ?, ?, ?, ?, DATE_ADD(NOW(), INTERVAL 30 DAY))',
      [sessionId, employeeId, crypto.createHash('sha256').update(token).digest('hex'), deviceId || 'unknown', deviceName]
    )
    .catch((err) => console.warn('Could not record session:', err?.message));
}

/**
 * Self-registration is disabled: employees are onboarded by their company's directors/admins
 * (POST /api/company/employees/create), who then email them their sign-in details.
 * POST /api/auth/register
 */
authRouter.post('/register', (_req: Request, res: Response) => {
  res.status(403).json({
    success: false,
    message: 'Self-registration is disabled. Ask your company director/admin to add you as an employee.',
  });
});

/**
 * 1. Initial Login: Email/Code + Password + Device Registration
 * POST /api/auth/login
 */
authRouter.post('/login', async (req: Request, res: Response): Promise<void> => {
  try {
    const { identifier, password, deviceId, deviceName, portal } = req.body || {};

    if (!identifier || !password || typeof identifier !== 'string' || typeof password !== 'string') {
      res.status(400).json({ success: false, message: 'Email/Employee Code and Password are required.' });
      return;
    }
    if (!deviceId) {
      res.status(400).json({ success: false, message: 'Device ID is required for mobile security binding.' });
      return;
    }
    if (!getDbStatus()) {
      res.status(503).json({ success: false, message: 'Database is unavailable. Please try again shortly.' });
      return;
    }

    const cleanIdentifier = identifier.trim().toLowerCase();
    const limiterKey = `login:${cleanIdentifier}`;
    const lockedFor = lockedMinutesRemaining(limiterKey);
    if (lockedFor > 0) {
      res.status(429).json({ success: false, message: `Too many failed attempts. Try again in ${lockedFor} minute(s).` });
      return;
    }

    let user: any = null;

    const [rows]: any = await pool.query(
      "SELECT * FROM employees WHERE (LOWER(email) = ? OR LOWER(employee_code) = ?) AND status = 'ACTIVE' LIMIT 1",
      [cleanIdentifier, cleanIdentifier]
    );

    if (rows && rows.length > 0) {
      const candidate = rows[0];
      const isMatch = candidate.password_hash ? await bcrypt.compare(password, candidate.password_hash) : false;
      if (!isMatch) {
        recordFailure(limiterKey);
        res.status(401).json({ success: false, message: 'Invalid credentials. Please verify your password.' });
        return;
      }
      user = candidate;
    } else {
      // Company owner signing in through the employee portal
      const [compRows]: any = await pool.query(
        'SELECT * FROM companies WHERE LOWER(admin_email) = ? OR LOWER(company_code) = ? LIMIT 1',
        [cleanIdentifier, cleanIdentifier]
      );
      if (compRows && compRows.length > 0) {
        const comp = compRows[0];
        const isMatch = comp.password_hash ? await bcrypt.compare(password, comp.password_hash) : false;
        if (!isMatch) {
          recordFailure(limiterKey);
          res.status(401).json({ success: false, message: 'Invalid credentials. Please verify your password.' });
          return;
        }
        user = await ensureOwnerEmployeeRow(comp, deviceId, deviceName);
      }
    }

    if (!user) {
      recordFailure(limiterKey);
      res.status(401).json({ success: false, message: 'Employee account not found or inactive.' });
      return;
    }

    // The Employee Sign In form must not open the admin portal: company owners / directors sign in
    // from Company / Admin. (Credentials were valid, so tell them where to go.)
    if (portal === 'employee' && resolveEffectiveRole(user) === 'ADMIN') {
      clearFailures(limiterKey);
      res.status(403).json({
        success: false,
        adminAccount: true,
        message: 'This is a company admin / director account. Please sign in from the "Company / Admin" tab.',
      });
      return;
    }

    // Anti-proxy device binding
    let isFirstDeviceBinding = false;
    if (!user.registered_device_id) {
      isFirstDeviceBinding = true;
      user.registered_device_id = deviceId;
      user.registered_device_name = deviceName || 'Primary Mobile Device';
      await pool.query(
        'UPDATE employees SET registered_device_id = ?, registered_device_name = ?, device_registered_at = NOW() WHERE id = ?',
        [deviceId, user.registered_device_name, user.id]
      );
    } else if (user.registered_device_id !== deviceId) {
      const policy = await getEmployeePolicySettings(user.id);
      const deviceCheck = await verifyEmployeeDevicePolicy(user, deviceId, policy.maxDevicesPerEmployee);
      if (!deviceCheck.allowed) {
        res.status(403).json({ success: false, deviceMismatch: true, message: deviceCheck.message });
        return;
      }
    }

    clearFailures(limiterKey);

    const token = signAuthToken({ id: user.id, companyId: user.company_id, email: user.email, deviceId });
    await recordSession(user.id, token, deviceId, deviceName || 'Mobile');

    const effectiveRole = resolveEffectiveRole(user);
    if (user.role !== effectiveRole) {
      await pool.query('UPDATE employees SET role = ? WHERE id = ?', [effectiveRole, user.id]).catch(() => {});
    }

    setDeviceCookie(res, deviceId);
    res.json({
      success: true,
      message: isFirstDeviceBinding ? `Device verified & bound successfully to ${user.name}!` : `Welcome back, ${user.name}!`,
      token,
      hasPin: Boolean(user.pin_hash),
      employee: toEmployeeDto(user),
    });
  } catch (err: any) {
    console.error('Login error:', err);
    res.status(500).json({ success: false, message: 'Server error during authentication.' });
  }
});

/**
 * 1.5 Which employee is bound to this device? Lets the app show the PIN pad instead of
 * email + password after the browser/webclip loses local storage.
 * GET /api/auth/remembered-device?deviceId=...
 */
authRouter.get('/remembered-device', async (req: Request, res: Response): Promise<void> => {
  try {
    const queryDeviceId = (req.query.deviceId as string) || (req.headers['x-device-id'] as string) || '';
    const cookieHeader = req.headers.cookie || '';
    const match = cookieHeader.match(/(?:^|;\s*)thrm_device_id=([^;]*)/);
    const cookieDeviceId = match ? decodeURIComponent(match[1]) : '';
    const targetDeviceId = String(queryDeviceId || cookieDeviceId || '').trim();

    if (!targetDeviceId || targetDeviceId.length < 8) {
      res.json({ success: false, found: false, message: 'No device ID provided' });
      return;
    }
    if (!getDbStatus()) {
      res.json({ success: false, found: false, message: 'Database unavailable' });
      return;
    }

    // Most recent sign-in on this device wins (a device shared by several people must not keep
    // showing the first person who ever signed in on it)
    let foundUser: any = null;
    const [sessRows]: any = await pool.query(
      `SELECT e.id, e.company_id, e.employee_code, e.name, e.email, e.department, e.designation, e.role, e.policy_tier_code, e.pin_hash
       FROM employee_sessions s
       JOIN employees e ON s.employee_id = e.id
       WHERE s.device_id = ? AND e.status = 'ACTIVE'
       ORDER BY s.created_at DESC, s.last_active_at DESC
       LIMIT 1`,
      [targetDeviceId]
    );
    if (sessRows && sessRows.length > 0) {
      foundUser = sessRows[0];
    } else {
      const [empRows]: any = await pool.query(
        `SELECT id, company_id, employee_code, name, email, department, designation, role, policy_tier_code, pin_hash
         FROM employees WHERE registered_device_id = ? AND status = 'ACTIVE'
         ORDER BY device_registered_at DESC LIMIT 1`,
        [targetDeviceId]
      );
      if (empRows && empRows.length > 0) foundUser = empRows[0];
    }

    if (!foundUser) {
      res.json({ success: false, found: false, message: 'No registered employee bound to this device yet.' });
      return;
    }

    setDeviceCookie(res, targetDeviceId);
    res.json({
      success: true,
      found: true,
      employee: {
        id: foundUser.id,
        companyId: foundUser.company_id,
        employeeCode: foundUser.employee_code,
        name: foundUser.name,
        email: foundUser.email,
        department: foundUser.department,
        designation: foundUser.designation,
        avatarText: avatarText(foundUser.name),
        role: resolveEffectiveRole(foundUser),
        policyTierCode: foundUser.policy_tier_code || 'FULL_TIME',
      },
      hasPin: Boolean(foundUser.pin_hash),
    });
  } catch (err: any) {
    console.error('Remembered device lookup error:', err);
    res.status(500).json({ success: false, message: 'Server error looking up device.' });
  }
});

/**
 * 2. Quick 4-Digit PIN Login
 * POST /api/auth/pin-login
 */
authRouter.post('/pin-login', async (req: Request, res: Response): Promise<void> => {
  try {
    const { employeeId, pin, deviceId, deviceName } = req.body || {};

    if (typeof pin !== 'string' || !PIN_PATTERN.test(pin)) {
      res.status(400).json({ success: false, message: 'A valid 4-digit numeric PIN is required.' });
      return;
    }
    if (!getDbStatus()) {
      res.status(503).json({ success: false, message: 'Database is unavailable. Please try again shortly.' });
      return;
    }

    const cleanId = String(employeeId || '').trim();
    let user: any = null;

    if (cleanId) {
      const baseId = cleanId.replace(/^admin-/, '');
      const [rows]: any = await pool.query(
        "SELECT * FROM employees WHERE (id IN (?, ?) OR LOWER(email) = ? OR employee_code = ?) AND status = 'ACTIVE' LIMIT 1",
        [cleanId, baseId, cleanId.toLowerCase(), cleanId]
      );
      if (rows && rows.length > 0) {
        user = rows[0];
      } else {
        const [compRows]: any = await pool.query('SELECT * FROM companies WHERE id = ? OR LOWER(admin_email) = ? LIMIT 1', [
          baseId,
          cleanId.toLowerCase(),
        ]);
        if (compRows && compRows.length > 0) {
          user = await ensureOwnerEmployeeRow(compRows[0], deviceId);
        }
      }
    } else if (deviceId) {
      const [devRows]: any = await pool.query(
        "SELECT * FROM employees WHERE registered_device_id = ? AND status = 'ACTIVE' LIMIT 1",
        [deviceId]
      );
      if (devRows && devRows.length > 0) user = devRows[0];
    }

    if (!user) {
      res.status(401).json({ success: false, message: 'Account not found. Please sign in with your email and password.' });
      return;
    }

    const limiterKey = `pin:${user.id}`;
    const lockedFor = lockedMinutesRemaining(limiterKey);
    if (lockedFor > 0) {
      res.status(429).json({
        success: false,
        message: `Too many incorrect PIN attempts. Try again in ${lockedFor} minute(s) or sign in with your password.`,
      });
      return;
    }

    if (!user.pin_hash) {
      res.status(401).json({ success: false, pinNotSet: true, message: 'No PIN is set for this account. Please sign in with your email and password.' });
      return;
    }

    // A PIN is a quick unlock for a TRUSTED device only: the device must be the account's registered
    // device or one where it signed in with the password before. Otherwise anyone who knows an email
    // could guess 4-digit PINs from any browser.
    const cleanDeviceId = typeof deviceId === 'string' ? deviceId.trim() : '';
    let trustedDevice = Boolean(cleanDeviceId && cleanDeviceId.length >= 8 && user.registered_device_id === cleanDeviceId);
    if (!trustedDevice && cleanDeviceId.length >= 8) {
      const [known]: any = await pool
        .query('SELECT 1 FROM employee_sessions WHERE employee_id = ? AND device_id = ? LIMIT 1', [user.id, cleanDeviceId])
        .catch(() => [[]]);
      trustedDevice = Boolean(known && known.length > 0);
    }
    if (!trustedDevice) {
      res.status(403).json({
        success: false,
        deviceMismatch: true,
        message: 'PIN unlock only works on a device where you have signed in with your password. Please sign in with your email and password.',
      });
      return;
    }

    const isMatch = await bcrypt.compare(pin, user.pin_hash);
    if (!isMatch) {
      recordFailure(limiterKey);
      res.status(401).json({ success: false, message: 'Incorrect 4-digit PIN.' });
      return;
    }

    // Device policy: bind on first use, verify otherwise
    const cleanDeviceName = typeof deviceName === 'string' && deviceName.trim() ? deviceName.trim() : 'Trusted Device';
    if (deviceId && !user.registered_device_id) {
      user.registered_device_id = deviceId;
      if (!user.registered_device_name) user.registered_device_name = cleanDeviceName;
      await pool
        .query(
          'UPDATE employees SET registered_device_id = ?, registered_device_name = COALESCE(registered_device_name, ?), device_registered_at = NOW() WHERE id = ?',
          [deviceId, cleanDeviceName, user.id]
        )
        .catch(() => {});
    } else if (deviceId && user.registered_device_id !== deviceId) {
      const policy = await getEmployeePolicySettings(user.id);
      const deviceCheck = await verifyEmployeeDevicePolicy(user, deviceId, policy.maxDevicesPerEmployee);
      if (!deviceCheck.allowed) {
        res.status(403).json({
          success: false,
          deviceMismatch: true,
          message: deviceCheck.message || 'Security Alert: PIN unlock cannot proceed from an unregistered device.',
        });
        return;
      }
    }

    clearFailures(limiterKey);

    const token = signAuthToken({ id: user.id, companyId: user.company_id, email: user.email, deviceId: deviceId || user.registered_device_id });
    await recordSession(user.id, token, deviceId || null, cleanDeviceName || 'PIN Unlock');

    const effectiveRole = resolveEffectiveRole(user);
    if (user.role !== effectiveRole) {
      await pool.query('UPDATE employees SET role = ? WHERE id = ?', [effectiveRole, user.id]).catch(() => {});
    }

    if (deviceId) setDeviceCookie(res, deviceId);

    res.json({
      success: true,
      message: `Unlocked! Welcome, ${user.name}.`,
      token,
      hasPin: true,
      employee: toEmployeeDto(user),
    });
  } catch (err: any) {
    console.error('PIN Login error:', err);
    res.status(500).json({ success: false, message: 'Server error during PIN authentication.' });
  }
});

/**
 * 3. Set / change the signed-in user's own 4-digit PIN (requires a valid session).
 * POST /api/auth/set-pin
 */
authRouter.post('/set-pin', async (req: Request, res: Response): Promise<void> => {
  try {
    const { pin } = req.body || {};
    const authUser = req.authUser!;

    if (typeof pin !== 'string' || !PIN_PATTERN.test(pin)) {
      res.status(400).json({ success: false, message: 'A valid 4-digit numeric PIN is required.' });
      return;
    }

    const pinHash = await bcrypt.hash(pin, 10);
    await pool.query('UPDATE employees SET pin_hash = ? WHERE id = ?', [pinHash, authUser.id]);
    await pool.query('UPDATE companies SET pin_hash = ? WHERE id = ?', [pinHash, authUser.id]).catch(() => {});

    if (authUser.deviceId) setDeviceCookie(res, authUser.deviceId);
    res.json({ success: true, message: '4-Digit Quick PIN configured successfully!' });
  } catch (err: any) {
    console.error('Set PIN error:', err);
    res.status(500).json({ success: false, message: 'Failed to configure Quick PIN.' });
  }
});

/**
 * 4. Current authenticated employee (session validation)
 * GET /api/auth/me
 */
authRouter.get('/me', async (req: Request, res: Response): Promise<void> => {
  try {
    const [rows]: any = await pool.query(
      `SELECT id, company_id, employee_code, name, email, phone, department, designation, role, policy_tier_code,
              registered_device_id, registered_device_name, pin_hash
       FROM employees WHERE id = ? LIMIT 1`,
      [req.authUser!.id]
    );
    if (!rows || rows.length === 0) {
      res.status(404).json({ success: false, message: 'User not found.' });
      return;
    }
    const user = rows[0];
    res.json({ success: true, hasPin: Boolean(user.pin_hash), employee: toEmployeeDto(user) });
  } catch (err: any) {
    console.error('Me endpoint error:', err);
    res.status(500).json({ success: false, message: 'Server error validating session.' });
  }
});

/**
 * 4.1 Update own profile (phone number)
 * PUT /api/auth/profile
 */
authRouter.put('/profile', async (req: Request, res: Response): Promise<void> => {
  try {
    const { phone } = req.body || {};
    const cleanPhone = phone && typeof phone === 'string' && phone.trim() ? phone.trim() : null;
    const userId = req.authUser!.id;

    if (cleanPhone) {
      const [existing]: any = await pool.query('SELECT id FROM employees WHERE phone = ? AND id != ? LIMIT 1', [cleanPhone, userId]);
      if (existing && existing.length > 0) {
        res.status(400).json({ success: false, message: 'This phone number is already registered to another employee.' });
        return;
      }
    }

    await pool.query('UPDATE employees SET phone = ? WHERE id = ?', [cleanPhone, userId]);
    res.json({ success: true, message: 'Profile updated successfully!', phone: cleanPhone });
  } catch (err: any) {
    console.error('Update profile error:', err);
    res.status(500).json({ success: false, message: 'Server error updating profile.' });
  }
});

/**
 * 5. Forgot Password — Generate token and send reset email
 * POST /api/auth/forgot-password
 */
authRouter.post('/forgot-password', async (req: Request, res: Response): Promise<void> => {
  try {
    const { email } = req.body || {};
    if (!email || typeof email !== 'string') {
      res.status(400).json({ success: false, message: 'Work email address is required.' });
      return;
    }

    const cleanEmail = email.trim().toLowerCase();
    const genericResponse = {
      success: true,
      message: 'If this email is registered, a password-reset link has been sent.',
    };

    if (!getDbStatus()) {
      res.json(genericResponse);
      return;
    }

    const limiterKey = `forgot:${cleanEmail}`;
    if (lockedMinutesRemaining(limiterKey) > 0) {
      console.log(`[ForgotPassword] ${maskEmail(cleanEmail)}: throttled (too many requests)`);
      res.status(429).json({
        success: false,
        message: 'Too many reset requests for this email. Wait 15 minutes, check your Spam/Promotions folder, or ask your director to send you a reset link.',
      });
      return;
    }
    recordFailure(limiterKey); // throttle reset-email spam: max 5 per 15 minutes per address

    const [rows]: any = await pool.query(
      "SELECT id, name, email FROM employees WHERE LOWER(TRIM(email)) = ? AND status = 'ACTIVE' LIMIT 1",
      [cleanEmail]
    );
    if (!rows || rows.length === 0) {
      console.log(`[ForgotPassword] ${maskEmail(cleanEmail)}: no active account with this email — nothing sent`);
      res.json(genericResponse);
      return;
    }

    const user = rows[0];
    // Link points to the site the request came from (if it is ours), never to an old domain
    const resetLink = await createResetLink(user.id, 1, req);
    try {
      await sendPasswordResetEmail(user.email, user.name, resetLink);
      console.log(`[ForgotPassword] ${maskEmail(cleanEmail)}: reset email handed to the mail server`);
    } catch (mailErr: any) {
      console.error(`[ForgotPassword] ${maskEmail(cleanEmail)}: sending failed:`, mailErr?.message || mailErr);
      res.status(502).json({
        success: false,
        message: 'We could not send the reset email right now. Please ask your company director to send you a reset link.',
      });
      return;
    }
    res.json(genericResponse);
  } catch (err: any) {
    console.error('Forgot password error:', err);
    res.status(500).json({ success: false, message: 'Server error sending reset email.' });
  }
});

/**
 * 6. Reset Password — Validate token and update password
 * POST /api/auth/reset-password
 */
authRouter.post('/reset-password', async (req: Request, res: Response): Promise<void> => {
  try {
    const { token, newPassword } = req.body || {};

    if (!token || !newPassword || typeof token !== 'string' || typeof newPassword !== 'string') {
      res.status(400).json({ success: false, message: 'Reset token and new password are required.' });
      return;
    }
    if (newPassword.length < 8) {
      res.status(400).json({ success: false, message: 'Password must be at least 8 characters.' });
      return;
    }
    if (!getDbStatus()) {
      res.status(503).json({ success: false, message: 'Database unavailable. Please try again later.' });
      return;
    }

    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const [rows]: any = await pool.query(
      `SELECT prt.id, prt.employee_id, prt.expires_at, prt.used, e.name, e.email
       FROM password_reset_tokens prt
       JOIN employees e ON e.id = prt.employee_id
       WHERE prt.token_hash = ?
       LIMIT 1`,
      [tokenHash]
    );

    if (!rows || rows.length === 0) {
      res.status(400).json({ success: false, message: 'Invalid or expired reset link.' });
      return;
    }

    const record = rows[0];
    if (record.used) {
      res.status(400).json({ success: false, message: 'This reset link has already been used.' });
      return;
    }
    if (new Date(record.expires_at) < new Date()) {
      res.status(400).json({ success: false, message: 'This reset link has expired. Please request a new one.' });
      return;
    }

    const passwordHash = await bcrypt.hash(newPassword, 10);
    // New password signs the account out on every device (a stolen session stops working)
    await pool.query('UPDATE employees SET password_hash = ?, sessions_valid_after = ? WHERE id = ?', [passwordHash, new Date(), record.employee_id]);
    await pool.query('DELETE FROM employee_sessions WHERE employee_id = ?', [record.employee_id]).catch(() => {});
    // Keep the company owner's login (companies table) in sync when the owner resets their password
    await pool.query('UPDATE companies SET password_hash = ? WHERE id = ?', [passwordHash, record.employee_id]).catch(() => {});
    await pool.query('UPDATE password_reset_tokens SET used = 1 WHERE id = ?', [record.id]);

    res.json({ success: true, message: `Password updated successfully for ${record.name}. You can now sign in.` });
  } catch (err: any) {
    console.error('Reset password error:', err);
    res.status(500).json({ success: false, message: 'Server error resetting password.' });
  }
});
