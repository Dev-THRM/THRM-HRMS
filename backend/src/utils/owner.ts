import { pool } from '../config/db';

/**
 * Ensures a company owner (stored in `companies`) also has an `employees` row with id = company id,
 * so they can punch, set a PIN and appear on dashboards. Returns that employee row.
 *
 * Uses a plain INSERT (not ON DUPLICATE KEY UPDATE): employee_code and email are UNIQUE, and an upsert
 * would silently overwrite a *different* employee that happens to share one of those keys.
 */
export async function ensureOwnerEmployeeRow(comp: any, deviceId?: string | null, deviceName?: string | null): Promise<any> {
  const [existing]: any = await pool.query('SELECT * FROM employees WHERE id = ? LIMIT 1', [comp.id]);
  if (existing && existing.length > 0) return existing[0];

  const [codeRows]: any = await pool.query("SELECT id FROM employees WHERE employee_code = 'ADMIN' LIMIT 1");
  const employeeCode = codeRows && codeRows.length > 0 ? `ADMIN-${String(comp.id).slice(-6)}` : 'ADMIN';

  await pool.query(
    `INSERT INTO employees (
      id, company_id, employee_code, name, email, phone,
      password_hash, pin_hash, department, designation, policy_tier_code,
      role, status, shift_name, shift_start, shift_end,
      registered_device_id, registered_device_name, device_registered_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Direction & Production', 'Company Director & Founder', 'DIRECTOR', 'ADMIN', 'ACTIVE',
              'Leadership Flexible Shift', '09:30:00', '18:30:00', ?, ?, IF(? IS NULL, NULL, NOW()))`,
    [
      comp.id,
      comp.id,
      employeeCode,
      comp.admin_name,
      comp.admin_email,
      comp.phone || null,
      comp.password_hash,
      comp.pin_hash || null,
      deviceId || null,
      deviceId ? deviceName || 'Primary Device' : null,
      deviceId || null,
    ]
  );

  const [rows]: any = await pool.query('SELECT * FROM employees WHERE id = ? LIMIT 1', [comp.id]);
  return rows && rows.length > 0 ? rows[0] : null;
}
