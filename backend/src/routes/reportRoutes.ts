import { Router, Request, Response } from 'express';
import { pool, getDbStatus } from '../config/db';
import { requireAdmin, authCompanyId } from '../middleware/auth';
import { getEmployeePolicySettings } from '../utils/policy';
import { getISTDate } from '../utils/timeUtils';

/**
 * Salary-audit attendance reports for directors / company admins.
 * Mounted at /api/company/reports (all routes require a signed-in admin).
 */
export const reportRouter = Router();
reportRouter.use(requireAdmin);

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const toMins = (t: any): number | null => {
  if (!t) return null;
  const [h, m] = String(t).split(':').map(Number);
  return isNaN(h) || isNaN(m) ? null : h * 60 + m;
};

const fmt12 = (mins: number | null): string | null => {
  if (mins === null) return null;
  const h = Math.floor(mins / 60) % 24;
  const m = mins % 60;
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
};

function eachDate(from: string, to: string): string[] {
  const out: string[] = [];
  const [fy, fm, fd] = from.split('-').map(Number);
  const [ty, tm, td] = to.split('-').map(Number);
  const cur = new Date(Date.UTC(fy, fm - 1, fd));
  const end = new Date(Date.UTC(ty, tm - 1, td));
  while (cur <= end && out.length < 92) {
    out.push(cur.toISOString().slice(0, 10));
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return out;
}

type DayStatus =
  | 'PRESENT'
  | 'WFH'
  | 'FIELD'
  | 'HALF_DAY'
  | 'ABSENT'
  | 'LEAVE'
  | 'UNPAID_LEAVE'
  | 'WEEK_OFF'
  | 'UPCOMING';

interface DayRow {
  date: string;
  weekday: string;
  status: DayStatus;
  label: string;
  checkIn: string | null;
  checkOut: string | null;
  workMinutes: number;
  breakMinutes: number;
  lateMinutes: number;
  earlyLeaveMinutes: number;
  extraMinutes: number;
  shortMinutes: number;
  leaveType: string | null;
  approval: string | null;
  flags: string[];
  /** Fraction of the day that is loss of pay (0, 0.5 or 1) */
  lop: number;
}

/**
 * Monthly (or custom range) salary audit for every employee of the admin's company.
 * GET /api/company/reports/attendance?year=2026&month=11
 * GET /api/company/reports/attendance?from=2026-11-01&to=2026-11-30
 */
reportRouter.get('/attendance', async (req: Request, res: Response): Promise<void> => {
  try {
    if (!getDbStatus()) {
      res.status(503).json({ success: false, message: 'Database is unavailable. Please try again shortly.' });
      return;
    }

    const companyId = authCompanyId(req);
    const ist = getISTDate();
    const today = ist.dateStr;

    let from: string;
    let to: string;
    if (typeof req.query.from === 'string' && DATE_RE.test(req.query.from) && typeof req.query.to === 'string' && DATE_RE.test(req.query.to)) {
      from = req.query.from;
      to = req.query.to;
    } else {
      const year = Number(req.query.year) || ist.year;
      const month = Number(req.query.month) || ist.month;
      const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
      from = `${year}-${String(month).padStart(2, '0')}-01`;
      to = `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
    }
    if (to < from) {
      res.status(400).json({ success: false, message: '"to" must be on or after "from".' });
      return;
    }
    const dates = eachDate(from, to);
    to = dates[dates.length - 1];

    const [employees]: any = await pool.query(
      `SELECT id, employee_code, name, email, department, designation, policy_tier_code, role, created_at
       FROM employees
       WHERE company_id = ? AND IFNULL(status, 'ACTIVE') = 'ACTIVE'
       ORDER BY name ASC`,
      [companyId]
    );
    const empIds: string[] = (employees || []).map((e: any) => e.id);

    const recordsByEmp = new Map<string, Map<string, any>>();
    const leavesByEmp = new Map<string, any[]>();
    if (empIds.length > 0) {
      const [records]: any = await pool.query(
        `SELECT employee_id, DATE_FORMAT(work_date, '%Y-%m-%d') AS d, status, first_check_in, last_check_out,
                total_work_minutes, in_office_minutes, out_of_office_minutes, total_break_minutes,
                current_work_mode, approval_status, approval_type
         FROM attendance_records
         WHERE employee_id IN (?) AND work_date BETWEEN ? AND ?`,
        [empIds, from, to]
      );
      for (const r of records || []) {
        if (!recordsByEmp.has(r.employee_id)) recordsByEmp.set(r.employee_id, new Map());
        recordsByEmp.get(r.employee_id)!.set(r.d, r);
      }

      const [leaves]: any = await pool.query(
        `SELECT employee_id, leave_type, is_half_day, status,
                DATE_FORMAT(start_date, '%Y-%m-%d') AS s, DATE_FORMAT(end_date, '%Y-%m-%d') AS e
         FROM employee_leaves
         WHERE employee_id IN (?) AND status IN ('APPROVED', 'PENDING') AND start_date <= ? AND end_date >= ?`,
        [empIds, to, from]
      );
      for (const l of leaves || []) {
        if (!leavesByEmp.has(l.employee_id)) leavesByEmp.set(l.employee_id, []);
        leavesByEmp.get(l.employee_id)!.push(l);
      }
    }

    const report = [];
    const totals = {
      employees: 0,
      workingDays: 0,
      presentDays: 0,
      absentDays: 0,
      leaveDays: 0,
      lateArrivals: 0,
      extraMinutes: 0,
      lopDays: 0,
    };

    for (const emp of employees || []) {
      const policy = await getEmployeePolicySettings(emp.id);
      const isDirector = policy.isDirector;
      const shiftStart = toMins(policy.shiftStart) ?? 630;
      const shiftEnd = toMins(policy.shiftEnd) ?? 1140;
      const lateAfter = shiftStart + policy.gracePeriodMinutes;
      const fullDayMins = Math.round(policy.minFullDayHours * 60);
      const halfDayMins = Math.round(policy.minHalfDayHours * 60);
      const joinedOn = emp.created_at ? new Date(emp.created_at).toISOString().slice(0, 10) : null;

      const recs = recordsByEmp.get(emp.id) || new Map();
      const leaves = leavesByEmp.get(emp.id) || [];

      const s = {
        calendarDays: dates.length,
        workingDays: 0,
        weekOffs: 0,
        presentDays: 0,
        officeDays: 0,
        wfhDays: 0,
        fieldDays: 0,
        halfDays: 0,
        absentDays: 0,
        weekOffWorkedDays: 0,
        leaves: { casual: 0, sick: 0, paid: 0, unpaid: 0, halfDay: 0, total: 0 },
        pendingLeaveDays: 0,
        lateArrivals: 0,
        lateMinutes: 0,
        earlyLeaves: 0,
        earlyLeaveMinutes: 0,
        missedPunchOuts: 0,
        workMinutes: 0,
        expectedMinutes: 0,
        extraMinutes: 0,
        shortMinutes: 0,
        breakMinutes: 0,
        breakOveruseDays: 0,
        pendingApprovals: 0,
        rejectedDays: 0,
        lopDays: 0,
        payableDays: 0,
        onTimeRate: 100,
      };
      const days: DayRow[] = [];

      for (const date of dates) {
        const weekdayIdx = new Date(`${date}T00:00:00Z`).getUTCDay();
        const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][weekdayIdx];
        const isSunday = weekdayIdx === 0;
        const isFuture = date > today;
        const beforeJoining = Boolean(joinedOn && date < joinedOn);
        const rec = recs.get(date);
        const leave = leaves.find((l: any) => date >= l.s && date <= l.e);
        const approvedLeave = leave && leave.status === 'APPROVED' ? leave : null;
        const leaveIsHalf = Boolean(approvedLeave && (approvedLeave.is_half_day || approvedLeave.leave_type === 'HALF_DAY'));

        const day: DayRow = {
          date,
          weekday,
          status: 'UPCOMING',
          label: '',
          checkIn: fmt12(toMins(rec?.first_check_in)),
          checkOut: fmt12(toMins(rec?.last_check_out)),
          workMinutes: 0,
          breakMinutes: Number(rec?.total_break_minutes) || 0,
          lateMinutes: 0,
          earlyLeaveMinutes: 0,
          extraMinutes: 0,
          shortMinutes: 0,
          leaveType: approvedLeave ? approvedLeave.leave_type : null,
          approval: rec?.approval_status && rec.approval_status !== 'APPROVED' ? rec.approval_status : null,
          flags: [],
          lop: 0,
        };

        if (leave && leave.status === 'PENDING') {
          s.pendingLeaveDays += leave.is_half_day ? 0.5 : 1;
          day.flags.push('Leave request pending');
        }

        const worked = Boolean(rec && rec.first_check_in);

        if (beforeJoining && !worked) {
          day.status = 'UPCOMING';
          day.label = 'Before joining';
          days.push(day);
          continue;
        }

        if (isSunday && !worked) {
          day.status = 'WEEK_OFF';
          day.label = 'Week off';
          s.weekOffs++;
          days.push(day);
          continue;
        }

        // Working days run up to yesterday, plus today once the employee has punched in
        if (!isSunday && (date < today || (date === today && worked))) s.workingDays++;

        // ── Approved full-day leave without any work ──
        if (approvedLeave && !leaveIsHalf && !worked) {
          const type = String(approvedLeave.leave_type || 'CASUAL').toUpperCase();
          if (type === 'UNPAID') {
            day.status = 'UNPAID_LEAVE';
            day.label = 'Unpaid leave (LOP)';
            s.leaves.unpaid++;
            day.lop = 1;
          } else {
            day.status = 'LEAVE';
            day.label = `${type.charAt(0)}${type.slice(1).toLowerCase()} leave`;
            if (type === 'SICK') s.leaves.sick++;
            else if (type === 'PAID') s.leaves.paid++;
            else s.leaves.casual++;
          }
          s.leaves.total++;
          days.push(day);
          continue;
        }

        if (!worked) {
          if (isFuture || date === today) {
            day.status = 'UPCOMING';
            day.label = date === today ? 'Today — not punched in yet' : 'Upcoming';
          } else {
            day.status = 'ABSENT';
            day.label = rec?.status === 'ON_LEAVE' ? 'Absent' : 'Absent — no punch';
            s.absentDays++;
            day.lop = 1;
          }
          days.push(day);
          continue;
        }

        // ── A day with punches ──
        const checkInMins = toMins(rec.first_check_in);
        const checkOutMins = toMins(rec.last_check_out);
        const finished = checkOutMins !== null;
        const isPast = date < today;

        let workMins = Number(rec.total_work_minutes) || 0;
        if (!finished && date === today && checkInMins !== null) {
          // live day: worked so far
          workMins = Math.max(0, (toMins(ist.timeStr24) ?? 0) - checkInMins - (Number(rec.total_break_minutes) || 0));
        }
        day.workMinutes = workMins;
        s.workMinutes += workMins;
        s.breakMinutes += day.breakMinutes;
        if (!isDirector && day.breakMinutes > policy.maxBreakMinutesTotal) {
          s.breakOveruseDays++;
          day.flags.push(`Break ${day.breakMinutes}m (allowed ${policy.maxBreakMinutesTotal}m)`);
        }


        const rejected = rec.approval_status === 'REJECTED';
        const pending = rec.approval_status === 'PENDING';
        if (pending) {
          s.pendingApprovals++;
          day.flags.push(`${rec.approval_type === 'WFH' ? 'WFH' : rec.approval_type === 'SHOOT' ? 'Field/shoot' : 'Outside-office'} approval pending`);
        }

        const isWfh = rec.status === 'WFH' || rec.approval_type === 'WFH';
        const isField = Number(rec.out_of_office_minutes) > 0 || rec.current_work_mode === 'SHOOT' || rec.approval_type === 'SHOOT';

        if (rejected && !(rec.approval_type === 'SHOOT' && Number(rec.in_office_minutes) > 0)) {
          day.status = 'ABSENT';
          day.label = 'Absent — request rejected';
          s.absentDays++;
          s.rejectedDays++;
          day.lop = 1;
        } else if (rec.status === 'ABSENT') {
          day.status = 'ABSENT';
          day.label = `Absent — under ${policy.minHalfDayHours}h worked`;
          s.absentDays++;
          day.lop = 1;
        } else if (rec.status === 'HALF_DAY' || leaveIsHalf) {
          day.status = 'HALF_DAY';
          s.halfDays++;
          if (leaveIsHalf) {
            day.label = 'Half day (approved half-day leave)';
            s.leaves.halfDay += 0.5;
            s.leaves.total += 0.5;
            s.presentDays += 0.5;
          } else {
            day.label = 'Half day';
            s.presentDays += 0.5;
            day.lop = 0.5;
          }
        } else {
          day.status = isWfh ? 'WFH' : isField ? 'FIELD' : 'PRESENT';
          day.label = isWfh ? 'Work from home' : isField ? 'Field / shoot' : 'Present';
          s.presentDays++;
          if (isWfh) s.wfhDays++;
          else if (isField) s.fieldDays++;
          else s.officeDays++;
        }
        if (isSunday) {
          s.weekOffWorkedDays++;
          day.flags.push('Worked on week off');
        }

        const countsAsWorkDay = day.status !== 'ABSENT';
        if (countsAsWorkDay && !finished && isPast) {
          s.missedPunchOuts++;
          day.flags.push('No punch-out — hours not counted');
        }
        if (countsAsWorkDay && !isDirector && !isSunday && day.status !== 'HALF_DAY' && checkInMins !== null && checkInMins > lateAfter && !isWfh) {
          day.lateMinutes = checkInMins - shiftStart;
          s.lateArrivals++;
          s.lateMinutes += day.lateMinutes;
          day.flags.push(`Late by ${day.lateMinutes}m`);
        }
        if (countsAsWorkDay && !isDirector && !isSunday && day.status !== 'HALF_DAY' && finished && checkOutMins! < shiftEnd) {
          day.earlyLeaveMinutes = shiftEnd - checkOutMins!;
          s.earlyLeaves++;
          s.earlyLeaveMinutes += day.earlyLeaveMinutes;
          day.flags.push(`Left ${day.earlyLeaveMinutes}m early`);
        }

        // Extra hours: time beyond the full-day requirement on completed days (whole day on a week off)
        if (finished && countsAsWorkDay) {
          const expected = isSunday ? 0 : day.status === 'HALF_DAY' ? halfDayMins : fullDayMins;
          s.expectedMinutes += expected;
          if (workMins > expected) {
            day.extraMinutes = workMins - expected;
            s.extraMinutes += day.extraMinutes;
          } else if (workMins < expected) {
            day.shortMinutes = expected - workMins;
            s.shortMinutes += day.shortMinutes;
          }
        }

        days.push(day);
      }

      s.lopDays = days.reduce((sum, d) => sum + d.lop, 0);
      s.payableDays = Math.max(0, s.calendarDays - s.lopDays - days.filter((d) => d.label === 'Before joining' || d.date > today).length);
      const punctualityBase = s.presentDays - s.halfDays * 0.5;
      s.onTimeRate = isDirector || punctualityBase <= 0 ? 100 : Math.round(((punctualityBase - s.lateArrivals) / punctualityBase) * 100);

      totals.employees++;
      totals.workingDays += s.workingDays;
      totals.presentDays += s.presentDays;
      totals.absentDays += s.absentDays;
      totals.leaveDays += s.leaves.total;
      totals.lateArrivals += s.lateArrivals;
      totals.extraMinutes += s.extraMinutes;
      totals.lopDays += s.lopDays;

      report.push({
        employee: {
          id: emp.id,
          code: emp.employee_code,
          name: emp.name,
          email: emp.email,
          department: emp.department,
          designation: emp.designation,
          tier: policy.tierCode,
          isDirector,
        },
        policy: {
          shift: `${fmt12(shiftStart)} – ${fmt12(shiftEnd)}`,
          gracePeriodMinutes: policy.gracePeriodMinutes,
          fullDayHours: policy.minFullDayHours,
          halfDayHours: policy.minHalfDayHours,
          maxBreakMinutes: policy.maxBreakMinutesTotal,
        },
        summary: s,
        days,
      });
    }

    res.json({
      success: true,
      period: { from, to, today, days: dates.length },
      totals,
      notes: [
        'Sundays are week offs. Company holidays are not configured yet, so they appear as absent days.',
        'Extra hours = time worked beyond the full-day requirement on completed days (all hours on a worked week off).',
        'Payable days = days in the period up to today, minus loss-of-pay (absent, unpaid leave, half of each unpaid half day).',
        'Days with no punch-out are not counted towards hours until corrected.',
      ],
      employees: report,
    });
  } catch (err: any) {
    console.error('Attendance report error:', err);
    res.status(500).json({ success: false, message: 'Server error building the attendance report.' });
  }
});
