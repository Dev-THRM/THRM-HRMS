import { pool } from '../config/db';
import { getISTDate } from '../utils/timeUtils';
import { loadWorkCalendar, classifyDay, type WorkCalendar } from './workCalendar';

/**
 * Leave usage for the calendar year, counting unmarked absences as leave.
 *
 * Paid leave (PL) is a monthly limit: the yearly quota is spread over the 12 months (12 a year = 1 a
 * month) and unused days do not carry forward.
 *
 * A working day that has passed with no approved full-day leave and no valid attendance
 * (no punch, a rejected day, or under the half-day minimum) is an absence. Absences are
 * leave the employee took without applying. Approved paid leave uses the month's PL first, then
 * absences in date order; an absence beyond the month's PL is unpaid (loss of pay).
 *
 * Half days are separate from PL: each policy tier allows a number of paid half days a month. Approved
 * half-day leave uses that allowance first, then half days taken without approval in date order; an
 * unapproved half day beyond the allowance loses half a day's pay. Approved half-day leave is always paid.
 *
 * The payroll report and both dashboards read this, so the balance and the pay always agree.
 */

export interface LeaveUsage {
  year: number;
  paidQuota: number;
  /** Approved leave days by type (half-day leave under halfDay) */
  taken: { casual: number; sick: number; paid: number; unpaid: number; halfDay: number };
  /** Unmarked absent days so far this year */
  absentDays: number;
  /** Absent days paid out of the PL balance */
  absentCoveredByPaid: number;
  /** Absent days beyond the month's PL (loss of pay) */
  absentUnpaid: number;
  /** PL allowed in the current month (the last month of a past year) */
  paidMonthAllowance: number;
  /** PL left in that month after approved paid leave and absences */
  paidBalance: number;
  /** The absent dates that used up a PL */
  coveredAbsenceDates: Set<string>;
  /** Paid half days allowed each month */
  halfDayAllowance: number;
  /** Paid half days left in the current month (the last month of a past year) */
  halfDayBalance: number;
  /** Unapproved half days beyond the allowance so far this year (half a day's pay each) */
  halfDaysUnpaid: number;
  /** Unapproved half days the allowance pays for */
  coveredHalfDayDates: Set<string>;
}

const PAID_LEAVE_TIER_DEFAULTS: Record<string, number> = { INTERN: 0, DIRECTOR: 20 };

/** PL allowed in one month (1-12): whole days that add up to the yearly quota over the year. */
export function monthlyPaidAllowance(yearlyQuota: number, month: number): number {
  const earned = (m: number) => Math.floor((yearlyQuota * m) / 12);
  return earned(month) - earned(month - 1);
}

function datesOfYear(year: number): string[] {
  const out: string[] = [];
  const cur = new Date(Date.UTC(year, 0, 1));
  for (;;) {
    const d = cur.toISOString().slice(0, 10);
    if (cur.getUTCFullYear() !== year) break;
    out.push(d);
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return out;
}

/** PL quota: the employee's policy tier, then company settings, then the tier's default. */
async function resolvePaidQuotas(emps: any[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  for (const e of emps) {
    const cid = e.company_id || 'default';
    const tierCode = e.policy_tier_code || 'FULL_TIME';
    const [tierRows]: any = await pool
      .query(
        `SELECT paid_leave_quota FROM company_policy_tiers
         WHERE (company_id = ? OR company_id = 'default') AND tier_code = ?
         ORDER BY (company_id = ?) DESC LIMIT 1`,
        [cid, tierCode, cid]
      )
      .catch(() => [[]]);
    const [setRows]: any = await pool
      .query('SELECT paid_leave_quota FROM company_settings WHERE company_id = ? LIMIT 1', [cid])
      .catch(() => [[]]);
    const tierQ = tierRows?.[0]?.paid_leave_quota;
    const setQ = setRows?.[0]?.paid_leave_quota;
    const q =
      tierQ != null && !isNaN(Number(tierQ))
        ? Number(tierQ)
        : setQ != null && !isNaN(Number(setQ))
        ? Number(setQ)
        : PAID_LEAVE_TIER_DEFAULTS[tierCode] ?? 12;
    out.set(e.id, q);
  }
  return out;
}

/** Paid half days a month, from the employee's policy tier (0 when the tier does not set it). */
async function resolveHalfDayAllowances(emps: any[]): Promise<Map<string, number>> {
  const companyIds = Array.from(new Set(['default', ...emps.map((e) => e.company_id || 'default')]));
  const [rows]: any = await pool.query(
    'SELECT company_id, tier_code, half_days_allowed_monthly FROM company_policy_tiers WHERE company_id IN (?)',
    [companyIds]
  );
  const byTier = new Map<string, number>(
    (rows || []).map((r: any) => [`${r.company_id}|${r.tier_code}`, Math.max(0, Number(r.half_days_allowed_monthly) || 0)])
  );
  return new Map(
    emps.map((e) => {
      const tier = e.policy_tier_code || 'FULL_TIME';
      return [e.id, byTier.get(`${e.company_id || 'default'}|${tier}`) ?? byTier.get(`default|${tier}`) ?? 0];
    })
  );
}

/**
 * Leave usage for several employees. Today and later only count as absent when a record already says so.
 * paidQuotas: the PL quota each screen already shows; any employee left out is resolved here.
 */
export async function computeLeaveUsage(
  employeeIds: string[],
  opts: { year?: number; paidQuotas?: Map<string, number> } = {}
): Promise<Map<string, LeaveUsage>> {
  const result = new Map<string, LeaveUsage>();
  const ids = Array.from(new Set(employeeIds.filter(Boolean)));
  if (ids.length === 0) return result;

  const ist = getISTDate();
  const year = opts.year || ist.year;
  const yearStart = `${year}-01-01`;
  const yearEnd = `${year}-12-31`;
  const currentMonth = year === ist.year ? ist.month : 12;

  const [empRows]: any = await pool.query(
    `SELECT id, company_id, policy_tier_code, DATE_FORMAT(created_at, '%Y-%m-%d') AS created_on
     FROM employees WHERE id IN (?)`,
    [ids]
  );
  const emps: any[] = empRows || [];
  if (emps.length === 0) return result;

  const [salRows]: any = await pool
    .query(
      "SELECT employee_id, DATE_FORMAT(joining_date, '%Y-%m-%d') AS joining_on FROM employee_salaries WHERE employee_id IN (?)",
      [ids]
    )
    .catch(() => [[]]);
  const joinOn = new Map<string, string | null>((salRows || []).map((r: any) => [r.employee_id, r.joining_on || null]));

  const [recRows]: any = await pool.query(
    `SELECT employee_id, DATE_FORMAT(work_date, '%Y-%m-%d') AS d, status, status_override, first_check_in,
            in_office_minutes, approval_status, approval_type
     FROM attendance_records
     WHERE employee_id IN (?) AND work_date BETWEEN ? AND ?`,
    [ids, yearStart, yearEnd]
  );
  const recs = new Map<string, Map<string, any>>();
  for (const r of recRows || []) {
    if (!recs.has(r.employee_id)) recs.set(r.employee_id, new Map());
    recs.get(r.employee_id)!.set(r.d, r);
  }

  const [leaveRows]: any = await pool.query(
    `SELECT employee_id, leave_type, is_half_day, days_count,
            DATE_FORMAT(start_date, '%Y-%m-%d') AS s, DATE_FORMAT(end_date, '%Y-%m-%d') AS e
     FROM employee_leaves
     WHERE employee_id IN (?) AND status = 'APPROVED' AND start_date <= ? AND end_date >= ?`,
    [ids, yearEnd, yearStart]
  );
  const leaves = new Map<string, any[]>();
  for (const l of leaveRows || []) {
    if (!leaves.has(l.employee_id)) leaves.set(l.employee_id, []);
    leaves.get(l.employee_id)!.push(l);
  }

  const missingQuota = emps.filter((e) => !opts.paidQuotas?.has(e.id));
  const resolved = missingQuota.length > 0 ? await resolvePaidQuotas(missingQuota) : new Map<string, number>();

  const halfDayAllowances = await resolveHalfDayAllowances(emps);

  const calendars = new Map<string, WorkCalendar>();
  const days = datesOfYear(year);

  for (const emp of emps) {
    const cid = emp.company_id || 'default';
    if (!calendars.has(cid)) calendars.set(cid, await loadWorkCalendar(cid, yearStart, yearEnd));
    const cal = calendars.get(cid)!;
    const paidQuota = Math.max(0, opts.paidQuotas?.get(emp.id) ?? resolved.get(emp.id) ?? 12);
    const empRecs = recs.get(emp.id) || new Map();
    const empLeaves = leaves.get(emp.id) || [];
    // Days before joining or before the employee was added to the app were not tracked
    const trackedFrom = [joinOn.get(emp.id), emp.created_on].filter(Boolean).sort().pop() || yearStart;

    const taken = { casual: 0, sick: 0, paid: 0, unpaid: 0, halfDay: 0 };
    for (const l of empLeaves) {
      const count = Number(l.days_count) || (l.is_half_day ? 0.5 : 1);
      if (l.is_half_day || l.leave_type === 'HALF_DAY') taken.halfDay += count;
      else if (l.leave_type === 'SICK') taken.sick += count;
      else if (l.leave_type === 'UNPAID') taken.unpaid += count;
      else if (l.leave_type !== 'PAID') taken.casual += count;
    }

    // Per month (index 1-12): approved paid leave days, and the absent dates in order
    const paidDays: number[] = Array(13).fill(0);
    const absences: string[][] = Array.from({ length: 13 }, () => []);
    // Per month: half days on approved half-day leave, and the dates of those taken without it
    const approvedHalfDays: number[] = Array(13).fill(0);
    const unapprovedHalfDays: string[][] = Array.from({ length: 13 }, () => []);
    for (const date of days) {
      if (classifyDay(cal, date).off) continue;
      const month = Number(date.slice(5, 7));
      const rec = empRecs.get(date);
      // A day status set by hand counts even without punches
      const setByHand = rec?.status_override || null;
      const worked = Boolean(rec && (rec.first_check_in || setByHand));
      const leave = empLeaves.find((l: any) => date >= l.s && date <= l.e && !(l.is_half_day || l.leave_type === 'HALF_DAY'));
      if (leave && !worked) {
        if (leave.leave_type === 'PAID') paidDays[month]++;
        continue;
      }
      if (!worked && (date < trackedFrom || date >= ist.dateStr)) continue;
      // Same absence rules as the payroll report
      const rejected = worked && rec.approval_status === 'REJECTED' && !(rec.approval_type === 'SHOOT' && Number(rec.in_office_minutes) > 0);
      const absent = setByHand ? setByHand === 'ABSENT' : !worked || rejected || rec.status === 'ABSENT';
      if (absent) {
        absences[month].push(date);
        continue;
      }
      const onHalfDayLeave = empLeaves.some((l: any) => date >= l.s && date <= l.e && (l.is_half_day || l.leave_type === 'HALF_DAY'));
      if (rec.status === 'HALF_DAY' || (onHalfDayLeave && !setByHand)) {
        if (onHalfDayLeave) approvedHalfDays[month]++;
        else unapprovedHalfDays[month].push(date);
      }
    }

    let absentDays = 0;
    const coveredAbsenceDates = new Set<string>();
    let paidBalance = 0;
    const halfDayAllowance = halfDayAllowances.get(emp.id) ?? 0;
    const coveredHalfDayDates = new Set<string>();
    let halfDayBalance = 0;
    let halfDaysUnpaid = 0;
    for (let month = 1; month <= 12; month++) {
      const left = Math.max(0, monthlyPaidAllowance(paidQuota, month) - paidDays[month]);
      const coveredDates = absences[month].slice(0, left);
      for (const d of coveredDates) coveredAbsenceDates.add(d);
      taken.paid += paidDays[month];
      absentDays += absences[month].length;
      if (month === currentMonth) paidBalance = left - coveredDates.length;

      const halfLeft = Math.max(0, halfDayAllowance - approvedHalfDays[month]);
      const coveredHalves = unapprovedHalfDays[month].slice(0, halfLeft);
      for (const d of coveredHalves) coveredHalfDayDates.add(d);
      halfDaysUnpaid += unapprovedHalfDays[month].length - coveredHalves.length;
      if (month === currentMonth) halfDayBalance = halfLeft - coveredHalves.length;
    }
    const covered = coveredAbsenceDates.size;

    result.set(emp.id, {
      year,
      paidQuota,
      taken,
      absentDays,
      absentCoveredByPaid: covered,
      absentUnpaid: absentDays - covered,
      paidMonthAllowance: monthlyPaidAllowance(paidQuota, currentMonth),
      paidBalance,
      coveredAbsenceDates,
      halfDayAllowance,
      halfDayBalance,
      halfDaysUnpaid,
      coveredHalfDayDates,
    });
  }

  return result;
}
