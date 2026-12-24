import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, ChevronDown, ChevronUp, Download, Search, RefreshCw, AlertTriangle, Wallet } from 'lucide-react';
import { API_BASE } from '../../config/api';
import { SalarySettingsPanel } from './SalarySettingsPanel';
import { TimelineEditorModal } from '../attendance/TimelineEditorModal';

interface DeductionItem {
  key: 'ABSENT' | 'UNPAID_LEAVE' | 'HALF_DAY' | 'LATE' | 'BEFORE_JOINING' | 'FIXED' | 'CAP';
  label: string;
  days: number | null;
  amount: number;
  explain: string;
  entries: { date: string; note: string; days: number | null }[];
}

interface SalaryResult {
  deductionItems: DeductionItem[];
  totalDeductions: number;
  lateMarksPerHalfDay: number;
  monthlyGross: number;
  perDayRate: number;
  perHourRate: number;
  basisDays: number;
  lopDays: number;
  latePenaltyDays: number;
  beforeJoiningDays: number;
  unpaidDays: number;
  lopDeduction: number;
  overtimeHours: number;
  overtimePay: number;
  fixedAllowance: number;
  fixedDeduction: number;
  netPay: number;
  inProgress: boolean;
}

const inr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;
/** Exact amount, so the lines of a breakdown visibly add up */
const inr2 = (n: number) => `${n < 0 ? '−' : ''}₹${Math.abs(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

interface DayRow {
  date: string;
  weekday: string;
  status: 'PRESENT' | 'WFH' | 'FIELD' | 'HALF_DAY' | 'ABSENT' | 'LEAVE' | 'UNPAID_LEAVE' | 'WEEK_OFF' | 'UPCOMING';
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
  lop: number;
  /** Salary cut for this day (late-arrival cuts are per month, not per day) */
  deduction?: number;
}

interface EmployeeReport {
  salary: SalaryResult | null;
  employee: {
    id: string;
    code: string;
    name: string;
    email: string;
    department: string;
    designation: string;
    tier: string;
    isDirector: boolean;
  };
  policy: { shift: string; gracePeriodMinutes: number; fullDayHours: number; halfDayHours: number; maxBreakMinutes: number };
  summary: {
    calendarDays: number;
    workingDays: number;
    weekOffs: number;
    holidays?: number;
    presentDays: number;
    officeDays: number;
    wfhDays: number;
    fieldDays: number;
    halfDays: number;
    allowedHalfDays?: number;
    absentDays: number;
    absentPaidLeaveDays?: number;
    weekOffWorkedDays: number;
    leaves: { casual: number; sick: number; paid: number; unpaid: number; halfDay: number; total: number };
    pendingLeaveDays: number;
    lateArrivals: number;
    lateMinutes: number;
    earlyLeaves: number;
    earlyLeaveMinutes: number;
    missedPunchOuts: number;
    workMinutes: number;
    expectedMinutes: number;
    extraMinutes: number;
    shortMinutes: number;
    breakMinutes: number;
    breakOveruseDays: number;
    pendingApprovals: number;
    rejectedDays: number;
    lopDays: number;
    payableDays: number;
    onTimeRate: number;
  };
  days: DayRow[];
}

interface ReportResponse {
  success: boolean;
  message?: string;
  period: { from: string; to: string; today: string; days: number };
  totals: {
    employees: number;
    workingDays: number;
    presentDays: number;
    absentDays: number;
    leaveDays: number;
    lateArrivals: number;
    extraMinutes: number;
    lopDays: number;
    grossPay: number;
    deductions: number;
    overtimePay: number;
    netPay: number;
    salariedEmployees: number;
  };
  deductionTotals?: { key: DeductionItem['key']; label: string; days: number | null; amount: number; employees: number }[];
  notes: string[];
  employees: EmployeeReport[];
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const hm = (mins: number) => {
  if (!mins) return '0h';
  const h = Math.floor(mins / 60);
  const m = Math.round(mins % 60);
  if (!h) return `${m}m`;
  return m ? `${h}h ${m}m` : `${h}h`;
};
const num = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

const STATUS_STYLE: Record<DayRow['status'], string> = {
  PRESENT: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  WFH: 'bg-sky-50 text-sky-800 border-sky-200',
  FIELD: 'bg-indigo-50 text-indigo-800 border-indigo-200',
  HALF_DAY: 'bg-amber-50 text-amber-800 border-amber-200',
  ABSENT: 'bg-rose-50 text-rose-800 border-rose-200',
  LEAVE: 'bg-violet-50 text-violet-800 border-violet-200',
  UNPAID_LEAVE: 'bg-rose-50 text-rose-800 border-rose-200',
  WEEK_OFF: 'bg-slate-50 text-slate-500 border-slate-200',
  UPCOMING: 'bg-white text-slate-400 border-slate-200',
};

const shortDate = (d: string) => `${Number(d.slice(8))} ${MONTHS[Number(d.slice(5, 7)) - 1].slice(0, 3)}`;

const CSV_DEDUCTIONS: { key: DeductionItem['key']; header: string }[] = [
  { key: 'ABSENT', header: 'Deduction: absent' },
  { key: 'UNPAID_LEAVE', header: 'Deduction: unpaid leave' },
  { key: 'HALF_DAY', header: 'Deduction: half days' },
  { key: 'LATE', header: 'Deduction: late arrivals' },
  { key: 'BEFORE_JOINING', header: 'Deduction: before joining' },
  { key: 'CAP', header: 'Limited to gross' },
];

/** How one employee's net pay is reached, with the reason and dates behind every deduction. */
const PayBreakdown: React.FC<{ r: EmployeeReport; salary: SalaryResult }> = ({ r, salary }) => {
  const s = r.summary;
  const notDeducted = [
    s.absentPaidLeaveDays ? `${num(s.absentPaidLeaveDays)} absent day(s) paid from paid leave (PL)` : null,
    s.allowedHalfDays ? `${num(s.allowedHalfDays)} half day(s) within the monthly half-day allowance` : null,
    s.leaves.casual ? `${num(s.leaves.casual)} casual leave` : null,
    s.leaves.sick ? `${num(s.leaves.sick)} sick leave` : null,
    s.leaves.paid - (s.absentPaidLeaveDays || 0) > 0 ? `${num(s.leaves.paid - (s.absentPaidLeaveDays || 0))} paid leave` : null,
    s.leaves.halfDay ? `${num(s.leaves.halfDay)} day(s) of half-day leave` : null,
    s.lateArrivals && !salary.latePenaltyDays
      ? `${s.lateArrivals} late arrival(s) — ${salary.lateMarksPerHalfDay ? `half a day is cut at ${salary.lateMarksPerHalfDay}` : 'the late cut is off in Salary setup'}`
      : null,
  ].filter(Boolean);
  const line = (label: string, detail: string, amount: string, tone = '') => (
    <div className="flex items-baseline justify-between gap-3 py-1.5">
      <span>
        {label} {detail && <span className="text-slate-500">{detail}</span>}
      </span>
      <span className={`tabular-nums font-semibold whitespace-nowrap ${tone}`}>{amount}</span>
    </div>
  );
  return (
    <div className="mb-2 p-3 rounded-xl bg-white border border-slate-200 text-[11px] text-slate-700 max-w-3xl">
      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-1">
        <p className="text-xs font-bold text-slate-900">Pay breakdown</p>
        <p className="text-slate-500">
          Daily rate {inr2(salary.perDayRate)} (gross ÷ {salary.basisDays} days)
          {salary.inProgress ? <span className="text-amber-700"> · month in progress, estimate</span> : null}
        </p>
      </div>
      {line('Monthly gross', '', inr2(salary.monthlyGross))}
      {salary.overtimePay > 0 && line('Overtime', `${salary.overtimeHours}h`, `+${inr2(salary.overtimePay)}`, 'text-teal-700')}
      {salary.fixedAllowance > 0 && line('Fixed allowance', '', `+${inr2(salary.fixedAllowance)}`, 'text-teal-700')}

      <div className="mt-1 border-t border-slate-200 pt-2">
        <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Deductions</p>
        {salary.deductionItems.length === 0 && <p className="py-1.5 text-slate-500">No deductions.</p>}
        <div className="divide-y divide-slate-100">
          {salary.deductionItems.map((i) => (
            <div key={i.key} className="py-1.5">
              <div className="flex items-baseline justify-between gap-3">
                <span>
                  <strong className="text-slate-900">{i.label}</strong>
                  {i.days !== null && (
                    <span className="text-slate-500 tabular-nums">
                      {' '}
                      · {num(i.days)} day{i.days === 1 ? '' : 's'} × {inr2(salary.perDayRate)}
                    </span>
                  )}
                </span>
                <span className="tabular-nums font-semibold whitespace-nowrap text-rose-700">{i.amount < 0 ? `+${inr2(-i.amount)}` : `−${inr2(i.amount)}`}</span>
              </div>
              <p className="text-slate-500">{i.explain}</p>
              {i.entries.length > 0 && (
                <div className="mt-1 flex flex-wrap gap-1">
                  {i.entries.map((e) => (
                    <span key={e.date} className="px-1.5 py-0.5 rounded-md bg-slate-50 border border-slate-200 text-slate-600">
                      <strong className="text-slate-800">{shortDate(e.date)}</strong> {e.note}
                    </span>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
        {salary.totalDeductions > 0 && (
          <div className="flex justify-between gap-3 border-t border-slate-200 py-1.5 font-bold text-rose-700">
            <span>Total deductions</span>
            <span className="tabular-nums">−{inr2(salary.totalDeductions)}</span>
          </div>
        )}
      </div>

      <div className="flex justify-between gap-3 border-t border-slate-300 pt-2 text-sm font-black text-slate-900">
        <span>Net pay</span>
        <span className="tabular-nums">{inr2(salary.netPay)}</span>
      </div>
      {notDeducted.length > 0 && <p className="mt-2 text-slate-500">Not deducted: {notDeducted.join(' · ')}.</p>}
    </div>
  );
};

function csvEscape(v: unknown): string {
  const s = String(v ?? '');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function downloadCsv(filename: string, rows: (string | number)[][]) {
  const csv = '﻿' + rows.map((r) => r.map(csvEscape).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Salary audit: per-employee monthly attendance summary for directors — days present / WFH / field,
 * half days, absences, leaves by type, late arrivals, early leaves, extra and short hours, loss-of-pay
 * and payable days, with a day-by-day ledger and CSV export.
 */
export const SalaryAuditReport: React.FC = () => {
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [data, setData] = useState<ReportResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState<string | null>(null);
  const [showSalarySetup, setShowSalarySetup] = useState(false);
  const [editingDay, setEditingDay] = useState<{ employeeId: string; employeeName: string; date: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${API_BASE}/company/reports/attendance?year=${year}&month=${month}`);
      const json = (await res.json()) as ReportResponse;
      if (!res.ok || !json.success) throw new Error(json.message || `Could not load the report (error ${res.status}).`);
      setData(json);
    } catch (e: any) {
      setError(e?.message || 'Could not load the report.');
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [year, month]);

  useEffect(() => {
    void load();
  }, [load]);

  const shiftMonth = (delta: number) => {
    let m = month + delta;
    let y = year;
    if (m < 1) {
      m = 12;
      y--;
    } else if (m > 12) {
      m = 1;
      y++;
    }
    setMonth(m);
    setYear(y);
    setExpanded(null);
  };

  const rows = useMemo(() => {
    const list = data?.employees || [];
    const q = query.trim().toLowerCase();
    if (!q) return list;
    return list.filter((r) =>
      [r.employee.name, r.employee.code, r.employee.department, r.employee.designation].some((v) => String(v || '').toLowerCase().includes(q))
    );
  }, [data, query]);

  const periodLabel = `${MONTHS[month - 1]} ${year}`;

  const exportSummary = () => {
    if (!data) return;
    const header = [
      'Employee', 'Code', 'Department', 'Designation', 'Tier', 'Shift',
      'Working days', 'Present days', 'Office days', 'WFH days', 'Field days', 'Half days', 'Absent days', 'Worked week-offs',
      'Casual leave', 'Sick leave', 'Paid leave', 'Unpaid leave', 'Half-day leave', 'Total leave', 'Pending leave days',
      'Late arrivals', 'Late minutes', 'Early leaves', 'Early leave minutes', 'On-time %',
      'Hours worked', 'Expected hours', 'Extra hours', 'Short hours', 'Break hours', 'Break overuse days',
      'Missed punch-outs', 'Pending approvals', 'Rejected days', 'LOP days', 'Payable days',
      'Monthly gross', 'Daily rate', 'Late-penalty days', 'Unpaid days', ...CSV_DEDUCTIONS.map((c) => c.header), 'LOP deduction', 'Overtime hours', 'Overtime pay',
      'Fixed allowance', 'Fixed deduction', 'Total deductions', 'Net pay',
    ];
    const body = rows.map((r) => {
      const s = r.summary;
      return [
        r.employee.name, r.employee.code, r.employee.department, r.employee.designation, r.employee.tier, r.policy.shift,
        s.workingDays, s.presentDays, s.officeDays, s.wfhDays, s.fieldDays, s.halfDays, s.absentDays, s.weekOffWorkedDays,
        s.leaves.casual, s.leaves.sick, s.leaves.paid, s.leaves.unpaid, s.leaves.halfDay, s.leaves.total, s.pendingLeaveDays,
        s.lateArrivals, s.lateMinutes, s.earlyLeaves, s.earlyLeaveMinutes, s.onTimeRate,
        (s.workMinutes / 60).toFixed(2), (s.expectedMinutes / 60).toFixed(2), (s.extraMinutes / 60).toFixed(2), (s.shortMinutes / 60).toFixed(2),
        (s.breakMinutes / 60).toFixed(2), s.breakOveruseDays,
        s.missedPunchOuts, s.pendingApprovals, s.rejectedDays, s.lopDays, s.payableDays,
        ...(r.salary
          ? [
              r.salary.monthlyGross, r.salary.perDayRate, r.salary.latePenaltyDays, r.salary.unpaidDays,
              ...CSV_DEDUCTIONS.map((c) => r.salary!.deductionItems.find((i) => i.key === c.key)?.amount ?? 0), r.salary.lopDeduction,
              r.salary.overtimeHours, r.salary.overtimePay, r.salary.fixedAllowance, r.salary.fixedDeduction, r.salary.totalDeductions, r.salary.netPay,
            ]
          : Array(11 + CSV_DEDUCTIONS.length).fill('')),
      ];
    });
    downloadCsv(`salary-audit-${year}-${String(month).padStart(2, '0')}.csv`, [header, ...body]);
  };

  const exportEmployee = (r: EmployeeReport) => {
    const header = ['Date', 'Day', 'Status', 'Check in', 'Check out', 'Hours worked', 'Break (min)', 'Late (min)', 'Left early (min)', 'Extra (min)', 'Short (min)', 'LOP', 'Deduction', 'Notes'];
    const body = r.days.map((d) => [
      d.date, d.weekday, d.label, d.checkIn || '', d.checkOut || '', (d.workMinutes / 60).toFixed(2), d.breakMinutes,
      d.lateMinutes, d.earlyLeaveMinutes, d.extraMinutes, d.shortMinutes, d.lop, d.deduction ?? '', d.flags.join('; '),
    ]);
    const safeName = r.employee.name.replace(/[^a-z0-9]+/gi, '-').toLowerCase();
    downloadCsv(`attendance-${safeName}-${year}-${String(month).padStart(2, '0')}.csv`, [header, ...body]);
  };

  const totals = data?.totals;
  const hasSalary = Boolean(totals && totals.salariedEmployees > 0);
  const colCount = hasSalary ? 21 : 17;

  return (
    <div className="p-3 sm:p-5 space-y-4">
      {/* Header controls */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-extrabold text-slate-900">Salary Audit Report</h2>
          <p className="text-xs text-slate-500">Attendance, leaves, punctuality and hours for every employee — for payroll checks.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center rounded-xl border border-slate-200 bg-white">
            <button type="button" onClick={() => shiftMonth(-1)} className="p-2 text-slate-500 hover:text-slate-900 cursor-pointer" aria-label="Previous month">
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="px-2 text-xs font-bold text-slate-800 min-w-[110px] text-center">{periodLabel}</span>
            <button type="button" onClick={() => shiftMonth(1)} className="p-2 text-slate-500 hover:text-slate-900 cursor-pointer" aria-label="Next month">
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => setShowSalarySetup(true)}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl border border-teal-200 bg-teal-50 text-xs font-bold text-teal-800 hover:bg-teal-100 cursor-pointer"
          >
            <Wallet className="w-3.5 h-3.5" />
            Salary setup
          </button>
          <button
            type="button"
            onClick={exportSummary}
            disabled={!data || rows.length === 0}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#0D9488] hover:bg-teal-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>
        </div>
      </div>

      {/* Totals */}
      {totals && (
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 xl:grid-cols-7 gap-2">
          {[
            { label: 'Employees', value: totals.employees },
            { label: 'Present days', value: num(totals.presentDays) },
            { label: 'Absent days', value: num(totals.absentDays), tone: totals.absentDays ? 'text-rose-700' : '' },
            { label: 'Leave days', value: num(totals.leaveDays) },
            { label: 'Late arrivals', value: totals.lateArrivals, tone: totals.lateArrivals ? 'text-amber-700' : '' },
            { label: 'Extra hours', value: hm(totals.extraMinutes), tone: 'text-teal-700' },
            { label: 'Loss-of-pay days', value: num(totals.lopDays), tone: totals.lopDays ? 'text-rose-700' : '' },
            ...(totals.salariedEmployees > 0
              ? [
                  { label: 'Gross payroll', value: inr(totals.grossPay) },
                  { label: 'Deductions', value: inr(totals.deductions), tone: totals.deductions ? 'text-rose-700' : '' },
                  { label: 'Overtime pay', value: inr(totals.overtimePay), tone: 'text-teal-700' },
                  { label: 'Net payroll', value: inr(totals.netPay), tone: 'text-slate-900' },
                ]
              : []),
          ].map((k) => (
            <div key={k.label} className="bg-slate-50 border border-slate-200/80 rounded-xl px-3 py-2">
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">{k.label}</p>
              <p className={`text-lg font-black text-slate-900 ${k.tone || ''}`}>{k.value}</p>
            </div>
          ))}
        </div>
      )}

      {data?.deductionTotals && data.deductionTotals.length > 0 && (
        <div className="border border-slate-200 rounded-2xl bg-white px-3 py-2.5 max-w-3xl">
          <p className="text-xs font-bold text-slate-900">Deductions by reason, all employees</p>
          <div className="divide-y divide-slate-100 text-[11px] text-slate-700">
            {data.deductionTotals.map((t) => (
              <div key={t.key} className="flex items-baseline justify-between gap-3 py-1.5">
                <span>
                  <strong className="text-slate-900">{t.label}</strong>{' '}
                  <span className="text-slate-500">
                    · {t.employees} employee{t.employees === 1 ? '' : 's'}
                    {t.days !== null ? ` · ${num(t.days)} day${t.days === 1 ? '' : 's'}` : ''}
                  </span>
                </span>
                <span className="tabular-nums font-semibold text-rose-700">{t.amount < 0 ? `+${inr2(-t.amount)}` : `−${inr2(t.amount)}`}</span>
              </div>
            ))}
            <div className="flex justify-between gap-3 py-1.5 font-bold text-rose-700">
              <span>Total</span>
              <span className="tabular-nums">−{inr2(data.totals.deductions)}</span>
            </div>
          </div>
        </div>
      )}

      {totals && totals.salariedEmployees === 0 && (
        <div className="p-3 rounded-xl bg-teal-50 border border-teal-200 text-xs text-teal-900 flex flex-wrap items-center gap-2">
          <Wallet className="w-4 h-4 text-teal-700" />
          <span>Add monthly salaries in <strong>Salary setup</strong> to see each employee's deductions, overtime pay and net pay here.</span>
        </div>
      )}

      {/* Search */}
      <div className="relative max-w-sm">
        <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search employee, code or department"
          className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 bg-white text-xs focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500"
        />
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-800 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4" />
          {error}
        </div>
      )}

      {/* Summary table */}
      <div className="border border-slate-200 rounded-2xl overflow-x-auto bg-white">
        <table className={`${hasSalary ? 'min-w-[1480px]' : 'min-w-[1180px]'} w-full text-xs`}>
          <thead className="bg-slate-50 text-[10px] uppercase tracking-wider text-slate-500">
            <tr>
              <th className="sticky left-0 z-10 bg-slate-50 text-left font-bold px-3 py-2.5 min-w-[190px]">Employee</th>
              <th className="px-2 py-2.5 font-bold text-right" title="Working days so far (excludes Sundays)">Work days</th>
              <th className="px-2 py-2.5 font-bold text-right">Present</th>
              <th className="px-2 py-2.5 font-bold text-right">WFH</th>
              <th className="px-2 py-2.5 font-bold text-right">Field</th>
              <th className="px-2 py-2.5 font-bold text-right">Half</th>
              <th className="px-2 py-2.5 font-bold text-right">Absent</th>
              <th className="px-2 py-2.5 font-bold text-right" title="Casual / Sick / Paid / Unpaid">Leaves C/S/P/U</th>
              <th className="px-2 py-2.5 font-bold text-right">Late</th>
              <th className="px-2 py-2.5 font-bold text-right">Left early</th>
              <th className="px-2 py-2.5 font-bold text-right">On-time</th>
              <th className="px-2 py-2.5 font-bold text-right">Hours</th>
              <th className="px-2 py-2.5 font-bold text-right">Extra</th>
              <th className="px-2 py-2.5 font-bold text-right">Short</th>
              <th className="px-2 py-2.5 font-bold text-right">LOP</th>
              <th className="px-2 py-2.5 font-bold text-right">Payable</th>
              {hasSalary && (
                <>
                  <th className="px-2 py-2.5 font-bold text-right">Gross</th>
                  <th className="px-2 py-2.5 font-bold text-right" title="Loss-of-pay deduction + fixed deduction">Deductions</th>
                  <th className="px-2 py-2.5 font-bold text-right">OT pay</th>
                  <th className="px-2 py-2.5 font-bold text-right">Net pay</th>
                </>
              )}
              <th className="px-3 py-2.5 font-bold text-left">Needs attention</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading && !data && (
              <tr>
                <td colSpan={colCount} className="px-3 py-8 text-center text-slate-400">Loading report…</td>
              </tr>
            )}
            {!loading && data && rows.length === 0 && (
              <tr>
                <td colSpan={colCount} className="px-3 py-8 text-center text-slate-400">No employees match.</td>
              </tr>
            )}
            {rows.map((r) => {
              const s = r.summary;
              const isOpen = expanded === r.employee.id;
              const attention = [
                s.missedPunchOuts ? `${s.missedPunchOuts} missed punch-out` : null,
                s.pendingApprovals ? `${s.pendingApprovals} pending approval` : null,
                s.pendingLeaveDays ? `${num(s.pendingLeaveDays)}d leave pending` : null,
                s.breakOveruseDays ? `${s.breakOveruseDays} long break` : null,
              ].filter(Boolean);
              return (
                <React.Fragment key={r.employee.id}>
                  <tr
                    className={`cursor-pointer hover:bg-slate-50/80 ${isOpen ? 'bg-teal-50/40' : ''}`}
                    onClick={() => setExpanded(isOpen ? null : r.employee.id)}
                  >
                    <td className={`sticky left-0 z-10 px-3 py-2.5 ${isOpen ? 'bg-teal-50' : 'bg-white'}`}>
                      <div className="flex items-center gap-2">
                        {isOpen ? <ChevronUp className="w-3.5 h-3.5 text-teal-600 shrink-0" /> : <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />}
                        <div className="min-w-0">
                          <p className="font-bold text-slate-900 truncate">{r.employee.name}</p>
                          <p className="text-[10px] text-slate-500 truncate">
                            {r.employee.code} · {r.employee.designation}
                            {r.employee.isDirector ? ' · Director' : ''}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="px-2 py-2.5 text-right tabular-nums">{s.workingDays}</td>
                    <td className="px-2 py-2.5 text-right tabular-nums font-semibold">{num(s.presentDays)}</td>
                    <td className="px-2 py-2.5 text-right tabular-nums">{s.wfhDays}</td>
                    <td className="px-2 py-2.5 text-right tabular-nums">{s.fieldDays}</td>
                    <td className="px-2 py-2.5 text-right tabular-nums">{s.halfDays}</td>
                    <td className={`px-2 py-2.5 text-right tabular-nums ${s.absentDays ? 'text-rose-700 font-bold' : ''}`}>{s.absentDays}</td>
                    <td className="px-2 py-2.5 text-right tabular-nums text-slate-600">
                      {num(s.leaves.casual)}/{num(s.leaves.sick)}/{num(s.leaves.paid)}/
                      <span className={s.leaves.unpaid ? 'text-rose-700 font-bold' : ''}>{num(s.leaves.unpaid)}</span>
                    </td>
                    <td className={`px-2 py-2.5 text-right tabular-nums ${s.lateArrivals ? 'text-amber-700 font-bold' : ''}`}>
                      {r.employee.isDirector ? '—' : s.lateArrivals ? `${s.lateArrivals} (${hm(s.lateMinutes)})` : '0'}
                    </td>
                    <td className="px-2 py-2.5 text-right tabular-nums">{r.employee.isDirector ? '—' : s.earlyLeaves}</td>
                    <td className="px-2 py-2.5 text-right tabular-nums">{s.onTimeRate}%</td>
                    <td className="px-2 py-2.5 text-right tabular-nums">{hm(s.workMinutes)}</td>
                    <td className="px-2 py-2.5 text-right tabular-nums text-teal-700 font-semibold">{hm(s.extraMinutes)}</td>
                    <td className="px-2 py-2.5 text-right tabular-nums text-slate-500">{hm(s.shortMinutes)}</td>
                    <td className={`px-2 py-2.5 text-right tabular-nums ${s.lopDays ? 'text-rose-700 font-bold' : ''}`}>{num(s.lopDays)}</td>
                    <td className="px-2 py-2.5 text-right tabular-nums font-bold text-slate-900">{num(s.payableDays)}</td>
                    {hasSalary && (
                      <>
                        <td className="px-2 py-2.5 text-right tabular-nums">{r.salary ? inr(r.salary.monthlyGross) : <span className="text-slate-300">not set</span>}</td>
                        <td className={`px-2 py-2.5 text-right tabular-nums ${r.salary && r.salary.lopDeduction + r.salary.fixedDeduction > 0 ? 'text-rose-700' : ''}`}>
                          {r.salary ? inr(r.salary.lopDeduction + r.salary.fixedDeduction) : '—'}
                        </td>
                        <td className="px-2 py-2.5 text-right tabular-nums text-teal-700">{r.salary ? inr(r.salary.overtimePay) : '—'}</td>
                        <td className="px-2 py-2.5 text-right tabular-nums font-black text-slate-900">{r.salary ? inr(r.salary.netPay) : '—'}</td>
                      </>
                    )}
                    <td className="px-3 py-2.5 text-[11px] text-amber-800">{attention.length ? attention.join(' · ') : <span className="text-slate-300">—</span>}</td>
                  </tr>

                  {isOpen && (
                    <tr>
                      <td colSpan={colCount} className="bg-slate-50/70 px-3 py-3">
                        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                          <p className="text-[11px] text-slate-600">
                            Shift <strong>{r.policy.shift}</strong> · grace {r.policy.gracePeriodMinutes}m · full day {r.policy.fullDayHours}h · half day{' '}
                            {r.policy.halfDayHours}h · break allowance {r.policy.maxBreakMinutes}m
                          </p>
                          <button
                            type="button"
                            onClick={() => exportEmployee(r)}
                            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-[11px] font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                          >
                            <Download className="w-3 h-3" />
                            Day-by-day CSV
                          </button>
                        </div>
                        {r.salary && <PayBreakdown r={r} salary={r.salary} />}
                        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
                          <table className="min-w-[860px] w-full text-[11px]">
                            <thead className="bg-slate-50 text-[10px] uppercase tracking-wider text-slate-500">
                              <tr>
                                <th className="text-left px-3 py-2 font-bold">Date</th>
                                <th className="text-left px-2 py-2 font-bold">Status</th>
                                <th className="text-right px-2 py-2 font-bold">In</th>
                                <th className="text-right px-2 py-2 font-bold">Out</th>
                                <th className="text-right px-2 py-2 font-bold">Worked</th>
                                <th className="text-right px-2 py-2 font-bold">Break</th>
                                <th className="text-right px-2 py-2 font-bold">Extra</th>
                                <th className="text-right px-2 py-2 font-bold">Short</th>
                                {r.salary && <th className="text-right px-2 py-2 font-bold">Deduction</th>}
                                <th className="text-left px-3 py-2 font-bold">Notes</th>
                                <th className="px-2 py-2"></th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {r.days.map((d) => (
                                <tr key={d.date} className={d.status === 'WEEK_OFF' || d.status === 'UPCOMING' ? 'text-slate-400' : ''}>
                                  <td className="px-3 py-1.5 whitespace-nowrap tabular-nums">
                                    {d.date.slice(8)} {MONTHS[Number(d.date.slice(5, 7)) - 1].slice(0, 3)} <span className="text-slate-400">{d.weekday}</span>
                                  </td>
                                  <td className="px-2 py-1.5">
                                    <span className={`inline-block px-2 py-0.5 rounded-full border text-[10px] font-bold whitespace-nowrap ${STATUS_STYLE[d.status]}`}>
                                      {d.label}
                                    </span>
                                  </td>
                                  <td className="px-2 py-1.5 text-right tabular-nums whitespace-nowrap">{d.checkIn || '—'}</td>
                                  <td className="px-2 py-1.5 text-right tabular-nums whitespace-nowrap">{d.checkOut || '—'}</td>
                                  <td className="px-2 py-1.5 text-right tabular-nums">{d.workMinutes ? hm(d.workMinutes) : '—'}</td>
                                  <td className="px-2 py-1.5 text-right tabular-nums">{d.breakMinutes ? `${d.breakMinutes}m` : '—'}</td>
                                  <td className="px-2 py-1.5 text-right tabular-nums text-teal-700">{d.extraMinutes ? hm(d.extraMinutes) : '—'}</td>
                                  <td className="px-2 py-1.5 text-right tabular-nums text-slate-500">{d.shortMinutes ? hm(d.shortMinutes) : '—'}</td>
                                  {r.salary && (
                                    <td className="px-2 py-1.5 text-right tabular-nums whitespace-nowrap text-rose-700">{d.deduction ? `−${inr2(d.deduction)}` : '—'}</td>
                                  )}
                                  <td className="px-3 py-1.5 text-amber-800">{d.flags.join(' · ')}</td>
                                  <td className="px-2 py-1.5 text-right">
                                    {data && d.date <= data.period.today && (
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          setEditingDay({ employeeId: r.employee.id, employeeName: r.employee.name, date: d.date });
                                        }}
                                        className="px-2 py-1 rounded-md border border-slate-200 text-[10px] font-semibold text-slate-600 hover:bg-slate-100 cursor-pointer"
                                      >
                                        Edit
                                      </button>
                                    )}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
      </div>

      {editingDay && (
        <TimelineEditorModal
          employeeId={editingDay.employeeId}
          employeeName={editingDay.employeeName}
          date={editingDay.date}
          onClose={() => setEditingDay(null)}
          onSaved={() => void load()}
        />
      )}

      {showSalarySetup && <SalarySettingsPanel onClose={() => setShowSalarySetup(false)} onSaved={() => void load()} />}

      {data?.notes && (
        <ul className="text-[11px] text-slate-500 space-y-0.5 list-disc pl-4">
          {data.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}
    </div>
  );
};
