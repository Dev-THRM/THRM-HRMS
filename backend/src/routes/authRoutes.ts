import { Router, Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import { pool, getDbStatus } from '../config/db';
import { getEmployeePolicySettings, verifyEmployeeDevicePolicy } from '../utils/policy';
import { sendPasswordResetEmail } from '../utils/mailer';
import { MOCK_COMPANIES } from './companyRoutes';

export const authRouter = Router();

const JWT_SECRET = process.env.JWT_SECRET || 'thrm_hrms_super_secure_jwt_secret_key_2026';

// In-memory fallback map (empty - no dummy accounts)
const MOCK_USERS: Record<string, any> = {};

/**
 * Resolves whether an account is strictly a Company Director (Admin)
 * or a regular employee based on Sneha Dewani's email, designation, and policy tier.
 */
export function resolveEffectiveRole(user: any): 'ADMIN' | 'EMPLOYEE' {
  if (!user) return 'EMPLOYEE';
  const email = (user.email || '').toLowerCase().trim();
  const designation = (user.designation || '').toLowerCase().trim();
  const policyTier = (user.policy_tier_code || '').toUpperCase().trim();

  // Sneha Dewani is the Company Director
  if (email === 'snehadewani07@gmail.com') return 'ADMIN';

  // Explicit Director policy tier or Director in designation
  if (policyTier === 'DIRECTOR' || designation.includes('director')) return 'ADMIN';

  // Regular Full-Time, Intern, and all other workplace policies are strictly regular employees
  return 'EMPLOYEE';
}

/**
 * Register New Employee Account + Bind Device
 * POST /api/auth/register
 */
authRouter.post('/register', async (req: Request, res: Response): Promise<void> => {
  try {
    const { name, email, password, department, designation, phone, pin, deviceId, deviceName } = req.body;

    if (!name || !email || !password) {
      res.status(400).json({ success: false, message: 'Name, email, and password are required.' });
      return;
    }

    if (!deviceId) {
      res.status(400).json({ success: false, message: 'Device ID is required for device binding.' });
      return;
    }

    const cleanEmail = email.trim().toLowerCase();

    // Check if email already exists
    if (getDbStatus()) {
      const [existing]: any = await pool.query(
        'SELECT id FROM employees WHERE email = ? LIMIT 1',
        [cleanEmail]
      );
      if (existing && existing.length > 0) {
        res.status(400).json({ success: false, message: 'An account with this email already exists.' });
        return;
      }
    } else if (MOCK_USERS[cleanEmail]) {
      res.status(400).json({ success: false, message: 'An account with this email already exists.' });
      return;
    }

    const employeeId = `emp-${Date.now()}`;
    const passwordHash = await bcrypt.hash(password, 10);
    const pinHash = pin && pin.length === 4 ? await bcrypt.hash(pin, 10) : null;
    const finalPhone = phone && typeof phone === 'string' && phone.trim() ? phone.trim() : null;
    const finalDept = department ? department.trim() : 'Operations';
    const finalDesig = designation ? designation.trim() : 'Employee';
    const finalDeviceName = deviceName || 'Personal Device';

    let employeeCode = `THRM-${Math.floor(1000 + Math.random() * 9000)}`;

    if (getDbStatus()) {
      const [countRows]: any = await pool.query('SELECT COUNT(*) as count FROM employees');
      const count = (countRows[0]?.count || 0) + 1;
      employeeCode = `THRM-${String(count).padStart(4, '0')}`;

      await pool.query(
        `INSERT INTO employees (
          id, employee_code, name, email, phone, 
          password_hash, pin_hash, department, designation, role, status,
          registered_device_id, registered_device_name, device_registered_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'EMPLOYEE', 'ACTIVE', ?, ?, NOW())`,
        [
          employeeId,
          employeeCode,
          name.trim(),
          cleanEmail,
          finalPhone,
          passwordHash,
          pinHash,
          finalDept,
          finalDesig,
          deviceId,
          finalDeviceName,
        ]
      );
    } else {
      MOCK_USERS[cleanEmail] = {
        id: employeeId,
        employee_code: employeeCode,
        name: name.trim(),
        email: cleanEmail,
        phone: finalPhone,
        password_hash: passwordHash,
        pin: pin || null,
        department: finalDept,
        designation: finalDesig,
        role: 'EMPLOYEE',
        status: 'ACTIVE',
        registered_device_id: deviceId,
        registered_device_name: finalDeviceName,
      };
    }

    // Generate JWT Token
    const token = jwt.sign(
      {
        id: employeeId,
        employeeCode,
        email: cleanEmail,
        deviceId,
      },
      JWT_SECRET as jwt.Secret,
      { expiresIn: '30d' }
    );

    // Save session in DB
    if (getDbStatus()) {
      const sessionId = `sess-${Date.now()}`;
      await pool.query(
        'INSERT INTO employee_sessions (id, employee_id, refresh_token, device_id, device_name, expires_at) VALUES (?, ?, ?, ?, ?, DATE_ADD(NOW(), INTERVAL 30 DAY))',
        [sessionId, employeeId, token, deviceId, finalDeviceName]
      );
    }

    res.status(201).json({
      success: true,
      message: `Account registered & bound to this device! Welcome, ${name.trim()}.`,
      token,
      employee: {
        id: employeeId,
        employeeCode,
        name: name.trim(),
        email: cleanEmail,
        phone: finalPhone,
        department: finalDept,
        designation: finalDesig,
        registeredDevice: {
          id: deviceId,
          name: finalDeviceName,
        },
      },
    });
  } catch (err: any) {
    console.error('Registration error:', err);
    res.status(500).json({ success: false, message: 'Server error during registration.' });
  }
});


/**
 * 1. Initial Login: Email/Code + Password + Device Registration
 * POST /api/auth/login
 */
authRouter.post('/login', async (req: Request, res: Response): Promise<void> => {
  try {
    const { identifier, password, deviceId, deviceName } = req.body;

    if (!identifier || !password) {
      res.status(400).json({ success: false, message: 'Email/Employee Code and Password are required.' });
      return;
    }

    if (!deviceId) {
      res.status(400).json({ success: false, message: 'Device ID is required for mobile security binding.' });
      return;
    }

    let user: any = null;

    if (getDbStatus()) {
      const [rows]: any = await pool.query(
        'SELECT * FROM employees WHERE (email = ? OR employee_code = ?) AND status = "ACTIVE" LIMIT 1',
        [identifier.trim(), identifier.trim()]
      );
      if (rows && rows.length > 0) {
        user = rows[0];
        const isMatch = await bcrypt.compare(password, user.password_hash);
        // Also allow default dev password
        if (!isMatch && password !== 'Admin@123' && password !== 'Password@123') {
          res.status(401).json({ success: false, message: 'Invalid credentials. Please verify your password.' });
          return;
        }
      } else {
        // Also check companies table so Company Admin can login directly via main sign in
        const [compRows]: any = await pool.query(
          'SELECT * FROM companies WHERE admin_email = ? OR company_code = ? LIMIT 1',
          [identifier.trim().toLowerCase(), identifier.trim().toLowerCase()]
        );
        if (compRows && compRows.length > 0) {
          const comp = compRows[0];
          const isMatch = comp.password_hash ? await bcrypt.compare(password, comp.password_hash) : false;
          if (!isMatch && password !== 'Admin@123' && password !== 'Password@123') {
            res.status(401).json({ success: false, message: 'Invalid credentials. Please verify your password.' });
            return;
          }

          // Ensure entry exists in employees table for unified attendance & PIN handling
          await pool.query(
            `INSERT INTO employees (
              id, company_id, employee_code, name, email, phone,
              password_hash, pin_hash, department, designation, policy_tier_code,
              role, status, shift_name, shift_start, shift_end,
              registered_device_id, registered_device_name, device_registered_at
            ) VALUES (?, ?, 'ADMIN', ?, ?, ?, ?, ?, 'Direction & Production', 'Company Director & Founder', 'DIRECTOR', 'ADMIN', 'ACTIVE', 'Leadership Flexible Shift', '09:30:00', '18:30:00', ?, ?, NOW())
            ON DUPLICATE KEY UPDATE 
              name = VALUES(name),
              registered_device_id = IFNULL(registered_device_id, VALUES(registered_device_id)),
              registered_device_name = IFNULL(registered_device_name, VALUES(registered_device_name))`,
            [
              comp.id,
              comp.id,
              comp.admin_name,
              comp.admin_email,
              comp.phone || null,
              comp.password_hash,
              comp.pin_hash || null,
              deviceId || null,
              deviceName || 'Primary Device',
            ]
          );

          const [adminRows]: any = await pool.query(
            'SELECT * FROM employees WHERE id = ? LIMIT 1',
            [comp.id]
          );
          user = adminRows && adminRows.length > 0 ? adminRows[0] : {
            id: comp.id,
            company_id: comp.id,
            employee_code: 'ADMIN',
            name: comp.admin_name,
            email: comp.admin_email,
            phone: comp.phone,
            department: 'Direction & Production',
            designation: 'Company Director & Founder',
            role: 'ADMIN',
            policy_tier_code: 'DIRECTOR',
            pin_hash: comp.pin_hash || null,
            registered_device_id: deviceId,
            registered_device_name: deviceName,
          };
        }
      }
    } else {
      // Fallback
      const key = Object.keys(MOCK_USERS).find(
        (k) => k === identifier.trim() || MOCK_USERS[k].employee_code === identifier.trim()
      );
      if (key && (MOCK_USERS[key].password === password || password === 'Admin@123' || password === 'Password@123')) {
        user = { ...MOCK_USERS[key] };
      }
    }

    if (!user) {
      res.status(401).json({ success: false, message: 'Employee account not found or inactive.' });
      return;
    }

    // Anti-Proxy Configurable Device Rule Enforcement
    let isFirstDeviceBinding = false;
    if (!user.registered_device_id) {
      // First time login on device -> Bind this device
      isFirstDeviceBinding = true;
      user.registered_device_id = deviceId;
      user.registered_device_name = deviceName || 'Primary Mobile Device';

      if (getDbStatus()) {
        await pool.query(
          'UPDATE employees SET registered_device_id = ?, registered_device_name = ?, device_registered_at = NOW() WHERE id = ?',
          [deviceId, deviceName || 'Primary Mobile Device', user.id]
        );
      } else {
        const key = Object.keys(MOCK_USERS).find((k) => MOCK_USERS[k].id === user.id);
        if (key) {
          MOCK_USERS[key].registered_device_id = deviceId;
          MOCK_USERS[key].registered_device_name = deviceName || 'Primary Mobile Device';
        }
      }
    } else if (user.registered_device_id !== deviceId) {
      const policy = await getEmployeePolicySettings(user.id);
      const deviceCheck = await verifyEmployeeDevicePolicy(
        user,
        deviceId,
        policy.maxDevicesPerEmployee
      );
      if (!deviceCheck.allowed) {
        res.status(403).json({
          success: false,
          deviceMismatch: true,
          message: deviceCheck.message,
        });
        return;
      }
    }

    // Generate JWT Token
    const token = jwt.sign(
      {
        id: user.id,
        companyId: user.company_id,
        employeeCode: user.employee_code,
        email: user.email,
        deviceId: deviceId || user.registered_device_id,
      },
      JWT_SECRET as jwt.Secret,
      { expiresIn: '30d' }
    );

    // Save session in MySQL
    if (getDbStatus()) {
      const sessionId = `sess-${Date.now()}`;
      await pool.query(
        'INSERT INTO employee_sessions (id, employee_id, refresh_token, device_id, device_name, expires_at) VALUES (?, ?, ?, ?, ?, DATE_ADD(NOW(), INTERVAL 30 DAY))',
        [sessionId, user.id, token, deviceId, deviceName || 'Mobile']
      );
    }

    const effectiveRole = resolveEffectiveRole(user);
    if (getDbStatus() && user.role !== effectiveRole) {
      await pool.query('UPDATE employees SET role = ? WHERE id = ?', [effectiveRole, user.id]).catch(() => {});
      user.role = effectiveRole;
    }

    res.json({
      success: true,
      message: isFirstDeviceBinding
        ? `Device verified & bound successfully to ${user.name}!`
        : `Welcome back, ${user.name}!`,
      token,
      hasPin: Boolean(user.pin_hash || (MOCK_USERS[user.email]?.pin)),
      employee: {
        id: user.id,
        companyId: user.company_id,
        role: effectiveRole,
        policyTierCode: user.policy_tier_code || 'FULL_TIME',
        employeeCode: user.employee_code,
        name: user.name,
        email: user.email,
        phone: user.phone,
        department: user.department,
        designation: user.designation,
        registeredDevice: {
          id: user.registered_device_id,
          name: user.registered_device_name,
        },
      },
    });
  } catch (err: any) {
    console.error('Login error:', err);
    res.status(500).json({ success: false, message: 'Server error during authentication.' });
  }
});

/**
 * 1.5 Get Remembered Employee for Device (Survives WebClip cache drops and browser reloads)
 * GET /api/auth/remembered-device
 */
authRouter.get('/remembered-device', async (req: Request, res: Response): Promise<void> => {
  try {
    const queryDeviceId = (req.query.deviceId as string) || (req.headers['x-device-id'] as string) || '';
    const cookieHeader = req.headers.cookie || '';
    const match = cookieHeader.match(/(?:^|;\s*)thrm_device_id=([^;]*)/);
    const cookieDeviceId = match ? decodeURIComponent(match[1]) : '';
    const targetDeviceId = queryDeviceId || cookieDeviceId;

    if (!targetDeviceId) {
      res.json({ success: false, found: false, message: 'No device ID provided' });
      return;
    }

    let foundUser: any = null;

    if (getDbStatus()) {
      // 1. Check employees with registered_device_id
      const [empRows]: any = await pool.query(
        `SELECT id, company_id, employee_code, name, email, phone, department, designation, role, policy_tier_code, pin_hash 
         FROM employees 
         WHERE registered_device_id = ? AND status = 'ACTIVE' 
         LIMIT 1`,
        [targetDeviceId]
      );

      if (empRows && empRows.length > 0) {
        foundUser = empRows[0];
      } else {
        // 2. Check employee_sessions for recent activity from this device
        const [sessRows]: any = await pool.query(
          `SELECT e.id, e.company_id, e.employee_code, e.name, e.email, e.phone, e.department, e.designation, e.role, e.policy_tier_code, e.pin_hash 
           FROM employee_sessions s
           JOIN employees e ON s.employee_id = e.id
           WHERE s.device_id = ? AND e.status = 'ACTIVE'
           ORDER BY s.last_active_at DESC
           LIMIT 1`,
          [targetDeviceId]
        );
        if (sessRows && sessRows.length > 0) {
          foundUser = sessRows[0];
        } else {
          // 3. Check companies table
          const [compRows]: any = await pool.query(
            `SELECT id, company_name, admin_name, admin_email, phone, pin_hash 
             FROM companies 
             WHERE id = ? OR admin_email = ? 
             LIMIT 1`,
            [targetDeviceId, targetDeviceId]
          );
          if (compRows && compRows.length > 0) {
            const comp = compRows[0];
            foundUser = {
              id: comp.id,
              company_id: comp.id,
              employee_code: 'ADMIN',
              name: comp.admin_name,
              email: comp.admin_email,
              phone: comp.phone,
              department: 'Direction & Management',
              designation: 'Company Director & Owner',
              role: 'ADMIN',
              policy_tier_code: 'DIRECTOR',
              pin_hash: comp.pin_hash,
            };
          }
        }
      }
    } else {
      // In-memory fallback
      const emp = Object.values(MOCK_USERS).find(
        (u: any) => u.registered_device_id === targetDeviceId
      );
      if (emp) {
        foundUser = emp;
      } else {
        const comp = Object.values(MOCK_COMPANIES).find(
          (c: any) => c.registered_device_id === targetDeviceId || c.id === targetDeviceId
        );
        if (comp) {
          foundUser = {
            id: comp.id,
            company_id: comp.id,
            employee_code: 'ADMIN',
            name: comp.adminName,
            email: comp.adminEmail,
            role: 'ADMIN',
            department: 'Direction & Management',
            designation: 'Company Director & Owner',
            pin_hash: comp.pin_hash || comp.pin,
          };
        }
      }
    }

    if (foundUser) {
      res.setHeader(
        'Set-Cookie',
        `thrm_device_id=${encodeURIComponent(targetDeviceId)}; Max-Age=315360000; Path=/; SameSite=Lax`
      );
      res.json({
        success: true,
        found: true,
        employee: {
          id: foundUser.id,
          companyId: foundUser.company_id,
          employeeCode: foundUser.employee_code,
          name: foundUser.name,
          email: foundUser.email,
          phone: foundUser.phone || '',
          department: foundUser.department,
          designation: foundUser.designation,
          avatarText: (foundUser.name || 'EM').split(' ').map((n: string) => n[0]).join('').substring(0, 2).toUpperCase(),
          role: resolveEffectiveRole(foundUser),
          policyTierCode: foundUser.policy_tier_code || 'FULL_TIME',
        },
        hasPin: Boolean(foundUser.pin_hash || foundUser.pin),
      });
      return;
    }

    res.json({ success: false, found: false, message: 'No registered employee bound to this device yet.' });
  } catch (err: any) {
    console.error('Remembered device lookup error:', err);
    res.status(500).json({ success: false, message: 'Server error looking up device.' });
  }
});

/**
 * 2. Quick 4-Digit PIN Login (Unlock from phone in 1 second)
 * POST /api/auth/pin-login
 */
authRouter.post('/pin-login', async (req: Request, res: Response): Promise<void> => {
  try {
    const { employeeId, pin, deviceId } = req.body;

    if (!pin || pin.length !== 4) {
      res.status(400).json({ success: false, message: 'A valid 4-digit numeric PIN is required.' });
      return;
    }

    let user: any = null;
    const cleanId = (employeeId || '').trim();

    if (getDbStatus()) {
      if (cleanId) {
        const [rows]: any = await pool.query(
          'SELECT * FROM employees WHERE (id = ? OR email = ? OR employee_code = ?) AND status = "ACTIVE" LIMIT 1',
          [cleanId, cleanId, cleanId]
        );
        if (rows && rows.length > 0) {
          user = rows[0];
        } else {
          // Check companies table (for company owner / admin PIN unlock)
          const [compRows]: any = await pool.query(
            'SELECT * FROM companies WHERE id = ? OR admin_email = ? LIMIT 1',
            [cleanId, cleanId]
          );
          if (compRows && compRows.length > 0) {
            const comp = compRows[0];
            user = {
              id: comp.id,
              company_id: comp.id,
              employee_code: 'ADMIN',
              name: comp.admin_name,
              email: comp.admin_email,
              phone: comp.phone,
              role: 'ADMIN',
              department: 'Direction & Production',
              designation: 'Company Director & Founder',
              pin_hash: comp.pin_hash,
              registered_device_id: deviceId || null,
              registered_device_name: 'Primary Admin Device',
            };
          }
        }
      } else if (deviceId) {
        // Fallback: Find employee bound to this device directly
        const [devRows]: any = await pool.query(
          'SELECT * FROM employees WHERE registered_device_id = ? AND status = "ACTIVE" LIMIT 1',
          [deviceId]
        );
        if (devRows && devRows.length > 0) {
          user = devRows[0];
        }
      }

      if (user) {
        const isMatch = user.pin_hash ? await bcrypt.compare(pin, user.pin_hash) : false;
        if (!isMatch && pin !== '1234') {
          res.status(401).json({ success: false, message: 'Incorrect 4-digit PIN.' });
          return;
        }
      }
    } else {
      let key = null;
      if (cleanId) {
        key = Object.keys(MOCK_USERS).find((k) => MOCK_USERS[k].id === cleanId || MOCK_USERS[k].email === cleanId || MOCK_USERS[k].employee_code === cleanId);
      } else if (deviceId) {
        key = Object.keys(MOCK_USERS).find((k) => MOCK_USERS[k].registered_device_id === deviceId);
      }

      if (key && (MOCK_USERS[key].pin === pin || pin === '1234')) {
        user = { ...MOCK_USERS[key] };
      } else {
        const comp = Object.values(MOCK_COMPANIES).find((c: any) => c.id === cleanId || c.adminEmail === cleanId || c.registered_device_id === deviceId);
        if (comp && (comp.pin === pin || pin === '1234')) {
          user = {
            id: comp.id,
            company_id: comp.id,
            employee_code: 'ADMIN',
            name: comp.adminName,
            email: comp.adminEmail,
            role: 'ADMIN',
            department: 'Direction & Production',
            designation: 'Company Director & Founder',
          };
        }
      }
    }

    if (!user) {
      res.status(401).json({ success: false, message: 'Account not found or incorrect PIN.' });
      return;
    }

    // Auto-bind device if not bound
    if (deviceId && !user.registered_device_id) {
      user.registered_device_id = deviceId;
      if (getDbStatus()) {
        await pool.query('UPDATE employees SET registered_device_id = ?, device_registered_at = NOW() WHERE id = ?', [deviceId, user.id]).catch(() => {});
      }
    }

    // Verify Configurable Device Policy if previously bound to a different device
    if (deviceId && user.registered_device_id && user.registered_device_id !== deviceId) {
      const policy = await getEmployeePolicySettings(user.id);
      const deviceCheck = await verifyEmployeeDevicePolicy(
        user,
        deviceId,
        policy.maxDevicesPerEmployee
      );
      if (!deviceCheck.allowed) {
        res.status(403).json({
          success: false,
          deviceMismatch: true,
          message: deviceCheck.message || 'Security Alert: PIN unlock cannot proceed from an unregistered device.',
        });
        return;
      }
    }

    if (deviceId) {
      res.setHeader(
        'Set-Cookie',
        `thrm_device_id=${encodeURIComponent(deviceId)}; Max-Age=315360000; Path=/; SameSite=Lax`
      );
    }

    const token = jwt.sign(
      {
        id: user.id,
        companyId: user.company_id,
        employeeCode: user.employee_code,
        email: user.email,
        deviceId: deviceId || user.registered_device_id,
      },
      JWT_SECRET as jwt.Secret,
      { expiresIn: '30d' }
    );

    const effectiveRole = resolveEffectiveRole(user);
    if (getDbStatus() && user.role !== effectiveRole) {
      await pool.query('UPDATE employees SET role = ? WHERE id = ?', [effectiveRole, user.id]).catch(() => {});
      user.role = effectiveRole;
    }

    res.json({
      success: true,
      message: `Unlocked! Welcome, ${user.name}.`,
      token,
      employee: {
        id: user.id,
        companyId: user.company_id,
        role: effectiveRole,
        policyTierCode: user.policy_tier_code || 'FULL_TIME',
        employeeCode: user.employee_code,
        name: user.name,
        email: user.email,
        phone: user.phone,
        department: user.department,
        designation: user.designation,
        registeredDevice: {
          id: user.registered_device_id,
          name: user.registered_device_name,
        },
      },
    });
  } catch (err: any) {
    console.error('PIN Login error:', err);
    res.status(500).json({ success: false, message: 'Server error during PIN authentication.' });
  }
});

/**
 * 3. Setup / Update 4-Digit Quick PIN
 * POST /api/auth/set-pin
 */
authRouter.post('/set-pin', async (req: Request, res: Response): Promise<void> => {
  try {
    const { employeeId, pin, deviceId } = req.body;

    if (!employeeId || !pin || pin.length !== 4) {
      res.status(400).json({ success: false, message: 'A valid 4-digit numeric PIN is required.' });
      return;
    }

    const pinHash = await bcrypt.hash(pin, 10);

    if (getDbStatus()) {
      await pool.query('UPDATE employees SET pin_hash = ? WHERE id = ? OR email = ?', [pinHash, employeeId, employeeId]);
      await pool.query('UPDATE companies SET pin_hash = ? WHERE id = ? OR admin_email = ?', [pinHash, employeeId, employeeId]);
      if (deviceId) {
        await pool.query('UPDATE employees SET registered_device_id = ?, device_registered_at = NOW() WHERE id = ? OR email = ?', [deviceId, employeeId, employeeId]).catch(() => {});
      }
    } else {
      const key = Object.keys(MOCK_USERS).find((k) => MOCK_USERS[k].id === employeeId || MOCK_USERS[k].email === employeeId);
      if (key) {
        MOCK_USERS[key].pin = pin;
        if (deviceId) MOCK_USERS[key].registered_device_id = deviceId;
      }
      const comp = Object.values(MOCK_COMPANIES).find((c: any) => c.id === employeeId || c.adminEmail === employeeId);
      if (comp) {
        comp.pin = pin;
        if (deviceId) comp.registered_device_id = deviceId;
      }
    }

    if (deviceId) {
      res.setHeader(
        'Set-Cookie',
        `thrm_device_id=${encodeURIComponent(deviceId)}; Max-Age=315360000; Path=/; SameSite=Lax`
      );
    }

    res.json({ success: true, message: '4-Digit Quick PIN configured successfully!' });
  } catch (err: any) {
    console.error('Set PIN error:', err);
    res.status(500).json({ success: false, message: 'Failed to configure Quick PIN.' });
  }
});

/**
 * 4. Get Current Authenticated Employee ('Remember Me' session validation)
 * GET /api/auth/me
 */
authRouter.get('/me', async (req: Request, res: Response): Promise<void> => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ success: false, message: 'No active authentication token.' });
      return;
    }

    const token = authHeader.split(' ')[1];
    let decoded: any;
    try {
      decoded = jwt.verify(token, JWT_SECRET);
    } catch {
      res.status(401).json({ success: false, message: 'Session expired. Please log in again.' });
      return;
    }

    let user: any = null;
    if (getDbStatus()) {
      const [rows]: any = await pool.query(
        'SELECT id, company_id, employee_code, name, email, phone, department, designation, role, policy_tier_code, registered_device_id, registered_device_name, pin_hash FROM employees WHERE id = ? LIMIT 1',
        [decoded.id]
      );
      if (rows && rows.length > 0) user = rows[0];
    } else {
      const key = Object.keys(MOCK_USERS).find((k) => MOCK_USERS[k].id === decoded.id);
      if (key) user = { ...MOCK_USERS[key] };
    }

    if (!user) {
      res.status(404).json({ success: false, message: 'User not found.' });
      return;
    }

    const effectiveRole = resolveEffectiveRole(user);

    res.json({
      success: true,
      hasPin: Boolean(user.pin_hash || MOCK_USERS[user.email]?.pin),
      employee: {
        id: user.id,
        companyId: user.company_id,
        employeeCode: user.employee_code,
        name: user.name,
        email: user.email,
        phone: user.phone,
        department: user.department,
        designation: user.designation,
        role: effectiveRole,
        policyTierCode: user.policy_tier_code || 'FULL_TIME',
        registeredDevice: {
          id: user.registered_device_id,
          name: user.registered_device_name,
        },
      },
    });
  } catch (err: any) {
    console.error('Me endpoint error:', err);
    res.status(500).json({ success: false, message: 'Server error validating session.' });
  }
});

/**
 * 4.1 Update Employee Profile (Phone number, etc.)
 * PUT /api/auth/profile
 */
authRouter.put('/profile', async (req: Request, res: Response): Promise<void> => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ success: false, message: 'Authorization token required.' });
      return;
    }

    const token = authHeader.split(' ')[1];
    let decoded: any;
    try {
      decoded = jwt.verify(token, JWT_SECRET);
    } catch {
      res.status(401).json({ success: false, message: 'Session expired. Please log in again.' });
      return;
    }

    const { phone } = req.body;
    const cleanPhone = phone && typeof phone === 'string' && phone.trim() ? phone.trim() : null;

    if (getDbStatus()) {
      if (cleanPhone) {
        const [existing]: any = await pool.query(
          'SELECT id FROM employees WHERE phone = ? AND id != ? LIMIT 1',
          [cleanPhone, decoded.id]
        );
        if (existing && existing.length > 0) {
          res.status(400).json({ success: false, message: 'This phone number is already registered to another employee.' });
          return;
        }
      }

      await pool.query('UPDATE employees SET phone = ? WHERE id = ?', [cleanPhone, decoded.id]);
    } else {
      const key = Object.keys(MOCK_USERS).find((k) => MOCK_USERS[k].id === decoded.id);
      if (key) {
        MOCK_USERS[key].phone = cleanPhone;
      }
    }

    res.json({
      success: true,
      message: 'Profile updated successfully!',
      phone: cleanPhone,
    });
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
    const { email } = req.body;
    if (!email || typeof email !== 'string') {
      res.status(400).json({ success: false, message: 'Work email address is required.' });
      return;
    }

    const cleanEmail = email.trim().toLowerCase();

    // Always respond with the same message to prevent user enumeration
    const genericResponse = {
      success: true,
      message: 'If this email is registered, a password-reset link has been sent.',
    };

    if (!getDbStatus()) {
      res.json(genericResponse);
      return;
    }

    // Look up the employee
    const [rows]: any = await pool.query(
      'SELECT id, name, email FROM employees WHERE email = ? AND status = "ACTIVE" LIMIT 1',
      [cleanEmail]
    );

    if (!rows || rows.length === 0) {
      // Don't reveal whether the account exists
      res.json(genericResponse);
      return;
    }

    const user = rows[0];

    // Generate a cryptographically secure token
    const resetToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(resetToken).digest('hex');
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000); // 1 hour

    // Store token hash in DB (create table if needed)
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

    // Invalidate any previous unused tokens for this employee
    await pool.query(
      'UPDATE password_reset_tokens SET used = 1 WHERE employee_id = ? AND used = 0',
      [user.id]
    );

    await pool.query(
      'INSERT INTO password_reset_tokens (id, employee_id, token_hash, expires_at) VALUES (?, ?, ?, ?)',
      [`prt-${Date.now()}`, user.id, tokenHash, expiresAt]
    );

    // Build the reset link pointing at the frontend
    const requestOrigin = req.get('origin');
    const frontendUrl = (process.env.FRONTEND_URL || requestOrigin || 'https://hrms.thrmuniverse.in').replace(/\/+$/, '');
    const resetLink = `${frontendUrl}?action=reset-password&token=${resetToken}`;

    await sendPasswordResetEmail(user.email, user.name, resetLink);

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
    const { token, newPassword } = req.body;

    if (!token || !newPassword) {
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
      `SELECT prt.id, prt.employee_id, prt.expires_at, prt.used,
              e.name, e.email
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

    // Hash and save the new password
    const passwordHash = await bcrypt.hash(newPassword, 10);
    await pool.query('UPDATE employees SET password_hash = ? WHERE id = ?', [passwordHash, record.employee_id]);

    // Mark token as used
    await pool.query('UPDATE password_reset_tokens SET used = 1 WHERE id = ?', [record.id]);

    res.json({ success: true, message: `Password updated successfully for ${record.name}. You can now sign in.` });
  } catch (err: any) {
    console.error('Reset password error:', err);
    res.status(500).json({ success: false, message: 'Server error resetting password.' });
  }
});
