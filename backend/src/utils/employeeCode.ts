import { pool } from '../config/db';

const MAX_PREFIX_LENGTH = 10;

function sanitizePrefix(raw: string): string {
  return String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, MAX_PREFIX_LENGTH);
}

/**
 * The employee-code prefix for a company: the prefix its existing numbered codes already use
 * (so THRM keeps "THRM-0042"), otherwise its own company code ("acme" → "ACME-0001").
 * Never another company's prefix.
 */
export async function employeeCodePrefix(companyId: string): Promise<string> {
  const [existing]: any = await pool.query(
    `SELECT SUBSTRING_INDEX(employee_code, '-', 1) AS prefix, COUNT(*) AS n
     FROM employees
     WHERE company_id = ? AND employee_code REGEXP '^[A-Z0-9]{1,10}-[0-9]{1,9}$'
       AND SUBSTRING_INDEX(employee_code, '-', 1) <> 'ADMIN'
     GROUP BY prefix ORDER BY n DESC LIMIT 1`,
    [companyId]
  );
  if (existing && existing.length > 0 && existing[0].prefix) return existing[0].prefix;

  const [comp]: any = await pool.query('SELECT company_code, company_name FROM companies WHERE id = ? LIMIT 1', [companyId]);
  const fromCompany = sanitizePrefix(comp?.[0]?.company_code || '') || sanitizePrefix(comp?.[0]?.company_name || '');
  return fromCompany && fromCompany !== 'ADMIN' ? fromCompany : 'EMP';
}

/** Next free code for a company, numbered within that company: PREFIX-0001, PREFIX-0002, … */
export async function nextEmployeeCode(companyId: string): Promise<string> {
  const prefix = await employeeCodePrefix(companyId);
  const [maxRows]: any = await pool.query(
    `SELECT MAX(CAST(SUBSTRING_INDEX(employee_code, '-', -1) AS UNSIGNED)) AS maxCode
     FROM employees WHERE company_id = ? AND employee_code REGEXP CONCAT('^', ?, '-[0-9]{1,9}$')`,
    [companyId, prefix]
  );
  const base = Number(maxRows?.[0]?.maxCode || 0) + 1;
  // employee_code is unique across the whole installation, so skip numbers another company already holds
  for (let attempt = 0; attempt < 50; attempt++) {
    const candidate = `${prefix}-${String(base + attempt).padStart(4, '0')}`;
    const [taken]: any = await pool.query('SELECT id FROM employees WHERE employee_code = ? LIMIT 1', [candidate]);
    if (!taken || taken.length === 0) return candidate;
  }
  return `${prefix}-${Date.now().toString().slice(-8)}`;
}
