import { Request, Response } from 'express';
import crypto from 'crypto';
import { pool, getDbStatus } from '../config/db';
import { calculateDistanceMeters } from '../utils/geo';
import { getEmployeePolicySettings, verifyEmployeeDevicePolicy, EffectivePolicySettings } from '../utils/policy';
import { getISTDate } from '../utils/timeUtils';
import { notifyDirectors } from '../utils/directors';
import { classifyCompanyDay } from '../services/workCalendar';

/**
 * POST /api/attendance/punch
 *
 * Server-side attendance state machine. The signed-in employee is always the subject of the punch.
 *
 * Body: {
 *   punchType: 'IN' | 'OUT' | 'BREAK_START' | 'BREAK_END' | 'SHOOT_START' | 'SHOOT_END',
 *   workMode?: 'OFFICE' | 'WFH' | 'SHOOT'      (IN only; default OFFICE, or WFH for remote staff)
 *   latitude?, longitude?: number              (omit when GPS is unavailable — never send office coordinates)
 *   reason?: string                            (required for SHOOT, and for OFFICE punches outside the geofence)
 *   deviceId?, deviceName?: string
 * }
 */

type PunchType = 'IN' | 'OUT' | 'BREAK_START' | 'BREAK_END' | 'SHOOT_START' | 'SHOOT_END';
const PUNCH_TYPES: PunchType[] = ['IN', 'OUT', 'BREAK_START', 'BREAK_END', 'SHOOT_START', 'SHOOT_END'];
const WORKING_TYPES = ['IN', 'BREAK_END', 'SHOOT_START', 'SHOOT_END'];

/** First check-in at or after this time (non-directors, office/WFH) is a second-half half day. */
export const HALF_DAY_ARRIVAL_CUTOFF_MINS = 13 * 60;

export const toMins = (t: string | null | undefined): number | null => {
  if (!t) return null;
  const [h, m] = String(t).split(':').map(Number);
  if (isNaN(h) || isNaN(m)) return null;
  return h * 60 + m;
};

const fmt12 = (mins: number): string => {
  const h = Math.floor(mins / 60) % 24;
  const m = mins % 60;
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
};

class PunchError extends Error {
  constructor(public status: number, message: string, public extra: Record<string, any> = {}) {
    super(message);
  }
}

interface DayPunch {
  type: PunchType;
  workMode: string;
  time: string; // HH:mm:ss IST
}

function deriveState(punches: DayPunch[]) {
  let mode: 'OFFICE' | 'SHOOT' = 'OFFICE';
  let breakCount = 0;
  let lastBreakStart: string | null = null;
  for (const p of punches) {
    if (p.type === 'IN') mode = p.workMode === 'SHOOT' ? 'SHOOT' : 'OFFICE';
    else if (p.type === 'SHOOT_START') mode = 'SHOOT';
    else if (p.type === 'SHOOT_END') mode = 'OFFICE';
    else if (p.type === 'BREAK_START') {
      breakCount++;
      lastBreakStart = p.time;
    }
  }
  const latest = punches.length > 0 ? punches[punches.length - 1] : null;
  return {
    latest,
    clockedIn: Boolean(latest && WORKING_TYPES.includes(latest.type)),
    onBreak: latest?.type === 'BREAK_START',
    mode,
    breakCount,
    lastBreakStart,
    firstIn: punches.find((p) => p.type === 'IN' || p.type === 'SHOOT_START') || null,
  };
}

export function arrivalStatus(opts: {
  isDirector: boolean;
  hasHalfDayLeave: boolean;
  mode: 'OFFICE' | 'WFH' | 'SHOOT';
  checkInMins: number;
  policy: EffectivePolicySettings;
}): 'PRESENT' | 'LATE' | 'HALF_DAY' | 'WFH' {
  const { isDirector, hasHalfDayLeave, mode, checkInMins, policy } = opts;
  if (hasHalfDayLeave) return 'HALF_DAY';
  if (isDirector) return mode === 'WFH' ? 'WFH' : 'PRESENT';
  // The cutoff follows the employee's own shift (1:00 PM for a normal day shift, the shift midpoint otherwise)
  if (mode !== 'SHOOT' && checkInMins >= (policy.halfDayCutoffMins ?? HALF_DAY_ARRIVAL_CUTOFF_MINS)) return 'HALF_DAY';
  const lateAfter = (toMins(policy.shiftStart) ?? 630) + policy.gracePeriodMinutes;
  // Late arrival applies only to strict (FIXED) timings, in the office and on WFH alike; flexible-hours
  // tiers have no late rule (same as the director dashboard). A late WFH day stays a WFH day through
  // approval_type = 'WFH'.
  const late = policy.shiftType === 'FIXED' && checkInMins > lateAfter;
  if (mode === 'WFH') return late ? 'LATE' : 'WFH';
  if (mode === 'OFFICE' && late) return 'LATE';
  return 'PRESENT';
}

export async function handlePunch(req: Request, res: Response): Promise<void> {
  if (!getDbStatus()) {
    res.status(503).json({ success: false, message: 'Database is unavailable — your punch was NOT recorded. Please try again.' });
    return;
  }

  const authUser = req.authUser!;
  const body = req.body || {};
  const punchType = String(body.punchType || '').toUpperCase() as PunchType;
  if (!PUNCH_TYPES.includes(punchType)) {
    res.status(400).json({ success: false, message: 'Invalid punch type.' });
    return;
  }
  if (body.employeeId && !authUser.ids.includes(String(body.employeeId))) {
    res.status(403).json({ success: false, message: 'You can only punch for your own account.' });
    return;
  }

  let conn: any = null;
  let txStarted = false;
  try {
    conn = await pool.getConnection();
    await conn.query("SET time_zone = '+05:30'").catch(() => {});
    await conn.beginTransaction();
    txStarted = true;

    // Lock the employee row so concurrent double-taps / multi-tab / multi-device punch requests
    // for the same employee serialize cleanly and can never record duplicate IN punches.
    const [empRows]: any = await conn.query(
      'SELECT id, company_id, name, email, employee_code, department, designation, role, policy_tier_code, registered_device_id, registered_device_name, onboarding_status FROM employees WHERE id = ? LIMIT 1 FOR UPDATE',
      [authUser.id]
    );
    if (!empRows || empRows.length === 0) {
      await conn.rollback();
      res.status(404).json({ success: false, message: 'Employee record not found. Please sign in again.' });
      return;
    }
    const emp = empRows[0];
    const employeeId: string = emp.id;
    const policy = await getEmployeePolicySettings(employeeId);
    const isDirector = authUser.role === 'ADMIN' || policy.isDirector;

    // ── Onboarding Documentation Gate ──
    if (!isDirector) {
      const obStatus = String(emp.onboarding_status || 'COMPLETED').toUpperCase();
      let docGateBlocked = obStatus === 'PENDING_DOCS' || obStatus === 'CHANGES_REQUESTED';
      if (!docGateBlocked && obStatus === 'SUBMITTED') {
        const [csRows]: any = await conn
          .query('SELECT require_doc_approval_before_punch FROM company_settings WHERE company_id = ? LIMIT 1', [emp.company_id])
          .catch(() => [[]]);
        if (csRows?.[0]?.require_doc_approval_before_punch) docGateBlocked = true;
      }
      if (docGateBlocked) {
        await conn.rollback();
        res.status(403).json({
          success: false,
          code: 'ONBOARDING_REQUIRED',
          message:
            obStatus === 'SUBMITTED'
              ? 'Your onboarding documents are submitted and awaiting Director verification before you can punch attendance.'
              : 'Please complete your onboarding form and upload all required documents before punching attendance.',
        });
        return;
      }
    }
    const offDay = await classifyCompanyDay(emp.company_id, getISTDate().dateStr);

    const { dateStr, timeStr24, timeStr12 } = getISTDate();
    const nowMins = toMins(timeStr24)!;
    const reason = String(body.reason || body.note || '').trim().slice(0, 240);
    const deviceId = String(body.deviceId || authUser.deviceId || '').trim() || 'unknown';
    const deviceName = String(body.deviceName || 'Mobile').slice(0, 150);

    // ── Location ──
    const lat = Number(body.latitude);
    const lng = Number(body.longitude);
    const gpsMissing = body.latitude === undefined || body.latitude === null || body.latitude === '' || isNaN(lat) || isNaN(lng) || (lat === 0 && lng === 0);
    const officeConfigured = Boolean(policy.officeLat && policy.officeLng);
    const distanceMeters = !gpsMissing && officeConfigured ? calculateDistanceMeters(lat, lng, policy.officeLat, policy.officeLng) : null;
    const withinRadius = !officeConfigured || (distanceMeters !== null && distanceMeters <= policy.allowedRadiusMeters);
    // Only office punch-ins are checked. Remote staff have no geofence, except when they choose the office for the day.
    const geofenceApplies = (policy.geofenceEnforced || policy.wfhOnly) && !isDirector && officeConfigured;

    // ── Today's state (locked inside transaction) ──
    const [punchRows]: any = await conn.query(
      `SELECT punch_type, work_mode, DATE_FORMAT(punch_timestamp, '%H:%i:%s') AS t
       FROM attendance_punches
       WHERE employee_id IN (?) AND DATE(punch_timestamp) = ?
       ORDER BY punch_timestamp ASC, id ASC`,
      [authUser.ids, dateStr]
    );
    const punches: DayPunch[] = (punchRows || []).map((r: any) => ({ type: r.punch_type, workMode: r.work_mode || 'OFFICE', time: r.t }));
    const state = deriveState(punches);

    const [recRows]: any = await conn.query('SELECT * FROM attendance_records WHERE employee_id IN (?) AND work_date = ? LIMIT 1', [
      authUser.ids,
      dateStr,
    ]);
    let record: any = recRows && recRows.length > 0 ? recRows[0] : null;
    const hasOpenShiftRecord = Boolean(record && record.first_check_in && !record.last_check_out);

    const [halfLeaveRows]: any = await conn.query(
      `SELECT id FROM employee_leaves
       WHERE employee_id = ? AND ? BETWEEN start_date AND end_date AND status != 'REJECTED'
         AND (is_half_day = 1 OR leave_type = 'HALF_DAY') LIMIT 1`,
      [employeeId, dateStr]
    );
    const hasHalfDayLeave = Boolean(halfLeaveRows && halfLeaveRows.length > 0);

    // ── Device anti-proxy check (flags, does not block — login already enforces the binding) ──
    let deviceNote: string | null = null;
    if (!isDirector) {
      const deviceCheck = await verifyEmployeeDevicePolicy(emp, deviceId === 'unknown' ? undefined : deviceId, policy.maxDevicesPerEmployee);
      if (!deviceCheck.allowed) deviceNote = `Unregistered device (${deviceName})`;
    }

    // ── Transition rules ──
    const requireClockedIn = () => {
      if (!state.clockedIn) {
        throw new PunchError(409, state.onBreak ? 'You are on a break. Resume work first.' : 'You are not punched in yet.');
      }
    };

    let mode: 'OFFICE' | 'WFH' | 'SHOOT' = 'OFFICE';
    let approvalStatus: 'APPROVED' | 'PENDING' | null = null; // null = leave the record's approval untouched
    let approvalType = 'NONE';
    let exceptionReason: string | null = null;
    let notifyType: 'WFH' | 'SHOOT' | 'OUTSIDE_GEOFENCE' | null = null;
    let infoNote: string | null = null;

    switch (punchType) {
      case 'IN': {
        if (state.clockedIn || state.onBreak || hasOpenShiftRecord) {
          throw new PunchError(409, 'You are already punched in for today.');
        }
        if (punches.some((p) => p.type === 'IN' || p.type === 'SHOOT_START') || Boolean(record?.first_check_in)) {
          throw new PunchError(
            409,
            'Your shift for today is already completed. Duplicate punch-in is not allowed — use Request a correction if you punched out by mistake.'
          );
        }
        const requested = String(body.workMode || '').toUpperCase();
        mode = requested === 'SHOOT' ? 'SHOOT' : requested === 'WFH' || body.isWfh === true ? 'WFH' : 'OFFICE';
        // Remote (WFH-only) employees: a normal punch-in is a WFH day. They work from the office only by
        // asking for it explicitly, and only while the company lets staff choose where they work.
        if (policy.wfhOnly && mode === 'OFFICE' && !(policy.allowWorkModeChoice && requested === 'OFFICE')) mode = 'WFH';
        if (mode === 'SHOOT' && !policy.allowShootMode) {
          throw new PunchError(403, 'Shoot / Field attendance is turned off for your company.');
        }
        const outsideChoices = [policy.allowWfh && (isDirector || policy.maxWfhDaysMonthly > 0) ? 'Work From Home' : null, policy.allowShootMode ? 'Field/Shoot' : null].filter(Boolean).join(' or ');
        const outsideHint = outsideChoices ? `Choose ${outsideChoices}, or give a reason for your director.` : 'Give a reason for your director.';

        if (mode === 'OFFICE') {
          if (geofenceApplies && (gpsMissing || !withinRadius)) {
            if (!reason) {
              throw new PunchError(
                409,
                gpsMissing
                  ? `Your location could not be verified. ${outsideHint}`
                  : `You are about ${Math.round(distanceMeters || 0)}m from ${policy.officeName} (allowed: ${policy.allowedRadiusMeters}m). ${outsideHint}`,
                {
                  code: gpsMissing ? 'GPS_UNAVAILABLE' : 'OUTSIDE_GEOFENCE',
                  needsChoice: true,
                  distanceMeters: distanceMeters !== null ? Math.round(distanceMeters) : null,
                  allowedRadiusMeters: policy.allowedRadiusMeters,
                  allowWfh: policy.allowWfh,
                  allowShootMode: policy.allowShootMode,
                }
              );
            }
            approvalStatus = 'PENDING';
            approvalType = gpsMissing ? 'GPS_UNAVAILABLE' : 'OUTSIDE_GEOFENCE';
            exceptionReason = gpsMissing ? `GPS unavailable — ${reason}` : `Outside geofence (~${Math.round(distanceMeters || 0)}m) — ${reason}`;
            notifyType = 'OUTSIDE_GEOFENCE';
          } else {
            approvalStatus = 'APPROVED';
            approvalType = isDirector && (gpsMissing || !withinRadius) ? 'DIRECTOR_EXEMPT' : 'NONE';
          }
        } else if (mode === 'WFH') {
          if (!policy.allowWfh) throw new PunchError(403, 'Work From Home is not allowed under your workplace policy.');
          // A monthly allowance of 0 means "Office Only" (as labelled in Config), not unlimited
          if (!isDirector && policy.maxWfhDaysMonthly <= 0) {
            throw new PunchError(403, 'Your workplace policy is office only: Work From Home is not allowed.');
          }
          if (!isDirector && !policy.wfhOnly) {
            const [wfhRows]: any = await pool.query(
              `SELECT COUNT(DISTINCT work_date) AS c FROM attendance_records
               WHERE employee_id = ? AND YEAR(work_date) = YEAR(?) AND MONTH(work_date) = MONTH(?) AND work_date <> ?
                 AND (status = 'WFH' OR approval_type = 'WFH') AND IFNULL(approval_status, 'APPROVED') <> 'REJECTED'`,
              [employeeId, dateStr, dateStr, dateStr]
            );
            const used = Number(wfhRows?.[0]?.c) || 0;
            if (used >= policy.maxWfhDaysMonthly) {
              throw new PunchError(403, `You have already used all ${policy.maxWfhDaysMonthly} WFH day(s) allowed this month.`);
            }
          }
          approvalType = 'WFH';
          exceptionReason = policy.wfhOnly
            ? `Remote employee — Work From Home${reason ? ` — ${reason}` : ''}`
            : `Work From Home (WFH)${reason ? ` — ${reason}` : ''}`;
          if (!isDirector && policy.requireWfhApproval) {
            approvalStatus = 'PENDING';
            notifyType = 'WFH';
          } else {
            approvalStatus = 'APPROVED';
          }
        } else {
          if (!isDirector && !reason) throw new PunchError(400, 'Please tell us which shoot / meeting / field work this is.');
          approvalType = 'SHOOT';
          exceptionReason = reason || 'On Shoot / Field Work';
          approvalStatus = isDirector ? 'APPROVED' : 'PENDING';
          if (!isDirector) notifyType = 'SHOOT';
        }
        break;
      }
      case 'SHOOT_START': {
        requireClockedIn();
        if (state.mode === 'SHOOT') throw new PunchError(409, 'You are already marked as On Shoot / Field Work.');
        if (!policy.allowShootMode) throw new PunchError(403, 'Shoot / Field attendance is turned off for your company.');
        if (!isDirector && !reason) throw new PunchError(400, 'Please give the reason for leaving the office (which shoot, meeting or field work).');
        mode = 'SHOOT';
        approvalType = 'SHOOT';
        exceptionReason = reason || 'On Shoot / Field Work';
        approvalStatus = isDirector ? 'APPROVED' : 'PENDING';
        if (!isDirector) notifyType = 'SHOOT';
        break;
      }
      case 'SHOOT_END': {
        requireClockedIn();
        if (state.mode !== 'SHOOT') throw new PunchError(409, 'You are not on a shoot / field work right now.');
        // Back to wherever the day started; a day that started on a shoot goes back to the usual place
        const startedAt = state.firstIn?.workMode;
        if (startedAt === 'WFH') mode = 'WFH';
        else if (startedAt === 'OFFICE' && policy.allowWorkModeChoice) mode = 'OFFICE';
        else mode = policy.wfhOnly ? 'WFH' : 'OFFICE';
        break;
      }
      case 'BREAK_START': {
        requireClockedIn();
        if (!isDirector && state.breakCount >= policy.maxBreaksPerDay) {
          throw new PunchError(409, `You have already taken the maximum of ${policy.maxBreaksPerDay} break(s) allowed today.`);
        }
        if (!isDirector && policy.breakType === 'FIXED') {
          const inWindow = (start: string, end: string) => {
            const s = toMins(start);
            const e = toMins(end);
            return s !== null && e !== null && nowMins >= s && nowMins <= e;
          };
          // One window per allowed break (1 break = lunch only, 2 = lunch + tea, 3+ = extra windows)
          const windows = policy.breakWindows.filter((w) => toMins(w.start) !== null && toMins(w.end) !== null);
          if (windows.length > 0 && !windows.some((w) => inWindow(w.start, w.end))) {
            const list = windows
              .map((w) => `${w.label.replace(/ Break$/, '').toLowerCase()} (${fmt12(toMins(w.start)!)}–${fmt12(toMins(w.end)!)})`)
              .join(', ');
            throw new PunchError(409, `Breaks are only allowed during: ${list}.`);
          }
        }
        mode = state.mode;
        break;
      }
      case 'BREAK_END': {
        if (!state.onBreak) throw new PunchError(409, 'You are not on a break.');
        mode = state.mode;
        break;
      }
      case 'OUT': {
        if (!state.clockedIn && !state.onBreak) throw new PunchError(409, 'You are not punched in.');
        mode = state.mode;
        break;
      }
    }

    if (deviceNote) exceptionReason = exceptionReason ? `${exceptionReason} | ${deviceNote}` : deviceNote;

    // ── Record the punch ──
    const punchId = `punch-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
    const isRemoteException = mode !== 'OFFICE' || (punchType === 'IN' && approvalStatus === 'PENDING') || Boolean(deviceNote);
    const geofenceVerified = isDirector || (!gpsMissing && withinRadius) ? 1 : 0;

    await conn.query(
      `INSERT INTO attendance_punches (
        id, employee_id, punch_type, work_mode, punch_timestamp, latitude, longitude, distance_from_office_meters,
        is_geofence_verified, is_remote_exception, exception_reason, device_id, device_name
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        punchId,
        employeeId,
        punchType,
        mode,
        `${dateStr} ${timeStr24}`,
        gpsMissing ? null : lat,
        gpsMissing ? null : lng,
        distanceMeters !== null ? Math.round(distanceMeters * 100) / 100 : null,
        geofenceVerified,
        isRemoteException ? 1 : 0,
        exceptionReason,
        deviceId,
        deviceName,
      ]
    );

    // ── Maintain the daily attendance record ──
    const recordId = `rec-${employeeId}-${dateStr}`;
    const approvalToken = approvalStatus === 'PENDING' ? crypto.randomBytes(24).toString('hex') : null;
    const approvedBy = approvalStatus === 'APPROVED' && approvalType !== 'NONE' ? (isDirector ? 'Director (Auto-Approved)' : 'Policy (Auto-Approved)') : null;
    const segmentSince = (ref: any) => {
      const r = toMins(ref);
      return r === null ? 0 : Math.max(0, nowMins - r);
    };

    // A punch-in from a previous session may exist without a record (e.g. legacy data) — rebuild it.
    if (!record && punchType !== 'IN' && state.firstIn) {
      await conn.query(
        `INSERT INTO attendance_records (id, employee_id, work_date, status, first_check_in, current_work_mode, last_mode_switch_time)
         VALUES (?, ?, ?, 'PRESENT', ?, ?, ?)
         ON DUPLICATE KEY UPDATE id = id`,
        [recordId, employeeId, dateStr, state.firstIn.time, state.mode, state.latest?.time || state.firstIn.time]
      );
      const [again]: any = await conn.query('SELECT * FROM attendance_records WHERE employee_id = ? AND work_date = ? LIMIT 1', [
        employeeId,
        dateStr,
      ]);
      record = again?.[0] || null;
    }

    if (punchType === 'IN') {
      const isFirstInToday = punches.length === 0 || !record?.first_check_in;
      const checkInMins = isFirstInToday ? nowMins : toMins(record?.first_check_in) ?? nowMins;
      const firstMode =
        isFirstInToday ? mode : state.firstIn?.workMode === 'SHOOT' ? 'SHOOT' : state.firstIn?.workMode === 'WFH' ? 'WFH' : 'OFFICE';
      // On a weekly off / company holiday there is no late or half-day rule
      const status = arrivalStatus({ isDirector: isDirector || offDay.off, hasHalfDayLeave, mode: firstMode as any, checkInMins, policy });
      const recordMode = mode === 'SHOOT' ? 'SHOOT' : 'OFFICE';

      if (isFirstInToday) {
        await conn.query(
          `INSERT INTO attendance_records (
            id, employee_id, work_date, status, first_check_in, last_check_out, current_work_mode, last_mode_switch_time,
            in_office_minutes, out_of_office_minutes, total_break_minutes, total_work_minutes,
            approval_status, approval_type, approval_token, approval_notes, approved_by, approved_at
          ) VALUES (?, ?, ?, ?, ?, NULL, ?, ?, 0, 0, 0, 0, ?, ?, ?, ?, ?, ?)
          ON DUPLICATE KEY UPDATE
            status = IFNULL(status_override, VALUES(status)),
            first_check_in = IFNULL(first_check_in, VALUES(first_check_in)),
            last_check_out = NULL,
            current_work_mode = VALUES(current_work_mode),
            last_mode_switch_time = VALUES(last_mode_switch_time),
            approval_status = VALUES(approval_status),
            approval_type = VALUES(approval_type),
            approval_token = VALUES(approval_token),
            approval_notes = VALUES(approval_notes),
            approved_by = VALUES(approved_by),
            approved_at = VALUES(approved_at)`,
          [
            recordId,
            employeeId,
            dateStr,
            status,
            timeStr24,
            recordMode,
            timeStr24,
            approvalStatus || 'APPROVED',
            approvalType,
            approvalToken,
            exceptionReason,
            approvedBy,
            approvedBy ? new Date() : null,
          ]
        );
      } else {
        // Punching in again after punching out: resume the day, undo the punch-out half-day downgrade
        const keepRejected = record?.approval_status === 'REJECTED' && approvalStatus !== 'PENDING';
        await conn.query(
          `UPDATE attendance_records SET
             status = IFNULL(status_override, ?), last_check_out = NULL, current_work_mode = ?, last_mode_switch_time = ?
             ${approvalStatus === 'PENDING' ? ', approval_status = ?, approval_type = ?, approval_token = ?, approval_notes = ?, approved_by = NULL, approved_at = NULL' : ''}
           WHERE employee_id = ? AND work_date = ?`,
          approvalStatus === 'PENDING'
            ? [status, recordMode, timeStr24, approvalStatus, approvalType, approvalToken, exceptionReason, employeeId, dateStr]
            : [keepRejected ? 'ABSENT' : status, recordMode, timeStr24, employeeId, dateStr]
        );
      }
    } else if (punchType === 'SHOOT_START') {
      await conn.query(
        `UPDATE attendance_records SET
           in_office_minutes = IFNULL(in_office_minutes, 0) + ?,
           current_work_mode = 'SHOOT', last_mode_switch_time = ?,
           approval_status = IF(approval_status = 'REJECTED', 'REJECTED', ?),
           approval_type = 'SHOOT', approval_token = ?, approval_notes = ?, approved_by = ?, approved_at = ?
         WHERE employee_id = ? AND work_date = ?`,
        [
          segmentSince(record?.last_mode_switch_time || record?.first_check_in),
          timeStr24,
          approvalStatus,
          approvalToken,
          exceptionReason,
          approvedBy,
          approvedBy ? new Date() : null,
          employeeId,
          dateStr,
        ]
      );
    } else if (punchType === 'SHOOT_END') {
      await conn.query(
        `UPDATE attendance_records SET
           out_of_office_minutes = IFNULL(out_of_office_minutes, 0) + ?,
           current_work_mode = 'OFFICE', last_mode_switch_time = ?
         WHERE employee_id = ? AND work_date = ?`,
        [segmentSince(record?.last_mode_switch_time || record?.first_check_in), timeStr24, employeeId, dateStr]
      );
    } else if (punchType === 'BREAK_START') {
      const column = state.mode === 'SHOOT' ? 'out_of_office_minutes' : 'in_office_minutes';
      await conn.query(
        `UPDATE attendance_records SET ${column} = IFNULL(${column}, 0) + ?, last_mode_switch_time = ?
         WHERE employee_id = ? AND work_date = ?`,
        [segmentSince(record?.last_mode_switch_time || record?.first_check_in), timeStr24, employeeId, dateStr]
      );
    } else if (punchType === 'BREAK_END') {
      const breakMins = segmentSince(state.lastBreakStart);
      const totalBreak = (Number(record?.total_break_minutes) || 0) + breakMins;
      await conn.query(
        `UPDATE attendance_records SET total_break_minutes = ?, last_mode_switch_time = ?
         WHERE employee_id = ? AND work_date = ?`,
        [totalBreak, timeStr24, employeeId, dateStr]
      );
      if (!isDirector && totalBreak > policy.maxBreakMinutesTotal) {
        infoNote = `You have used ${totalBreak} min of break today (allowed: ${policy.maxBreakMinutesTotal} min).`;
      }
    } else if (punchType === 'OUT') {
      let inOffice = Number(record?.in_office_minutes) || 0;
      let outOffice = Number(record?.out_of_office_minutes) || 0;
      let totalBreak = Number(record?.total_break_minutes) || 0;
      if (state.onBreak) {
        totalBreak += segmentSince(state.lastBreakStart);
      } else {
        const seg = segmentSince(record?.last_mode_switch_time || record?.first_check_in);
        if (state.mode === 'SHOOT') outOffice += seg;
        else inOffice += seg;
      }
      const totalWork = inOffice + outOffice; // break time is never added to work segments

      // If the policy counts breaks toward the minimum (e.g. "8 hours including lunch"),
      // add the allowed break time back so employees aren't penalised for taking their entitled breaks.
      const allowedBreakMins = policy.breakIncludedInMinHours ? Math.min(totalBreak, policy.maxBreakMinutesTotal) : 0;
      const effectiveWork = totalWork + allowedBreakMins;
      const effectiveInOffice = inOffice + allowedBreakMins;

      let status = record?.status || 'PRESENT';
      const rejected = record?.approval_status === 'REJECTED';
      // Directors are exempt from arrival times only, not from the minimum hours.
      // A status a director set by hand is never recalculated.
      const setByHand = Boolean(record?.status_override);
      if (!setByHand && !offDay.off && !rejected && !['ON_LEAVE', 'ABSENT'].includes(status)) {
        if (effectiveWork < policy.minHalfDayHours * 60) status = 'ABSENT';
        else if (effectiveWork < policy.minFullDayHours * 60) status = 'HALF_DAY';
      }

      await conn.query(
        `UPDATE attendance_records SET
           last_check_out = ?, in_office_minutes = ?, out_of_office_minutes = ?, total_break_minutes = ?,
           total_work_minutes = ?, status = ?, last_mode_switch_time = ?
         WHERE employee_id = ? AND work_date = ?`,
        [timeStr24, effectiveInOffice, outOffice, totalBreak, rejected ? 0 : effectiveWork, status, timeStr24, employeeId, dateStr]
      );

      const h = Math.floor(effectiveWork / 60);
      const m = effectiveWork % 60;
      infoNote = `Worked ${h}h ${m}m today${setByHand ? '' : status === 'HALF_DAY' ? ' — counted as a half day' : status === 'ABSENT' ? ` — below the ${policy.minHalfDayHours}h minimum for a half day` : ''}.`;
    }

    await conn.commit();
    txStarted = false;

    // ── Notify every director for approval ──
    if (notifyType && approvalToken) {
      void notifyDirectors(emp.company_id, {
        approvalType: notifyType,
        employeeName: emp.name || 'Employee',
        employeeCode: emp.employee_code || employeeId,
        department: emp.department || '',
        designation: emp.designation || '',
        requestDate: dateStr,
        requestTime: timeStr12,
        locationInfo: gpsMissing
          ? 'GPS location unavailable on the device'
          : `Lat ${lat.toFixed(5)}, Lng ${lng.toFixed(5)}${distanceMeters !== null ? ` (~${Math.round(distanceMeters)}m from ${policy.officeName})` : ''}`,
        reason: exceptionReason || reason || undefined,
        approvalToken,
      });
    }

    const pending = approvalStatus === 'PENDING';
    const labels: Record<PunchType, string> = {
      IN: mode === 'WFH' ? 'Punched in (Work From Home)' : mode === 'SHOOT' ? 'Punched in (On Shoot / Field)' : 'Punched in',
      OUT: 'Punched out',
      BREAK_START: 'Break started',
      BREAK_END: 'Back from break',
      SHOOT_START: 'Switched to On Shoot / Field Work',
      SHOOT_END: mode === 'WFH' ? 'Back to Work From Home' : 'Returned to office',
    };
    const message = `${labels[punchType]} at ${timeStr12}.${pending ? ' Sent to your directors for approval.' : ''}${infoNote ? ` ${infoNote}` : ''}`;

    res.json({
      success: true,
      message,
      approvalStatus: approvalStatus || record?.approval_status || 'APPROVED',
      approvalType: approvalStatus ? approvalType : record?.approval_type || 'NONE',
      punch: {
        id: punchId,
        type: punchType,
        workMode: mode,
        time: timeStr12,
        distanceMeters: distanceMeters !== null ? Math.round(distanceMeters) : null,
        isGeofenceVerified: Boolean(geofenceVerified),
      },
    });
  } catch (err: any) {
    if (txStarted && conn) {
      await conn.rollback().catch(() => {});
    }
    if (err instanceof PunchError) {
      res.status(err.status).json({ success: false, message: err.message, ...err.extra });
      return;
    }
    console.error('Punch endpoint error:', err);
    res.status(500).json({ success: false, message: 'Server error — your punch was NOT recorded. Please try again.' });
  } finally {
    if (conn) {
      try {
        conn.release();
      } catch {
        // ignore release error
      }
    }
  }
}
