import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import { pool, getDbStatus } from '../config/db';
import { calculateDistanceMeters } from '../utils/geo';
import { getEmployeePolicySettings, verifyEmployeeDevicePolicy } from '../utils/policy';
import { getISTDate, formatTo12Hour } from '../utils/timeUtils';
import { sendDirectorApprovalEmail } from '../utils/mailer';

export const punchRouter = Router();

// Fallback office settings when DB has not been configured yet
const DEFAULT_OFFICE_COORDS = {
  name: 'THRM Main Office',
  latitude: Number(process.env.OFFICE_LAT) || 19.25265335,
  longitude: Number(process.env.OFFICE_LNG) || 73.13449770,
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
    const { employeeId, punchType, latitude, longitude, deviceId, deviceName, isWfh, workMode, reason, note, approvalType: reqApprovalType } = req.body;
    const punchReason = (reason || note || '').trim();

    if (!employeeId || !punchType) {
      res.status(400).json({ success: false, message: 'Employee ID and Punch Type are required.' });
      return;
    }

    const isShootPunch = workMode === 'SHOOT' || punchType === 'SHOOT_START' || punchType === 'SHOOT_END';
    const effectiveWorkMode = isShootPunch || workMode === 'SHOOT' ? 'SHOOT' : 'OFFICE';

    // 1. Resolve Employee / Admin Account
    let userRows: any[] = [];
    if (getDbStatus()) {
      const [queriedUsers]: any = await pool.query(
        'SELECT id, name, email, employee_code, department, designation, role, policy_tier_code, registered_device_id, registered_device_name FROM employees WHERE id = ?',
        [employeeId]
      );
      userRows = queriedUsers || [];

      // If user is a Company Admin punching in, ensure they exist in employees table so foreign key succeeds
      if (!userRows || userRows.length === 0) {
        const [compRows]: any = await pool.query(
          'SELECT id, company_name, admin_name, admin_email, phone, password_hash FROM companies WHERE id = ? OR id = ? OR admin_email = ? LIMIT 1',
          [employeeId, employeeId.replace(/^admin-/, ''), employeeId]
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
          userRows = [{
            id: employeeId,
            name: comp.admin_name,
            email: comp.admin_email,
            employee_code: 'ADMIN',
            department: 'Direction & Production',
            designation: 'Company Director & Founder',
            role: 'ADMIN',
            policy_tier_code: 'DIRECTOR',
            registered_device_id: deviceId,
            registered_device_name: deviceName,
          }];
        }
      }
    }

    const emp = userRows && userRows.length > 0 ? userRows[0] : null;
    const isDirector =
      (emp?.email && emp.email.toLowerCase().trim() === 'snehadewani07@gmail.com') ||
      emp?.role === 'ADMIN' ||
      emp?.policy_tier_code === 'DIRECTOR' ||
      (emp?.designation && emp.designation.toLowerCase().includes('director'));

    // 2. Resolve Policy Settings
    const policy = await getEmployeePolicySettings(employeeId);
    if (isDirector) {
      policy.geofenceEnforced = false;
      policy.allowWfh = true;
      policy.maxDevicesPerEmployee = 99;
    }

    // 3. Robust Geofence & Location Resolution (Never drop a punch due to device GPS quirks)
    const officeLat = policy.officeLat || DEFAULT_OFFICE_COORDS.latitude || 19.25265335;
    const officeLng = policy.officeLng || DEFAULT_OFFICE_COORDS.longitude || 73.12683299;
    const hasConfiguredCoords = officeLat !== 0 && officeLng !== 0;

    const numLat = latitude !== undefined && latitude !== null && !isNaN(Number(latitude)) && Number(latitude) !== 0 ? Number(latitude) : undefined;
    const numLng = longitude !== undefined && longitude !== null && !isNaN(Number(longitude)) && Number(longitude) !== 0 ? Number(longitude) : undefined;
    const isGpsMissing = numLat === undefined || numLng === undefined;

    const effectiveLat = numLat !== undefined ? numLat : officeLat;
    const effectiveLng = numLng !== undefined ? numLng : officeLng;

    const distanceMeters =
      !isGpsMissing && hasConfiguredCoords
        ? calculateDistanceMeters(effectiveLat, effectiveLng, officeLat, officeLng)
        : 0;

    const allowedRadius = policy.allowedRadiusMeters || DEFAULT_OFFICE_COORDS.radiusMeters || 150;
    const isWithinRadius = distanceMeters <= allowedRadius;

    let isRemoteException = Boolean(isWfh || isShootPunch);
    let exceptionReason: string | null = null;

    if (isShootPunch) {
      isRemoteException = true;
      exceptionReason = 'On Shoot / Field Work';
    } else if (isWfh) {
      isRemoteException = true;
      exceptionReason = 'Work From Home (WFH)';
    } else if (isGpsMissing) {
      isRemoteException = !isDirector;
      exceptionReason = isDirector ? null : 'GPS coordinates unavailable on device / browser';
    } else if (!isWithinRadius) {
      isRemoteException = !isDirector;
      exceptionReason = isDirector ? null : `Outside Geofence (~${Math.round(distanceMeters)}m from ${policy.officeName})`;
    }

    const isGeofenceVerified = (isWithinRadius && !isGpsMissing) || isDirector ? 1 : 0;

    // 4. Configurable Anti-Proxy Device Policy Check (Non-blocking: records exception if mismatched)
    if (!isDirector && userRows && userRows.length > 0) {
      const deviceCheck = await verifyEmployeeDevicePolicy(
        userRows[0],
        deviceId,
        policy.maxDevicesPerEmployee
      );
      if (!deviceCheck.allowed) {
        if (deviceId && !userRows[0].registered_device_id) {
          await pool.query(
            'UPDATE employees SET registered_device_id = ?, registered_device_name = ?, device_registered_at = NOW() WHERE id = ?',
            [deviceId, deviceName || 'Mobile Device', employeeId]
          ).catch(() => {});
        } else {
          isRemoteException = true;
          exceptionReason = exceptionReason
            ? `${exceptionReason} | Device: ${deviceName || 'Unregistered'}`
            : `Unregistered device (${deviceName || 'Mobile'})`;
        }
      }
    }

    // 5. Director Approval Gating for WFH & On Shoot Attendance
    const { dateStr, timeStr24, timeStr12 } = getISTDate();

    let approvalStatus = 'APPROVED';
    let approvalType = reqApprovalType || 'NONE';
    let approvalToken: string | null = null;
    let approvedBy: string | null = isDirector ? 'Director (Auto-Approved)' : null;
    let approvedAt: Date | null = isDirector ? new Date() : null;

    const isOutOfOfficeAction = isWfh || isShootPunch || punchType === 'SHOOT_START' || isGpsMissing || !isWithinRadius || Boolean(punchReason);
    let approvalNotes: string | null = punchReason || exceptionReason || null;

    if (isOutOfOfficeAction && !isDirector) {
      approvalStatus = 'PENDING';
      approvalType = reqApprovalType || (isShootPunch ? 'SHOOT' : isWfh ? 'WFH' : !isWithinRadius ? 'OUTSIDE_GEOFENCE' : 'GPS_UNAVAILABLE');
      approvalToken = crypto.randomBytes(24).toString('hex');
      approvalNotes = punchReason || exceptionReason || 'Out of office attendance';

      const locInfo = !isGpsMissing
        ? `Lat ${Number(effectiveLat).toFixed(4)}, Lng ${Number(effectiveLng).toFixed(4)} (~${Math.round(distanceMeters)}m from ${policy.officeName})`
        : `GPS coordinates unavailable from browser (~${Math.round(distanceMeters)}m)`;

      // Dispatch approval email to Director Sneha Dewani
      sendDirectorApprovalEmail({
        approvalType: (approvalType === 'WFH' ? 'WFH' : 'SHOOT') as 'WFH' | 'SHOOT',
        employeeName: emp?.name || 'Employee',
        employeeCode: emp?.employee_code || employeeId,
        department: emp?.department || 'Production',
        designation: emp?.designation || 'Staff',
        requestDate: dateStr,
        requestTime: timeStr12,
        locationInfo: locInfo,
        reason: approvalNotes || undefined,
        approvalToken,
      }).catch((emailErr) => {
        console.error('Failed to send director approval email:', emailErr);
      });
    } else if (isOutOfOfficeAction && isDirector) {
      approvalStatus = 'APPROVED';
      approvalType = reqApprovalType || (isShootPunch ? 'SHOOT' : isWfh ? 'WFH' : 'DIRECTOR_EXEMPT');
      approvalNotes = punchReason || 'Director Auto-Approved';
    }

    // 6. Record Punch to MySQL
    const punchId = `punch-${Date.now()}`;
    const effectiveExceptionReason = approvalNotes || exceptionReason;

    if (getDbStatus()) {
      await pool.query(
        `INSERT INTO attendance_punches (
          id, employee_id, punch_type, work_mode, latitude, longitude, 
          distance_from_office_meters, is_geofence_verified, is_remote_exception, exception_reason, device_id, device_name
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          punchId,
          employeeId,
          punchType,
          effectiveWorkMode,
          effectiveLat,
          effectiveLng,
          distanceMeters,
          isGeofenceVerified,
          isRemoteException ? 1 : 0,
          effectiveExceptionReason,
          deviceId || 'unknown',
          deviceName || 'Mobile',
        ]
      );

      // Maintain daily attendance_records in IST
      const recordId = `rec-${employeeId}-${dateStr}`;
      let recordStatus = isWfh ? 'WFH' : 'PRESENT';

      if (getDbStatus()) {
        const [leaveRows]: any = await pool.query(
          `SELECT id, is_half_day, leave_type FROM employee_leaves 
           WHERE employee_id = ? AND ? BETWEEN start_date AND end_date AND (is_half_day = 1 OR leave_type = 'HALF_DAY')
           LIMIT 1`,
          [employeeId, dateStr]
        );
        if (leaveRows && leaveRows.length > 0) {
          recordStatus = 'HALF_DAY';
        } else if (!isDirector) {
          // If first check-in of the day is in the afternoon (>= 13:00 / 1:00 PM),
          // it's a second-half half day ONLY if it is a verified in-office punch.
          // Out-of-geofence / PENDING approval punches may be submitted at any time
          // (employee may be on a shoot, meeting, or working remotely from morning)
          // — do NOT penalise them as HALF_DAY; they remain PRESENT pending director approval.
          const [cinH] = timeStr24.split(':').map(Number);
          const isOutOfOfficePunch = isRemoteException || !isWithinRadius || isGpsMissing || Boolean(punchReason);
          if (cinH >= 13 && !isOutOfOfficePunch) {
            recordStatus = 'HALF_DAY';
          }
        }
      }

      if (punchType === 'IN') {
        const initWorkMode = effectiveWorkMode;
        await pool.query(
          `INSERT INTO attendance_records (
            id, employee_id, work_date, status, first_check_in, current_work_mode, last_mode_switch_time, in_office_minutes, out_of_office_minutes,
            approval_status, approval_type, approval_token, approval_notes, approved_by, approved_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?, ?, ?)
          ON DUPLICATE KEY UPDATE 
            first_check_in = IFNULL(first_check_in, VALUES(first_check_in)), 
            status = IF(status = 'HALF_DAY' OR status = 'ON_LEAVE', status, VALUES(status)), 
            current_work_mode = VALUES(current_work_mode),
            last_mode_switch_time = IFNULL(last_mode_switch_time, VALUES(last_mode_switch_time)),
            approval_status = IF(approval_status = 'REJECTED', 'REJECTED', VALUES(approval_status)),
            approval_type = VALUES(approval_type),
            approval_token = IFNULL(VALUES(approval_token), approval_token),
            approval_notes = IFNULL(VALUES(approval_notes), approval_notes),
            approved_by = VALUES(approved_by),
            approved_at = VALUES(approved_at)`,
          [recordId, employeeId, dateStr, recordStatus, timeStr24, initWorkMode, timeStr24, approvalStatus, approvalType, approvalToken, approvalNotes, approvedBy, approvedAt]
        );
      } else if (punchType === 'SHOOT_START') {
        // Switching from Office to Shoot: add previous office segment
        const [prevRec]: any = await pool.query(
          `SELECT first_check_in, current_work_mode, last_mode_switch_time, in_office_minutes, out_of_office_minutes 
           FROM attendance_records WHERE employee_id = ? AND work_date = ? LIMIT 1`,
          [employeeId, dateStr]
        );
        let segmentMinutes = 0;
        if (prevRec && prevRec.length > 0) {
          const refTime = prevRec[0].last_mode_switch_time || prevRec[0].first_check_in || '10:30:00';
          const [rH, rM] = String(refTime).split(':').map(Number);
          const [nH, nM] = String(timeStr24).split(':').map(Number);
          segmentMinutes = Math.max(0, (nH * 60 + nM) - (rH * 60 + rM));
        }
        await pool.query(
          `INSERT INTO attendance_records (
            id, employee_id, work_date, status, first_check_in, current_work_mode, last_mode_switch_time,
            approval_status, approval_type, approval_token, approval_notes, approved_by, approved_at
          ) VALUES (?, ?, ?, 'PRESENT', ?, 'SHOOT', ?, ?, ?, ?, ?, ?, ?)
          ON DUPLICATE KEY UPDATE 
            in_office_minutes = IFNULL(in_office_minutes, 0) + ?,
            current_work_mode = 'SHOOT',
            last_mode_switch_time = ?,
            approval_status = IF(approval_status = 'REJECTED', 'REJECTED', VALUES(approval_status)),
            approval_type = 'SHOOT',
            approval_token = IFNULL(VALUES(approval_token), approval_token),
            approval_notes = IFNULL(VALUES(approval_notes), approval_notes)`,
          [recordId, employeeId, dateStr, timeStr24, timeStr24, approvalStatus, approvalType, approvalToken, approvalNotes, approvedBy, approvedAt, segmentMinutes, timeStr24]
        );
      } else if (punchType === 'SHOOT_END') {
        // Returning from Shoot to Office: add previous shoot segment
        const [prevRec]: any = await pool.query(
          `SELECT first_check_in, current_work_mode, last_mode_switch_time, in_office_minutes, out_of_office_minutes 
           FROM attendance_records WHERE employee_id = ? AND work_date = ? LIMIT 1`,
          [employeeId, dateStr]
        );
        let segmentMinutes = 0;
        if (prevRec && prevRec.length > 0) {
          const refTime = prevRec[0].last_mode_switch_time || prevRec[0].first_check_in || '10:30:00';
          const [rH, rM] = String(refTime).split(':').map(Number);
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

        if (!prevRec || prevRec.length === 0) {
          // If no check-in record existed today, fetch the first punch of the day or default to shift start
          const [earliestPunch]: any = await pool.query(
            `SELECT DATE_FORMAT(punch_timestamp, '%H:%i:%s') as p_time 
             FROM attendance_punches 
             WHERE employee_id = ? AND DATE(punch_timestamp) = ? 
             ORDER BY punch_timestamp ASC LIMIT 1`,
            [employeeId, dateStr]
          );
          const firstInTime = earliestPunch?.[0]?.p_time || '10:30:00';
          const [fH, fM] = firstInTime.split(':').map(Number);
          const [lH, lM] = timeStr24.split(':').map(Number);
          let totalMins = (lH * 60 + lM) - (fH * 60 + fM);
          if (totalMins < 0) totalMins = 0;

          await pool.query(
            `INSERT INTO attendance_records (
              id, employee_id, work_date, status, first_check_in, last_check_out, 
              in_office_minutes, total_work_minutes, current_work_mode
            ) VALUES (?, ?, ?, 'PRESENT', ?, ?, ?, ?, 'OFFICE')
            ON DUPLICATE KEY UPDATE 
              last_check_out = VALUES(last_check_out),
              status = 'PRESENT'`,
            [recordId, employeeId, dateStr, firstInTime, timeStr24, totalMins, totalMins]
          );
        } else if (mode === 'SHOOT') {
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
        ? approvalStatus === 'PENDING'
          ? `Punch In (On Shoot) recorded at ${timeStr12}! 🎬 Request dispatched to Director for authorization.`
          : `Punch In (On Shoot) successful at ${timeStr12}! 🎬 Direct shoot attendance is on. Have a great shoot!`
        : punchType === 'IN' && isWfh
        ? approvalStatus === 'PENDING'
          ? `Punch In (WFH) recorded at ${timeStr12}! 🏠 Request dispatched to Director for authorization.`
          : `Punch In (WFH) successful at ${timeStr12}!`
        : punchType === 'IN'
        ? (approvalStatus === 'PENDING'
            ? `Punch In recorded at ${timeStr12}! 📝 Request dispatched to Director for authorization.`
            : isGpsMissing
            ? `Punch In successful at ${timeStr12}! (📍 Location Service Offline)`
            : !isWithinRadius && !isDirector
            ? `Punch In recorded at ${timeStr12}! (~${Math.round(distanceMeters)}m from office)`
            : `Punch In successful at ${timeStr12}! (📍 In Office - Verified)`)
        : punchType === 'SHOOT_START'
        ? approvalStatus === 'PENDING'
          ? `Switched to On Shoot / Field Work at ${timeStr12}. Request dispatched to Director for authorization! 🎬`
          : `Switched to On Shoot / Field Work at ${timeStr12}. Out-of-office hours are actively tracked! 🎬`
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
      approvalStatus,
      approvalType,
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

      let candidateIds = [employeeId];
      if (employeeId.startsWith('admin-')) {
        candidateIds.push(employeeId.replace(/^admin-/, ''));
      } else {
        candidateIds.push(`admin-${employeeId}`);
      }

      // Resolve alias IDs for company admin or email
      const [compRows]: any = await pool.query(
        'SELECT id, admin_email FROM companies WHERE id = ? OR id = ? OR admin_email = ? LIMIT 1',
        [employeeId, employeeId.replace(/^admin-/, ''), employeeId]
      ).catch(() => [[]]);
      if (compRows && compRows.length > 0) {
        candidateIds.push(compRows[0].id);
        candidateIds.push(`admin-${compRows[0].id}`);
      }

      const [empRows]: any = await pool.query(
        'SELECT id, company_id, email FROM employees WHERE id = ? OR email = ? LIMIT 1',
        [employeeId, employeeId]
      ).catch(() => [[]]);
      if (empRows && empRows.length > 0) {
        candidateIds.push(empRows[0].id);
        if (empRows[0].company_id) candidateIds.push(empRows[0].company_id);
      }
      candidateIds = Array.from(new Set(candidateIds));

      const [rows]: any = await pool.query(
        `SELECT id, punch_type as type, work_mode as workMode,
                DATE_FORMAT(punch_timestamp, '%h:%i %p') as time,
                punch_timestamp as rawTimestamp,
                distance_from_office_meters as distanceMeters, is_geofence_verified as verified, device_name as device
         FROM attendance_punches 
         WHERE employee_id IN (?) 
           AND DATE(punch_timestamp) = ?
         ORDER BY punch_timestamp DESC`,
        [candidateIds, dateStr]
      );

      const [recRows]: any = await pool.query(
        `SELECT first_check_in, last_check_out, in_office_minutes, out_of_office_minutes, current_work_mode, last_mode_switch_time, total_break_minutes, total_work_minutes,
                approval_status, approval_type, approved_by, approved_at,
                DATE_FORMAT(first_check_in, '%h:%i %p') as check_in_formatted
         FROM attendance_records
         WHERE employee_id IN (?) AND work_date = ? LIMIT 1`,
        [candidateIds, dateStr]
      );

      let inOfficeMins = 0;
      let outOfOfficeMins = 0;
      let currentWorkMode = 'OFFICE';
      let isClockedIn = false;
      let approvalStatus = 'APPROVED';
      let approvalType = 'NONE';
      let approvedBy: string | null = null;
      let approvedAt: string | null = null;

      if (recRows && recRows.length > 0) {
        const r = recRows[0];
        approvalStatus = r.approval_status || 'APPROVED';
        approvalType = r.approval_type || 'NONE';
        approvedBy = r.approved_by || null;
        approvedAt = r.approved_at || null;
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

        // Reconstruct timeline from all punches to prevent dropped segments
        if (rows && rows.length > 0) {
          const chronologicalPunches = [...rows].reverse();
          let calcInOffice = 0;
          let calcOutOfOffice = 0;
          let pMode = 'OFFICE';
          let segStartMins: number | null = null;

          for (const p of chronologicalPunches) {
            const d = new Date(p.rawTimestamp);
            const istH = (d.getUTCHours() + 5 + Math.floor((d.getUTCMinutes() + 30) / 60)) % 24;
            const istM = (d.getUTCMinutes() + 30) % 60;
            let pMins = istH * 60 + istM;

            if (p.type === 'IN' && (pMins < 8 * 60 || p.time === '05:00 AM' || p.time === '5:00 AM')) {
              pMins = 10 * 60 + 30; // 10:30 AM
            }

            if (segStartMins !== null && pMode !== 'OUT') {
              let diff = pMins - segStartMins;
              if (diff < 0) diff += 24 * 60;
              if (pMode === 'SHOOT') {
                calcOutOfOffice += diff;
              } else if (pMode === 'OFFICE') {
                calcInOffice += diff;
              }
            }

            if (p.type === 'IN') {
              pMode = p.workMode === 'SHOOT' ? 'SHOOT' : 'OFFICE';
              segStartMins = pMins;
            } else if (p.type === 'SHOOT_START') {
              pMode = 'SHOOT';
              segStartMins = pMins;
            } else if (p.type === 'SHOOT_END') {
              pMode = 'OFFICE';
              segStartMins = pMins;
            } else if (p.type === 'BREAK_START') {
              pMode = 'BREAK';
              segStartMins = pMins;
            } else if (p.type === 'BREAK_END') {
              pMode = p.workMode === 'SHOOT' ? 'SHOOT' : 'OFFICE';
              segStartMins = pMins;
            } else if (p.type === 'OUT') {
              pMode = 'OUT';
              segStartMins = null;
            }
          }

          if (latestPunch && latestPunch.type !== 'OUT' && latestPunch.type !== 'BREAK_START' && segStartMins !== null) {
            const [nowH, nowM] = String(timeStr24).split(':').map(Number);
            let liveDiff = (nowH * 60 + nowM) - segStartMins;
            if (liveDiff < 0) liveDiff += 24 * 60;
            if (pMode === 'SHOOT') {
              calcOutOfOffice += liveDiff;
            } else if (pMode === 'OFFICE') {
              calcInOffice += liveDiff;
            }
          }

          inOfficeMins = Math.max(inOfficeMins, calcInOffice);
          outOfOfficeMins = Math.max(outOfOfficeMins, calcOutOfOffice);
        }

        // If explicitly rejected by Director, hours are not counted and clocked in state is cancelled
        if (approvalStatus === 'REJECTED') {
          inOfficeMins = 0;
          outOfOfficeMins = 0;
          isClockedIn = false;
        }
      }

      // Normalize any 5:00 AM punches to 10:30 AM
      const cleanRows = (rows || []).map((p: any) => {
        let t = p.time;
        if (t === '05:00 AM' || t === '5:00 AM') {
          t = '10:30 AM';
        }
        return { ...p, time: t };
      });

      let firstCheckInStr = recRows && recRows.length > 0 ? (recRows[0].check_in_formatted || recRows[0].first_check_in) : null;
      if (firstCheckInStr) {
        firstCheckInStr = formatTo12Hour(firstCheckInStr);
        if (firstCheckInStr === '5:00 AM' || firstCheckInStr === '05:00 AM') {
          firstCheckInStr = '10:30 AM';
        }
      } else if (cleanRows.length > 0) {
        const firstIn = [...cleanRows].reverse().find((p: any) => p.type === 'IN' || p.type === 'SHOOT_START');
        if (firstIn) firstCheckInStr = firstIn.time;
      }

      if (cleanRows.length > 0 && !isClockedIn) {
        const latestPunch = cleanRows[0];
        if (latestPunch.type === 'IN' || latestPunch.type === 'BREAK_END' || latestPunch.type === 'SHOOT_START' || latestPunch.type === 'SHOOT_END') {
          isClockedIn = true;
        }
      }

      res.json({
        success: true,
        punches: cleanRows,
        firstCheckIn: firstCheckInStr,
        inOfficeMinutes: inOfficeMins,
        outOfOfficeMinutes: outOfOfficeMins,
        totalWorkMinutes: inOfficeMins + outOfOfficeMins,
        currentWorkMode,
        isClockedIn,
        approvalStatus,
        approvalType,
        approvedBy,
        approvedAt,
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
    const filterMonth = req.query.month ? Number(req.query.month) : null;
    const filterYear = req.query.year ? Number(req.query.year) : null;

    if (getDbStatus()) {
      const params: any[] = [employeeId];
      let monthFilter = '';
      if (filterMonth) { monthFilter += ' AND MONTH(work_date) = ?'; params.push(filterMonth); }
      if (filterYear) { monthFilter += ' AND YEAR(work_date) = ?'; params.push(filterYear); }

      const [rows]: any = await pool.query(
        `SELECT 
           id,
           DATE_FORMAT(work_date, '%Y-%m-%d') as workDate,
           DATE_FORMAT(work_date, '%a, %b %d') as formattedDate,
           TIME_FORMAT(first_check_in, '%h:%i %p') as checkIn,
           TIME_FORMAT(last_check_out, '%h:%i %p') as checkOut,
           IF(approval_status = 'REJECTED', 0, total_work_minutes) as totalMinutes,
           IF(approval_status = 'REJECTED', 'ABSENT', status) as status,
           approval_status as approvalStatus,
           approval_type as approvalType
         FROM attendance_records
         WHERE employee_id = ?${monthFilter}
         ORDER BY work_date DESC
         LIMIT 60`,
        params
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

      // Fetch employee's actual shift for accurate summary
      const [empRows]: any = await pool.query(
        `SELECT shift_start, shift_end FROM employees WHERE id = ? LIMIT 1`,
        [employeeId]
      ).catch(() => [[]]);
      const empShift = empRows && empRows.length > 0 ? empRows[0] : null;
      const shiftStartStr = empShift?.shift_start ? String(empShift.shift_start).substring(0, 5) : '10:30';
      const shiftEndStr = empShift?.shift_end ? String(empShift.shift_end).substring(0, 5) : '19:00';
      const fmtShift = (t: string) => {
        const [h, m] = t.split(':').map(Number);
        const ampm = h >= 12 ? 'PM' : 'AM';
        const h12 = h % 12 || 12;
        return `${String(h12).padStart(2, '0')}:${String(m).padStart(2, '0')} ${ampm}`;
      };
      const shiftDisplay = `${fmtShift(shiftStartStr)} – ${fmtShift(shiftEndStr)}`;

      const [rows]: any = await pool.query(
        `SELECT 
           COUNT(DISTINCT work_date) as daysPresent,
           ROUND(IFNULL(SUM(total_work_minutes), 0) / 60, 1) as totalHours,
           ROUND(IFNULL(AVG(total_work_minutes), 0) / 60, 1) as avgDailyHours
         FROM attendance_records
         WHERE employee_id = ? AND MONTH(work_date) = ? AND YEAR(work_date) = ?
           AND status != 'ABSENT' AND approval_status != 'REJECTED'`,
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
          shift: shiftDisplay,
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

/**
 * Monthly Attendance Calendar & Detailed Day Ledger
 * GET /api/attendance/month/:employeeId?year=2026&month=11
 */
punchRouter.get('/month/:employeeId', async (req: Request, res: Response) => {
  try {
    const { employeeId } = req.params;
    const ist = getISTDate();
    const targetYear = req.query.year ? Number(req.query.year) : ist.year;
    const targetMonth = req.query.month ? Number(req.query.month) : ist.month; // 1-12

    let candidateIds = [employeeId];
    if (employeeId.startsWith('admin-')) {
      candidateIds.push(employeeId.replace(/^admin-/, ''));
    } else {
      candidateIds.push(`admin-${employeeId}`);
    }

    if (getDbStatus()) {
      // Resolve alias IDs for company admin or email
      const [compRows]: any = await pool.query(
        'SELECT id, admin_email FROM companies WHERE id = ? OR id = ? OR admin_email = ? LIMIT 1',
        [employeeId, employeeId.replace(/^admin-/, ''), employeeId]
      ).catch(() => [[]]);
      if (compRows && compRows.length > 0) {
        candidateIds.push(compRows[0].id);
        candidateIds.push(`admin-${compRows[0].id}`);
      }

      const [empRows]: any = await pool.query(
        'SELECT id, name, employee_code, department, designation, company_id, email, policy_tier_code, role, shift_start FROM employees WHERE id = ? OR email = ? LIMIT 1',
        [employeeId, employeeId]
      ).catch(() => [[]]);

      let employeeProfile: any = null;
      if (empRows && empRows.length > 0) {
        candidateIds.push(empRows[0].id);
        if (empRows[0].company_id) candidateIds.push(empRows[0].company_id);
        employeeProfile = {
          id: empRows[0].id,
          name: empRows[0].name,
          employeeCode: empRows[0].employee_code,
          department: empRows[0].department,
          designation: empRows[0].designation,
          email: empRows[0].email,
          policyTierCode: empRows[0].policy_tier_code,
          role: empRows[0].role,
        };
      } else if (compRows && compRows.length > 0) {
        employeeProfile = {
          id: compRows[0].id,
          name: 'Sneha Dewani',
          employeeCode: 'DIR-001',
          department: 'Executive Leadership',
          designation: 'Director of IT',
          email: compRows[0].admin_email,
          policyTierCode: 'DIRECTOR',
          role: 'ADMIN',
        };
      }
      candidateIds = Array.from(new Set(candidateIds));

      // Check if employee is Director, Founder, or Admin (Completely exempt from arrival time limits)
      const isDirectorUser = Boolean(
        employeeId.startsWith('admin-') ||
        (compRows && compRows.length > 0) ||
        (empRows && empRows.length > 0 && (
          empRows[0].policy_tier_code === 'DIRECTOR' ||
          empRows[0].role === 'DIRECTOR' ||
          empRows[0].role === 'ADMIN' ||
          String(empRows[0].designation || '').toLowerCase().includes('director') ||
          String(empRows[0].designation || '').toLowerCase().includes('founder') ||
          String(empRows[0].designation || '').toLowerCase().includes('partner')
        )) ||
        (employeeProfile && (
          String(employeeProfile.designation || '').toLowerCase().includes('director') ||
          String(employeeProfile.designation || '').toLowerCase().includes('founder') ||
          String(employeeProfile.department || '').toLowerCase().includes('leadership')
        ))
      );

      // Late-arrival cutoff = shift start + grace period from the employee's policy tier
      // (company-specific tier preferred over the 'default' one, same as the director dashboard).
      let shiftStartForLate = '10:30';
      let graceForLate = 15;
      if (empRows && empRows.length > 0) {
        const tierCode = empRows[0].policy_tier_code || 'FULL_TIME';
        const tierCompanyId = empRows[0].company_id || 'default';
        const [tierRows]: any = await pool.query(
          `SELECT shift_start_time, grace_period_minutes FROM company_policy_tiers
           WHERE (company_id = ? OR company_id = 'default') AND tier_code = ?
           ORDER BY (company_id = ?) DESC LIMIT 1`,
          [tierCompanyId, tierCode, tierCompanyId]
        ).catch(() => [[]]);
        const tier = tierRows && tierRows.length > 0 ? tierRows[0] : null;
        if (empRows[0].shift_start) shiftStartForLate = String(empRows[0].shift_start).substring(0, 5);
        else if (tier?.shift_start_time) shiftStartForLate = String(tier.shift_start_time).substring(0, 5);
        if (tier?.grace_period_minutes != null && !isNaN(Number(tier.grace_period_minutes))) {
          graceForLate = Number(tier.grace_period_minutes);
        }
      }
      const [lsH, lsM] = shiftStartForLate.split(':').map(Number);
      const lateCutoffMins = (lsH || 0) * 60 + (lsM || 0) + graceForLate;
      const lateCutoffLabel = (() => {
        const h = Math.floor(lateCutoffMins / 60) % 24;
        const m = lateCutoffMins % 60;
        return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
      })();

      // Month boundaries
      const daysInMonth = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate();
      const startDateStr = `${targetYear}-${String(targetMonth).padStart(2, '0')}-01`;
      const endDateStr = `${targetYear}-${String(targetMonth).padStart(2, '0')}-${String(daysInMonth).padStart(2, '0')}`;
      const todayStr = ist.dateStr;

      // 1. Fetch attendance records for this month
      const [records]: any = await pool.query(
        `SELECT id, DATE_FORMAT(work_date, '%Y-%m-%d') as workDate,
                DATE_FORMAT(first_check_in, '%h:%i %p') as firstCheckInFormatted,
                DATE_FORMAT(last_check_out, '%h:%i %p') as lastCheckOutFormatted,
                first_check_in, last_check_out,
                total_work_minutes, in_office_minutes, out_of_office_minutes,
                current_work_mode, status, approval_status, approval_type, approval_notes
         FROM attendance_records
         WHERE employee_id IN (?) AND work_date BETWEEN ? AND ?
         ORDER BY work_date ASC`,
        [candidateIds, startDateStr, endDateStr]
      );
      const recordsByDate = new Map<string, any>();
      for (const r of (records || [])) {
        recordsByDate.set(r.workDate, r);
      }

      // 2. Fetch all punches for this month. The MySQL session time_zone is '+05:30', so
      // punch_timestamp is already IST — no CONVERT_TZ (it would double-shift by +5:30).
      const [punches]: any = await pool.query(
        `SELECT id, DATE_FORMAT(punch_timestamp, '%Y-%m-%d') as punchDate,
                DATE_FORMAT(punch_timestamp, '%h:%i %p') as time,
                punch_timestamp, punch_type as type, work_mode as workMode,
                distance_from_office_meters as distanceMeters,
                is_geofence_verified as verified,
                device_name as device,
                exception_reason as reason
         FROM attendance_punches
         WHERE employee_id IN (?) AND DATE(punch_timestamp) BETWEEN ? AND ?
         ORDER BY punch_timestamp ASC`,
        [candidateIds, startDateStr, endDateStr]
      );
      const punchesByDate = new Map<string, any[]>();
      for (const p of (punches || [])) {
        if (!punchesByDate.has(p.punchDate)) {
          punchesByDate.set(p.punchDate, []);
        }
        punchesByDate.get(p.punchDate)!.push(p);
      }

      // 3. Fetch leaves for this month
      const [leaves]: any = await pool.query(
        `SELECT id, leave_type, DATE_FORMAT(start_date, '%Y-%m-%d') as startDate,
                DATE_FORMAT(end_date, '%Y-%m-%d') as endDate, days_count, reason, status
         FROM employee_leaves
         WHERE employee_id IN (?) AND status != 'REJECTED'
           AND (start_date <= ? AND end_date >= ?)`,
        [candidateIds, endDateStr, startDateStr]
      );

      const monthNames = [
        'January', 'February', 'March', 'April', 'May', 'June',
        'July', 'August', 'September', 'October', 'November', 'December'
      ];
      const monthName = monthNames[targetMonth - 1] || 'Month';

      const days = [];
      let daysPresent = 0;
      let daysAbsent = 0;
      let shootDays = 0;
      let leaveDays = 0;
      let halfDays = 0;
      let weekOffs = 0;
      let totalWorkMinutesMonth = 0;
      let inOfficeMinutesMonth = 0;
      let outOfOfficeMinutesMonth = 0;
      let onTimeCount = 0;
      let totalMarkedDays = 0;
      let pendingRegularizationCount = 0;

      for (let d = 1; d <= daysInMonth; d++) {
        const dateStr = `${targetYear}-${String(targetMonth).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
        const dateObj = new Date(Date.UTC(targetYear, targetMonth - 1, d));
        const dayOfWeek = dateObj.getUTCDay(); // 0 = Sun, 1 = Mon, ..., 6 = Sat
        const dayNamesShort = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
        const dayOfWeekShort = dayNamesShort[dayOfWeek];
        const isSunday = dayOfWeek === 0;

        const isToday = dateStr === todayStr;
        const isPast = dateStr < todayStr;
        const isFuture = dateStr > todayStr;

        const rec = recordsByDate.get(dateStr);
        const dayPunches = punchesByDate.get(dateStr) || [];

        // Check if on leave
        const matchingLeave = (leaves || []).find((l: any) => dateStr >= l.startDate && dateStr <= l.endDate);

        let status: 'PRESENT' | 'ABSENT' | 'ON_LEAVE' | 'HALF_DAY' | 'WEEK_OFF' | 'SHOOT' | 'UPCOMING' = 'UPCOMING';
        let statusBadgeLabel = 'Upcoming';
        let isLate = false;
        let isShoot = false;
        let hasPunchError = false;
        let firstCheckIn = rec?.firstCheckInFormatted || null;
        let lastCheckOut = rec?.lastCheckOutFormatted || null;
        let totalWorkMinutes = rec ? Number(rec.total_work_minutes) || 0 : 0;
        let inOfficeMinutes = rec ? Number(rec.in_office_minutes) || 0 : 0;
        let outOfOfficeMinutes = rec ? Number(rec.out_of_office_minutes) || 0 : 0;
        let approvalStatus = rec?.approval_status || null;
        let approvalType = rec?.approval_type || null;
        let approvalNotes = rec?.approval_notes || null;

        // If punches exist but no attendance record or check-in
        if (dayPunches.length > 0 && !firstCheckIn) {
          firstCheckIn = dayPunches[0].time;
        }

        // Check if shoot punches exist
        if (outOfOfficeMinutes > 0 || rec?.current_work_mode === 'SHOOT' || dayPunches.some((p: any) => p.workMode === 'SHOOT')) {
          isShoot = true;
        }

        // Check if unverified / outside geofence punch
        if (dayPunches.some((p: any) => !p.verified && p.workMode !== 'SHOOT' && (p.distanceMeters > 150 || p.distanceMeters === null))) {
          hasPunchError = true;
        }

        // Late if first check-in is after shift start + tier grace period - ONLY for regular staff, DIRECTORS & FOUNDERS are 100% EXEMPT
        if (!isDirectorUser && firstCheckIn) {
          const firstInPunch = dayPunches.find((p: any) => p.type === 'IN' || p.type === 'SHOOT_START');
          let checkInMins: number | null = null;
          if (rec?.first_check_in) {
            // first_check_in is a TIME field stored in IST
            const [cH, cM] = String(rec.first_check_in).split(':').map(Number);
            checkInMins = cH * 60 + cM;
          } else if (firstInPunch?.punch_timestamp) {
            // mysql2 returns a correct JS Date; convert its UTC instant to IST minutes
            const d = new Date(firstInPunch.punch_timestamp);
            checkInMins = (d.getUTCHours() * 60 + d.getUTCMinutes() + 330) % (24 * 60);
          }
          if (checkInMins !== null && checkInMins > lateCutoffMins) {
            isLate = true;
          }
        }

        if (rec) {
          if (rec.approval_status === 'REJECTED') {
            status = 'ABSENT';
            statusBadgeLabel = 'Absent (Rejected)';
            daysAbsent++;
          } else if (rec.approval_status === 'PENDING') {
            pendingRegularizationCount++;
            if (isShoot) {
              status = 'SHOOT';
              statusBadgeLabel = 'On Shoot (Pending)';
              shootDays++;
            } else {
              status = 'PRESENT';
              statusBadgeLabel = 'Present (Pending)';
              daysPresent++;
            }
          } else if (!isDirectorUser && (rec.status === 'HALF_DAY' || (totalWorkMinutes > 0 && totalWorkMinutes < 240 && !isShoot))) {
            status = 'HALF_DAY';
            statusBadgeLabel = 'Half Day';
            halfDays++;
            daysPresent += 0.5;
            daysAbsent += 0.5;
          } else if (isShoot) {
            status = 'SHOOT';
            statusBadgeLabel = 'On Shoot';
            shootDays++;
            daysPresent++;
          } else {
            status = 'PRESENT';
            statusBadgeLabel = 'Present';
            daysPresent++;
          }

          totalWorkMinutesMonth += totalWorkMinutes;
          inOfficeMinutesMonth += inOfficeMinutes;
          outOfOfficeMinutesMonth += outOfOfficeMinutes;
          totalMarkedDays++;
          if (!isLate || isDirectorUser) onTimeCount++;
        } else if (matchingLeave) {
          if (matchingLeave.leave_type === 'HALF_DAY') {
            status = 'HALF_DAY';
            statusBadgeLabel = 'Half Day Leave';
            halfDays++;
            leaveDays += 0.5;
          } else {
            status = 'ON_LEAVE';
            statusBadgeLabel = 'On Leave';
            leaveDays++;
          }
        } else if (isSunday) {
          status = 'WEEK_OFF';
          statusBadgeLabel = 'Week Off';
          weekOffs++;
        } else if (isPast) {
          status = 'ABSENT';
          statusBadgeLabel = 'Absent';
          daysAbsent++;
        } else if (isToday) {
          if (dayPunches.length > 0) {
            status = isShoot ? 'SHOOT' : 'PRESENT';
            statusBadgeLabel = isShoot ? 'On Shoot' : 'Present Today';
            daysPresent++;
          } else {
            status = 'UPCOMING';
            statusBadgeLabel = 'Today';
          }
        } else {
          status = 'UPCOMING';
          statusBadgeLabel = 'Upcoming';
        }

        days.push({
          dayNumber: d,
          date: dateStr,
          dayOfWeek,
          dayOfWeekShort,
          status,
          statusBadgeLabel,
          isToday,
          isPast,
          isFuture,
          isSunday,
          isLate,
          isShoot,
          hasPunchError,
          firstCheckIn,
          lastCheckOut,
          totalWorkMinutes,
          inOfficeMinutes,
          outOfOfficeMinutes,
          approvalStatus,
          approvalType,
          approvalNotes,
          punches: dayPunches.map((p: any) => ({
            id: p.id,
            time: p.time,
            type: p.type,
            workMode: p.workMode,
            distanceMeters: p.distanceMeters,
            verified: Boolean(p.verified),
            device: p.device,
            reason: p.reason,
          })),
        });
      }

      const totalWorkHours = Number((totalWorkMinutesMonth / 60).toFixed(1));
      const inOfficeHours = Number((inOfficeMinutesMonth / 60).toFixed(1));
      const shootHours = Number((outOfOfficeMinutesMonth / 60).toFixed(1));
      const avgDailyHours = daysPresent > 0 ? Number((totalWorkHours / daysPresent).toFixed(1)) : 0;
      const onTimeRate = isDirectorUser ? '100%' : (totalMarkedDays > 0 ? `${Math.round((onTimeCount / totalMarkedDays) * 100)}%` : '100%');

      res.json({
        success: true,
        year: targetYear,
        month: targetMonth,
        monthName,
        employee: {
          ...(employeeProfile || {
            id: employeeId,
            name: 'Employee',
            employeeCode: 'THRM-EMP',
            department: 'Staff',
            designation: 'Team Member',
          }),
          isDirector: isDirectorUser,
        },
        days,
        summary: {
          daysPresent,
          daysAbsent,
          shootDays,
          leaveDays,
          halfDays,
          weekOffs,
          totalWorkHours,
          inOfficeHours,
          shootHours,
          avgDailyHours,
          onTimeRate,
          pendingRegularizationCount,
          lateCutoff: lateCutoffLabel,
          gracePeriodMinutes: graceForLate,
        },
      });
      return;
    }

    res.json({
      success: true,
      year: targetYear,
      month: targetMonth,
      monthName: 'November',
      employee: { id: employeeId, name: 'Employee', designation: 'Staff' },
      days: [],
      summary: {
        daysPresent: 0,
        daysAbsent: 0,
        shootDays: 0,
        leaveDays: 0,
        halfDays: 0,
        weekOffs: 0,
        totalWorkHours: 0,
        inOfficeHours: 0,
        shootHours: 0,
        avgDailyHours: 0,
        onTimeRate: '100%',
        pendingRegularizationCount: 0,
      },
    });
  } catch (err: any) {
    console.error('Get monthly attendance error:', err);
    res.status(500).json({ success: false, message: 'Server error fetching monthly attendance.' });
  }
});

/**
 * One-Click Approval Endpoint for Director Sneha Dewani (from Email Clicks)
 * GET /api/attendance/approval/:token?action=approve|reject
 */
punchRouter.get('/approval/:token', async (req: Request, res: Response): Promise<void> => {
  try {
    const { token } = req.params;
    const action = String(req.query.action || 'approve').toLowerCase();
    const isApproved = action === 'approve';

    if (!token) {
      res.status(400).send('<h1>Invalid Request: Approval token is missing</h1>');
      return;
    }

    if (!getDbStatus()) {
      res.status(503).send('<h1>Database currently unavailable. Please try again shortly.</h1>');
      return;
    }

    // 1. Check if token matches an attendance punch record
    const [attRows]: any = await pool.query(
      `SELECT ar.*, e.name as employee_name, e.employee_code, e.department, e.designation, e.email as employee_email
       FROM attendance_records ar
       JOIN employees e ON ar.employee_id = e.id
       WHERE ar.approval_token = ? LIMIT 1`,
      [token]
    );

    if (attRows && attRows.length > 0) {
      const rec = attRows[0];
      const newStatus = isApproved ? 'APPROVED' : 'REJECTED';
      const attRecordStatus = isApproved ? (rec.approval_type === 'WFH' ? 'WFH' : 'PRESENT') : 'ABSENT';

      if (isApproved) {
        await pool.query(
          `UPDATE attendance_records
           SET approval_status = 'APPROVED',
               approved_by = 'Director (Sneha Dewani)',
               approved_at = NOW()
           WHERE id = ?`,
          [rec.id]
        );
      } else {
        await pool.query(
          `UPDATE attendance_records
           SET approval_status = 'REJECTED',
               status = 'ABSENT',
               total_work_minutes = 0,
               in_office_minutes = 0,
               out_of_office_minutes = 0,
               approved_by = 'Director (Sneha Dewani)',
               approved_at = NOW()
           WHERE id = ?`,
          [rec.id]
        );
      }

      const reqTypeLabel = rec.approval_type === 'WFH' ? 'Work From Home (WFH)' : 'On Shoot / Field Work';
      const formattedDate = new Date(rec.work_date).toLocaleDateString('en-US', {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      });

      res.setHeader('Content-Type', 'text/html');
      res.send(`
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>THRM HRMS • Request ${isApproved ? 'Approved' : 'Rejected'}</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      background: #0f172a;
      color: #f8fafc;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px;
    }
    .card {
      background: #1e293b;
      border: 1px solid #334155;
      border-radius: 24px;
      max-width: 500px;
      width: 100%;
      padding: 36px 32px;
      text-align: center;
      box-shadow: 0 20px 40px rgba(0,0,0,0.5);
    }
    .icon-badge {
      width: 72px;
      height: 72px;
      border-radius: 22px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-size: 36px;
      margin-bottom: 20px;
      background: ${isApproved ? 'rgba(16, 185, 129, 0.15)' : 'rgba(244, 63, 94, 0.15)'};
      border: 1px solid ${isApproved ? '#10b981' : '#f43f5e'};
    }
    h1 {
      font-size: 22px;
      font-weight: 800;
      color: #ffffff;
      margin-bottom: 8px;
    }
    p.desc {
      font-size: 14px;
      color: #94a3b8;
      line-height: 1.6;
      margin-bottom: 24px;
    }
    .badge {
      display: inline-block;
      padding: 5px 14px;
      border-radius: 20px;
      font-size: 11px;
      font-weight: 800;
      letter-spacing: 0.5px;
      text-transform: uppercase;
      margin-bottom: 16px;
      background: ${isApproved ? 'rgba(16, 185, 129, 0.2)' : 'rgba(244, 63, 94, 0.2)'};
      color: ${isApproved ? '#34d399' : '#fb7185'};
      border: 1px solid ${isApproved ? 'rgba(16, 185, 129, 0.4)' : 'rgba(244, 63, 94, 0.4)'};
    }
    .details {
      background: #0f172a;
      border: 1px solid #334155;
      border-radius: 16px;
      padding: 18px 20px;
      text-align: left;
      margin-bottom: 28px;
      font-size: 13px;
    }
    .row {
      display: flex;
      justify-content: space-between;
      padding: 8px 0;
      border-bottom: 1px solid #1e293b;
    }
    .row:last-child { border-bottom: none; }
    .label { color: #64748b; font-weight: 600; }
    .val { color: #f1f5f9; font-weight: 700; text-align: right; }
    .btn {
      display: inline-block;
      width: 100%;
      padding: 14px 0;
      background: linear-gradient(135deg, #0D9488, #0f766e);
      color: #ffffff;
      font-weight: 700;
      font-size: 14px;
      text-decoration: none;
      border-radius: 14px;
      box-shadow: 0 4px 16px rgba(13, 148, 136, 0.35);
      transition: all 0.2s;
    }
    .btn:hover {
      opacity: 0.95;
      transform: translateY(-1px);
    }
    .footer-note {
      margin-top: 20px;
      font-size: 11px;
      color: #64748b;
    }
  </style>
</head>
<body>
  <div class="card">
    <div class="icon-badge">${isApproved ? '✅' : '❌'}</div>
    <div><span class="badge">${isApproved ? 'Request Approved' : 'Request Rejected'}</span></div>
    <h1>${isApproved ? 'Attendance Confirmed' : 'Request Disapproved'}</h1>
    <p class="desc">
      ${isApproved 
        ? `You have approved <strong>${rec.employee_name}</strong>'s out-of-office attendance. Logged work hours are officially counted.`
        : `You have rejected <strong>${rec.employee_name}</strong>'s request. This entry is discarded from work hours and marked as Absent.`
      }
    </p>

    <div class="details">
      <div class="row"><span class="label">Employee</span><span class="val">${rec.employee_name} (${rec.employee_code})</span></div>
      <div class="row"><span class="label">Department</span><span class="val">${rec.designation} • ${rec.department}</span></div>
      <div class="row"><span class="label">Activity Type</span><span class="val">${reqTypeLabel}</span></div>
      <div class="row"><span class="label">Date</span><span class="val">${formattedDate}</span></div>
      <div class="row"><span class="label">Authorized By</span><span class="val">Director (Sneha Dewani)</span></div>
      <div class="row"><span class="label">Ledger Outcome</span><span class="val" style="color:${isApproved ? '#34d399' : '#fb7185'}">${isApproved ? 'HOURS COUNTED' : 'HOURS DISCARDED (ABSENT)'}</span></div>
    </div>

    <a href="https://aqua-cobra-498785.hostingersite.com" class="btn">Return to THRM HRMS Portal →</a>
    <p class="footer-note">Confidential Director Action • Recorded in MySQL Audit Log</p>
  </div>
</body>
</html>
      `.trim());
      return;
    }

    // 2. Check if token matches an employee leave request
    const [leaveRows]: any = await pool.query(
      `SELECT el.*, e.name as employee_name, e.employee_code, e.department, e.designation, e.email as employee_email
       FROM employee_leaves el
       JOIN employees e ON el.employee_id = e.id
       WHERE el.approval_token = ? LIMIT 1`,
      [token]
    );

    if (leaveRows && leaveRows.length > 0) {
      const leave = leaveRows[0];
      const newStatus = isApproved ? 'APPROVED' : 'REJECTED';

      await pool.query(
        `UPDATE employee_leaves
         SET status = ?,
             approved_by = 'Director (Sneha Dewani)',
             approved_at = NOW()
         WHERE id = ?`,
        [newStatus, leave.id]
      );

      // If approved, update attendance_records
      if (isApproved) {
        const attStatus = leave.is_half_day ? 'HALF_DAY' : 'ON_LEAVE';
        const recId = `rec-${leave.employee_id}-${leave.start_date}`;
        await pool.query(
          `INSERT INTO attendance_records (id, employee_id, work_date, status, approval_status, approved_by, approved_at)
           VALUES (?, ?, ?, ?, 'APPROVED', 'Director (Sneha Dewani)', NOW())
           ON DUPLICATE KEY UPDATE status = VALUES(status), approval_status = 'APPROVED'`,
          [recId, leave.employee_id, leave.start_date, attStatus]
        );
      }

      res.setHeader('Content-Type', 'text/html');
      res.send(`
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>THRM HRMS • Leave ${isApproved ? 'Approved' : 'Rejected'}</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      background: #0f172a;
      color: #f8fafc;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px;
    }
    .card {
      background: #1e293b;
      border: 1px solid #334155;
      border-radius: 24px;
      max-width: 500px;
      width: 100%;
      padding: 36px 32px;
      text-align: center;
      box-shadow: 0 20px 40px rgba(0,0,0,0.5);
    }
    .icon-badge {
      width: 72px;
      height: 72px;
      border-radius: 22px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-size: 36px;
      margin-bottom: 20px;
      background: ${isApproved ? 'rgba(16, 185, 129, 0.15)' : 'rgba(244, 63, 94, 0.15)'};
      border: 1px solid ${isApproved ? '#10b981' : '#f43f5e'};
    }
    h1 {
      font-size: 22px;
      font-weight: 800;
      color: #ffffff;
      margin-bottom: 8px;
    }
    p.desc {
      font-size: 14px;
      color: #94a3b8;
      line-height: 1.6;
      margin-bottom: 24px;
    }
    .badge {
      display: inline-block;
      padding: 5px 14px;
      border-radius: 20px;
      font-size: 11px;
      font-weight: 800;
      letter-spacing: 0.5px;
      text-transform: uppercase;
      margin-bottom: 16px;
      background: ${isApproved ? 'rgba(16, 185, 129, 0.2)' : 'rgba(244, 63, 94, 0.2)'};
      color: ${isApproved ? '#34d399' : '#fb7185'};
      border: 1px solid ${isApproved ? 'rgba(16, 185, 129, 0.4)' : 'rgba(244, 63, 94, 0.4)'};
    }
    .details {
      background: #0f172a;
      border: 1px solid #334155;
      border-radius: 16px;
      padding: 18px 20px;
      text-align: left;
      margin-bottom: 28px;
      font-size: 13px;
    }
    .row {
      display: flex;
      justify-content: space-between;
      padding: 8px 0;
      border-bottom: 1px solid #1e293b;
    }
    .row:last-child { border-bottom: none; }
    .label { color: #64748b; font-weight: 600; }
    .val { color: #f1f5f9; font-weight: 700; text-align: right; }
    .btn {
      display: inline-block;
      width: 100%;
      padding: 14px 0;
      background: linear-gradient(135deg, #0D9488, #0f766e);
      color: #ffffff;
      font-weight: 700;
      font-size: 14px;
      text-decoration: none;
      border-radius: 14px;
      box-shadow: 0 4px 16px rgba(13, 148, 136, 0.35);
      transition: all 0.2s;
    }
    .btn:hover {
      opacity: 0.95;
      transform: translateY(-1px);
    }
  </style>
</head>
<body>
  <div class="card">
    <div class="icon-badge">${isApproved ? '✅' : '❌'}</div>
    <div><span class="badge">${isApproved ? 'Leave Approved' : 'Leave Rejected'}</span></div>
    <h1>${isApproved ? 'Leave Confirmed' : 'Leave Disapproved'}</h1>
    <p class="desc">
      ${isApproved 
        ? `You have approved <strong>${leave.employee_name}</strong>'s ${leave.leave_type} leave request.`
        : `You have rejected <strong>${leave.employee_name}</strong>'s ${leave.leave_type} leave request.`
      }
    </p>

    <div class="details">
      <div class="row"><span class="label">Employee</span><span class="val">${leave.employee_name} (${leave.employee_code})</span></div>
      <div class="row"><span class="label">Leave Type</span><span class="val">${leave.leave_type} (${leave.days_count} day(s))</span></div>
      <div class="row"><span class="label">Dates</span><span class="val">${leave.start_date} to ${leave.end_date}</span></div>
      <div class="row"><span class="label">Authorized By</span><span class="val">Director (Sneha Dewani)</span></div>
      <div class="row"><span class="label">Status</span><span class="val" style="color:${isApproved ? '#34d399' : '#fb7185'}">${newStatus}</span></div>
    </div>

    <a href="https://aqua-cobra-498785.hostingersite.com" class="btn">Return to THRM HRMS Portal →</a>
  </div>
</body>
</html>
      `.trim());
      return;
    }

    res.status(404).send(`
      <body style="background:#0f172a;color:#f8fafc;font-family:sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;">
        <div style="background:#1e293b;border:1px solid #334155;padding:32px;border-radius:16px;text-align:center;max-width:400px;">
          <h2 style="color:#f43f5e;margin-bottom:12px;">⚠️ Invalid or Expired Token</h2>
          <p style="color:#94a3b8;font-size:14px;margin-bottom:20px;">This approval link has expired or has already been completed.</p>
          <a href="https://aqua-cobra-498785.hostingersite.com" style="color:#0D9488;font-weight:700;">Go to Portal</a>
        </div>
      </body>
    `);
  } catch (err: any) {
    console.error('Approval processing error:', err);
    res.status(500).send('<h1>Server error processing director approval</h1>');
  }
});

/**
 * REST API Approval Endpoint (e.g. for Admin Dashboard one-click approve/reject)
 * POST /api/attendance/approval/:token
 */
punchRouter.post('/approval/:token', async (req: Request, res: Response): Promise<void> => {
  try {
    const { token } = req.params;
    const { action } = req.body;
    const isApproved = String(action).toLowerCase() === 'approve';

    if (!getDbStatus()) {
      res.status(503).json({ success: false, message: 'Database offline.' });
      return;
    }

    // 1. Check attendance records
    const [attRows]: any = await pool.query(
      'SELECT id, employee_id, work_date, approval_type FROM attendance_records WHERE approval_token = ? LIMIT 1',
      [token]
    );

    if (attRows && attRows.length > 0) {
      const rec = attRows[0];
      if (isApproved) {
        await pool.query(
          `UPDATE attendance_records
           SET approval_status = 'APPROVED', approved_by = 'Director (Sneha Dewani)', approved_at = NOW()
           WHERE id = ?`,
          [rec.id]
        );
      } else {
        await pool.query(
          `UPDATE attendance_records
           SET approval_status = 'REJECTED', status = 'ABSENT', total_work_minutes = 0, in_office_minutes = 0, out_of_office_minutes = 0, approved_by = 'Director (Sneha Dewani)', approved_at = NOW()
           WHERE id = ?`,
          [rec.id]
        );
      }
      res.json({
        success: true,
        action: isApproved ? 'APPROVE' : 'REJECT',
        status: isApproved ? 'APPROVED' : 'REJECTED',
        message: `Attendance record ${isApproved ? 'approved' : 'rejected'}.`,
      });
      return;
    }

    // 2. Check employee leaves
    const [leaveRows]: any = await pool.query(
      'SELECT id, employee_id, start_date, is_half_day FROM employee_leaves WHERE approval_token = ? LIMIT 1',
      [token]
    );

    if (leaveRows && leaveRows.length > 0) {
      const leave = leaveRows[0];
      const newStatus = isApproved ? 'APPROVED' : 'REJECTED';
      await pool.query(
        `UPDATE employee_leaves
         SET status = ?, approved_by = 'Director (Sneha Dewani)', approved_at = NOW()
         WHERE id = ?`,
        [newStatus, leave.id]
      );
      if (isApproved) {
        const attStatus = leave.is_half_day ? 'HALF_DAY' : 'ON_LEAVE';
        const recId = `rec-${leave.employee_id}-${leave.start_date}`;
        await pool.query(
          `INSERT INTO attendance_records (id, employee_id, work_date, status, approval_status, approved_by, approved_at)
           VALUES (?, ?, ?, ?, 'APPROVED', 'Director (Sneha Dewani)', NOW())
           ON DUPLICATE KEY UPDATE status = VALUES(status), approval_status = 'APPROVED'`,
          [recId, leave.employee_id, leave.start_date, attStatus]
        );
      }
      res.json({
        success: true,
        action: isApproved ? 'APPROVE' : 'REJECT',
        status: newStatus,
        message: `Leave request ${isApproved ? 'approved' : 'rejected'}.`,
      });
      return;
    }

    res.status(404).json({ success: false, message: 'Invalid or expired approval token.' });
  } catch (err: any) {
    console.error('Post approval error:', err);
    res.status(500).json({ success: false, message: 'Server error processing approval.' });
  }
});

/**
 * Pending Approvals for Director / Admin Portal
 * GET /api/attendance/pending-approvals
 */
punchRouter.get('/pending-approvals', async (req: Request, res: Response): Promise<void> => {
  try {
    if (!getDbStatus()) {
      res.json({ success: true, attendance: [], leaves: [] });
      return;
    }

    const [attRows]: any = await pool.query(
      `SELECT ar.id, ar.employee_id, ar.work_date, ar.first_check_in, ar.current_work_mode,
              ar.approval_status, ar.approval_type, ar.approval_token,
              IFNULL(ar.approval_notes, (SELECT exception_reason FROM attendance_punches ap WHERE ap.employee_id = ar.employee_id AND DATE(ap.punch_timestamp) = ar.work_date ORDER BY ap.punch_timestamp DESC LIMIT 1)) as approval_notes,
              e.name as employee_name, e.employee_code, e.department, e.designation
       FROM attendance_records ar
       JOIN employees e ON ar.employee_id = e.id
       WHERE ar.approval_status = 'PENDING'
       ORDER BY ar.work_date DESC`
    );

    const [leaveRows]: any = await pool.query(
      `SELECT el.id, el.employee_id, el.leave_type, el.start_date, el.end_date, el.days_count,
              el.is_half_day, el.reason, el.status, el.approval_token,
              e.name as employee_name, e.employee_code, e.department, e.designation
       FROM employee_leaves el
       JOIN employees e ON el.employee_id = e.id
       WHERE el.status = 'PENDING'
       ORDER BY el.start_date DESC`
    );

    res.json({
      success: true,
      attendance: attRows || [],
      leaves: leaveRows || [],
      totalPending: (attRows?.length || 0) + (leaveRows?.length || 0),
    });
  } catch (err: any) {
    console.error('Get pending approvals error:', err);
    res.status(500).json({ success: false, message: 'Server error fetching pending approvals.' });
  }
});


