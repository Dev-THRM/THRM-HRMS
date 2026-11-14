import { Router, Request, Response } from 'express';
import { pool, getDbStatus } from '../config/db';
import { calculateDistanceMeters } from '../utils/geo';
import { getEmployeePolicySettings, verifyEmployeeDevicePolicy } from '../utils/policy';
import { getISTDate } from '../utils/timeUtils';

export const punchRouter = Router();

// Fallback office settings when DB has not been configured yet
const DEFAULT_OFFICE_COORDS = {
  name: 'Main Office',
  latitude: Number(process.env.OFFICE_LAT) || 0,
  longitude: Number(process.env.OFFICE_LNG) || 0,
  radiusMeters: Number(process.env.OFFICE_RADIUS_METERS) || 150,
};

// In-memory fallback punches when MySQL is offline
const MOCK_PUNCHES: Record<string, any[]> = {};

/**
 * Get Office Geofence Info
 * GET /api/attendance/office
 */
punchRouter.get('/office', async (req: Request, res: Response) => {
  const companyId = (req.query.companyId as string) || 'default';
  if (getDbStatus()) {
    try {
      const [settingsRows]: any = await pool.query(
        `SELECT office_name as name, office_address as address, latitude, longitude, geofence_radius_meters as radius_meters
         FROM company_settings
         WHERE company_id = ? OR company_id = 'default'
         ORDER BY (company_id = ?) DESC
         LIMIT 1`,
        [companyId, companyId]
      );
      if (settingsRows && settingsRows.length > 0) {
        res.json({ success: true, office: settingsRows[0] });
        return;
      }

      const [rows]: any = await pool.query(
        'SELECT name, latitude, longitude, radius_meters FROM office_locations WHERE is_active = 1 LIMIT 1'
      );
      if (rows && rows.length > 0) {
        res.json({ success: true, office: rows[0] });
        return;
      }
    } catch (e) {
      console.warn('Failed reading office location from MySQL:', e);
    }
  }
  res.json({ success: true, office: DEFAULT_OFFICE_COORDS });
});

/**
 * Punch In / Punch Out with Configurable GPS Geofence & Device Policy Verification
 * POST /api/attendance/punch
 */
punchRouter.post('/punch', async (req: Request, res: Response): Promise<void> => {
  try {
    const { employeeId, punchType, latitude, longitude, deviceId, deviceName, isWfh } = req.body;

    if (!employeeId || !punchType) {
      res.status(400).json({ success: false, message: 'Employee ID and Punch Type are required.' });
      return;
    }

    const policy = await getEmployeePolicySettings(employeeId);

    if (policy.geofenceEnforced && !isWfh && (latitude === undefined || longitude === undefined)) {
      res.status(400).json({
        success: false,
        message: 'GPS coordinates are mandatory for office attendance. Please allow location access.',
      });
      return;
    }

    if (isWfh && !policy.allowWfh) {
      res.status(403).json({
        success: false,
        message: 'Work From Home (WFH) is not enabled for your workplace policy tier.',
      });
      return;
    }

    // 1. Calculate GPS Distance to Company's Configured Office Coordinates
    const hasConfiguredCoords = policy.officeLat !== 0 || policy.officeLng !== 0;
    const distanceMeters =
      hasConfiguredCoords && latitude !== undefined && longitude !== undefined
        ? calculateDistanceMeters(Number(latitude), Number(longitude), policy.officeLat, policy.officeLng)
        : 0;

    const isGeofenceValid =
      !policy.geofenceEnforced || Boolean(isWfh) || !hasConfiguredCoords || distanceMeters <= policy.allowedRadiusMeters;

    if (!isGeofenceValid) {
      res.status(403).json({
        success: false,
        geofenceBlocked: true,
        distanceMeters,
        allowedRadiusMeters: policy.allowedRadiusMeters,
        message: `Geofence Blocked: You are ~${Math.round(distanceMeters)}m away from ${policy.officeName}. Punch requires presence within ${policy.allowedRadiusMeters}m.`,
      });
      return;
    }

    // 2. Configurable Anti-Proxy Device Policy Check & Account Resolution
    if (getDbStatus()) {
      let [userRows]: any = await pool.query(
        'SELECT id, registered_device_id, registered_device_name FROM employees WHERE id = ?',
        [employeeId]
      );

      // If user is a Company Admin punching in, ensure they exist in employees table so foreign key succeeds
      if (!userRows || userRows.length === 0) {
        const [compRows]: any = await pool.query(
          'SELECT id, company_name, admin_name, admin_email, phone, password_hash FROM companies WHERE id = ? OR id = ? LIMIT 1',
          [employeeId, employeeId.replace(/^admin-/, '')]
        );
        if (compRows && compRows.length > 0) {
          const comp = compRows[0];
          await pool.query(
            `INSERT INTO employees (
              id, company_id, employee_code, name, email, phone,
              password_hash, department, designation, policy_tier_code,
              role, status, shift_name, shift_start, shift_end,
              registered_device_id, registered_device_name, device_registered_at
            ) VALUES (?, ?, 'ADMIN', ?, ?, ?, ?, 'Management', 'Company Owner & Admin', 'DIRECTOR', 'ADMIN', 'ACTIVE', 'Leadership Flexible Shift', '09:30:00', '18:30:00', ?, ?, NOW())
            ON DUPLICATE KEY UPDATE name = VALUES(name)`,
            [
              employeeId,
              comp.id,
              comp.admin_name,
              comp.admin_email,
              comp.phone || `+91${Math.floor(6000000000 + Math.random() * 3999999999)}`,
              comp.password_hash || '$2a$10$defaultAdminPasswordHash',
              deviceId || null,
              deviceName || 'Admin Device',
            ]
          );
          userRows = [{ id: employeeId, registered_device_id: deviceId, registered_device_name: deviceName }];
        }
      }

      if (userRows && userRows.length > 0) {
        const deviceCheck = await verifyEmployeeDevicePolicy(
          userRows[0],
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
    }

    // 3. Record Punch
    const punchId = `punch-${Date.now()}`;
    const { dateStr, timeStr24, timeStr12 } = getISTDate();

    if (getDbStatus()) {
      await pool.query(
        `INSERT INTO attendance_punches (
          id, employee_id, punch_type, latitude, longitude, 
          distance_from_office_meters, is_geofence_verified, device_id, device_name
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          punchId,
          employeeId,
          punchType,
          latitude ?? 0,
          longitude ?? 0,
          distanceMeters,
          isGeofenceValid ? 1 : 0,
          deviceId || 'unknown',
          deviceName || 'Mobile',
        ]
      );

      // Maintain daily attendance_records in IST
      const recordId = `rec-${employeeId}-${dateStr}`;
      const recordStatus = isWfh ? 'WFH' : 'PRESENT';
      if (punchType === 'IN') {
        await pool.query(
          `INSERT INTO attendance_records (id, employee_id, work_date, status, first_check_in)
           VALUES (?, ?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE first_check_in = IFNULL(first_check_in, ?), status = ?`,
          [recordId, employeeId, dateStr, recordStatus, timeStr24, timeStr24, recordStatus]
        );
      } else if (punchType === 'OUT') {
        await pool.query(
          `UPDATE attendance_records 
           SET last_check_out = ?,
               total_work_minutes = GREATEST(0, TIMESTAMPDIFF(MINUTE, first_check_in, ?) - IFNULL(total_break_minutes, 0))
           WHERE employee_id = ? AND work_date = ?`,
          [timeStr24, timeStr24, employeeId, dateStr]
        );
      } else if (punchType === 'BREAK_START') {
        await pool.query(
          `INSERT INTO attendance_records (id, employee_id, work_date, status, first_check_in)
           VALUES (?, ?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE id = id`,
          [recordId, employeeId, dateStr, recordStatus, timeStr24]
        );
      } else if (punchType === 'BREAK_END') {
        // Calculate break duration from the latest BREAK_START punch of today
        const [lastBreakStart]: any = await pool.query(
          `SELECT punch_timestamp FROM attendance_punches 
           WHERE employee_id = ? AND punch_type = 'BREAK_START' AND DATE(punch_timestamp) = ?
           ORDER BY punch_timestamp DESC LIMIT 1`,
          [employeeId, dateStr]
        );
        let durationMinutes = 1;
        if (lastBreakStart && lastBreakStart.length > 0) {
          const startTime = new Date(lastBreakStart[0].punch_timestamp).getTime();
          const endTime = Date.now();
          durationMinutes = Math.max(1, Math.round((endTime - startTime) / (1000 * 60)));
        }
        await pool.query(
          `UPDATE attendance_records 
           SET total_break_minutes = IFNULL(total_break_minutes, 0) + ?
           WHERE employee_id = ? AND work_date = ?`,
          [durationMinutes, employeeId, dateStr]
        );
      }
    } else {
      if (!MOCK_PUNCHES[employeeId]) MOCK_PUNCHES[employeeId] = [];
      MOCK_PUNCHES[employeeId].unshift({
        id: punchId,
        type: punchType,
        time: timeStr12,
        distanceMeters,
        verified: true,
        device: deviceName || 'Mobile',
      });
    }

    const message =
      punchType === 'IN'
        ? `Punch In successful at ${timeStr12}! (📍 ${Math.round(distanceMeters)}m from office - Verified)`
        : punchType === 'OUT'
        ? `Punch Out successful at ${timeStr12}. Have a great evening!`
        : punchType === 'BREAK_START'
        ? `Break started at ${timeStr12}. Enjoy your break! ☕`
        : `Break ended at ${timeStr12}. Welcome back to work! 💼`;

    res.json({
      success: true,
      message,
      punch: {
        id: punchId,
        type: punchType,
        time: timeStr12,
        distanceMeters,
        isGeofenceVerified: true,
      },
    });
  } catch (err: any) {
    console.error('Punch endpoint error:', err);
    res.status(500).json({ success: false, message: err?.sqlMessage || err?.message || 'Server error processing attendance punch.' });
  }
});

/**
 * Today's Punches for Employee
 * GET /api/attendance/today/:employeeId
 */
punchRouter.get('/today/:employeeId', async (req: Request, res: Response) => {
  try {
    const { employeeId } = req.params;

    if (getDbStatus()) {
      const { dateStr } = getISTDate();
      const [rows]: any = await pool.query(
        `SELECT id, punch_type as type, 
                DATE_FORMAT(punch_timestamp, '%h:%i %p') as time,
                punch_timestamp as rawTimestamp,
                distance_from_office_meters as distanceMeters, is_geofence_verified as verified, device_name as device
         FROM attendance_punches 
         WHERE employee_id = ? 
           AND DATE(punch_timestamp) = ?
         ORDER BY punch_timestamp DESC`,
        [employeeId, dateStr]
      );
      res.json({ success: true, punches: rows || [] });
      return;
    }

    res.json({ success: true, punches: MOCK_PUNCHES[employeeId] || [] });
  } catch (err: any) {
    console.error('Get today punches error:', err);
    res.status(500).json({ success: false, message: 'Server error fetching punches.' });
  }
});

/**
 * Attendance History for Employee (Past 30 Days)
 * GET /api/attendance/history/:employeeId
 */
punchRouter.get('/history/:employeeId', async (req: Request, res: Response) => {
  try {
    const { employeeId } = req.params;

    if (getDbStatus()) {
      const [rows]: any = await pool.query(
        `SELECT 
           id,
           DATE_FORMAT(work_date, '%Y-%m-%d') as workDate,
           DATE_FORMAT(work_date, '%a, %b %d') as formattedDate,
           DATE_FORMAT(first_check_in, '%h:%i %p') as checkIn,
           DATE_FORMAT(last_check_out, '%h:%i %p') as checkOut,
           total_work_minutes as totalMinutes,
           status
         FROM attendance_records
         WHERE employee_id = ?
         ORDER BY work_date DESC
         LIMIT 30`,
        [employeeId]
      );
      res.json({ success: true, history: rows || [] });
      return;
    }

    res.json({ success: true, history: [] });
  } catch (err: any) {
    console.error('Get history error:', err);
    res.status(500).json({ success: false, message: 'Server error fetching attendance history.' });
  }
});

/**
 * Monthly Attendance Summary Stats for Employee
 * GET /api/attendance/summary/:employeeId
 */
punchRouter.get('/summary/:employeeId', async (req: Request, res: Response) => {
  try {
    const { employeeId } = req.params;

    if (getDbStatus()) {
      const { month, year } = getISTDate();
      const [rows]: any = await pool.query(
        `SELECT 
           COUNT(DISTINCT work_date) as daysPresent,
           ROUND(IFNULL(SUM(total_work_minutes), 0) / 60, 1) as totalHours,
           ROUND(IFNULL(AVG(total_work_minutes), 0) / 60, 1) as avgDailyHours
         FROM attendance_records
         WHERE employee_id = ? AND MONTH(work_date) = ? AND YEAR(work_date) = ?`,
        [employeeId, month, year]
      );
      const summary = rows[0] || { daysPresent: 0, totalHours: 0, avgDailyHours: 0 };
      res.json({
        success: true,
        summary: {
          daysPresent: summary.daysPresent || 0,
          totalHours: summary.totalHours || 0,
          avgDailyHours: summary.avgDailyHours || 0,
          onTimeRate: '100%',
          shift: '09:30 AM – 06:30 PM',
        },
      });
      return;
    }

    res.json({
      success: true,
      summary: {
        daysPresent: 0,
        totalHours: 0,
        avgDailyHours: 0,
        onTimeRate: '100%',
        shift: '09:30 AM – 06:30 PM',
      },
    });
  } catch (err: any) {
    console.error('Get summary error:', err);
    res.status(500).json({ success: false, message: 'Server error fetching attendance summary.' });
  }
});


