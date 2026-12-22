import { pool, getDbStatus } from '../config/db';
import { resolveEffectiveRole } from '../middleware/auth';

export interface EffectivePolicySettings {
  companyId: string;
  tierCode: string;
  isDirector: boolean;
  /** REMOTE tier: the employee always works from home (no geofence, no monthly WFH cap). */
  wfhOnly: boolean;
  /** Company setting: employees can punch in / head out On Shoot / Field. */
  allowShootMode: boolean;
  /** Company setting: office staff can pick WFH, and remote staff can pick the office, when punching in. */
  allowWorkModeChoice: boolean;
  officeName: string;
  officeLat: number;
  officeLng: number;
  geofenceEnforced: boolean;
  allowedRadiusMeters: number;
  maxDevicesPerEmployee: number;
  allowWfh: boolean;
  requireWfhApproval: boolean;
  maxWfhDaysMonthly: number;
  maxBreaksPerDay: number;
  maxBreakMinutesTotal: number;
  breakType: 'FIXED' | 'FLEXIBLE';
  lunchBreakStart: string;
  lunchBreakEnd: string;
  teaBreakStart: string;
  teaBreakEnd: string;
  /** Windows for breaks 3..6 (break 1 = lunch, break 2 = tea) */
  extraBreakWindows: BreakWindowTime[];
  /** The windows that apply, one per allowed break (lunch, tea, then the extras) */
  breakWindows: BreakWindow[];
  /** FIXED = strict timings (late arrival applies, also on WFH days); FLEXIBLE = self-paced */
  shiftType: 'FIXED' | 'FLEXIBLE';
  /** HH:mm */
  shiftStart: string;
  /** HH:mm */
  shiftEnd: string;
  gracePeriodMinutes: number;
  minHalfDayHours: number;
  minFullDayHours: number;
  /**
   * When true, the minFullDayHours / minHalfDayHours thresholds are GROSS (check-in → check-out,
   * including break time).  Break minutes (up to maxBreakMinutesTotal) are added back to net
   * work time before the comparison.  Defaults to true so that "8 hours including lunch" works
   * out of the box.
   */
  breakIncludedInMinHours: boolean;
  /** Minutes after midnight: a first check-in at or after this time is a second-half half day. */
  halfDayCutoffMins: number;
}

/** Policy tier for employees who only work from home. */
export const REMOTE_TIER_CODE = 'REMOTE';

export interface BreakWindowTime {
  start: string;
  end: string;
}
export interface BreakWindow extends BreakWindowTime {
  label: string;
}

export const MAX_BREAK_WINDOWS = 6;
/** Defaults for breaks 3..6 until a company sets them */
export const DEFAULT_EXTRA_BREAK_WINDOWS: BreakWindowTime[] = [
  { start: '11:30', end: '11:40' },
  { start: '17:30', end: '17:40' },
  { start: '12:30', end: '12:40' },
  { start: '15:30', end: '15:40' },
];

const HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d/;

/** Reads stored extra_break_windows JSON (or an array from a request) as the windows for breaks 3..6. */
export function parseExtraBreakWindows(raw: unknown): BreakWindowTime[] {
  let list: unknown = raw;
  if (typeof raw === 'string') {
    try {
      list = JSON.parse(raw);
    } catch {
      list = null;
    }
  }
  const arr: any[] = Array.isArray(list) ? list : [];
  return DEFAULT_EXTRA_BREAK_WINDOWS.map((def, i) => {
    const w = arr[i];
    const start = w && typeof w.start === 'string' && HHMM_RE.test(w.start) ? w.start.substring(0, 5) : def.start;
    const end = w && typeof w.end === 'string' && HHMM_RE.test(w.end) ? w.end.substring(0, 5) : def.end;
    return { start, end };
  });
}

/** One window per allowed break: 1 = Lunch, 2 = Tea, 3+ = the extra windows. */
export function activeBreakWindows(
  maxBreaksPerDay: number,
  lunchStart: string,
  lunchEnd: string,
  teaStart: string,
  teaEnd: string,
  extras: BreakWindowTime[]
): BreakWindow[] {
  const count = Math.min(MAX_BREAK_WINDOWS, Math.max(1, Math.floor(Number(maxBreaksPerDay) || 2)));
  const all: BreakWindow[] = [
    { label: 'Lunch Break', start: lunchStart, end: lunchEnd },
    { label: 'Tea Break', start: teaStart, end: teaEnd },
    ...extras.map((w, i) => ({ label: `Break ${i + 3}`, start: w.start, end: w.end })),
  ];
  return all.slice(0, count);
}

const DEFAULT_POLICY: EffectivePolicySettings = {
  companyId: 'default',
  tierCode: 'FULL_TIME',
  isDirector: false,
  wfhOnly: false,
  allowShootMode: true,
  allowWorkModeChoice: false,
  officeName: 'Main Office',
  officeLat: 0,
  officeLng: 0,
  geofenceEnforced: false,
  allowedRadiusMeters: 150,
  maxDevicesPerEmployee: 1,
  allowWfh: true,
  requireWfhApproval: true,
  maxWfhDaysMonthly: 4,
  maxBreaksPerDay: 2,
  maxBreakMinutesTotal: 60,
  breakType: 'FLEXIBLE',
  lunchBreakStart: '13:30',
  lunchBreakEnd: '14:15',
  teaBreakStart: '16:30',
  teaBreakEnd: '16:45',
  extraBreakWindows: DEFAULT_EXTRA_BREAK_WINDOWS,
  breakWindows: [
    { label: 'Lunch Break', start: '13:30', end: '14:15' },
    { label: 'Tea Break', start: '16:30', end: '16:45' },
  ],
  shiftType: 'FIXED',
  shiftStart: '10:30',
  shiftEnd: '19:00',
  gracePeriodMinutes: 15,
  minHalfDayHours: 4,
  minFullDayHours: 8,
  // Minimum full-day hours include break time (e.g. 8h shift covers lunch/tea breaks too)
  breakIncludedInMinHours: true,
  halfDayCutoffMins: 13 * 60,
};

/** Default "arrived for the second half" cutoff for a normal day shift (1:00 PM). */
export const DEFAULT_HALF_DAY_CUTOFF_MINS = 13 * 60;

const toMinutes = (hm: string): number | null => {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(hm || ''));
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

/**
 * Day rules that follow the employee's own shift instead of a one-size-fits-all day:
 *  - full day = the tier's full-day hours, or the shift length when the shift is shorter
 *    (a 4–8 PM part-timer completes a full day in 4 hours);
 *  - half day = the tier's half-day hours, at most half of that full day;
 *  - arriving at or after the cutoff counts as a second-half half day. A normal shift starting
 *    before 1 PM keeps the 1:00 PM cutoff; shorter or afternoon/evening shifts use the midpoint of
 *    their own shift (4–8 PM → 6 PM) instead of being marked half day the moment they start.
 * Normal full-length day shifts get exactly the same numbers as before.
 */
export function shiftAwareDayRules(
  shiftStart: string,
  shiftEnd: string,
  tierFullDayHours: number,
  tierHalfDayHours: number
): { minFullDayHours: number; minHalfDayHours: number; halfDayCutoffMins: number } {
  const start = toMinutes(shiftStart);
  const end = toMinutes(shiftEnd);
  let full = tierFullDayHours;
  let half = tierHalfDayHours;
  let cutoff = DEFAULT_HALF_DAY_CUTOFF_MINS;
  if (start !== null && end !== null) {
    let length = end - start;
    if (length <= 0) length += 24 * 60; // overnight shift
    const shortShift = length < tierFullDayHours * 60;
    if (shortShift) {
      full = Math.round((length / 60) * 100) / 100;
      half = Math.min(tierHalfDayHours, Math.round((full / 2) * 100) / 100);
    }
    if (shortShift || start >= DEFAULT_HALF_DAY_CUTOFF_MINS) {
      cutoff = start + Math.round(length / 2);
    }
  }
  return { minFullDayHours: full, minHalfDayHours: half, halfDayCutoffMins: cutoff };
}

const hhmm = (v: any): string | null => (v ? String(v).substring(0, 5) : null);
const num = (v: any): number | null => (v !== null && v !== undefined && v !== '' && !isNaN(Number(v)) ? Number(v) : null);
const bool = (v: any): boolean | null => (v === null || v === undefined ? null : Boolean(Number(v)));

export const DEFAULT_SHIFT_START = '10:30';
export const DEFAULT_SHIFT_END = '19:00';

/**
 * Repairs an end time that was typed in 12-hour form: a morning shift "ending" at or before it
 * starts (10:00 → 07:00) means 7 PM. Real overnight shifts start in the afternoon/evening and are kept.
 */
export function normalizeShiftEnd(start: string, end: string): string {
  const s = toMinutes(start);
  const e = toMinutes(end);
  if (s === null || e === null) return end;
  if (s < 12 * 60 && e <= s && e + 12 * 60 > s) {
    const h = Math.floor(e / 60) + 12;
    return `${String(h).padStart(2, '0')}:${String(e % 60).padStart(2, '0')}`;
  }
  return end;
}

/**
 * The one rule for an employee's shift, used by every screen and calculation:
 * the employee's own timings only when they were set as custom timings, otherwise the
 * policy tier's timings, then company settings, then the default.
 */
export function resolveShift(
  emp: { shift_start?: any; shift_end?: any; shift_custom?: any } | null | undefined,
  tier: { shift_start_time?: any; shift_end_time?: any } | null | undefined,
  settings?: { shift_start_time?: any; shift_end_time?: any } | null
): { start: string; end: string; custom: boolean } {
  const custom = Boolean(Number(emp?.shift_custom)) && !!hhmm(emp?.shift_start) && !!hhmm(emp?.shift_end);
  const start = custom
    ? hhmm(emp!.shift_start)!
    : hhmm(tier?.shift_start_time) || hhmm(settings?.shift_start_time) || DEFAULT_SHIFT_START;
  const rawEnd = custom
    ? hhmm(emp!.shift_end)!
    : hhmm(tier?.shift_end_time) || hhmm(settings?.shift_end_time) || DEFAULT_SHIFT_END;
  return { start, end: normalizeShiftEnd(start, rawEnd), custom };
}

/**
 * Resolves the effective attendance policy for an employee.
 * Precedence: employee custom shift (when set as custom) → company-specific policy tier → company settings → defaults.
 */
export async function getEmployeePolicySettings(employeeId: string): Promise<EffectivePolicySettings> {
  if (!getDbStatus() || !employeeId) return { ...DEFAULT_POLICY };

  const [empRows]: any = await pool.query(
    // SELECT * so login/punch keep working even before the shift_custom column exists (treated as 0 = follows tier)
    'SELECT * FROM employees WHERE id = ? LIMIT 1',
    [employeeId]
  );
  if (!empRows || empRows.length === 0) return { ...DEFAULT_POLICY };

  const emp = empRows[0];
  const companyId = emp.company_id || 'default';
  const [ownerRows]: any = await pool.query('SELECT id FROM companies WHERE id = ? LIMIT 1', [emp.id]);
  const isDirector = resolveEffectiveRole(emp) === 'ADMIN' || (ownerRows && ownerRows.length > 0);

  let tierCode = emp.policy_tier_code;
  if (!tierCode) {
    const desig = String(emp.designation || '').toLowerCase();
    if (isDirector) tierCode = 'DIRECTOR';
    else if (desig.includes('intern') || desig.includes('trainee') || desig.includes('student')) tierCode = 'INTERN';
    else tierCode = 'FULL_TIME';
  }

  const [settingRows]: any = await pool.query(
    `SELECT * FROM company_settings
     WHERE company_id = ? OR company_id = 'default'
     ORDER BY (company_id = ?) DESC
     LIMIT 1`,
    [companyId, companyId]
  );
  const [tierRows]: any = await pool.query(
    `SELECT * FROM company_policy_tiers
     WHERE (company_id = ? OR company_id = 'default') AND tier_code = ?
     ORDER BY (company_id = ?) DESC
     LIMIT 1`,
    [companyId, tierCode, companyId]
  );

  const s = settingRows?.[0] || {};
  const t = tierRows?.[0] || {};
  const wfhOnly = !isDirector && tierCode === REMOTE_TIER_CODE;

  // The REMOTE tier has no geofence of its own: on an office day its staff use the office's radius
  const tierRadius = wfhOnly ? null : num(t.allowed_radius_meters);
  const settingsRadius = num(s.geofence_radius_meters);
  const allowedRadiusMeters = tierRadius && tierRadius > 0 ? tierRadius : settingsRadius && settingsRadius > 0 ? settingsRadius : DEFAULT_POLICY.allowedRadiusMeters;

  const rawTierBreaks = num(t.max_breaks_per_day);
  const rawTierMins = num(t.max_break_minutes_total);
  const isStaleDefault = rawTierBreaks === 4 && rawTierMins === 90;

  const settingsBreaks = num(s.max_breaks_per_day);
  const settingsBreakMins = num(s.max_break_minutes_total);

  const { start: shiftStart, end: shiftEnd } = resolveShift(emp, t, s);
  const dayRules = shiftAwareDayRules(
    shiftStart,
    shiftEnd,
    num(t.min_full_day_hours) ?? num(s.min_full_day_hours) ?? DEFAULT_POLICY.minFullDayHours,
    num(t.min_half_day_hours) ?? num(s.min_half_day_hours) ?? DEFAULT_POLICY.minHalfDayHours
  );

  const maxBreaksPerDay =
    settingsBreaks && settingsBreaks > 0 ? settingsBreaks : !isStaleDefault && rawTierBreaks ? rawTierBreaks : DEFAULT_POLICY.maxBreaksPerDay;
  const lunchBreakStart = hhmm(t.lunch_break_start) || hhmm(s.lunch_break_start) || DEFAULT_POLICY.lunchBreakStart;
  const lunchBreakEnd = hhmm(t.lunch_break_end) || hhmm(s.lunch_break_end) || DEFAULT_POLICY.lunchBreakEnd;
  const teaBreakStart = hhmm(t.tea_break_start) || hhmm(s.tea_break_start) || DEFAULT_POLICY.teaBreakStart;
  const teaBreakEnd = hhmm(t.tea_break_end) || hhmm(s.tea_break_end) || DEFAULT_POLICY.teaBreakEnd;
  const extraBreakWindows = parseExtraBreakWindows(t.extra_break_windows);

  return {
    companyId,
    tierCode,
    isDirector,
    wfhOnly,
    allowShootMode: bool(s.allow_shoot_mode) ?? true,
    allowWorkModeChoice: bool(s.allow_work_mode_choice) ?? false,
    officeName: s.office_name || DEFAULT_POLICY.officeName,
    officeLat: num(s.latitude) || 0,
    officeLng: num(s.longitude) || 0,
    geofenceEnforced: isDirector || wfhOnly ? false : bool(t.geofence_enforced) ?? true,
    allowedRadiusMeters,
    maxDevicesPerEmployee: isDirector ? 99 : num(t.max_devices_per_employee) || num(s.max_devices_per_employee) || 1,
    allowWfh: isDirector || wfhOnly ? true : bool(t.allow_wfh) ?? bool(s.allow_wfh) ?? DEFAULT_POLICY.allowWfh,
    requireWfhApproval: isDirector
      ? false
      : wfhOnly
        ? bool(t.require_wfh_approval) ?? false
        : bool(t.require_wfh_approval) ?? bool(s.require_wfh_approval) ?? true,
    // Remote employees have no monthly WFH cap
    maxWfhDaysMonthly: wfhOnly ? 31 : num(t.max_wfh_days_monthly) ?? num(s.max_wfh_days_monthly) ?? DEFAULT_POLICY.maxWfhDaysMonthly,
    maxBreaksPerDay,
    maxBreakMinutesTotal:
      settingsBreakMins && settingsBreakMins > 0 ? settingsBreakMins : !isStaleDefault && rawTierMins ? rawTierMins : DEFAULT_POLICY.maxBreakMinutesTotal,
    breakType: (t.break_type || s.break_type) === 'FIXED' ? 'FIXED' : 'FLEXIBLE',
    lunchBreakStart,
    lunchBreakEnd,
    teaBreakStart,
    teaBreakEnd,
    extraBreakWindows,
    breakWindows: activeBreakWindows(maxBreaksPerDay, lunchBreakStart, lunchBreakEnd, teaBreakStart, teaBreakEnd, extraBreakWindows),
    shiftType: t.shift_type === 'FLEXIBLE' ? 'FLEXIBLE' : 'FIXED',
    shiftStart,
    shiftEnd,
    gracePeriodMinutes: num(t.grace_period_minutes) ?? num(s.grace_period_minutes) ?? DEFAULT_POLICY.gracePeriodMinutes,
    minHalfDayHours: dayRules.minHalfDayHours,
    minFullDayHours: dayRules.minFullDayHours,
    halfDayCutoffMins: dayRules.halfDayCutoffMins,
    // Break-inclusive hours: read from DB if present, otherwise default true (breaks count toward working hours)
    breakIncludedInMinHours: (bool(t.break_included_in_min_hours) ?? bool(s.break_included_in_min_hours)) !== null
      ? (bool(t.break_included_in_min_hours) ?? bool(s.break_included_in_min_hours))!
      : DEFAULT_POLICY.breakIncludedInMinHours,
  };
}

/**
 * Checks whether an employee is allowed to use the given deviceId under the configured
 * maxDevicesPerEmployee policy. Directors are exempt.
 */
export async function verifyEmployeeDevicePolicy(
  employee: { id: string; registered_device_id?: string | null; registered_device_name?: string | null; role?: string; policy_tier_code?: string; email?: string; designation?: string },
  deviceId: string | undefined,
  maxDevicesPerEmployee: number
): Promise<{ allowed: boolean; message?: string }> {
  if (resolveEffectiveRole(employee) === 'ADMIN') return { allowed: true };

  if (!deviceId || !employee.registered_device_id || employee.registered_device_id === deviceId) {
    return { allowed: true };
  }
  if (maxDevicesPerEmployee >= 99) return { allowed: true };

  if (maxDevicesPerEmployee <= 1) {
    return {
      allowed: false,
      message: `Security Alert: This account is already registered to "${employee.registered_device_name || 'another device'}". Your company policy allows 1 registered device per employee. Contact HR to reset your device.`,
    };
  }

  if (getDbStatus()) {
    const [sessionRows]: any = await pool.query(
      `SELECT DISTINCT device_id
       FROM employee_sessions
       WHERE employee_id = ?
         AND device_id IS NOT NULL
         AND device_id <> ''
         AND device_id <> 'unknown'
         AND (expires_at IS NULL OR expires_at > NOW())`,
      [employee.id]
    );
    const knownDevices = new Set<string>([employee.registered_device_id]);
    for (const row of sessionRows || []) if (row.device_id) knownDevices.add(row.device_id);
    if (knownDevices.has(deviceId) || knownDevices.size < maxDevicesPerEmployee) return { allowed: true };
  }

  return {
    allowed: false,
    message: `Security Alert: Maximum device limit (${maxDevicesPerEmployee}) reached for this account. Contact HR to reset registered devices.`,
  };
}
