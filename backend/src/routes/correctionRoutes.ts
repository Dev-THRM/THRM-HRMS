import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import { pool, getDbStatus } from '../config/db';
import { requireAdmin, requireEmployeeAccess, canAccessEmployee, authCompanyId } from '../middleware/auth';
import { getISTDate } from '../utils/timeUtils';
import { notifyDirectors } from '../utils/directors';
import {
  PUNCH_TYPES,
  PUNCH_LABELS,
  PunchType,
  TimelinePunch,
  DayStatusOverride,
  normalizeTime,
  validateSequence,
  planCorrection,
  loadDayPunches,
  recomputeDay,
  writeAuditLog,
  fmt12,
} from '../services/attendanceDay';

/**
 * Attendance corrections (employee requests → director approval) and director timeline editing.
 * Mounted at /api/attendance (all routes require a signed-in user).
 */
export const correctionRouter = Router();

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DAYS_BACK = 45;
const ADMIN_MAX_DAYS_BACK = 365;
const VALID_STATUS_OVERRIDES = ['AUTO', 'PRESENT', 'HALF_DAY', 'WFH', 'ABSENT', 'ON_LEAVE'] as const;

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
}

/** Validates and normalises a list of proposed punches from a request body. */
function parseProposedPunches(raw: any, date: string): TimelinePunch[] {
  if (!Array.isArray(raw) || raw.length === 0) throw new HttpError(400, 'Add at least one punch time to correct.');
  if (raw.length > 8) throw new HttpError(400, 'Too many punches in one request.');
  const { dateStr, timeStr24 } = getISTDate();
  return raw.map((p: any) => {
    const type = String(p?.type || '').toUpperCase() as PunchType;
    if (!PUNCH_TYPES.includes(type)) throw new HttpError(400, 'Invalid punch type.');
    const time = normalizeTime(p?.time);
    if (!time) throw new HttpError(400, `Enter a valid time for "${PUNCH_LABELS[type]}".`);
    if (date === dateStr && time > timeStr24) throw new HttpError(400, `"${PUNCH_LABELS[type]}" at ${fmt12(time)} is in the future.`);
    const wm = String(p?.workMode || '').toUpperCase();
    return {
      id: p?.id ? String(p.id) : undefined,
      type,
      time,
      workMode: type === 'SHOOT_START' || wm === 'SHOOT' ? 'SHOOT' : wm === 'WFH' ? 'WFH' : 'OFFICE',
    } as TimelinePunch;
  });
}

function validateDate(date: any, maxDaysBack: number = MAX_DAYS_BACK): string {
  const d = String(date || '');
  if (!DATE_RE.test(d)) throw new HttpError(400, 'A valid date (YYYY-MM-DD) is required.');
  const today = getISTDate().dateStr;
  if (d > today) throw new HttpError(400, 'You cannot correct a future date.');
  if (daysBetween(d, today) > maxDaysBack) throw new HttpError(400, `Corrections are allowed for the last ${maxDaysBack} days only.`);
  return d;
}

const describe = (punches: TimelinePunch[]) => punches.map((p) => `${PUNCH_LABELS[p.type]} ${fmt12(p.time)}`).join(', ');

/** Mode carried by a punch inserted into an existing day (breaks/out inherit the mode at that time). */
function modeAt(existing: TimelinePunch[], p: TimelinePunch): 'OFFICE' | 'WFH' | 'SHOOT' {
  if (p.type === 'IN') return p.workMode || 'OFFICE';
  if (p.type === 'SHOOT_START') return 'SHOOT';
  if (p.type === 'SHOOT_END') return 'OFFICE';
  let mode: 'OFFICE' | 'WFH' | 'SHOOT' = 'OFFICE';
  for (const e of [...existing].sort((a, b) => a.time.localeCompare(b.time))) {
    if (e.time > p.time) break;
    if (e.type === 'IN') mode = e.workMode || 'OFFICE';
    else if (e.type === 'SHOOT_START') mode = 'SHOOT';
    else if (e.type === 'SHOOT_END') mode = 'OFFICE';
  }
  return mode;
}

async function insertPunch(employeeId: string, date: string, p: TimelinePunch, mode: string, source: string, editedBy: string, note: string) {
  await pool.query(
    `INSERT INTO attendance_punches (
       id, employee_id, punch_type, work_mode, punch_timestamp, latitude, longitude, distance_from_office_meters,
       is_geofence_verified, is_remote_exception, exception_reason, device_id, device_name, source, edited_by
     ) VALUES (?, ?, ?, ?, ?, NULL, NULL, NULL, 1, 0, ?, ?, ?, ?, ?)`,
    [
      `punch-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      employeeId,
      p.type,
      mode,
      `${date} ${p.time}`,
      note.slice(0, 255),
      source === 'CORRECTION' ? 'correction' : 'director-edit',
      source === 'CORRECTION' ? 'Approved correction' : 'Edited by director',
      source,
      editedBy.slice(0, 150),
    ]
  );
}

/**
 * Approves or rejects a correction. Shared by the dashboard and the email approval page.
 * Returns a short message; throws HttpError on problems.
 */
export async function decideCorrection(
  correctionId: string,
  approve: boolean,
  approver: { id?: string | null; name: string },
  note?: string | null
): Promise<string> {
  const [rows]: any = await pool.query(
    `SELECT c.*, DATE_FORMAT(c.work_date, '%Y-%m-%d') AS d, e.company_id AS emp_company, e.name AS emp_name
     FROM attendance_corrections c JOIN employees e ON e.id = c.employee_id
     WHERE c.id = ? LIMIT 1`,
    [correctionId]
  );
  const c = rows?.[0];
  if (!c) throw new HttpError(404, 'Correction request not found.');
  if (c.status !== 'PENDING') throw new HttpError(409, `This request was already ${String(c.status).toLowerCase()}.`);

  if (!approve) {
    await pool.query(
      "UPDATE attendance_corrections SET status = 'REJECTED', decided_by = ?, decided_at = NOW(), decision_note = ? WHERE id = ?",
      [approver.name, note || null, c.id]
    );
    await writeAuditLog({ companyId: c.emp_company, employeeId: c.employee_id, date: c.d, action: 'CORRECTION_REJECTED', actorId: approver.id, actorName: approver.name, note });
    return `Correction for ${c.emp_name} rejected.`;
  }

  const proposed: TimelinePunch[] = JSON.parse(c.punches_json || '[]');
  const existing = await loadDayPunches(c.employee_id, c.d);
  const plan = planCorrection(existing, proposed);
  if (plan.error) {
    throw new HttpError(409, `Cannot apply this correction to the current timeline: ${plan.error} Edit the timeline directly instead.`);
  }

  for (const m of plan.moves) {
    await pool.query(
      `UPDATE attendance_punches
       SET punch_timestamp = ?, edited_by = ?, work_mode = IF(? IS NULL, work_mode, ?),
           source = IF(IFNULL(source, 'DEVICE') = 'DEVICE', 'DEVICE_EDITED', source),
           exception_reason = LEFT(CONCAT_WS(' | ', exception_reason, ?), 255)
       WHERE id = ? AND employee_id = ?`,
      [`${c.d} ${m.to}`, approver.name.slice(0, 150), m.workMode || null, m.workMode || null, `Correction: ${fmt12(m.from)} → ${fmt12(m.to)}`, m.id, c.employee_id]
    );
  }
  for (const p of plan.adds) {
    await insertPunch(c.employee_id, c.d, p, modeAt(existing, p), 'CORRECTION', approver.name, `Correction: ${c.reason}`);
  }
  // Approving a correction is a newer decision than a status set by hand earlier
  await recomputeDay(c.employee_id, c.d, 'AUTO');
  await pool.query(
    "UPDATE attendance_corrections SET status = 'APPROVED', decided_by = ?, decided_at = NOW(), decision_note = ? WHERE id = ?",
    [approver.name, note || null, c.id]
  );
  await writeAuditLog({
    companyId: c.emp_company,
    employeeId: c.employee_id,
    date: c.d,
    action: 'CORRECTION_APPROVED',
    actorId: approver.id,
    actorName: approver.name,
    note: c.reason,
    before: existing.map(({ type, time, workMode }) => ({ type, time, workMode })),
    after: (await loadDayPunches(c.employee_id, c.d)).map(({ type, time, workMode }) => ({ type, time, workMode })),
  });
  return `Correction for ${c.emp_name} approved — ${plan.changes.join('; ')}.`;
}

const handle = (fn: (req: Request, res: Response) => Promise<void>) => async (req: Request, res: Response) => {
  try {
    if (!getDbStatus()) throw new HttpError(503, 'Database is unavailable. Please try again shortly.');
    await fn(req, res);
  } catch (err: any) {
    if (err instanceof HttpError) {
      res.status(err.status).json({ success: false, message: err.message });
      return;
    }
    console.error('Correction route error:', err);
    res.status(500).json({ success: false, message: 'Server error. Please try again.' });
  }
};

/**
 * One employee-day: punches, totals, pending correction and (for directors) the change history.
 * GET /api/attendance/day/:employeeId/:date
 */
correctionRouter.get(
  '/day/:employeeId/:date',
  requireEmployeeAccess,
  handle(async (req, res) => {
    const { employeeId } = req.params;
    const date = String(req.params.date);
    if (!DATE_RE.test(date)) throw new HttpError(400, 'Invalid date.');

    const punches = await loadDayPunches(employeeId, date);
    const [recRows]: any = await pool.query(
      `SELECT status, status_override, TIME_FORMAT(first_check_in, '%H:%i:%s') AS first_in, TIME_FORMAT(last_check_out, '%H:%i:%s') AS last_out,
              in_office_minutes, out_of_office_minutes, total_break_minutes, total_work_minutes, approval_status, approval_type
       FROM attendance_records WHERE employee_id = ? AND work_date = ? LIMIT 1`,
      [employeeId, date]
    );
    const [corrRows]: any = await pool.query(
      `SELECT id, punches_json, reason, status, decided_by, decision_note, DATE_FORMAT(created_at, '%d %b, %h:%i %p') AS created
       FROM attendance_corrections WHERE employee_id = ? AND work_date = ? ORDER BY created_at DESC LIMIT 10`,
      [employeeId, date]
    );
    let history: any[] = [];
    if (req.authUser?.role === 'ADMIN') {
      const [h]: any = await pool.query(
        `SELECT action, actor_name, note, before_json, after_json, DATE_FORMAT(created_at, '%d %b %Y, %h:%i %p') AS at
         FROM attendance_audit_log WHERE employee_id = ? AND work_date = ? ORDER BY created_at DESC LIMIT 30`,
        [employeeId, date]
      );
      history = (h || []).map((x: any) => ({
        action: x.action,
        actor: x.actor_name,
        note: x.note,
        at: x.at,
        before: x.before_json ? JSON.parse(x.before_json) : null,
        after: x.after_json ? JSON.parse(x.after_json) : null,
      }));
    }

    res.json({
      success: true,
      date,
      punches: punches.map((p) => ({ ...p, label: PUNCH_LABELS[p.type], time12: fmt12(p.time) })),
      record: recRows?.[0] || null,
      corrections: (corrRows || []).map((c: any) => ({ ...c, punches: JSON.parse(c.punches_json || '[]'), punches_json: undefined })),
      history,
    });
  })
);

/**
 * Employee asks for a correction of their own day.
 * POST /api/attendance/corrections  { date, punches: [{ type, time, workMode? }], reason }
 */
correctionRouter.post(
  '/corrections',
  handle(async (req, res) => {
    const user = req.authUser!;
    const date = validateDate(req.body?.date);
    const reason = String(req.body?.reason || '').trim();
    if (reason.length < 5) throw new HttpError(400, 'Please explain what happened (at least a few words).');
    const proposed = parseProposedPunches(req.body?.punches, date);

    const [pending]: any = await pool.query(
      "SELECT id FROM attendance_corrections WHERE employee_id = ? AND work_date = ? AND status = 'PENDING' LIMIT 1",
      [user.id, date]
    );
    if (pending && pending.length > 0) {
      throw new HttpError(409, 'You already have a pending correction for this day. Cancel it first to send a new one.');
    }

    const existing = await loadDayPunches(user.id, date);
    const plan = planCorrection(existing, proposed);
    if (plan.error) throw new HttpError(400, plan.error);

    const [empRows]: any = await pool.query('SELECT name, employee_code, department, designation, company_id FROM employees WHERE id = ? LIMIT 1', [
      user.id,
    ]);
    const emp = empRows?.[0] || {};
    const id = `corr-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
    const token = crypto.randomBytes(24).toString('hex');
    const cleanPunches = proposed.map(({ type, time, workMode }) => ({ type, time, workMode }));

    await pool.query(
      `INSERT INTO attendance_corrections (id, company_id, employee_id, work_date, punches_json, reason, status, approval_token)
       VALUES (?, ?, ?, ?, ?, ?, 'PENDING', ?)`,
      [id, emp.company_id || user.companyId, user.id, date, JSON.stringify(cleanPunches), reason.slice(0, 500), token]
    );

    void notifyDirectors(emp.company_id || user.companyId, {
      approvalType: 'CORRECTION',
      employeeName: emp.name || user.name,
      employeeCode: emp.employee_code || user.id,
      department: emp.department || '',
      designation: emp.designation || '',
      requestDate: date,
      reason: `${plan.changes.join('; ')} — ${reason}`,
      approvalToken: token,
    });

    res.status(201).json({ success: true, message: `Sent to your directors: ${plan.changes.join('; ')}.`, id, changes: plan.changes });
  })
);

/**
 * List corrections. Directors: their company (default pending). Employees: their own.
 * GET /api/attendance/corrections?status=PENDING|ALL
 */
correctionRouter.get(
  '/corrections',
  handle(async (req, res) => {
    const user = req.authUser!;
    const status = String(req.query.status || (user.role === 'ADMIN' ? 'PENDING' : 'ALL')).toUpperCase();
    const where: string[] = [];
    const params: any[] = [];
    if (user.role === 'ADMIN') {
      where.push('e.company_id = ?');
      params.push(authCompanyId(req));
    } else {
      where.push('c.employee_id IN (?)');
      params.push(user.ids);
    }
    if (status !== 'ALL') {
      where.push('c.status = ?');
      params.push(status);
    }
    const [rows]: any = await pool.query(
      `SELECT c.id, c.employee_id, DATE_FORMAT(c.work_date, '%Y-%m-%d') AS work_date, c.punches_json, c.reason, c.status,
              c.decided_by, c.decision_note, DATE_FORMAT(c.created_at, '%d %b, %h:%i %p') AS created,
              e.name AS employee_name, e.employee_code, e.designation
       FROM attendance_corrections c JOIN employees e ON e.id = c.employee_id
       WHERE ${where.join(' AND ')}
       ORDER BY c.created_at DESC
       LIMIT 200`,
      params
    );

    const items = [];
    for (const r of rows || []) {
      const proposed = JSON.parse(r.punches_json || '[]');
      const item: any = {
        id: r.id,
        employeeId: r.employee_id,
        employeeName: r.employee_name,
        employeeCode: r.employee_code,
        designation: r.designation,
        date: r.work_date,
        punches: proposed.map((p: TimelinePunch) => ({ ...p, label: PUNCH_LABELS[p.type], time12: fmt12(p.time) })),
        reason: r.reason,
        status: r.status,
        decidedBy: r.decided_by,
        decisionNote: r.decision_note,
        created: r.created,
      };
      if (user.role === 'ADMIN' && r.status === 'PENDING') {
        const current = await loadDayPunches(r.employee_id, r.work_date);
        const plan = planCorrection(current, proposed);
        item.currentPunches = current.map((p) => ({ type: p.type, time: p.time, label: PUNCH_LABELS[p.type], time12: fmt12(p.time) }));
        item.conflict = plan.error;
        item.changes = plan.changes;
      }
      items.push(item);
    }
    res.json({ success: true, corrections: items });
  })
);

/**
 * Preview how a correction would change the employee's own day (no changes are saved).
 * POST /api/attendance/corrections/preview  { date, punches }
 */
correctionRouter.post(
  '/corrections/preview',
  handle(async (req, res) => {
    const user = req.authUser!;
    const date = validateDate(req.body?.date);
    const proposed = parseProposedPunches(req.body?.punches, date);
    const plan = planCorrection(await loadDayPunches(user.id, date), proposed);
    res.json({ success: true, error: plan.error, changes: plan.changes });
  })
);

/**
 * Employee cancels their own pending request.
 * DELETE /api/attendance/corrections/:id
 */
correctionRouter.delete(
  '/corrections/:id',
  handle(async (req, res) => {
    const [rows]: any = await pool.query('SELECT employee_id, status FROM attendance_corrections WHERE id = ? LIMIT 1', [req.params.id]);
    const c = rows?.[0];
    if (!c) throw new HttpError(404, 'Request not found.');
    if (!req.authUser!.ids.includes(c.employee_id)) throw new HttpError(403, 'You can only cancel your own requests.');
    if (c.status !== 'PENDING') throw new HttpError(409, 'Only pending requests can be cancelled.');
    await pool.query("UPDATE attendance_corrections SET status = 'CANCELLED' WHERE id = ?", [req.params.id]);
    res.json({ success: true, message: 'Request cancelled.' });
  })
);

/**
 * Director approves / rejects a correction.
 * POST /api/attendance/corrections/:id/decision  { action: 'approve' | 'reject', note? }
 */
correctionRouter.post(
  '/corrections/:id/decision',
  requireAdmin,
  handle(async (req, res) => {
    const action = String(req.body?.action || '').toLowerCase();
    if (action !== 'approve' && action !== 'reject') throw new HttpError(400, 'Action must be approve or reject.');
    const [rows]: any = await pool.query(
      'SELECT c.employee_id FROM attendance_corrections c WHERE c.id = ? LIMIT 1',
      [req.params.id]
    );
    const c = rows?.[0];
    if (!c) throw new HttpError(404, 'Request not found.');
    if (!(await canAccessEmployee(req.authUser, c.employee_id))) throw new HttpError(403, 'This request belongs to another company.');
    if (req.authUser!.ids.includes(c.employee_id)) throw new HttpError(403, 'You cannot approve your own request.');

    const message = await decideCorrection(
      req.params.id,
      action === 'approve',
      { id: req.authUser!.id, name: req.authUser!.name || 'Director' },
      String(req.body?.note || '').trim() || null
    );
    res.json({ success: true, message });
  })
);

/**
 * Director replaces an employee's punches for a day (add / change / delete), with a required note.
 * Unchanged punches keep their original GPS and device details.
 * PUT /api/attendance/timeline/:employeeId/:date  { punches: [{ id?, type, time, workMode? }], note }
 */
correctionRouter.put(
  '/timeline/:employeeId/:date',
  requireAdmin,
  requireEmployeeAccess,
  handle(async (req, res) => {
    const { employeeId } = req.params;
    const date = validateDate(req.params.date, ADMIN_MAX_DAYS_BACK);
    const note = String(req.body?.note || '').trim();
    if (note.length < 3) throw new HttpError(400, 'Add a short note explaining the change (kept in the audit log).');

    const rawStatus = req.body?.statusOverride ? String(req.body.statusOverride).toUpperCase() : 'AUTO';
    if (!VALID_STATUS_OVERRIDES.includes(rawStatus as any)) {
      throw new HttpError(400, 'Invalid day status override.');
    }
    const statusOverride = rawStatus as DayStatusOverride;

    const raw = Array.isArray(req.body?.punches) ? req.body.punches : [];
    const desired: TimelinePunch[] = raw.length === 0 ? [] : parseProposedPunches(raw, date);
    const error = validateSequence(desired);
    if (error) throw new HttpError(400, error);

    const existing = await loadDayPunches(employeeId, date);
    const existingById = new Map(existing.map((p) => [p.id!, p]));
    for (const d of desired) {
      if (d.id && !existingById.has(d.id)) throw new HttpError(400, 'The timeline changed while you were editing. Reload and try again.');
    }

    const editor = `${req.authUser!.name || 'Director'}`;
    const keepIds = new Set(desired.filter((d) => d.id).map((d) => d.id!));
    let changes = 0;

    for (const p of existing) {
      if (!keepIds.has(p.id!)) {
        await pool.query('DELETE FROM attendance_punches WHERE id = ? AND employee_id = ?', [p.id, employeeId]);
        changes++;
      }
    }
    for (const d of desired) {
      if (d.id) {
        const before = existingById.get(d.id)!;
        const newMode = d.type === before.type && d.type !== 'IN' ? before.workMode : modeAt(desired, d);
        if (before.time !== d.time || before.type !== d.type || (d.type === 'IN' && before.workMode !== d.workMode)) {
          await pool.query(
            `UPDATE attendance_punches SET punch_type = ?, work_mode = ?, punch_timestamp = ?, edited_by = ?,
               source = IF(IFNULL(source, 'DEVICE') = 'DEVICE', 'DEVICE_EDITED', source)
             WHERE id = ? AND employee_id = ?`,
            [d.type, newMode, `${date} ${d.time}`, editor.slice(0, 150), d.id, employeeId]
          );
          changes++;
        }
      } else {
        await insertPunch(employeeId, date, d, modeAt(desired, d), 'ADMIN_EDIT', editor, `Director edit: ${note}`);
        changes++;
      }
    }

    const hasStatusOverride = statusOverride !== 'AUTO';
    const [recRows]: any = await pool.query('SELECT id FROM attendance_records WHERE employee_id = ? AND work_date = ? LIMIT 1', [
      employeeId,
      date,
    ]);
    // "Auto" without punch changes still recalculates a recorded day (e.g. to undo a status set by hand)
    if (changes === 0 && !hasStatusOverride && !recRows?.length) {
      res.json({ success: true, message: 'No changes to save.' });
      return;
    }

    await recomputeDay(employeeId, date, statusOverride);
    const after = await loadDayPunches(employeeId, date);
    const [empRows]: any = await pool.query('SELECT company_id FROM employees WHERE id = ? LIMIT 1', [employeeId]);
    const auditNote = hasStatusOverride ? `[Status → ${statusOverride}] ${note}` : note;
    await writeAuditLog({
      companyId: empRows?.[0]?.company_id || authCompanyId(req),
      employeeId,
      date,
      action: 'TIMELINE_EDITED',
      actorId: req.authUser!.id,
      actorName: editor,
      note: auditNote,
      before: existing.map(({ type, time, workMode }) => ({ type, time, workMode })),
      after: after.map(({ type, time, workMode }) => ({ type, time, workMode })),
    });

    res.json({
      success: true,
      message: hasStatusOverride
        ? `Updated (${changes} punch change${changes === 1 ? '' : 's'}, status set to ${statusOverride.replace('_', ' ')}).`
        : `Timeline updated (${changes} change${changes === 1 ? '' : 's'}). Hours and status recalculated.`,
    });
  })
);
