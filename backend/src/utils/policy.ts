import { pool, getDbStatus } from '../config/db';

export interface EffectivePolicySettings {
  companyId: string;
  tierCode: string;
  officeName: string;
  officeLat: number;
  officeLng: number;
  geofenceEnforced: boolean;
  allowedRadiusMeters: number;
  maxDevicesPerEmployee: number;
  allowWfh: boolean;
  maxBreaksPerDay: number;
  maxBreakMinutesTotal: number;
  lunchBreakStart?: string;
  lunchBreakEnd?: string;
  teaBreakStart?: string;
  teaBreakEnd?: string;
}

const DEFAULT_POLICY: EffectivePolicySettings = {
  companyId: 'default',
  tierCode: 'FULL_TIME',
  officeName: 'THRM Main Office',
  officeLat: 19.25265335,
  officeLng: 73.13449770,
  geofenceEnforced: false,
  allowedRadiusMeters: 150,
  maxDevicesPerEmployee: 1,
  allowWfh: true,
  maxBreaksPerDay: 2,
  maxBreakMinutesTotal: 60,
  lunchBreakStart: '13:30',
  lunchBreakEnd: '14:15',
  teaBreakStart: '16:30',
  teaBreakEnd: '16:45',
};

/**
 * Resolves the effective geofence and device policy for an employee
 * from their company settings and assigned policy tier.
 */
export async function getEmployeePolicySettings(employeeId: string): Promise<EffectivePolicySettings> {
  if (!getDbStatus() || !employeeId) {
    return DEFAULT_POLICY;
  }

  const [empRows]: any = await pool.query(
    'SELECT company_id, policy_tier_code, designation, role FROM employees WHERE id = ? LIMIT 1',
    [employeeId]
  );

  if (!empRows || empRows.length === 0) {
    return DEFAULT_POLICY;
  }

  const emp = empRows[0];
  const companyId = emp.company_id || 'default';
  let tierCode = emp.policy_tier_code;

  if (!tierCode) {
    const desig = (emp.designation || '').toLowerCase();
    if (desig.includes('director') || emp.role === 'ADMIN') {
      tierCode = 'DIRECTOR';
    } else if (desig.includes('intern') || desig.includes('trainee') || desig.includes('student')) {
      tierCode = 'INTERN';
    } else {
      tierCode = 'FULL_TIME';
    }
  }

  let [settingRows]: any = await pool.query(
    `SELECT office_name, latitude, longitude, geofence_radius_meters, max_devices_per_employee, allow_wfh,
            max_breaks_per_day, max_break_minutes_total, lunch_break_start, lunch_break_end, tea_break_start, tea_break_end
     FROM company_settings
     WHERE company_id = ? OR company_id = 'default'
     ORDER BY (company_id = ?) DESC
     LIMIT 1`,
    [companyId, companyId]
  );
  if (!settingRows || settingRows.length === 0) {
    [settingRows] = await pool.query('SELECT * FROM company_settings ORDER BY created_at DESC LIMIT 1');
  }

  let [tierRows]: any = await pool.query(
    `SELECT geofence_enforced, allowed_radius_meters, max_devices_per_employee, allow_wfh,
            max_breaks_per_day, max_break_minutes_total, lunch_break_start, lunch_break_end, tea_break_start, tea_break_end
     FROM company_policy_tiers
     WHERE (company_id = ? OR company_id = 'default') AND tier_code = ?
     ORDER BY (company_id = ?) DESC
     LIMIT 1`,
    [companyId, tierCode, companyId]
  );
  if (!tierRows || tierRows.length === 0) {
    [tierRows] = await pool.query(
      'SELECT * FROM company_policy_tiers WHERE tier_code = ? ORDER BY created_at DESC LIMIT 1',
      [tierCode]
    );
  }

  const settings = settingRows?.[0];
  const tier = tierRows?.[0];

  const isDirector = tierCode === 'DIRECTOR';
  const defaultGeofenceEnforced = isDirector ? false : true;
  const geofenceEnforced =
    isDirector ? false : tier?.geofence_enforced !== undefined ? Boolean(tier.geofence_enforced) : defaultGeofenceEnforced;

  const allowedRadiusMeters =
    (tier?.allowed_radius_meters != null && !isNaN(Number(tier.allowed_radius_meters)) && Number(tier.allowed_radius_meters) > 0)
      ? Number(tier.allowed_radius_meters)
      : (settings?.geofence_radius_meters != null && !isNaN(Number(settings.geofence_radius_meters)) && Number(settings.geofence_radius_meters) > 0)
      ? Number(settings.geofence_radius_meters)
      : 150;

  const maxDevicesPerEmployee =
    isDirector ? 99 : Number(tier?.max_devices_per_employee) || Number(settings?.max_devices_per_employee) || 1;

  const allowWfh =
    isDirector ? true : (tier?.allow_wfh !== undefined
      ? Boolean(tier.allow_wfh)
      : settings?.allow_wfh !== undefined
        ? Boolean(settings.allow_wfh)
        : true);

  const rawTierBreaks = tier?.max_breaks_per_day != null ? Number(tier.max_breaks_per_day) : null;
  const rawTierMins = tier?.max_break_minutes_total != null ? Number(tier.max_break_minutes_total) : null;
  const isStaleDefault = rawTierBreaks === 4 && rawTierMins === 90;

  const maxBreaksPerDay =
    settings?.max_breaks_per_day != null && Number(settings.max_breaks_per_day) > 0
      ? Number(settings.max_breaks_per_day)
      : (!isStaleDefault && rawTierBreaks != null && rawTierBreaks !== 4)
      ? rawTierBreaks
      : 2;

  const maxBreakMinutesTotal =
    settings?.max_break_minutes_total != null && Number(settings.max_break_minutes_total) > 0
      ? Number(settings.max_break_minutes_total)
      : (!isStaleDefault && rawTierMins != null && rawTierMins !== 90)
      ? rawTierMins
      : 60;

  const lunchBreakStart =
    tier?.lunch_break_start ? String(tier.lunch_break_start).substring(0, 5) :
    settings?.lunch_break_start ? String(settings.lunch_break_start).substring(0, 5) : '13:30';

  const lunchBreakEnd =
    tier?.lunch_break_end ? String(tier.lunch_break_end).substring(0, 5) :
    settings?.lunch_break_end ? String(settings.lunch_break_end).substring(0, 5) : '14:15';

  const teaBreakStart =
    tier?.tea_break_start ? String(tier.tea_break_start).substring(0, 5) :
    settings?.tea_break_start ? String(settings.tea_break_start).substring(0, 5) : '16:30';

  const teaBreakEnd =
    tier?.tea_break_end ? String(tier.tea_break_end).substring(0, 5) :
    settings?.tea_break_end ? String(settings.tea_break_end).substring(0, 5) : '16:45';

  return {
    companyId,
    tierCode,
    officeName: settings?.office_name || 'Main Office',
    officeLat: Number(settings?.latitude) || 0,
    officeLng: Number(settings?.longitude) || 0,
    geofenceEnforced,
    allowedRadiusMeters,
    maxDevicesPerEmployee,
    allowWfh,
    maxBreaksPerDay,
    maxBreakMinutesTotal,
    lunchBreakStart,
    lunchBreakEnd,
    teaBreakStart,
    teaBreakEnd,
  };
}

/**
 * Checks whether an employee is allowed to authenticate/punch from the provided deviceId
 * under the configured maxDevicesPerEmployee policy.
 */
export async function verifyEmployeeDevicePolicy(
  employee: { id: string; registered_device_id?: string | null; registered_device_name?: string | null; role?: string; policy_tier_code?: string; email?: string; designation?: string },
  deviceId: string | undefined,
  maxDevicesPerEmployee: number
): Promise<{ allowed: boolean; message?: string }> {
  const isDirector =
    employee.role === 'ADMIN' ||
    employee.policy_tier_code === 'DIRECTOR' ||
    employee.email?.toLowerCase().trim() === 'snehadewani07@gmail.com' ||
    (employee.designation && employee.designation.toLowerCase().includes('director'));

  if (isDirector) {
    return { allowed: true };
  }

  if (!deviceId || !employee.registered_device_id || employee.registered_device_id === deviceId) {
    return { allowed: true };
  }

  if (maxDevicesPerEmployee >= 99) {
    return { allowed: true };
  }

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
    if (Array.isArray(sessionRows)) {
      for (const row of sessionRows) {
        if (row.device_id) knownDevices.add(row.device_id);
      }
    }

    if (knownDevices.has(deviceId) || knownDevices.size < maxDevicesPerEmployee) {
      return { allowed: true };
    }
  }

  return {
    allowed: false,
    message: `Security Alert: Maximum device limit (${maxDevicesPerEmployee}) reached for this account. Contact HR to reset registered devices.`,
  };
}
