import { pool, getDbStatus } from '../config/db';
import { resolveEffectiveRole } from '../middleware/auth';

export interface EffectivePolicySettings {
  companyId: string;
  tierCode: string;
  isDirector: boolean;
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
}

const DEFAULT_POLICY: EffectivePolicySettings = {
  companyId: 'default',
  tierCode: 'FULL_TIME',
  isDirector: false,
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
  shiftStart: '10:30',
  shiftEnd: '19:00',
  gracePeriodMinutes: 15,
  minHalfDayHours: 4,
  minFullDayHours: 8,
  // Full-day hours are work time only: breaks are added on top (8h work + 45m lunch = 8h 45m at work)
  breakIncludedInMinHours: false,
};

const hhmm = (v: any): string | null => (v ? String(v).substring(0, 5) : null);
const num = (v: any): number | null => (v !== null && v !== undefined && v !== '' && !isNaN(Number(v)) ? Number(v) : null);
const bool = (v: any): boolean | null => (v === null || v === undefined ? null : Boolean(Number(v)));

/**
 * Resolves the effective attendance policy for an employee.
 * Precedence: employee override (shift times) → company-specific policy tier → company settings → defaults.
 */
export async function getEmployeePolicySettings(employeeId: string): Promise<EffectivePolicySettings> {
  if (!getDbStatus() || !employeeId) return { ...DEFAULT_POLICY };

  const [empRows]: any = await pool.query(
    'SELECT id, company_id, policy_tier_code, designation, role, shift_start, shift_end FROM employees WHERE id = ? LIMIT 1',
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

  const tierRadius = num(t.allowed_radius_meters);
  const settingsRadius = num(s.geofence_radius_meters);
  const allowedRadiusMeters = tierRadius && tierRadius > 0 ? tierRadius : settingsRadius && settingsRadius > 0 ? settingsRadius : DEFAULT_POLICY.allowedRadiusMeters;

  const rawTierBreaks = num(t.max_breaks_per_day);
  const rawTierMins = num(t.max_break_minutes_total);
  const isStaleDefault = rawTierBreaks === 4 && rawTierMins === 90;

  const settingsBreaks = num(s.max_breaks_per_day);
  const settingsBreakMins = num(s.max_break_minutes_total);

  return {
    companyId,
    tierCode,
    isDirector,
    officeName: s.office_name || DEFAULT_POLICY.officeName,
    officeLat: num(s.latitude) || 0,
    officeLng: num(s.longitude) || 0,
    geofenceEnforced: isDirector ? false : bool(t.geofence_enforced) ?? true,
    allowedRadiusMeters,
    maxDevicesPerEmployee: isDirector ? 99 : num(t.max_devices_per_employee) || num(s.max_devices_per_employee) || 1,
    allowWfh: isDirector ? true : bool(t.allow_wfh) ?? bool(s.allow_wfh) ?? DEFAULT_POLICY.allowWfh,
    requireWfhApproval: isDirector ? false : bool(t.require_wfh_approval) ?? bool(s.require_wfh_approval) ?? true,
    maxWfhDaysMonthly: num(t.max_wfh_days_monthly) ?? num(s.max_wfh_days_monthly) ?? DEFAULT_POLICY.maxWfhDaysMonthly,
    maxBreaksPerDay:
      settingsBreaks && settingsBreaks > 0 ? settingsBreaks : !isStaleDefault && rawTierBreaks ? rawTierBreaks : DEFAULT_POLICY.maxBreaksPerDay,
    maxBreakMinutesTotal:
      settingsBreakMins && settingsBreakMins > 0 ? settingsBreakMins : !isStaleDefault && rawTierMins ? rawTierMins : DEFAULT_POLICY.maxBreakMinutesTotal,
    breakType: (t.break_type || s.break_type) === 'FIXED' ? 'FIXED' : 'FLEXIBLE',
    lunchBreakStart: hhmm(t.lunch_break_start) || hhmm(s.lunch_break_start) || DEFAULT_POLICY.lunchBreakStart,
    lunchBreakEnd: hhmm(t.lunch_break_end) || hhmm(s.lunch_break_end) || DEFAULT_POLICY.lunchBreakEnd,
    teaBreakStart: hhmm(t.tea_break_start) || hhmm(s.tea_break_start) || DEFAULT_POLICY.teaBreakStart,
    teaBreakEnd: hhmm(t.tea_break_end) || hhmm(s.tea_break_end) || DEFAULT_POLICY.teaBreakEnd,
    shiftStart: hhmm(emp.shift_start) || hhmm(t.shift_start_time) || hhmm(s.shift_start_time) || DEFAULT_POLICY.shiftStart,
    shiftEnd: hhmm(emp.shift_end) || hhmm(t.shift_end_time) || hhmm(s.shift_end_time) || DEFAULT_POLICY.shiftEnd,
    gracePeriodMinutes: num(t.grace_period_minutes) ?? num(s.grace_period_minutes) ?? DEFAULT_POLICY.gracePeriodMinutes,
    minHalfDayHours: num(t.min_half_day_hours) ?? num(s.min_half_day_hours) ?? DEFAULT_POLICY.minHalfDayHours,
    minFullDayHours: num(t.min_full_day_hours) ?? num(s.min_full_day_hours) ?? DEFAULT_POLICY.minFullDayHours,
    // Break-inclusive hours: read from DB if present, otherwise default false (breaks are not work time)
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
      'SELECT DISTINCT device_id FROM employee_sessions WHERE employee_id = ? AND device_id IS NOT NULL',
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
