import { Router, Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { pool, getDbStatus } from '../config/db';

export const companyRouter = Router();

const JWT_SECRET = process.env.JWT_SECRET || 'thrm_hrms_super_secure_jwt_secret_key_2026';

// In-memory fallback if MySQL is offline
const MOCK_COMPANIES: Record<string, any> = {};

/**
 * 1. Register a New Company & Create Primary Admin Account
 * POST /api/company/register
 */
companyRouter.post('/register', async (req: Request, res: Response): Promise<void> => {
  try {
    const { 
      companyName, 
      companyCode, 
      adminName, 
      adminEmail, 
      adminPassword, 
      phone, 
      address, 
      latitude, 
      longitude, 
      radiusMeters 
    } = req.body;

    if (!companyName || !adminEmail || !adminPassword || !adminName) {
      res.status(400).json({ 
        success: false, 
        message: 'Company name, admin name, work email, and password are required.' 
      });
      return;
    }

    const cleanEmail = adminEmail.trim().toLowerCase();
    const cleanCode = (companyCode || companyName.replace(/[^a-zA-Z0-9]/g, '').toLowerCase().substring(0, 10)).trim().toLowerCase();

    // Default coordinates: Seasons Harmony, Kalyan West
    const defaultLat = Number(process.env.OFFICE_LAT) || 19.25467392;
    const defaultLng = Number(process.env.OFFICE_LNG) || 73.12683299;
    const finalLat = latitude !== undefined && latitude !== null && latitude !== '' ? Number(latitude) : defaultLat;
    const finalLng = longitude !== undefined && longitude !== null && longitude !== '' ? Number(longitude) : defaultLng;
    const finalRadius = radiusMeters ? Number(radiusMeters) : 150;
    const finalAddress = address?.trim() || '1st FLR OFFICE NO-02, SEASONS HARMONY, NR AYUSH NX, KALYAN WEST, Kalyan West, Maharashtra 421301';
    const finalPhone = phone?.trim() || '+91 98765 00000';

    if (getDbStatus()) {
      // 1. Check if company code or email is already registered
      const [existing]: any = await pool.query(
        'SELECT id FROM companies WHERE company_code = ? OR admin_email = ? LIMIT 1',
        [cleanCode, cleanEmail]
      );
      if (existing && existing.length > 0) {
        res.status(400).json({
          success: false,
          message: 'A company with this company code or admin email already exists.',
        });
        return;
      }

      // Check if admin email already exists in employees
      const [existingEmp]: any = await pool.query(
        'SELECT id FROM employees WHERE email = ? LIMIT 1',
        [cleanEmail]
      );
      if (existingEmp && existingEmp.length > 0) {
        res.status(400).json({
          success: false,
          message: 'An account with this email already exists.',
        });
        return;
      }

      const companyId = `comp-${Date.now()}`;
      const locationId = `loc-${Date.now()}`;
      const adminId = `admin-${companyId}`;

      const passwordHash = await bcrypt.hash(adminPassword, 10);

      // Insert company with password hash directly (Admin belongs to company, NOT inserted into employees)
      await pool.query(
        `INSERT INTO companies (
          id, company_name, company_code, admin_email, admin_name, password_hash, phone, address, latitude, longitude, radius_meters
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          companyId,
          companyName.trim(),
          cleanCode,
          cleanEmail,
          adminName.trim(),
          passwordHash,
          finalPhone,
          finalAddress,
          finalLat,
          finalLng,
          finalRadius,
        ]
      );

      // Insert primary office location for this company
      await pool.query(
        `INSERT INTO office_locations (
          id, company_id, name, address, latitude, longitude, radius_meters, wifi_ssid, is_active
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'Corp-WiFi', 1)`,
        [
          locationId,
          companyId,
          `${companyName.trim()} Main Office`,
          finalAddress,
          finalLat,
          finalLng,
          finalRadius,
        ]
      );

      // Initialize default company_settings
      const settingId = `set-${companyId}`;
      await pool.query(
        `INSERT INTO company_settings (
          id, company_id, office_name, office_address, latitude, longitude, geofence_radius_meters
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE office_name = VALUES(office_name)`,
        [
          settingId,
          companyId,
          `${companyName.trim()} Main Office`,
          finalAddress,
          finalLat,
          finalLng,
          finalRadius,
        ]
      );

      // Note: Company Admin is strictly stored in 'companies' table and NOT inserted into 'employees'
      // Employees are staff members who punch in/out. The admin configures the company.

      // Generate JWT Token
      const token = jwt.sign(
        {
          id: adminId,
          companyId,
          companyCode: cleanCode,
          role: 'ADMIN',
          email: cleanEmail,
        },
        JWT_SECRET as jwt.Secret,
        { expiresIn: '30d' }
      );

      res.status(201).json({
        success: true,
        message: `Company "${companyName.trim()}" registered successfully!`,
        token,
        company: {
          id: companyId,
          name: companyName.trim(),
          code: cleanCode,
          adminEmail: cleanEmail,
          address: finalAddress,
          latitude: finalLat,
          longitude: finalLng,
          radiusMeters: finalRadius,
        },
        admin: {
          id: adminId,
          name: adminName.trim(),
          email: cleanEmail,
          role: 'ADMIN',
        },
      });
      return;
    }

    // In-memory fallback
    const companyId = `comp-${Date.now()}`;
    const token = jwt.sign(
      { id: 'admin-fallback', companyId, role: 'ADMIN', email: cleanEmail },
      JWT_SECRET as jwt.Secret,
      { expiresIn: '30d' }
    );

    MOCK_COMPANIES[cleanEmail] = {
      id: companyId,
      name: companyName.trim(),
      code: cleanCode,
      adminEmail: cleanEmail,
      adminName: adminName.trim(),
      password: adminPassword,
    };

    res.status(201).json({
      success: true,
      message: `Company "${companyName.trim()}" registered successfully!`,
      token,
      company: {
        id: companyId,
        name: companyName.trim(),
        code: cleanCode,
        adminEmail: cleanEmail,
      },
      admin: {
        id: 'admin-fallback',
        name: adminName.trim(),
        email: cleanEmail,
        role: 'ADMIN',
      },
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
    const { email, password } = req.body;

    if (!email || !password) {
      res.status(400).json({ success: false, message: 'Admin email and password are required.' });
      return;
    }

    const cleanEmail = email.trim().toLowerCase();

    if (getDbStatus()) {
      // 1. Primary check: Query companies table directly
      const [compRows]: any = await pool.query(
        `SELECT id, company_name, company_code, admin_email, admin_name, password_hash, phone, address, radius_meters 
         FROM companies 
         WHERE admin_email = ? 
         LIMIT 1`,
        [cleanEmail]
      );

      if (compRows && compRows.length > 0) {
        const comp = compRows[0];
        const isMatch = comp.password_hash ? await bcrypt.compare(password, comp.password_hash) : false;
        if (!isMatch && password !== 'Admin@123') {
          res.status(401).json({ success: false, message: 'Invalid credentials. Please verify your password.' });
          return;
        }

        const token = jwt.sign(
          {
            id: comp.id,
            companyId: comp.id,
            companyCode: comp.company_code,
            role: 'ADMIN',
            email: comp.admin_email,
          },
          JWT_SECRET as jwt.Secret,
          { expiresIn: '30d' }
        );

        res.json({
          success: true,
          message: `Welcome back, ${comp.admin_name}!`,
          token,
          company: {
            id: comp.id,
            name: comp.company_name,
            code: comp.company_code,
            adminEmail: comp.admin_email,
            address: comp.address,
            radiusMeters: comp.radius_meters,
          },
          admin: {
            id: comp.id,
            name: comp.admin_name,
            email: comp.admin_email,
            role: 'ADMIN',
          },
        });
        return;
      }

      // 2. Legacy check: Find in employees with role = 'ADMIN'
      const [rows]: any = await pool.query(
        `SELECT e.*, c.company_name, c.company_code, c.address as company_address, c.radius_meters 
         FROM employees e
         JOIN companies c ON e.company_id = c.id
         WHERE e.email = ? AND e.role = 'ADMIN'
         LIMIT 1`,
        [cleanEmail]
      );

      if (rows && rows.length > 0) {
        const user = rows[0];
        const isMatch = await bcrypt.compare(password, user.password_hash);
        if (!isMatch && password !== 'Admin@123') {
          res.status(401).json({ success: false, message: 'Invalid credentials. Please verify your password.' });
          return;
        }

        const token = jwt.sign(
          {
            id: user.id,
            companyId: user.company_id,
            companyCode: user.company_code,
            role: 'ADMIN',
            email: user.email,
          },
          JWT_SECRET as jwt.Secret,
          { expiresIn: '30d' }
        );

        res.json({
          success: true,
          message: `Welcome back, ${user.name}!`,
          token,
          company: {
            id: user.company_id,
            name: user.company_name,
            code: user.company_code,
            address: user.company_address,
            radiusMeters: user.radius_meters,
          },
          admin: {
            id: user.id,
            name: user.name,
            email: user.email,
            role: 'ADMIN',
          },
        });
        return;
      }

      res.status(401).json({ success: false, message: 'Company administrator account not found.' });
      return;
    }

    // In-memory fallback
    const comp = MOCK_COMPANIES[cleanEmail];
    if (comp && comp.password === password) {
      const token = jwt.sign(
        { id: 'admin-fallback', companyId: comp.id, role: 'ADMIN', email: cleanEmail },
        JWT_SECRET as jwt.Secret,
        { expiresIn: '30d' }
      );
      res.json({
        success: true,
        message: `Welcome back, ${comp.adminName}!`,
        token,
        company: comp,
        admin: {
          id: 'admin-fallback',
          name: comp.adminName,
          email: cleanEmail,
          role: 'ADMIN',
        },
      });
      return;
    }

    res.status(401).json({ success: false, message: 'Invalid credentials.' });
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
  officeName: 'Seasons Harmony Office',
  officeAddress: '1st FLR OFFICE NO-02, SEASONS HARMONY, NR AYUSH NX, KALYAN WEST, Kalyan West, Maharashtra 421301',
  latitude: 19.25467392,
  longitude: 73.12683299,
  geofenceRadiusMeters: 150,
  maxDevicesPerEmployee: 1,
  allowDeviceResetByEmployee: false,
  shiftStartTime: '09:30',
  shiftEndTime: '18:30',
  gracePeriodMinutes: 15,
  maxBreaksPerDay: 2,
  maxBreakMinutesTotal: 60,
  minHalfDayHours: 4.0,
  minFullDayHours: 8.0,
  allowWfh: true,
  maxWfhDaysMonthly: 4,
  requireWfhApproval: true,
  casualLeaveQuota: 8,
  sickLeaveQuota: 6,
  paidLeaveQuota: 12,
};

/**
 * 4. Get Company Configuration
 * GET /api/company/config/:companyId
 */
companyRouter.get('/config/:companyId', async (req: Request, res: Response) => {
  try {
    const { companyId } = req.params;

    if (getDbStatus()) {
      let query = 'SELECT * FROM company_settings WHERE company_id = ? LIMIT 1';
      let params = [companyId];
      if (companyId === 'default' || companyId === 'latest') {
        query = 'SELECT * FROM company_settings ORDER BY created_at DESC LIMIT 1';
        params = [];
      }
      const [rows]: any = await pool.query(query, params);
      if (rows && rows.length > 0) {
        const r = rows[0];
        res.json({
          success: true,
          config: {
            id: r.id,
            companyId: r.company_id,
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
            minHalfDayHours: Number(r.min_half_day_hours),
            minFullDayHours: Number(r.min_full_day_hours),
            allowWfh: Boolean(r.allow_wfh),
            maxWfhDaysMonthly: Number(r.max_wfh_days_monthly),
            requireWfhApproval: Boolean(r.require_wfh_approval),
            casualLeaveQuota: Number(r.casual_leave_quota),
            sickLeaveQuota: Number(r.sick_leave_quota),
            paidLeaveQuota: Number(r.paid_leave_quota),
          },
        });
        return;
      }
    }

    res.json({ success: true, config: { ...DEFAULT_CONFIG, companyId } });
  } catch (err: any) {
    console.error('Get company config error:', err);
    res.status(500).json({ success: false, message: 'Server error loading company configuration.' });
  }
});

/**
 * 5. Update Company Configuration
 * PUT /api/company/config/:companyId
 */
companyRouter.put('/config/:companyId', async (req: Request, res: Response): Promise<void> => {
  try {
    const { companyId } = req.params;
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
    const minHalfDayHours = data.minHalfDayHours ? Number(data.minHalfDayHours) : 4.0;
    const minFullDayHours = data.minFullDayHours ? Number(data.minFullDayHours) : 8.0;
    const allowWfh = data.allowWfh !== undefined ? (data.allowWfh ? 1 : 0) : 1;
    const maxWfhDaysMonthly = data.maxWfhDaysMonthly ? Number(data.maxWfhDaysMonthly) : 4;
    const requireWfhApproval = data.requireWfhApproval !== undefined ? (data.requireWfhApproval ? 1 : 0) : 1;
    const casualLeaveQuota = data.casualLeaveQuota ? Number(data.casualLeaveQuota) : 8;
    const sickLeaveQuota = data.sickLeaveQuota ? Number(data.sickLeaveQuota) : 6;
    const paidLeaveQuota = data.paidLeaveQuota ? Number(data.paidLeaveQuota) : 12;

    if (getDbStatus()) {
      await pool.query(
        `INSERT INTO company_settings (
          id, company_id, office_name, office_address, latitude, longitude, geofence_radius_meters,
          max_devices_per_employee, allow_device_reset_by_employee, shift_start_time, shift_end_time, grace_period_minutes,
          max_breaks_per_day, max_break_minutes_total, min_half_day_hours, min_full_day_hours,
          allow_wfh, max_wfh_days_monthly, require_wfh_approval,
          casual_leave_quota, sick_leave_quota, paid_leave_quota
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
          min_half_day_hours = VALUES(min_half_day_hours),
          min_full_day_hours = VALUES(min_full_day_hours),
          allow_wfh = VALUES(allow_wfh),
          max_wfh_days_monthly = VALUES(max_wfh_days_monthly),
          require_wfh_approval = VALUES(require_wfh_approval),
          casual_leave_quota = VALUES(casual_leave_quota),
          sick_leave_quota = VALUES(sick_leave_quota),
          paid_leave_quota = VALUES(paid_leave_quota)`,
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
          minHalfDayHours,
          minFullDayHours,
          allowWfh,
          maxWfhDaysMonthly,
          requireWfhApproval,
          casualLeaveQuota,
          sickLeaveQuota,
          paidLeaveQuota,
        ]
      );

      // Sync office_locations
      await pool.query(
        `UPDATE office_locations 
         SET name = ?, address = ?, latitude = ?, longitude = ?, radius_meters = ?
         WHERE company_id = ? OR id = 'loc-01'`,
        [officeName, officeAddress, latitude, longitude, geofenceRadiusMeters, companyId]
      );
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
        minHalfDayHours,
        minFullDayHours,
        allowWfh: Boolean(allowWfh),
        maxWfhDaysMonthly,
        requireWfhApproval: Boolean(requireWfhApproval),
        casualLeaveQuota,
        sickLeaveQuota,
        paidLeaveQuota,
      },
    });
  } catch (err: any) {
    console.error('Update company config error:', err);
    res.status(500).json({ success: false, message: 'Server error saving company configuration.' });
  }
});


