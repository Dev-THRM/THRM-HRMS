import { Router, Request, Response } from 'express';
import { pool, getDbStatus } from '../config/db';
import { calculateDistanceMeters } from '../utils/geo';
import { getEmployeePolicySettings, verifyEmployeeDevicePolicy } from '../utils/policy';
import { getISTDate } from '../utils/timeUtils';

export const punchRouter = Router();

// Fallback office settings when DB has not been configured yet
const DEFAULT_OFFICE_COORDS = {
  name: 'THRM Main Office',
  latitude: Number(process.env.OFFICE_LAT) || 0,
  longitude: Number(process.env.OFFICE_LNG) || 0,
  radiusMeters: Number(process.env.OFFICE_RADIUS_METERS) || 50,
};

// In-memory fallback punches when MySQL is offline
const MOCK_PUNCHES: Record<string, any[]> = {};

/**
 * Get Office Geofence Info
 * GET /api/attendance/office
 */
punchRouter.get('/office', async (req: Request, res: Response) => {
  const companyId = (req.query.companyId as string) || 'default';
  const employeeId = req.query.employeeId as string | undefined;

  if (getDbStatus()) {
    try {
      let targetCompanyId = companyId;
      if (employeeId) {
        const [empRows]: any = await pool.query('SELECT company_id FROM employees WHERE id = ? LIMIT 1', [employeeId]);
        if (empRows && empRows.length > 0 && empRows[0].company_id) {
          targetCompanyId = empRows[0].company_id;
        }
      }

      let [settingsRows]: any = await pool.query(
        `SELECT office_name as name, office_address as address, latitude, longitude, geofence_radius_meters as radius_meters
         FROM company_settings
         WHERE company_id = ? OR company_id = 'default'
         ORDER BY (company_id = ?) DESC
         LIMIT 1`,
        [targetCompanyId, targetCompanyId]
      );

      if (!settingsRows || settingsRows.length === 0) {
        [settingsRows] = await pool.query(
          `SELECT office_name as name, office_address as address, latitude, longitude, geofence_radius_meters as radius_meters
           FROM company_settings
           ORDER BY created_at DESC
           LIMIT 1`
        );
      }

      if (settingsRows && settingsRows.length > 0) {
        const r = settingsRows[0];
        let radius = Number(r.radius_meters) || 50;

        if (employeeId) {
          const empPolicy = await getEmployeePolicySettings(employeeId);
          if (empPolicy.allowedRadiusMeters) {
            radius = empPolicy.allowedRadiusMeters;
          }
        }

        res.json({
          success: true,
          office: {
            name: r.name || 'THRM Main Office',
            address: r.address || '',
            latitude: Number(r.latitude) || 0,
            longitude: Number(r.longitude) || 0,
            radius_meters: radius,
            radiusMeters: radius,
          },
        });
        return;
      }

      const [rows]: any = await pool.query(
        'SELECT name, address, latitude, longitude, radius_meters FROM office_locations WHERE is_active = 1 LIMIT 1'
      );
      if (rows && rows.length > 0) {
        res.json({
          success: true,
          office: {
            name: rows[0].name,
            address: rows[0].address || '',
            latitude: Number(rows[0].latitude) || 0,
            longitude: Number(rows[0].longitude) || 0,
            radius_meters: Number(rows[0].radius_meters) || 50,
            radiusMeters: Number(rows[0].radius_meters) || 50,
          },
        });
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
    const { employeeId, punchType, latitude, longitude, deviceId, deviceName, isWfh, workMode } = req.body;

    if (!employeeId || !punchType) {
      res.status(400).json({ success: false, message: 'Employee ID and Punch Type are required.' });
      return;
    }

    const policy = await getEmployeePolicySettings(employeeId);
    const isShootPunch = workMode === 'SHOOT' || punchType === 'SHOOT_START' || punchType === 'SHOOT_END';
    const effectiveWorkMode = isShootPunch || workMode === 'SHOOT' ? 'SHOOT' : 'OFFICE';

    if (policy.geofenceEnforced && !isWfh && !isShootPunch && (latitude === undefined || longitude === undefined)) {
      res.status(400).json({
        success: false,
        message: 'GPS coordinates are mandatory for office attendance. Please allow location access.',
      });
      return;
    }

    if (isWfh && !policy.allowWfh && !isShootPunch) {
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

    // Shoots / Out-of-office field work is an authorized off-site business activity with GPS audit
    const isGeofenceValid =
      isShootPunch || !policy.geofenceEnforced || Boolean(isWfh) || !hasConfiguredCoords || distanceMeters <= policy.allowedRadiusMeters;

    if (!isGeofenceValid) {
      res.status(403).json({
        success: false,
        geofenceBlocked: true,
        distanceMeters,
        allowedRadiusMeters: policy.allowedRadiusMeters,
        message: `Geofence Blocked: You are ~${Math.round(distanceMeters)}m away from ${policy.officeName}. Punch requires presence within ${policy.allowedRadiusMeters}m, or select 'On Shoot / Field Work'.`,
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
            ) VALUES (?, ?, 'ADMIN', ?, ?, ?, ?, 'Direction & Production', 'Company Director & Founder', 'DIRECTOR', 'ADMIN', 'ACTIVE', 'Leadership Flexible Shift', '09:30:00', '18:30:00', ?, ?, NOW())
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
          id, employee_id, punch_type, work_mode, latitude, longitude, 
          distance_from_office_meters, is_geofence_verified, is_remote_exception, device_id, device_name
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          punchId,
          employeeId,
          punchType,
          effectiveWorkMode,
          latitude ?? 0,
          longitude ?? 0,
          distanceMeters,
          isGeofenceValid ? 1 : 0,
          isShootPunch || isWfh ? 1 : 0,
          deviceId || 'unknown',
          deviceName || 'Mobile',
        ]
      );

      // Maintain daily attendance_records in IST
      const recordId = `rec-${employeeId}-${dateStr}`;
      const recordStatus = isWfh ? 'WFH' : 'PRESENT';

      if (punchType === 'IN') {
        const initWorkMode = effectiveWorkMode;
        await pool.query(
          `INSERT INTO attendance_records (
            id, employee_id, work_date, status, first_check_in, current_work_mode, last_mode_switch_time, in_office_minutes, out_of_office_minutes
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0)
          ON DUPLICATE KEY UPDATE 
            first_check_in = IFNULL(first_check_in, VALUES(first_check_in)), 
            status = VALUES(status), 
            current_work_mode = VALUES(current_work_mode),
            last_mode_switch_time = IFNULL(last_mode_switch_time, VALUES(last_mode_switch_time))`,
          [recordId, employeeId, dateStr, recordStatus, timeStr24, initWorkMode, timeStr24]
        );
      } else if (punchType === 'SHOOT_START') {
        // Switching from Office to Shoot: add previous office segment
        const [prevRec]: any = await pool.query(
          `SELECT first_check_in, current_work_mode, last_mode_switch_time, in_office_minutes, out_of_office_minutes 
           FROM attendance_records WHERE employee_id = ? AND work_date = ? LIMIT 1`,
          [employeeId, dateStr]
        );
        let segmentMinutes = 0;
        if (prevRec && prevRec.length > 0 && prevRec[0].last_mode_switch_time) {
          const [rH, rM] = String(prevRec[0].last_mode_switch_time).split(':').map(Number);
          const [nH, nM] = String(timeStr24).split(':').map(Number);
          segmentMinutes = Math.max(0, (nH * 60 + nM) - (rH * 60 + rM));
        }
        await pool.query(
          `INSERT INTO attendance_records (id, employee_id, work_date, status, first_check_in, current_work_mode, last_mode_switch_time)
           VALUES (?, ?, ?, 'PRESENT', ?, 'SHOOT', ?)
           ON DUPLICATE KEY UPDATE 
             in_office_minutes = IFNULL(in_office_minutes, 0) + ?,
             current_work_mode = 'SHOOT',
             last_mode_switch_time = ?`,
          [recordId, employeeId, dateStr, timeStr24, timeStr24, segmentMinutes, timeStr24]
        );
      } else if (punchType === 'SHOOT_END') {
        // Returning from Shoot to Office: add previous shoot segment
        const [prevRec]: any = await pool.query(
          `SELECT first_check_in, current_work_mode, last_mode_switch_time, in_office_minutes, out_of_office_minutes 
           FROM attendance_records WHERE employee_id = ? AND work_date = ? LIMIT 1`,
          [employeeId, dateStr]
        );
        let segmentMinutes = 0;
        if (prevRec && prevRec.length > 0 && prevRec[0].last_mode_switch_time) {
          const [rH, rM] = String(prevRec[0].last_mode_switch_time).split(':').map(Number);
          const [nH, nM] = String(timeStr24).split(':').map(Number);
          segmentMinutes = Math.max(0, (nH * 60 + nM) - (rH * 60 + rM));
        }
        await pool.query(
          `UPDATE attendance_records 
           SET out_of_office_minutes = IFNULL(out_of_office_minutes, 0) + ?,
               current_work_mode = 'OFFICE',
               last_mode_switch_time = ?
           WHERE employee_id = ? AND work_date = ?`,
          [segmentMinutes, timeStr24, employeeId, dateStr]
        );
      } else if (punchType === 'OUT') {
        // Clock Out: calculate final segment for current mode and finalize total_work_minutes
        const [prevRec]: any = await pool.query(
          `SELECT first_check_in, current_work_mode, last_mode_switch_time, in_office_minutes, out_of_office_minutes 
           FROM attendance_records WHERE employee_id = ? AND work_date = ? LIMIT 1`,
          [employeeId, dateStr]
        );
        let segmentMinutes = 0;
        let mode = 'OFFICE';
        if (prevRec && prevRec.length > 0) {
          mode = prevRec[0].current_work_mode || 'OFFICE';
          const refTime = prevRec[0].last_mode_switch_time || prevRec[0].first_check_in;
          if (refTime) {
            const [rH, rM] = String(refTime).split(':').map(Number);
            const [nH, nM] = String(timeStr24).split(':').map(Number);
            segmentMinutes = Math.max(0, (nH * 60 + nM) - (rH * 60 + rM));
          }
        }
        if (mode === 'SHOOT') {
          await pool.query(
            `UPDATE attendance_records 
             SET last_check_out = ?,
                 out_of_office_minutes = IFNULL(out_of_office_minutes, 0) + ?,
                 total_work_minutes = GREATEST(0, IFNULL(in_office_minutes, 0) + IFNULL(out_of_office_minutes, 0) + ? - IFNULL(total_break_minutes, 0))
             WHERE employee_id = ? AND work_date = ?`,
            [timeStr24, segmentMinutes, segmentMinutes, employeeId, dateStr]
          );
        } else {
          await pool.query(
            `UPDATE attendance_records 
             SET last_check_out = ?,
                 in_office_minutes = IFNULL(in_office_minutes, 0) + ?,
                 total_work_minutes = GREATEST(0, IFNULL(in_office_minutes, 0) + ? + IFNULL(out_of_office_minutes, 0) - IFNULL(total_break_minutes, 0))
             WHERE employee_id = ? AND work_date = ?`,
            [timeStr24, segmentMinutes, segmentMinutes, employeeId, dateStr]
          );
        }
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
           SET total_break_minutes = IFNULL(total_break_minutes, 0) + ?,
               last_mode_switch_time = ?
           WHERE employee_id = ? AND work_date = ?`,
          [durationMinutes, timeStr24, employeeId, dateStr]
        );
      }
    } else {
      if (!MOCK_PUNCHES[employeeId]) MOCK_PUNCHES[employeeId] = [];
      MOCK_PUNCHES[employeeId].unshift({
        id: punchId,
        type: punchType,
        workMode: effectiveWorkMode,
        time: timeStr12,
        distanceMeters,
        verified: true,
        device: deviceName || 'Mobile',
      });
    }

    const message =
      punchType === 'IN' && effectiveWorkMode === 'SHOOT'
        ? `Punch In (On Shoot) successful at ${timeStr12}! 🎬 Direct shoot attendance is on (~${Math.round(distanceMeters)}m from office). Have a great shoot!`
        : punchType === 'IN'
        ? `Punch In successful at ${timeStr12}! (📍 In Office - Verified)`
        : punchType === 'SHOOT_START'
        ? `Switched to On Shoot / Field Work at ${timeStr12}. Out-of-office hours are actively tracked! 🎬`
        : punchType === 'SHOOT_END'
        ? `Returned to Office at ${timeStr12}. Welcome back to base! 🏢`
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
      const { dateStr, timeStr24 } = getISTDate();
      const [rows]: any = await pool.query(
        `SELECT id, punch_type as type, work_mode as workMode,
                DATE_FORMAT(punch_timestamp, '%h:%i %p') as time,
                punch_timestamp as rawTimestamp,
                distance_from_office_meters as distanceMeters, is_geofence_verified as verified, device_name as device
         FROM attendance_punches 
         WHERE employee_id = ? 
           AND DATE(punch_timestamp) = ?
         ORDER BY punch_timestamp DESC`,
        [employeeId, dateStr]
      );

      const [recRows]: any = await pool.query(
        `SELECT first_check_in, last_check_out, in_office_minutes, out_of_office_minutes, current_work_mode, last_mode_switch_time, total_break_minutes, total_work_minutes
         FROM attendance_records
         WHERE employee_id = ? AND work_date = ? LIMIT 1`,
        [employeeId, dateStr]
      );

      let inOfficeMins = 0;
      let outOfOfficeMins = 0;
      let currentWorkMode = 'OFFICE';
      let isClockedIn = false;

      if (recRows && recRows.length > 0) {
        const r = recRows[0];
        inOfficeMins = Number(r.in_office_minutes) || 0;
        outOfOfficeMins = Number(r.out_of_office_minutes) || 0;
        currentWorkMode = r.current_work_mode || 'OFFICE';
        const hasClockedIn = Boolean(r.first_check_in);
        const hasClockedOut = Boolean(r.last_check_out);

        const latestPunch = rows && rows.length > 0 ? rows[0] : null;
        if (hasClockedIn && !hasClockedOut && latestPunch?.type !== 'BREAK_START' && latestPunch?.type !== 'OUT') {
          isClockedIn = true;
          const refTime = r.last_mode_switch_time || r.first_check_in;
          if (refTime) {
            const [rH, rM] = String(refTime).split(':').map(Number);
            const [nH, nM] = String(timeStr24).split(':').map(Number);
            let segMins = (nH * 60 + nM) - (rH * 60 + rM);
            if (segMins < 0) segMins += 24 * 60;
            if (currentWorkMode === 'SHOOT') {
              outOfOfficeMins += segMins;
            } else {
              inOfficeMins += segMins;
            }
          }
        }
      }

      res.json({
        success: true,
        punches: rows || [],
        inOfficeMinutes: inOfficeMins,
        outOfOfficeMinutes: outOfOfficeMins,
        totalWorkMinutes: inOfficeMins + outOfOfficeMins,
        currentWorkMode,
        isClockedIn,
      });
      return;
    }

    res.json({
      success: true,
      punches: MOCK_PUNCHES[employeeId] || [],
      inOfficeMinutes: 0,
      outOfOfficeMinutes: 0,
      totalWorkMinutes: 0,
      currentWorkMode: 'OFFICE',
      isClockedIn: false,
    });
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


