import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import { pool, getDbStatus } from '../config/db';
import { calculateDistanceMeters } from '../utils/geo';
import { getEmployeePolicySettings, verifyEmployeeDevicePolicy, resolveShift } from '../utils/policy';
import { getISTDate, formatTo12Hour } from '../utils/timeUtils';
import { handlePunch } from './punchHandler';
import { decideCorrection } from './correctionRoutes';
import { PUNCH_LABELS, TimelinePunch, fmt12, recomputeDay } from '../services/attendanceDay';
import { requireAdmin, requireEmployeeAccess, optionalAuth, authCompanyId, getCompanyIdOfEmployee } from '../middleware/auth';
import { loadWorkCalendar, classifyDay } from '../services/workCalendar';
import { applyApprovedLeaveToAttendance } from './companyRoutes';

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
  // Always the signed-in user's own office / policy
  const companyId = authCompanyId(req);
  const employeeId: string | undefined = req.authUser?.id;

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
 * Punch In / Out / Break / Shoot — see punchHandler.ts for the full rule set
 * POST /api/attendance/punch
 */
punchRouter.post('/punch', handlePunch);

/**
 * Today's Punches for Employee
 * GET /api/attendance/today/:employeeId
 */
punchRouter.get('/today/:employeeId', requireEmployeeAccess, async (req: Request, res: Response) => {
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
        'SELECT id, admin_email, admin_name FROM companies WHERE id = ? OR id = ? OR admin_email = ? LIMIT 1',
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
         ORDER BY punch_timestamp DESC, id DESC`,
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
        if (hasClockedIn && !hasClockedOut && latestPunch?.type !== 'OUT') {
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
              } else if (pMode === 'OFFICE' || pMode === 'BREAK') {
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

          if (latestPunch && latestPunch.type !== 'OUT' && segStartMins !== null) {
            const [nowH, nowM] = String(timeStr24).split(':').map(Number);
            let liveDiff = (nowH * 60 + nowM) - segStartMins;
            if (liveDiff < 0) liveDiff += 24 * 60;
            if (pMode === 'SHOOT') {
              calcOutOfOffice += liveDiff;
            } else {
              calcInOffice += liveDiff;
            }
          }

          // The punches are the source of truth for the live mode (the cached record column can lag
          // behind approvals and director edits)
          if (latestPunch && latestPunch.type !== 'OUT') {
            let liveMode = 'OFFICE';
            for (const p of chronologicalPunches) {
              if (p.type === 'IN') liveMode = p.workMode === 'SHOOT' ? 'SHOOT' : 'OFFICE';
              else if (p.type === 'SHOOT_START') liveMode = 'SHOOT';
              else if (p.type === 'SHOOT_END') liveMode = 'OFFICE';
            }
            currentWorkMode = liveMode;
          }

          // Working hours include break time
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
punchRouter.get('/history/:employeeId', requireEmployeeAccess, async (req: Request, res: Response) => {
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
           IF(approval_status = 'REJECTED' AND status_override IS NULL, 'ABSENT', status) as status,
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
punchRouter.get('/summary/:employeeId', requireEmployeeAccess, async (req: Request, res: Response) => {
  try {
    const { employeeId } = req.params;

    if (getDbStatus()) {
      const { month, year } = getISTDate();

      // Same shift rule as attendance: custom timings, else the policy tier's
      const shiftPolicy = await getEmployeePolicySettings(employeeId);
      const shiftStartStr = shiftPolicy.shiftStart;
      const shiftEndStr = shiftPolicy.shiftEnd;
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
punchRouter.get('/month/:employeeId', requireEmployeeAccess, async (req: Request, res: Response) => {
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
        'SELECT id, admin_email, admin_name FROM companies WHERE id = ? OR id = ? OR admin_email = ? LIMIT 1',
        [employeeId, employeeId.replace(/^admin-/, ''), employeeId]
      ).catch(() => [[]]);
      if (compRows && compRows.length > 0) {
        candidateIds.push(compRows[0].id);
        candidateIds.push(`admin-${compRows[0].id}`);
      }

      const [empRows]: any = await pool.query(
        'SELECT id, name, employee_code, department, designation, company_id, email, policy_tier_code, role, shift_start, shift_end, shift_custom FROM employees WHERE id = ? OR email = ? LIMIT 1',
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
          name: compRows[0].admin_name || 'Company Director',
          employeeCode: 'ADMIN',
          department: 'Direction & Management',
          designation: 'Company Director & Owner',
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
          empRows[0].role === 'ADMIN'
        ))
      );

      // Late-arrival cutoff = shift start + grace period from the employee's policy tier
      // (company-specific tier preferred over the 'default' one, same as the director dashboard).
      let shiftStartForLate = '10:30';
      let graceForLate = 15;
      // Flexible-hours tiers have no late rule (same as the punch server and the director dashboard)
      let flexibleShift = false;
      if (empRows && empRows.length > 0) {
        const tierCode = empRows[0].policy_tier_code || 'FULL_TIME';
        const tierCompanyId = empRows[0].company_id || 'default';
        const [tierRows]: any = await pool.query(
          `SELECT shift_type, shift_start_time, shift_end_time, grace_period_minutes FROM company_policy_tiers
           WHERE (company_id = ? OR company_id = 'default') AND tier_code = ?
           ORDER BY (company_id = ?) DESC LIMIT 1`,
          [tierCompanyId, tierCode, tierCompanyId]
        ).catch(() => [[]]);
        const tier = tierRows && tierRows.length > 0 ? tierRows[0] : null;
        flexibleShift = tier?.shift_type === 'FLEXIBLE';
        shiftStartForLate = resolveShift(empRows[0], tier).start;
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

      const canDecide = req.authUser?.role === 'ADMIN' && !req.authUser.ids.includes(employeeId);

      // Month boundaries
      const daysInMonth = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate();
      const workCal = await loadWorkCalendar(await getCompanyIdOfEmployee(employeeId));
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
                current_work_mode, status, status_override, approval_status, approval_type, approval_notes, approval_token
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
         ORDER BY punch_timestamp ASC, id ASC`,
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
        const offDay = classifyDay(workCal, dateStr);
        const isSunday = offDay.off; // weekly off or company holiday

        const isToday = dateStr === todayStr;
        const isPast = dateStr < todayStr;
        const isFuture = dateStr > todayStr;

        const rec = recordsByDate.get(dateStr);
        const dayPunches = punchesByDate.get(dateStr) || [];

        // Check if on leave
        const matchingLeave = isSunday ? undefined : (leaves || []).find((l: any) => dateStr >= l.startDate && dateStr <= l.endDate);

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

        // Check if unverified / outside geofence punch. Office punches only: a WFH day (remote staff, or a
        // WFH punch-in) has no office geofence, so its location is never "outside".
        const isWfhDay = rec?.approval_type === 'WFH' || rec?.status === 'WFH' || dayPunches.some((p: any) => p.workMode === 'WFH');
        if (!isWfhDay && dayPunches.some((p: any) => !p.verified && p.workMode !== 'SHOOT' && (p.distanceMeters > 150 || p.distanceMeters === null))) {
          hasPunchError = true;
        }

        // Late if first check-in is after shift start + tier grace period - ONLY for regular staff, DIRECTORS & FOUNDERS are 100% EXEMPT
        // A status set by hand replaces the late mark too
        if (!rec?.status_override && !isDirectorUser && !flexibleShift && firstCheckIn && !isSunday) {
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
          if (rec.status_override) {
            // Set by hand by a director: shown as it is, whatever the punches, shoots or approvals say
            switch (rec.status_override) {
              case 'ABSENT':
                status = 'ABSENT';
                statusBadgeLabel = 'Absent';
                daysAbsent++;
                break;
              case 'HALF_DAY':
                status = 'HALF_DAY';
                statusBadgeLabel = 'Half Day';
                halfDays++;
                daysPresent += 0.5;
                daysAbsent += 0.5;
                break;
              case 'ON_LEAVE':
                status = 'ON_LEAVE';
                statusBadgeLabel = 'On Leave';
                leaveDays++;
                break;
              default:
                status = 'PRESENT';
                statusBadgeLabel = rec.status_override === 'WFH' ? 'Work From Home' : 'Present';
                daysPresent++;
            }
          } else if (rec.status === 'ON_LEAVE' && !rec.first_check_in) {
            status = 'ON_LEAVE';
            statusBadgeLabel = 'On Leave';
            leaveDays++;
          } else if (rec.approval_status === 'REJECTED') {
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
          } else if (rec.status === 'HALF_DAY' || (rec.status !== 'ABSENT' && !isDirectorUser && totalWorkMinutes > 0 && totalWorkMinutes < 240 && !isShoot)) {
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
          } else if (rec.status === 'ABSENT') {
            status = 'ABSENT';
            statusBadgeLabel = 'Absent (below minimum hours)';
            daysAbsent++;
          } else {
            status = 'PRESENT';
            statusBadgeLabel =
              (rec.status === 'WFH' || rec.approval_type === 'WFH' ? 'Work From Home' : 'Present') + (isLate ? ' (Late)' : '');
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
          statusBadgeLabel = offDay.kind === 'HOLIDAY' ? `Holiday — ${offDay.name}` : 'Week Off';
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
          isWfh: rec?.status_override ? rec.status_override === 'WFH' : rec?.status === 'WFH' || rec?.approval_type === 'WFH',
          isHoliday: offDay.kind === 'HOLIDAY',
          hasPunchError,
          firstCheckIn,
          lastCheckOut,
          totalWorkMinutes,
          inOfficeMinutes,
          outOfOfficeMinutes,
          approvalStatus,
          approvalType,
          approvalNotes,
          // Only directors viewing someone else's calendar get the token to approve/reject from here
          approvalToken: canDecide && rec?.approval_status === 'PENDING' ? rec?.approval_token || null : null,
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
            employeeCode: 'EMP',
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

// ─────────────────────────────────────────────────────────────────────────────
// Director approvals (WFH / Field-Shoot / Outside-geofence punches and leave requests)
// ─────────────────────────────────────────────────────────────────────────────

const escapeHtml = (v: any) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));

const APPROVAL_TYPE_LABELS: Record<string, string> = {
  WFH: 'Work From Home (WFH)',
  SHOOT: 'On Shoot / Field Work',
  OUTSIDE_GEOFENCE: 'Punch outside office geofence',
  GPS_UNAVAILABLE: 'Punch without GPS location',
  LEAVE: 'Leave request',
  CORRECTION: 'Attendance correction',
};

function renderApprovalPage(opts: { title: string; tone: 'ok' | 'bad' | 'neutral'; bodyHtml: string }): string {
  const accent = opts.tone === 'ok' ? '#10b981' : opts.tone === 'bad' ? '#f43f5e' : '#0d9488';
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>THRM HRMS • ${escapeHtml(opts.title)}</title>
<style>
*{box-sizing:border-box;margin:0;padding:0}
body{background:#0f172a;color:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:16px}
.card{background:#1e293b;border:1px solid #334155;border-top:4px solid ${accent};border-radius:20px;max-width:480px;width:100%;padding:28px 24px;box-shadow:0 20px 40px rgba(0,0,0,.45)}
h1{font-size:20px;font-weight:800;margin-bottom:8px}
p{font-size:14px;color:#94a3b8;line-height:1.6;margin-bottom:16px}
dl{display:grid;grid-template-columns:auto 1fr;gap:8px 14px;font-size:14px;margin:16px 0 22px}
dt{color:#94a3b8}dd{color:#f1f5f9;font-weight:600;word-break:break-word}
.row{display:flex;gap:10px;flex-wrap:wrap}
button{flex:1;min-width:140px;border:0;border-radius:12px;padding:14px;font-size:15px;font-weight:800;cursor:pointer;color:#fff}
.approve{background:#10b981}.reject{background:#e11d48}
.pre{outline:3px solid #fbbf24;outline-offset:2px}
</style></head><body><div class="card">${opts.bodyHtml}</div></body></html>`;
}

interface ApprovalTarget {
  kind: 'attendance' | 'leave' | 'correction';
  id: string;
  employeeId: string;
  employeeName: string;
  employeeCode: string;
  companyId: string | null;
  approvalType: string;
  currentStatus: string;
  dateLabel: string;
  details: string;
}

async function findApprovalTarget(token: string): Promise<ApprovalTarget | null> {
  if (!token || token.length < 20) return null;

  const [attRows]: any = await pool.query(
    `SELECT ar.id, ar.employee_id, DATE_FORMAT(ar.work_date, '%a, %d %b %Y') AS work_date_label, ar.approval_status,
            ar.approval_type, ar.approval_notes, TIME_FORMAT(ar.first_check_in, '%h:%i %p') AS check_in,
            e.name, e.employee_code, e.company_id
     FROM attendance_records ar JOIN employees e ON ar.employee_id = e.id
     WHERE ar.approval_token = ? LIMIT 1`,
    [token]
  );
  if (attRows && attRows.length > 0) {
    const r = attRows[0];
    return {
      kind: 'attendance',
      id: r.id,
      employeeId: r.employee_id,
      employeeName: r.name,
      employeeCode: r.employee_code,
      companyId: r.company_id,
      approvalType: r.approval_type || 'NONE',
      currentStatus: r.approval_status || 'PENDING',
      dateLabel: `${r.work_date_label}${r.check_in ? ` · checked in ${r.check_in}` : ''}`,
      details: r.approval_notes || '',
    };
  }

  const [leaveRows]: any = await pool.query(
    `SELECT l.id, l.employee_id, l.leave_type, l.status, l.reason, l.is_half_day,
            DATE_FORMAT(l.start_date, '%d %b %Y') AS s, DATE_FORMAT(l.end_date, '%d %b %Y') AS e_,
            e.name, e.employee_code, e.company_id
     FROM employee_leaves l JOIN employees e ON l.employee_id = e.id
     WHERE l.approval_token = ? LIMIT 1`,
    [token]
  );
  if (leaveRows && leaveRows.length > 0) {
    const l = leaveRows[0];
    return {
      kind: 'leave',
      id: l.id,
      employeeId: l.employee_id,
      employeeName: l.name,
      employeeCode: l.employee_code,
      companyId: l.company_id,
      approvalType: 'LEAVE',
      currentStatus: l.status || 'PENDING',
      dateLabel: l.s === l.e_ ? l.s : `${l.s} → ${l.e_}`,
      details: `${l.is_half_day ? 'Half day' : String(l.leave_type || '').toLowerCase()} leave${l.reason ? ` — ${l.reason}` : ''}`,
    };
  }

  const [corrRows]: any = await pool.query(
    `SELECT c.id, c.employee_id, c.status, c.reason, c.punches_json, DATE_FORMAT(c.work_date, '%a, %d %b %Y') AS d,
            e.name, e.employee_code, e.company_id
     FROM attendance_corrections c JOIN employees e ON c.employee_id = e.id
     WHERE c.approval_token = ? LIMIT 1`,
    [token]
  );
  if (corrRows && corrRows.length > 0) {
    const c = corrRows[0];
    const proposed: TimelinePunch[] = JSON.parse(c.punches_json || '[]');
    return {
      kind: 'correction',
      id: c.id,
      employeeId: c.employee_id,
      employeeName: c.name,
      employeeCode: c.employee_code,
      companyId: c.company_id,
      approvalType: 'CORRECTION',
      currentStatus: c.status || 'PENDING',
      dateLabel: c.d,
      details: `${proposed.map((p) => `${PUNCH_LABELS[p.type]} ${fmt12(p.time)}`).join(', ')} — ${c.reason}`,
    };
  }
  return null;
}

async function applyDecision(target: ApprovalTarget, approve: boolean, approverName: string, approverId?: string | null): Promise<void> {
  if (target.kind === 'correction') {
    await decideCorrection(target.id, approve, { id: approverId || null, name: approverName });
    return;
  }
  if (target.kind === 'leave') {
    await pool.query('UPDATE employee_leaves SET status = ?, approved_by = ?, approved_at = NOW() WHERE id = ?', [
      approve ? 'APPROVED' : 'REJECTED',
      approverName,
      target.id,
    ]);
    if (approve) {
      const [rows]: any = await pool.query(
        `SELECT employee_id, DATE_FORMAT(start_date, '%Y-%m-%d') AS s, DATE_FORMAT(end_date, '%Y-%m-%d') AS e, is_half_day, leave_type
         FROM employee_leaves WHERE id = ?`,
        [target.id]
      );
      const l = rows?.[0];
      if (l) await applyApprovedLeaveToAttendance(l.employee_id, l.s, l.e || l.s, Boolean(l.is_half_day) || l.leave_type === 'HALF_DAY', approverName);
    }
    return;
  }

  if (approve) {
    await pool.query(
      `UPDATE attendance_records
       SET approval_status = 'APPROVED', approved_by = ?, approved_at = NOW(),
           status = IF(status_override IS NOT NULL, status_override,
                       IF(approval_type = 'WFH' AND status IN ('PRESENT', 'ABSENT'), 'WFH',
                         IF(status = 'ABSENT' AND last_check_out IS NULL, 'PRESENT', status)))
       WHERE id = ?`,
      [approverName, target.id]
    );
    // Approving where someone worked from does not waive the hours rules: a finished day is
    // recomputed from its punches (an approved 1-minute WFH day is still absent, not a paid full day).
    const [recRows]: any = await pool.query(
      `SELECT employee_id, DATE_FORMAT(work_date, '%Y-%m-%d') AS d, last_check_out FROM attendance_records WHERE id = ?`,
      [target.id]
    );
    const rec = recRows?.[0];
    if (rec && rec.last_check_out) await recomputeDay(rec.employee_id, rec.d);
    return;
  }

  // Rejection of a mid-day shoot after a verified office punch-in keeps the office hours;
  // anything else (WFH, field from the start, outside-geofence punch-in) makes the day absent.
  const [firstIn]: any = await pool.query(
    `SELECT ap.is_remote_exception, ap.work_mode FROM attendance_punches ap
     JOIN attendance_records ar ON ar.employee_id = ap.employee_id AND DATE(ap.punch_timestamp) = ar.work_date
     WHERE ar.id = ? AND ap.punch_type = 'IN'
     ORDER BY ap.punch_timestamp ASC LIMIT 1`,
    [target.id]
  );
  const officeMorning = target.approvalType === 'SHOOT' && firstIn?.[0] && !Number(firstIn[0].is_remote_exception) && firstIn[0].work_mode !== 'SHOOT';

  if (officeMorning) {
    await pool.query(
      `UPDATE attendance_records
       SET approval_status = 'REJECTED', approved_by = ?, approved_at = NOW(),
           out_of_office_minutes = 0,
           total_work_minutes = IF(last_check_out IS NULL, total_work_minutes, IFNULL(in_office_minutes, 0))
       WHERE id = ?`,
      [approverName, target.id]
    );
  } else {
    await pool.query(
      `UPDATE attendance_records
       SET approval_status = 'REJECTED', status = 'ABSENT', status_override = NULL, total_work_minutes = 0, in_office_minutes = 0,
           out_of_office_minutes = 0, approved_by = ?, approved_at = NOW()
       WHERE id = ?`,
      [approverName, target.id]
    );
  }
}

/**
 * Email link landing page. Shows the request and asks the director to confirm with a button —
 * a plain GET never changes anything, because email security scanners pre-open links.
 * GET /api/attendance/approval/:token?action=approve|reject
 */
punchRouter.get('/approval/:token', async (req: Request, res: Response): Promise<void> => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  try {
    if (!getDbStatus()) {
      res.status(503).send(renderApprovalPage({ title: 'Unavailable', tone: 'bad', bodyHtml: '<h1>Database unavailable</h1><p>Please try again shortly.</p>' }));
      return;
    }
    const target = await findApprovalTarget(String(req.params.token || ''));
    if (!target) {
      res.status(404).send(renderApprovalPage({ title: 'Invalid link', tone: 'bad', bodyHtml: '<h1>Invalid or expired link</h1><p>This approval link is no longer valid. Open the THRM dashboard to review pending requests.</p>' }));
      return;
    }

    const preselect = String(req.query.action || '').toLowerCase();
    const typeLabel = APPROVAL_TYPE_LABELS[target.approvalType] || target.approvalType;
    const details = `<dl>
      <dt>Employee</dt><dd>${escapeHtml(target.employeeName)} (${escapeHtml(target.employeeCode)})</dd>
      <dt>Request</dt><dd>${escapeHtml(typeLabel)}</dd>
      <dt>Date</dt><dd>${escapeHtml(target.dateLabel)}</dd>
      ${target.details ? `<dt>Reason</dt><dd>${escapeHtml(target.details)}</dd>` : ''}
    </dl>`;

    if (target.currentStatus !== 'PENDING') {
      res.send(
        renderApprovalPage({
          title: 'Already processed',
          tone: 'neutral',
          bodyHtml: `<h1>Already ${escapeHtml(String(target.currentStatus).toLowerCase())}</h1>${details}<p>This request has already been decided. Use the THRM dashboard to change it.</p>`,
        })
      );
      return;
    }

    res.send(
      renderApprovalPage({
        title: 'Approval required',
        tone: 'neutral',
        bodyHtml: `<h1>Director approval required</h1>${details}
        <form method="POST" class="row">
          <button type="submit" name="action" value="approve" class="approve${preselect === 'approve' ? ' pre' : ''}">✓ Approve</button>
          <button type="submit" name="action" value="reject" class="reject${preselect === 'reject' ? ' pre' : ''}">✕ Reject</button>
        </form>`,
      })
    );
  } catch (err: any) {
    console.error('Approval page error:', err);
    res.status(500).send(renderApprovalPage({ title: 'Error', tone: 'bad', bodyHtml: '<h1>Something went wrong</h1><p>Please try again.</p>' }));
  }
});

/**
 * Approve / reject a request.
 * - From the email page (form post, token only), or
 * - From the dashboard (JSON + Bearer token: must be a director of the same company; may also change a past decision).
 * POST /api/attendance/approval/:token   body: { action: 'approve' | 'reject' }
 */
punchRouter.post('/approval/:token', optionalAuth, async (req: Request, res: Response): Promise<void> => {
  const wantsHtml = Boolean(req.is('application/x-www-form-urlencoded'));
  const fail = (status: number, title: string, message: string) => {
    if (wantsHtml) {
      res.status(status).setHeader('Content-Type', 'text/html; charset=utf-8');
      res.send(renderApprovalPage({ title, tone: 'bad', bodyHtml: `<h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p>` }));
    } else {
      res.status(status).json({ success: false, message });
    }
  };

  try {
    if (!getDbStatus()) return fail(503, 'Unavailable', 'Database offline. Please try again shortly.');

    const action = String(req.body?.action || req.query.action || '').toLowerCase();
    if (action !== 'approve' && action !== 'reject') return fail(400, 'Invalid action', 'Action must be approve or reject.');
    const approve = action === 'approve';

    const target = await findApprovalTarget(String(req.params.token || ''));
    if (!target) return fail(404, 'Invalid link', 'Invalid or expired approval token.');

    const authUser = req.authUser;
    if (authUser) {
      if (authUser.role !== 'ADMIN' || authUser.companyId !== target.companyId) {
        return fail(403, 'Not allowed', 'Only directors of this company can decide this request.');
      }
    } else if (target.currentStatus !== 'PENDING') {
      return fail(409, 'Already processed', `This request was already ${String(target.currentStatus).toLowerCase()}. Use the dashboard to change it.`);
    }
    if (authUser && authUser.ids.includes(target.employeeId)) {
      return fail(403, 'Not allowed', 'You cannot approve your own request.');
    }

    const approverName = authUser?.name ? `Director (${authUser.name})` : 'Director (via email)';
    try {
      await applyDecision(target, approve, approverName, authUser?.id || null);
    } catch (e: any) {
      if (typeof e?.status === 'number') return fail(e.status, 'Could not apply', e.message);
      throw e;
    }

    const verb = approve ? 'approved' : 'rejected';
    if (wantsHtml) {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.send(
        renderApprovalPage({
          title: approve ? 'Approved' : 'Rejected',
          tone: approve ? 'ok' : 'bad',
          bodyHtml: `<h1>${approve ? '✓ Approved' : '✕ Rejected'}</h1><p>${escapeHtml(target.employeeName)}'s ${escapeHtml(
            (APPROVAL_TYPE_LABELS[target.approvalType] || 'request').toLowerCase()
          )} for ${escapeHtml(target.dateLabel)} has been ${verb}.</p>`,
        })
      );
      return;
    }
    res.json({
      success: true,
      action: approve ? 'APPROVE' : 'REJECT',
      status: approve ? 'APPROVED' : 'REJECTED',
      message: `${target.kind === 'leave' ? 'Leave request' : target.kind === 'correction' ? 'Correction' : 'Attendance request'} ${verb}.`,
    });
  } catch (err: any) {
    console.error('Post approval error:', err);
    fail(500, 'Error', 'Server error processing approval.');
  }
});

/**
 * Pending approvals for the signed-in director's company
 * GET /api/attendance/pending-approvals
 */
punchRouter.get('/pending-approvals', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  try {
    const companyId = authCompanyId(req);

    const [attRows]: any = await pool.query(
      `SELECT ar.id, ar.employee_id, DATE_FORMAT(ar.work_date, '%Y-%m-%d') AS work_date, ar.first_check_in, ar.current_work_mode,
              ar.approval_status, ar.approval_type, ar.approval_token, ar.approval_notes,
              e.name AS employee_name, e.employee_code, e.department, e.designation
       FROM attendance_records ar
       JOIN employees e ON ar.employee_id = e.id
       WHERE ar.approval_status = 'PENDING' AND e.company_id = ?
       ORDER BY ar.work_date DESC`,
      [companyId]
    );

    const [leaveRows]: any = await pool.query(
      `SELECT el.id, el.employee_id, el.leave_type, DATE_FORMAT(el.start_date, '%Y-%m-%d') AS start_date,
              DATE_FORMAT(el.end_date, '%Y-%m-%d') AS end_date, el.days_count,
              el.is_half_day, el.reason, el.status, el.approval_token,
              e.name AS employee_name, e.employee_code, e.department, e.designation
       FROM employee_leaves el
       JOIN employees e ON el.employee_id = e.id
       WHERE el.status = 'PENDING' AND e.company_id = ?
       ORDER BY el.start_date DESC`,
      [companyId]
    );

    const [corrCount]: any = await pool.query(
      `SELECT COUNT(*) AS n FROM attendance_corrections c JOIN employees e ON e.id = c.employee_id
       WHERE c.status = 'PENDING' AND e.company_id = ?`,
      [companyId]
    );
    const pendingCorrections = Number(corrCount?.[0]?.n) || 0;

    res.json({
      success: true,
      attendance: attRows || [],
      leaves: leaveRows || [],
      pendingCorrections,
      totalPending: (attRows?.length || 0) + (leaveRows?.length || 0) + pendingCorrections,
    });
  } catch (err: any) {
    console.error('Get pending approvals error:', err);
    res.status(500).json({ success: false, message: 'Server error fetching pending approvals.' });
  }
});
