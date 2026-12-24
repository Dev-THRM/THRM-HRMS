/**
 * Splits an employee's salary deductions by reason, so every rupee in the Salary Audit can be traced
 * to the days (or the fixed amount) that caused it.
 */

export interface DeductionEntry {
  date: string;
  note: string;
  /** Unpaid days this date costs; null when it only counts towards a rule (late arrivals) */
  days: number | null;
}

export interface DeductionItem {
  key: 'ABSENT' | 'UNPAID_LEAVE' | 'HALF_DAY' | 'LATE' | 'BEFORE_JOINING' | 'FIXED' | 'CAP';
  label: string;
  /** Unpaid days; null for amounts that are not day-based */
  days: number | null;
  amount: number;
  explain: string;
  entries: DeductionEntry[];
}

interface PayDay {
  date: string;
  status: string;
  label: string;
  lateMinutes: number;
  lop: number;
}

const round2 = (n: number): number => Math.round((Number(n) || 0) * 100) / 100;

export function buildDeductions(input: {
  days: PayDay[];
  perDay: number;
  /** The loss-of-pay amount actually deducted (never more than the gross) */
  lopDeduction: number;
  lateArrivals: number;
  lateMarksPerHalfDay: number;
  latePenaltyDays: number;
  beforeJoiningDays: number;
  joinedOn: string | null;
  fixedDeduction: number;
  /** Paid leave days allowed in the period (monthly limit) */
  paidLeaveAllowance: number;
  /** Paid half days allowed in the period (monthly limit) */
  halfDayAllowance: number;
}): DeductionItem[] {
  const { days, perDay } = input;
  const items: DeductionItem[] = [];
  const addDays = (key: DeductionItem['key'], label: string, count: number, explain: string, entries: DeductionEntry[]) => {
    if (count > 0) items.push({ key, label, days: count, amount: round2(perDay * count), explain, entries });
  };
  const fromDays = (key: DeductionItem['key'], label: string, explain: string, match: (d: PayDay) => boolean) => {
    const list = days.filter((d) => d.lop > 0 && match(d));
    addDays(key, label, list.reduce((sum, d) => sum + d.lop, 0), explain, list.map((d) => ({ date: d.date, note: d.label, days: d.lop })));
  };

  const allowed = input.paidLeaveAllowance;
  const absentExplain =
    allowed > 0
      ? `Full day cut for each absence beyond the monthly paid leave (${allowed} day${allowed === 1 ? '' : 's'} allowed in this period)`
      : 'Full day cut for each absence; their policy tier has no paid leave in this period';
  fromDays('ABSENT', 'Absent', absentExplain, (d) => d.status !== 'UNPAID_LEAVE' && d.status !== 'HALF_DAY');
  fromDays('UNPAID_LEAVE', 'Unpaid leave', 'Full day cut for each day of approved unpaid leave', (d) => d.status === 'UNPAID_LEAVE');
  const halfAllowed = input.halfDayAllowance;
  const halfDayExplain =
    halfAllowed > 0
      ? `Half a day cut for each half day without approved leave beyond the monthly allowance (${halfAllowed} half day${halfAllowed === 1 ? '' : 's'} allowed in this period)`
      : 'Half a day cut for each half day without approved half-day leave; their policy tier allows no paid half days';
  fromDays('HALF_DAY', 'Half days', halfDayExplain, (d) => d.status === 'HALF_DAY');
  addDays(
    'LATE',
    'Late arrivals',
    input.latePenaltyDays,
    `${input.lateArrivals} late arrivals; every ${input.lateMarksPerHalfDay} cost half a day`,
    days.filter((d) => d.lateMinutes > 0).map((d) => ({ date: d.date, note: `Late by ${d.lateMinutes}m`, days: null }))
  );
  addDays('BEFORE_JOINING', 'Before joining', input.beforeJoiningDays, input.joinedOn ? `Joined on ${input.joinedOn}` : 'Days before the joining date', []);

  // Rounding each line can leave a paisa over: put it on the largest line so the lines add up exactly
  const total = round2(items.reduce((sum, i) => sum + i.amount, 0));
  const diff = round2(input.lopDeduction - total);
  if (items.length > 0 && diff !== 0) {
    if (Math.abs(diff) <= 0.05) {
      const largest = items.reduce((a, b) => (b.amount > a.amount ? b : a));
      largest.amount = round2(largest.amount + diff);
    } else {
      items.push({ key: 'CAP', label: 'Limited to monthly gross', days: null, amount: diff, explain: 'Unpaid days can never cost more than the monthly gross', entries: [] });
    }
  }

  if (input.fixedDeduction > 0) {
    items.push({ key: 'FIXED', label: 'Fixed deduction', days: null, amount: input.fixedDeduction, explain: 'Monthly amount from Salary setup', entries: [] });
  }
  return items;
}
