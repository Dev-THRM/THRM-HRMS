import { pool } from '../config/db';
import { getEmployeePolicySettings } from '../utils/policy';
import { arrivalStatus, toMins } from '../routes/punchHandler';
import { classifyCompanyDay } from './workCalendar';

/**
 * Shared helpers for a single employee-day: load its punches, validate a punch sequence,
 * and rebuild the day's attendance_records row from its punches.
 * Used by attendance corrections and director timeline edits.
 */

export type PunchType = 'IN' | 'OUT' | 'BREAK_START' | 'BREAK_END' | 'SHOOT_START' | 'SHOOT_END';
export const PUNCH_TYPES: PunchType[] = ['IN', 'OUT', 'BREAK_START', 'BREAK_END', 'SHOOT_START', 'SHOOT_END'];
export const PUNCH_LABELS: Record<PunchType, string> = {
  IN: 'Punch in',
  OUT: 'Punch out',
  BREAK_START: 'Break start',
  BREAK_END: 'Resume after break',
  SHOOT_START: 'Out to shoot / field',
  SHOOT_END: 'Back to office',
};

export interface TimelinePunch {
  id?: string;
  type: PunchType;
  /** HH:mm:ss (IST) */
  time: string;
  workMode?: 'OFFICE' | 'WFH' | 'SHOOT';
  source?: string;
  device?: string | null;
  reason?: string | null;
  verified?: boolean;
  distanceMeters?: number | null;
}

/** Accepts "HH:mm" or "HH:mm:ss"; returns "HH:mm:ss" or null. */
export function normalizeTime(t: any): string | null {
  const m = String(t ?? '').trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  const sec = Number(m[3] || 0);
  if (h > 23 || min > 59 || sec > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

const secs = (t: string) => {
  const [h, m, s] = t.split(':').map(Number);
  return h * 3600 + m * 60 + (s || 0);
};

export function fmt12(t: string | null | undefined): string {
  if (!t) return '—';
  const [h, m] = t.split(':').map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
}

/**
 * Checks that a day's punches (any order) form a valid sequence. Returns an error message or null.
 */
export function validateSequence(punches: TimelinePunch[]): string | null {
  const sorted = [...punches].sort((a, b) => secs(a.time) - secs(b.time));
  for (let i = 1; i < sorted.length; i++) {
    if (secs(sorted[i].time) === secs(sorted[i - 1].time)) {
      return `Two punches at the same time (${fmt12(sorted[i].time)}). Use different times.`;
    }
  }
  let state: 'NONE' | 'WORKING' | 'BREAK' | 'OUT' = 'NONE';
  let mode: 'OFFICE' | 'SHOOT' = 'OFFICE';
  for (const p of sorted) {
    const at = `${PUNCH_LABELS[p.type]} at ${fmt12(p.time)}`;
    switch (p.type) {
      case 'IN':
        if (state === 'WORKING' || state === 'BREAK') return `${at}: already punched in at that time.`;
        state = 'WORKING';
        mode = p.workMode === 'SHOOT' ? 'SHOOT' : 'OFFICE';
        break;
      case 'OUT':
        if (state !== 'WORKING' && state !== 'BREAK') return `${at}: there is no punch-in before it.`;
        state = 'OUT';
        break;
      case 'BREAK_START':
        if (state !== 'WORKING') return `${at}: must be while working.`;
        state = 'BREAK';
        break;
      case 'BREAK_END':
        if (state !== 'BREAK') return `${at}: there is no break start before it.`;
        state = 'WORKING';
        break;
      case 'SHOOT_START':
        if (state !== 'WORKING') return `${at}: must be while working.`;
        if (mode === 'SHOOT') return `${at}: already on shoot / field at that time.`;
        mode = 'SHOOT';
        break;
      case 'SHOOT_END':
        if (state !== 'WORKING') return `${at}: must be while working.`;
        if (mode !== 'SHOOT') return `${at}: was not on shoot / field at that time.`;
        mode = 'OFFICE';
        break;
      default:
        return 'Unknown punch type.';
    }
  }
  return null;
}

export interface CorrectionPlan {
  /** Error when the request cannot fit the day's timeline, otherwise null */
  error: string | null;
  /** New punches to insert */
  adds: TimelinePunch[];
  /** Existing punches whose time changes (e.g. punched in late, actually arrived earlier) */
  moves: { id: string; type: PunchType; from: string; to: string; workMode?: TimelinePunch['workMode'] }[];
  /** Human-readable summary, e.g. "Punch in 2:34 PM → 10:30 AM" */
  changes: string[];
}

/**
 * Works out how a correction request applies to a day's existing punches.
 * A proposed punch is added when it fits. Otherwise:
 *  - a punch-in earlier than the recorded first punch-in moves that punch-in earlier
 *    (employee arrived on time but punched in late);
 *  - a punch-out later than the recorded last punch-out moves that punch-out later.
 */
export function planCorrection(existing: TimelinePunch[], proposed: TimelinePunch[]): CorrectionPlan {
  let working: TimelinePunch[] = existing.map((p) => ({ ...p }));
  const adds: TimelinePunch[] = [];
  const moves: CorrectionPlan['moves'] = [];
  const changes: string[] = [];
  const byTime = (list: TimelinePunch[]) => [...list].sort((a, b) => secs(a.time) - secs(b.time));

  for (const p of byTime(proposed)) {
    const withAdd = [...working, p];
    const addError = validateSequence(withAdd);
    if (!addError) {
      working = withAdd;
      adds.push(p);
      changes.push(`Add ${PUNCH_LABELS[p.type].toLowerCase()} at ${fmt12(p.time)}`);
      continue;
    }

    const sorted = byTime(working);
    let target: TimelinePunch | undefined;
    if (p.type === 'IN') {
      const first = sorted[0];
      if (first && first.type === 'IN' && secs(p.time) < secs(first.time)) target = first;
    } else if (p.type === 'OUT') {
      const last = sorted[sorted.length - 1];
      if (last && last.type === 'OUT' && secs(p.time) > secs(last.time)) target = last;
    }

    if (target && target.id) {
      const moved = working.map((w) => (w === target ? { ...w, time: p.time, workMode: p.type === 'IN' ? p.workMode || w.workMode : w.workMode } : w));
      if (!validateSequence(moved)) {
        moves.push({ id: target.id, type: target.type, from: target.time, to: p.time, workMode: p.type === 'IN' ? p.workMode : undefined });
        changes.push(`Change ${PUNCH_LABELS[target.type].toLowerCase()} ${fmt12(target.time)} → ${fmt12(p.time)}`);
        working = moved;
        continue;
      }
    }

    return { error: addError, adds: [], moves: [], changes: [] };
  }

  return { error: null, adds, moves, changes };
}

export async function loadDayPunches(employeeId: string, date: string): Promise<TimelinePunch[]> {
  const [rows]: any = await pool.query(
    `SELECT id, punch_type, work_mode, DATE_FORMAT(punch_timestamp, '%H:%i:%s') AS t, IFNULL(source, 'DEVICE') AS source,
            device_name, exception_reason, is_geofence_verified, distance_from_office_meters
     FROM attendance_punches
     WHERE employee_id = ? AND DATE(punch_timestamp) = ?
     ORDER BY punch_timestamp ASC, id ASC`,
    [employeeId, date]
  );
  return (rows || []).map((r: any) => ({
    id: r.id,
    type: r.punch_type,
    time: r.t,
    workMode: r.work_mode === 'SHOOT' ? 'SHOOT' : r.work_mode === 'WFH' ? 'WFH' : 'OFFICE',
    source: r.source,
    device: r.device_name,
    reason: r.exception_reason,
    verified: Boolean(r.is_geofence_verified),
    distanceMeters: r.distance_from_office_meters !== null ? Number(r.distance_from_office_meters) : null,
  }));
}

export type DayStatusOverride = 'AUTO' | 'PRESENT' | 'HALF_DAY' | 'WFH' | 'ABSENT' | 'ON_LEAVE';

/**
 * Rebuilds the attendance_records row for one employee-day from its punches, applying the same
 * late / half-day / minimum-hours rules as live punching. Approval fields are preserved.
 * A status set by hand stays until it is changed: pass a status to force it, 'AUTO' to go back to the
 * calculated one, or nothing to keep whatever is stored.
 */
export async function recomputeDay(employeeId: string, date: string, statusOverride?: DayStatusOverride): Promise<void> {
  const punches = await loadDayPunches(employeeId, date);
  const [recRows]: any = await pool.query('SELECT * FROM attendance_records WHERE employee_id = ? AND work_date = ? LIMIT 1', [
    employeeId,
    date,
  ]);
  const record = recRows?.[0] || null;
  const requested: string | null = statusOverride || record?.status_override || null;
  const override = requested && requested !== 'AUTO' ? requested : null;

  const [leaveRows]: any = await pool.query(
    `SELECT leave_type, is_half_day FROM employee_leaves
     WHERE employee_id = ? AND ? BETWEEN start_date AND end_date AND status = 'APPROVED' LIMIT 1`,
    [employeeId, date]
  );
  const leave = leaveRows?.[0] || null;
  const halfDayLeave = Boolean(leave && (leave.is_half_day || leave.leave_type === 'HALF_DAY'));

  if (punches.length === 0) {
    if (override) {
      const approvalType = override === 'WFH' ? 'WFH' : 'NONE';
      await pool.query(
        `INSERT INTO attendance_records (
           id, employee_id, work_date, status, status_override, first_check_in, last_check_out,
           in_office_minutes, out_of_office_minutes, total_break_minutes, total_work_minutes,
           approval_status, approval_type, last_mode_switch_time
         ) VALUES (?, ?, ?, ?, ?, NULL, NULL, 0, 0, 0, 0, 'APPROVED', ?, NULL)
         ON DUPLICATE KEY UPDATE
           status = VALUES(status), status_override = VALUES(status_override), first_check_in = NULL, last_check_out = NULL,
           in_office_minutes = 0, out_of_office_minutes = 0, total_break_minutes = 0,
           total_work_minutes = 0, approval_status = 'APPROVED', approval_type = VALUES(approval_type),
           last_mode_switch_time = NULL`,
        [`rec-${employeeId}-${date}`, employeeId, date, override, override, approvalType]
      );
      return;
    }
    if (!record) return;
    if (leave && !halfDayLeave) {
      await pool.query(
        `UPDATE attendance_records SET status = 'ON_LEAVE', status_override = NULL, first_check_in = NULL, last_check_out = NULL, in_office_minutes = 0,
           out_of_office_minutes = 0, total_break_minutes = 0, total_work_minutes = 0, last_mode_switch_time = NULL
         WHERE id = ?`,
        [record.id]
      );
    } else if (leave && halfDayLeave) {
      await pool.query(
        `UPDATE attendance_records SET status = 'HALF_DAY', status_override = NULL, first_check_in = NULL, last_check_out = NULL, in_office_minutes = 0,
           out_of_office_minutes = 0, total_break_minutes = 0, total_work_minutes = 0, last_mode_switch_time = NULL
         WHERE id = ?`,
        [record.id]
      );
    } else {
      await pool.query('DELETE FROM attendance_records WHERE id = ?', [record.id]);
    }
    return;
  }

  const policy = await getEmployeePolicySettings(employeeId);
  const offDay = await classifyCompanyDay(policy.companyId, date);
  // Weekly offs and holidays carry no late / half-day / minimum-hours rules
  const noArrivalRules = policy.isDirector || offDay.off;

  let inOffice = 0;
  let outOffice = 0;
  let breakMins = 0;
  let mode: 'OFFICE' | 'SHOOT' = 'OFFICE';
  let segStart: number | null = null;
  let breakStart: number | null = null;
  let state: 'NONE' | 'WORKING' | 'BREAK' | 'OUT' = 'NONE';
  const addSeg = (until: number) => {
    if (segStart === null) return;
    const d = Math.max(0, until - segStart);
    if (mode === 'SHOOT') outOffice += d;
    else inOffice += d;
    segStart = null;
  };

  for (const p of punches) {
    const t = toMins(p.time)!;
    switch (p.type) {
      case 'IN':
        mode = p.workMode === 'SHOOT' ? 'SHOOT' : 'OFFICE';
        segStart = t;
        state = 'WORKING';
        break;
      case 'SHOOT_START':
        addSeg(t);
        mode = 'SHOOT';
        segStart = t;
        break;
      case 'SHOOT_END':
        addSeg(t);
        mode = 'OFFICE';
        segStart = t;
        break;
      case 'BREAK_START':
        addSeg(t);
        breakStart = t;
        state = 'BREAK';
        break;
      case 'BREAK_END':
        if (breakStart !== null) breakMins += Math.max(0, t - breakStart);
        breakStart = null;
        segStart = t;
        state = 'WORKING';
        break;
      case 'OUT':
        if (state === 'BREAK' && breakStart !== null) breakMins += Math.max(0, t - breakStart);
        else addSeg(t);
        breakStart = null;
        state = 'OUT';
        break;
    }
  }

  const firstIn = punches.find((p) => p.type === 'IN' || p.type === 'SHOOT_START')!;
  const last = punches[punches.length - 1];
  const finished = last.type === 'OUT';
  const totalWork = inOffice + outOffice;
  const allowedBreakMins = policy.breakIncludedInMinHours ? Math.min(breakMins, policy.maxBreakMinutesTotal) : 0;
  const effectiveWork = totalWork + allowedBreakMins;
  const effectiveInOffice = inOffice + allowedBreakMins;

  const firstMode: 'OFFICE' | 'WFH' | 'SHOOT' = firstIn.type === 'SHOOT_START' ? 'SHOOT' : firstIn.workMode || 'OFFICE';
  let status: string = arrivalStatus({
    isDirector: noArrivalRules,
    hasHalfDayLeave: halfDayLeave,
    mode: firstMode,
    checkInMins: toMins(firstIn.time)!,
    policy,
  });
  // Same rule as punch-out: a late (second-half) arrival is still absent when under the half-day minimum.
  // A day covered by an approved half-day leave keeps its half day.
  // Directors are exempt from arrival times only: the minimum hours apply to them too.
  if (finished && !offDay.off && !halfDayLeave) {
    if (effectiveWork < policy.minHalfDayHours * 60) status = 'ABSENT';
    else if (effectiveWork < policy.minFullDayHours * 60) status = 'HALF_DAY';
  }
  const rejected = record?.approval_status === 'REJECTED';
  if (rejected && record?.approval_type !== 'SHOOT') status = 'ABSENT';
  if (override) status = override;

  const approvalStatusUpdate = override && override !== 'ABSENT' ? 'APPROVED' : record?.approval_status || 'APPROVED';
  // A WFH first punch marks the day as WFH even when its status is LATE (strict-timing WFH late arrival)
  const approvalTypeUpdate =
    override === 'WFH' || (firstMode === 'WFH' && (record?.approval_type || 'NONE') === 'NONE')
      ? 'WFH'
      : record?.approval_type || 'NONE';

  const values = {
    status,
    first_check_in: firstIn.time,
    last_check_out: finished ? last.time : null,
    in_office_minutes: rejected && record?.approval_type !== 'SHOOT' && !override ? 0 : effectiveInOffice,
    out_of_office_minutes: rejected && !override ? 0 : outOffice,
    total_break_minutes: breakMins,
    total_work_minutes: finished && (!(rejected && record?.approval_type !== 'SHOOT') || override) ? (rejected && !override ? effectiveInOffice : effectiveWork) : 0,
    current_work_mode: mode,
    last_mode_switch_time: last.time,
    approval_status: approvalStatusUpdate,
    approval_type: approvalTypeUpdate,
  };

  await pool.query(
    `INSERT INTO attendance_records (
       id, employee_id, work_date, status, status_override, first_check_in, last_check_out, in_office_minutes, out_of_office_minutes,
       total_break_minutes, total_work_minutes, current_work_mode, last_mode_switch_time, approval_status, approval_type
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       status = VALUES(status), status_override = VALUES(status_override), first_check_in = VALUES(first_check_in), last_check_out = VALUES(last_check_out),
       in_office_minutes = VALUES(in_office_minutes), out_of_office_minutes = VALUES(out_of_office_minutes),
       total_break_minutes = VALUES(total_break_minutes), total_work_minutes = VALUES(total_work_minutes),
       current_work_mode = VALUES(current_work_mode), last_mode_switch_time = VALUES(last_mode_switch_time),
       approval_status = VALUES(approval_status), approval_type = VALUES(approval_type)`,
    [
      `rec-${employeeId}-${date}`,
      employeeId,
      date,
      values.status,
      override,
      values.first_check_in,
      values.last_check_out,
      values.in_office_minutes,
      values.out_of_office_minutes,
      values.total_break_minutes,
      values.total_work_minutes,
      values.current_work_mode,
      values.last_mode_switch_time,
      values.approval_status,
      values.approval_type,
    ]
  );
}

/** Records a manual timeline change for the salary audit trail. Never throws. */
export async function writeAuditLog(entry: {
  companyId: string | null;
  employeeId: string;
  date: string;
  action: string;
  actorId?: string | null;
  actorName?: string | null;
  note?: string | null;
  before?: unknown;
  after?: unknown;
}): Promise<void> {
  await pool
    .query(
      `INSERT INTO attendance_audit_log (id, company_id, employee_id, work_date, action, actor_id, actor_name, note, before_json, after_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        `aud-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        entry.companyId,
        entry.employeeId,
        entry.date,
        entry.action,
        entry.actorId || null,
        entry.actorName || null,
        entry.note ? String(entry.note).slice(0, 500) : null,
        entry.before !== undefined ? JSON.stringify(entry.before) : null,
        entry.after !== undefined ? JSON.stringify(entry.after) : null,
      ]
    )
    .catch((e) => console.warn('Audit log write failed:', e?.message));
}
