import { Router, Request, Response } from 'express';
import { pool, getDbStatus } from '../config/db';
import { requireAdmin, authCompanyId, requireEmployeeAccess } from '../middleware/auth';
import { getEmployeePolicySettings } from '../utils/policy';
import { buildDeductions } from '../services/payBreakdown';
import { getISTDate } from '../utils/timeUtils';
import { loadWorkCalendar, classifyDay } from '../services/workCalendar';
import { computeLeaveUsage, monthlyPaidAllowance } from '../services/leaveUsage';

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
  /** Salary cut for this day; set only when a salary is configured */
  deduction?: number;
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
      `SELECT id, employee_code, name, email, department, designation, policy_tier_code, role,
              DATE_FORMAT(created_at, '%Y-%m-%d') AS created_on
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
        `SELECT employee_id, DATE_FORMAT(work_date, '%Y-%m-%d') AS d, status, status_override, first_check_in, last_check_out,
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

    // Salary configuration
    const payroll = await loadPayrollSettings(companyId);
    const workCal = await loadWorkCalendar(companyId, from, to);
    const salaryByEmp = new Map<string, any>();
    if (empIds.length > 0) {
      const [salRows]: any = await pool
        .query("SELECT *, DATE_FORMAT(joining_date, '%Y-%m-%d') AS joining_on FROM employee_salaries WHERE employee_id IN (?)", [empIds])
        .catch(() => [[]]);
      for (const r of salRows || []) salaryByEmp.set(r.employee_id, r);
    }

    // Unmarked absences count as leave: they use up each month's paid leave (PL) first, in date order
    const coveredAbsences = new Map<string, Set<string>>();
    /** PL allowed over the months in this report */
    const paidAllowance = new Map<string, number>();
    /** Unapproved half days paid by the monthly half-day allowance, and that allowance over the report's months */
    const coveredHalfDays = new Map<string, Set<string>>();
    const halfDayAllowance = new Map<string, number>();
    const monthsInRange = Array.from(new Set(dates.map((d) => d.slice(0, 7))));
    for (const y of Array.from(new Set(dates.map((d) => Number(d.slice(0, 4)))))) {
      const usage = await computeLeaveUsage(empIds, { year: y });
      for (const [id, u] of usage) {
        if (!coveredAbsences.has(id)) coveredAbsences.set(id, new Set());
        for (const d of u.coveredAbsenceDates) coveredAbsences.get(id)!.add(d);
        if (!coveredHalfDays.has(id)) coveredHalfDays.set(id, new Set());
        for (const d of u.coveredHalfDayDates) coveredHalfDays.get(id)!.add(d);
        for (const m of monthsInRange) {
          if (Number(m.slice(0, 4)) !== y) continue;
          paidAllowance.set(id, (paidAllowance.get(id) || 0) + monthlyPaidAllowance(u.paidQuota, Number(m.slice(5))));
          halfDayAllowance.set(id, (halfDayAllowance.get(id) || 0) + u.halfDayAllowance);
        }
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
      grossPay: 0,
      deductions: 0,
      overtimePay: 0,
      netPay: 0,
      salariedEmployees: 0,
    };
    /** Company-wide deductions by reason */
    const deductionTotals = new Map<string, { key: string; label: string; days: number | null; amount: number; employees: number }>();

    for (const emp of employees || []) {
      const policy = await getEmployeePolicySettings(emp.id);
      const isDirector = policy.isDirector;
      const shiftStart = toMins(policy.shiftStart) ?? 630;
      const shiftEnd = toMins(policy.shiftEnd) ?? 1140;
      const lateAfter = shiftStart + policy.gracePeriodMinutes;
      const fullDayMins = Math.round(policy.minFullDayHours * 60);
      const halfDayMins = Math.round(policy.minHalfDayHours * 60);
      // If breaks are included in the minimum-hours target (the default), we add back
      // the allowed break time when comparing against the threshold, so taking lunch
      // doesn't eat into your required hours.
      const breakCreditMins = policy.breakIncludedInMinHours ? policy.maxBreakMinutesTotal : 0;
      // Explicit joining date (salary setup) decides pay; the date the account was added to the app only
      // stops earlier days from showing as "absent" (they were not tracked) — it never cuts pay.
      const explicitJoin: string | null = salaryByEmp.get(emp.id)?.joining_on || null;
      const addedOn: string | null = emp.created_on || null;

      const recs = recordsByEmp.get(emp.id) || new Map();
      const leaves = leavesByEmp.get(emp.id) || [];

      const s = {
        calendarDays: dates.length,
        workingDays: 0,
        weekOffs: 0,
        holidays: 0,
        presentDays: 0,
        officeDays: 0,
        wfhDays: 0,
        fieldDays: 0,
        halfDays: 0,
        /** Half days without approved leave paid by the monthly half-day allowance (no loss of pay) */
        allowedHalfDays: 0,
        absentDays: 0,
        /** Absent days paid out of the PL balance (no loss of pay) */
        absentPaidLeaveDays: 0,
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
      const paidAbsences = coveredAbsences.get(emp.id) || new Set<string>();
      /** An absent day the PL balance pays for: counted as paid leave, no loss of pay */
      const payFromPaidLeave = (day: DayRow): void => {
        if (!paidAbsences.has(day.date)) return;
        day.label += ' — paid leave (PL) used';
        day.leaveType = 'PAID';
        day.lop = 0;
        s.leaves.paid++;
        s.leaves.total++;
        s.absentPaidLeaveDays++;
      };

      for (const date of dates) {
        const weekdayIdx = new Date(`${date}T00:00:00Z`).getUTCDay();
        const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][weekdayIdx];
        const offDay = classifyDay(workCal, date);
        const isOffDay = offDay.off; // any paid day off: weekly off or declared holiday
        const isFuture = date > today;
        const beforeJoining = Boolean(explicitJoin && date < explicitJoin);
        const notTrackedYet = !beforeJoining && Boolean(addedOn && date < addedOn);
        const rec = recs.get(date);
        const leavesOnDay = leaves.filter((l: any) => date >= l.s && date <= l.e);
        // An approved leave wins over another request still pending for the same day
        const leave = leavesOnDay.find((l: any) => l.status === 'APPROVED') || leavesOnDay[0];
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

        // A day status set by hand counts even without punches, and wins over every rule below
        const setByHand: string | null = rec?.status_override || null;
        const worked = Boolean(rec && (rec.first_check_in || setByHand));

        if ((beforeJoining || notTrackedYet) && !worked) {
          day.status = 'UPCOMING';
          day.label = beforeJoining ? 'Before joining' : 'Not tracked yet (before added to app)';
          days.push(day);
          continue;
        }

        if (isOffDay && !worked) {
          day.status = 'WEEK_OFF';
          day.label = offDay.kind === 'HOLIDAY' ? `Holiday — ${offDay.name}` : offDay.name || 'Week off';
          if (offDay.kind === 'HOLIDAY') s.holidays++;
          else s.weekOffs++;
          days.push(day);
          continue;
        }

        // Working days run up to yesterday, plus today once the employee has punched in
        if (!isOffDay && (date < today || (date === today && worked))) s.workingDays++;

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
            payFromPaidLeave(day);
          }
          days.push(day);
          continue;
        }

        // ── A day with punches ──
        const checkInMins = toMins(rec.first_check_in);
        const checkOutMins = toMins(rec.last_check_out);
        const finished = checkOutMins !== null;
        const isPast = date < today;

        // Break-inclusive working hours: show break time included in worked hours (up to allowed break allowance),
        // matching the live stopwatch and minimum full-day requirement without double-counting.
        let workMins = Number(rec.total_work_minutes) || 0;
        const excessBreak = Math.max(0, day.breakMinutes - breakCreditMins);
        if (!finished && date === today && checkInMins !== null) {
          const grossSoFar = Math.max(0, (toMins(ist.timeStr24) ?? 0) - checkInMins);
          workMins = policy.breakIncludedInMinHours
            ? Math.max(0, grossSoFar - excessBreak)
            : Math.max(0, grossSoFar - day.breakMinutes);
        } else if (finished && checkInMins !== null && checkOutMins !== null && policy.breakIncludedInMinHours) {
          const grossSpan = checkOutMins >= checkInMins ? checkOutMins - checkInMins : checkOutMins + 1440 - checkInMins;
          workMins = Math.max(0, grossSpan - excessBreak);
        }
        const effectiveWorkMins = workMins;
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

        const isWfh = setByHand ? setByHand === 'WFH' : rec.status === 'WFH' || rec.approval_type === 'WFH';
        const isField = !setByHand && (Number(rec.out_of_office_minutes) > 0 || rec.current_work_mode === 'SHOOT' || rec.approval_type === 'SHOOT');

        if (setByHand === 'ON_LEAVE') {
          day.status = 'LEAVE';
          day.label = 'On leave (set by director)';
          s.leaves.total++;
        } else if (!setByHand && rejected && !(rec.approval_type === 'SHOOT' && Number(rec.in_office_minutes) > 0)) {
          day.status = 'ABSENT';
          day.label = 'Absent — request rejected';
          s.absentDays++;
          s.rejectedDays++;
          day.lop = 1;
          payFromPaidLeave(day);
        } else if (rec.status === 'ABSENT') {
          day.status = 'ABSENT';
          day.label = setByHand ? 'Absent (set by director)' : `Absent — under ${policy.minHalfDayHours}h worked`;
          s.absentDays++;
          // A weekly off or holiday is a paid day off, so being absent on it costs nothing
          if (!isOffDay) {
            day.lop = 1;
            payFromPaidLeave(day);
          }
        } else if (rec.status === 'HALF_DAY' || (leaveIsHalf && !setByHand)) {
          day.status = 'HALF_DAY';
          s.halfDays++;
          if (leaveIsHalf) {
            day.label = 'Half day (approved half-day leave)';
            s.leaves.halfDay += 0.5;
            s.leaves.total += 0.5;
            s.presentDays += 0.5;
          } else {
            day.label = setByHand ? 'Half day (set by director)' : 'Half day';
            s.presentDays += 0.5;
            if (coveredHalfDays.get(emp.id)?.has(date)) {
              day.label += ' — within the monthly half-day allowance';
              s.allowedHalfDays++;
            } else {
              day.lop = 0.5;
            }
          }
        } else {
          day.status = isWfh ? 'WFH' : isField ? 'FIELD' : 'PRESENT';
          day.label = (isWfh ? 'Work from home' : isField ? 'Field / shoot' : 'Present') + (setByHand ? ' (set by director)' : '');
          s.presentDays++;
          if (isWfh) s.wfhDays++;
          else if (isField) s.fieldDays++;
          else s.officeDays++;
        }
        if (isOffDay && day.status !== 'ABSENT' && day.status !== 'LEAVE') {
          s.weekOffWorkedDays++;
          day.flags.push(offDay.kind === 'HOLIDAY' ? `Worked on holiday (${offDay.name})` : 'Worked on week off');
        }

        const countsAsWorkDay = day.status !== 'ABSENT' && day.status !== 'LEAVE';
        if (countsAsWorkDay && checkInMins !== null && !finished && isPast) {
          s.missedPunchOuts++;
          day.flags.push('No punch-out — hours not counted');
        }
        // A day set to Present / WFH by hand is not late
        if (countsAsWorkDay && !setByHand && !isDirector && !isOffDay && day.status !== 'HALF_DAY' && checkInMins !== null && checkInMins > lateAfter && policy.shiftType === 'FIXED') {
          day.lateMinutes = checkInMins - shiftStart;
          s.lateArrivals++;
          s.lateMinutes += day.lateMinutes;
          day.flags.push(`Late by ${day.lateMinutes}m`);
        }
        if (countsAsWorkDay && !isDirector && !isOffDay && day.status !== 'HALF_DAY' && finished && checkOutMins! < shiftEnd) {
          day.earlyLeaveMinutes = shiftEnd - checkOutMins!;
          s.earlyLeaves++;
          s.earlyLeaveMinutes += day.earlyLeaveMinutes;
          day.flags.push(`Left ${day.earlyLeaveMinutes}m early`);
        }

        // Extra hours: time beyond the full-day requirement on completed days (whole day on a week off)
        if (finished && countsAsWorkDay) {
          const expected = isOffDay ? 0 : day.status === 'HALF_DAY' ? halfDayMins : fullDayMins;
          s.expectedMinutes += expected;
          if (effectiveWorkMins > expected) {
            day.extraMinutes = effectiveWorkMins - expected;
            s.extraMinutes += day.extraMinutes;
          } else if (effectiveWorkMins < expected) {
            day.shortMinutes = expected - effectiveWorkMins;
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

      // ── Pay for the period ──
      const sal = salaryByEmp.get(emp.id);
      const gross = round2(Number(sal?.monthly_gross) || 0);
      let salary: any = null;
      if (gross > 0) {
        const basisDays = payroll.dayBasis === 'CALENDAR' ? dates.length : Number(payroll.dayBasis);
        const perDay = gross / basisDays;
        const perHour = perDay / (policy.minFullDayHours || 8);
        const beforeJoining = days.filter((d) => d.label === 'Before joining' && (payroll.dayBasis !== '26' || !classifyDay(workCal, d.date).off)).length;
        const latePenaltyDays =
          !isDirector && payroll.lateMarksPerHalfDay > 0 ? Math.floor(s.lateArrivals / payroll.lateMarksPerHalfDay) * 0.5 : 0;
        const unpaidDays = s.lopDays + latePenaltyDays + beforeJoining;
        const lopDeduction = round2(Math.min(gross, perDay * unpaidDays));
        const overtimeHours = round2(s.extraMinutes / 60);
        const overtimePay = !isDirector && payroll.overtimeEnabled ? round2(overtimeHours * perHour * payroll.overtimeMultiplier) : 0;
        const allowance = round2(Number(sal?.fixed_allowance) || 0);
        const fixedDeduction = round2(Number(sal?.fixed_deduction) || 0);
        const netPay = round2(Math.max(0, gross - lopDeduction + overtimePay + allowance - fixedDeduction));
        const deductionItems = buildDeductions({
          days,
          perDay,
          lopDeduction,
          lateArrivals: s.lateArrivals,
          lateMarksPerHalfDay: payroll.lateMarksPerHalfDay,
          latePenaltyDays,
          beforeJoiningDays: beforeJoining,
          joinedOn: explicitJoin,
          fixedDeduction,
          paidLeaveAllowance: paidAllowance.get(emp.id) || 0,
          halfDayAllowance: halfDayAllowance.get(emp.id) || 0,
        });
        for (const d of days) d.deduction = round2(d.lop * perDay);
        for (const i of deductionItems) {
          const t = deductionTotals.get(i.key) || { key: i.key, label: i.label, days: i.days === null ? null : 0, amount: 0, employees: 0 };
          if (t.days !== null) t.days += i.days || 0;
          t.amount = round2(t.amount + i.amount);
          t.employees++;
          deductionTotals.set(i.key, t);
        }
        salary = {
          deductionItems,
          totalDeductions: round2(lopDeduction + fixedDeduction),
          lateMarksPerHalfDay: payroll.lateMarksPerHalfDay,
          monthlyGross: gross,
          perDayRate: round2(perDay),
          perHourRate: round2(perHour),
          basisDays,
          lopDays: s.lopDays,
          latePenaltyDays,
          beforeJoiningDays: beforeJoining,
          unpaidDays,
          lopDeduction,
          overtimeHours,
          overtimePay,
          fixedAllowance: allowance,
          fixedDeduction,
          netPay,
          inProgress: to >= today,
        };
        totals.salariedEmployees++;
        totals.grossPay += gross;
        totals.deductions += lopDeduction + fixedDeduction;
        totals.overtimePay += overtimePay;
        totals.netPay += netPay;
      }

      report.push({
        salary,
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

    totals.grossPay = round2(totals.grossPay);
    totals.deductions = round2(totals.deductions);
    totals.overtimePay = round2(totals.overtimePay);
    totals.netPay = round2(totals.netPay);

    res.json({
      success: true,
      period: { from, to, today, days: dates.length },
      totals,
      deductionTotals: Array.from(deductionTotals.values()).sort((a, b) => b.amount - a.amount),
      payroll,
      notes: [
        `Pay: daily rate = monthly gross ÷ ${payroll.dayBasis === 'CALENDAR' ? 'days in the month' : `${payroll.dayBasis} days`}; deductions = daily rate × loss-of-pay days${
          payroll.lateMarksPerHalfDay > 0 ? ` (every ${payroll.lateMarksPerHalfDay} late arrivals adds a half-day cut)` : ''
        }; overtime ${payroll.overtimeEnabled ? `paid at ${payroll.overtimeMultiplier}× the hourly rate (not for directors)` : 'is not paid'}.`,
        'For the current month, pay is an estimate: only days up to today can be deducted.',
        'Weekly offs and company holidays (set by directors in Holidays) are paid days off; work on them counts entirely as extra hours.',
        'Extra hours = time worked beyond the full-day requirement on completed days (all hours on a worked week off).',
        "An absent day without approved leave counts as leave taken: it uses up paid leave (PL) while the year's balance lasts, then becomes loss of pay.",
        'A half day without approved leave is paid while the monthly half-day allowance of the policy tier lasts (approved half-day leave uses it first); beyond that it costs half a day.',
        'Payable days = days in the period up to today, minus loss-of-pay (absent beyond the PL balance, unpaid leave, half of each unpaid half day).',
        'Days with no punch-out are not counted towards hours until corrected.',
      ],
      employees: report,
    });
  } catch (err: any) {
    console.error('Attendance report error:', err);
    res.status(500).json({ success: false, message: 'Server error building the attendance report.' });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// Salary configuration (directors only — every route on this router requires an admin)
// ─────────────────────────────────────────────────────────────────────────────

function round2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

export interface PayrollSettings {
  /** How the daily rate is derived from the monthly gross: days in the month, or a fixed 26 / 30. */
  dayBasis: 'CALENDAR' | '26' | '30';
  overtimeEnabled: boolean;
  /** Overtime hour = hourly rate × multiplier (hourly rate = daily rate ÷ full-day hours). */
  overtimeMultiplier: number;
  /** Every N late arrivals deducts half a day. 0 = no late penalty. */
  lateMarksPerHalfDay: number;
}

async function loadPayrollSettings(companyId: string): Promise<PayrollSettings> {
  const [rows]: any = await pool
    .query(
      `SELECT payroll_day_basis, overtime_enabled, overtime_multiplier, late_marks_per_half_day
       FROM company_settings WHERE company_id = ? LIMIT 1`,
      [companyId]
    )
    .catch(() => [[]]);
  const r = rows?.[0] || {};
  const basis = String(r.payroll_day_basis || 'CALENDAR');
  return {
    dayBasis: basis === '26' || basis === '30' ? basis : 'CALENDAR',
    overtimeEnabled: Boolean(Number(r.overtime_enabled)),
    overtimeMultiplier: Number(r.overtime_multiplier) > 0 ? Number(r.overtime_multiplier) : 1,
    lateMarksPerHalfDay: Math.max(0, Math.floor(Number(r.late_marks_per_half_day) || 0)),
  };
}

const MONEY_MAX = 100000000; // ₹10 crore sanity cap

function parseMoney(v: any, field: string): number {
  if (v === undefined || v === null || v === '') return 0;
  const n = Number(v);
  if (!isFinite(n) || n < 0 || n > MONEY_MAX) throw new Error(`${field} must be a number between 0 and ${MONEY_MAX}.`);
  return round2(n);
}

/**
 * Salary setup for the admin's company: pay rules + every employee's salary.
 * GET /api/company/reports/salary-config
 */
reportRouter.get('/salary-config', async (req: Request, res: Response): Promise<void> => {
  try {
    const companyId = authCompanyId(req);
    const settings = await loadPayrollSettings(companyId);
    const [rows]: any = await pool.query(
      `SELECT e.id, e.employee_code, e.name, e.department, e.designation, e.policy_tier_code,
              s.monthly_gross, s.fixed_allowance, s.fixed_deduction, s.notes, s.updated_by,
              DATE_FORMAT(s.joining_date, '%Y-%m-%d') AS joining_on,
              DATE_FORMAT(s.updated_at, '%d %b %Y') AS updated_on
       FROM employees e
       LEFT JOIN employee_salaries s ON s.employee_id = e.id
       WHERE e.company_id = ? AND IFNULL(e.status, 'ACTIVE') = 'ACTIVE'
       ORDER BY e.name ASC`,
      [companyId]
    );
    res.json({
      success: true,
      settings,
      employees: (rows || []).map((r: any) => ({
        id: r.id,
        code: r.employee_code,
        name: r.name,
        department: r.department,
        designation: r.designation,
        tier: r.policy_tier_code,
        monthlyGross: Number(r.monthly_gross) || 0,
        fixedAllowance: Number(r.fixed_allowance) || 0,
        fixedDeduction: Number(r.fixed_deduction) || 0,
        notes: r.notes || '',
        joiningDate: r.joining_on || '',
        updatedBy: r.updated_by || null,
        updatedOn: r.updated_on || null,
      })),
    });
  } catch (err: any) {
    console.error('Salary config error:', err);
    res.status(500).json({ success: false, message: 'Server error loading salary configuration.' });
  }
});

/**
 * Update the company's pay rules.
 * PUT /api/company/reports/salary-config/settings
 */
reportRouter.put('/salary-config/settings', async (req: Request, res: Response): Promise<void> => {
  try {
    const companyId = authCompanyId(req);
    const b = req.body || {};
    const dayBasis = ['CALENDAR', '26', '30'].includes(String(b.dayBasis)) ? String(b.dayBasis) : 'CALENDAR';
    const overtimeMultiplier = Number(b.overtimeMultiplier);
    if (b.overtimeMultiplier !== undefined && (!isFinite(overtimeMultiplier) || overtimeMultiplier <= 0 || overtimeMultiplier > 5)) {
      res.status(400).json({ success: false, message: 'Overtime multiplier must be between 0.1 and 5.' });
      return;
    }
    const lateMarks = Math.floor(Number(b.lateMarksPerHalfDay) || 0);
    if (lateMarks < 0 || lateMarks > 31) {
      res.status(400).json({ success: false, message: 'Late arrivals per half-day cut must be between 0 (off) and 31.' });
      return;
    }

    const [existing]: any = await pool.query('SELECT id FROM company_settings WHERE company_id = ? LIMIT 1', [companyId]);
    if (!existing || existing.length === 0) {
      await pool.query('INSERT INTO company_settings (id, company_id, office_name) VALUES (?, ?, ?)', [`set-${companyId}`, companyId, 'Main Office']);
    }
    await pool.query(
      `UPDATE company_settings
       SET payroll_day_basis = ?, overtime_enabled = ?, overtime_multiplier = ?, late_marks_per_half_day = ?
       WHERE company_id = ?`,
      [dayBasis, b.overtimeEnabled ? 1 : 0, isFinite(overtimeMultiplier) && overtimeMultiplier > 0 ? round2(overtimeMultiplier) : 1, lateMarks, companyId]
    );
    res.json({ success: true, message: 'Pay rules saved.', settings: await loadPayrollSettings(companyId) });
  } catch (err: any) {
    console.error('Save payroll settings error:', err);
    res.status(500).json({ success: false, message: 'Server error saving pay rules.' });
  }
});

/**
 * Set one employee's salary.
 * PUT /api/company/reports/salary-config/employee/:employeeId
 * Body: { monthlyGross, fixedAllowance?, fixedDeduction?, notes? }
 */
reportRouter.put('/salary-config/employee/:employeeId', requireEmployeeAccess, async (req: Request, res: Response): Promise<void> => {
  try {
    const { employeeId } = req.params;
    const b = req.body || {};
    let monthlyGross: number;
    let fixedAllowance: number;
    let fixedDeduction: number;
    try {
      monthlyGross = parseMoney(b.monthlyGross, 'Monthly gross salary');
      fixedAllowance = parseMoney(b.fixedAllowance, 'Fixed allowance');
      fixedDeduction = parseMoney(b.fixedDeduction, 'Fixed deduction');
    } catch (e: any) {
      res.status(400).json({ success: false, message: e.message });
      return;
    }
    const notes = String(b.notes || '').trim().slice(0, 255) || null;
    const joiningDate = b.joiningDate ? String(b.joiningDate) : null;
    if (joiningDate && !DATE_RE.test(joiningDate)) {
      res.status(400).json({ success: false, message: 'Joining date must be in YYYY-MM-DD format.' });
      return;
    }

    const [empRows]: any = await pool.query('SELECT id FROM employees WHERE id = ? LIMIT 1', [employeeId]);
    if (!empRows || empRows.length === 0) {
      res.status(404).json({ success: false, message: 'Employee not found.' });
      return;
    }

    await pool.query(
      `INSERT INTO employee_salaries (employee_id, monthly_gross, fixed_allowance, fixed_deduction, notes, joining_date, updated_by)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE monthly_gross = VALUES(monthly_gross), fixed_allowance = VALUES(fixed_allowance),
         fixed_deduction = VALUES(fixed_deduction), notes = VALUES(notes), joining_date = VALUES(joining_date),
         updated_by = VALUES(updated_by)`,
      [employeeId, monthlyGross, fixedAllowance, fixedDeduction, notes, joiningDate, req.authUser?.name || 'Director']
    );
    res.json({ success: true, message: 'Salary saved.', salary: { monthlyGross, fixedAllowance, fixedDeduction, notes: notes || '', joiningDate: joiningDate || '' } });
  } catch (err: any) {
    console.error('Save salary error:', err);
    res.status(500).json({ success: false, message: 'Server error saving salary.' });
  }
});
