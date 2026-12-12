import { pool } from '../config/db';

type Queryable = { query: (sql: string, values?: any[]) => Promise<any> };

/**
 * Ensures a company owner (stored in `companies`) also has an `employees` row with id = company id,
 * so they can punch, set a PIN and appear on dashboards. Returns that employee row.
 *
 * Uses a plain INSERT (not ON DUPLICATE KEY UPDATE): employee_code and email are UNIQUE, and an upsert
 * would silently overwrite a *different* employee that happens to share one of those keys.
 *
 * employees.phone is UNIQUE across every company. When the owner's mobile number already belongs to
 * another employee (often the same person at another company), the owner row is created without a phone
 * instead of failing: the number stays on the company record. A failure here used to leave a half-created
 * company that could neither finish registering nor sign in.
 *
 * Pass a transaction connection as `db` to make the insert part of a larger transaction.
 */
export async function ensureOwnerEmployeeRow(
  comp: any,
  deviceId?: string | null,
  deviceName?: string | null,
  db: Queryable = pool
): Promise<any> {
  const [existing]: any = await db.query('SELECT * FROM employees WHERE id = ? LIMIT 1', [comp.id]);
  if (existing && existing.length > 0) return existing[0];

  const [emailRows]: any = await db.query('SELECT id FROM employees WHERE LOWER(email) = LOWER(?) LIMIT 1', [comp.admin_email]);
  if (emailRows && emailRows.length > 0) {
    throw new Error('The owner email already belongs to another employee account.');
  }

  let phone: string | null = comp.phone || null;
  if (phone) {
    const [phoneRows]: any = await db.query('SELECT id FROM employees WHERE phone = ? LIMIT 1', [phone]);
    if (phoneRows && phoneRows.length > 0) phone = null;
  }

  const [codeRows]: any = await db.query("SELECT id FROM employees WHERE employee_code = 'ADMIN' LIMIT 1");
  let employeeCode = codeRows && codeRows.length > 0 ? `ADMIN-${String(comp.id).slice(-6)}` : 'ADMIN';

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await db.query(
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
          phone,
          comp.password_hash,
          comp.pin_hash || null,
          deviceId || null,
          deviceId ? deviceName || 'Primary Device' : null,
          deviceId || null,
        ]
      );
      break;
    } catch (err: any) {
      if (err?.code !== 'ER_DUP_ENTRY' || attempt === 2) throw err;
      const msg = String(err?.sqlMessage || err?.message || '');
      if (/phone/i.test(msg)) phone = null; // taken between the check and the insert
      else if (/employee_code/i.test(msg)) employeeCode = `ADMIN-${Math.random().toString(36).slice(2, 8)}`;
      else throw err;
    }
  }

  const [rows]: any = await db.query('SELECT * FROM employees WHERE id = ? LIMIT 1', [comp.id]);
  return rows && rows.length > 0 ? rows[0] : null;
}
