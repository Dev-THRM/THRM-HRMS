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
}

const DEFAULT_POLICY: EffectivePolicySettings = {
  companyId: 'default',
  tierCode: 'FULL_TIME',
  officeName: 'Main Office',
  officeLat: 0,
  officeLng: 0,
  geofenceEnforced: true,
  allowedRadiusMeters: 150,
  maxDevicesPerEmployee: 1,
  allowWfh: true,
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

  const [settingRows]: any = await pool.query(
    `SELECT office_name, latitude, longitude, geofence_radius_meters, max_devices_per_employee, allow_wfh
     FROM company_settings
     WHERE company_id = ? OR company_id = 'default'
     ORDER BY (company_id = ?) DESC
     LIMIT 1`,
    [companyId, companyId]
  );

  const [tierRows]: any = await pool.query(
    `SELECT geofence_enforced, allowed_radius_meters, max_devices_per_employee, allow_wfh
     FROM company_policy_tiers
     WHERE (company_id = ? OR company_id = 'default') AND tier_code = ?
     ORDER BY (company_id = ?) DESC
     LIMIT 1`,
    [companyId, tierCode, companyId]
  );

  const settings = settingRows?.[0];
  const tier = tierRows?.[0];

  const defaultGeofenceEnforced = tierCode === 'DIRECTOR' ? false : true;
  const geofenceEnforced =
    tier?.geofence_enforced !== undefined ? Boolean(tier.geofence_enforced) : defaultGeofenceEnforced;

  const allowedRadiusMeters =
    Number(tier?.allowed_radius_meters) || Number(settings?.geofence_radius_meters) || 150;

  const maxDevicesPerEmployee =
    Number(tier?.max_devices_per_employee) || Number(settings?.max_devices_per_employee) || 1;

  const allowWfh =
    tier?.allow_wfh !== undefined
      ? Boolean(tier.allow_wfh)
      : settings?.allow_wfh !== undefined
        ? Boolean(settings.allow_wfh)
        : true;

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
  };
}

/**
 * Checks whether an employee is allowed to authenticate/punch from the provided deviceId
 * under the configured maxDevicesPerEmployee policy.
 */
export async function verifyEmployeeDevicePolicy(
  employee: { id: string; registered_device_id?: string | null; registered_device_name?: string | null },
  deviceId: string | undefined,
  maxDevicesPerEmployee: number
): Promise<{ allowed: boolean; message?: string }> {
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
