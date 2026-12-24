import mysql from 'mysql2/promise';
import dotenv from 'dotenv';

dotenv.config();

export const pool = mysql.createPool({
  host: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT) || 3306,
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'thrm_hrms',
  timezone: '+05:30',
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
});

// Enforce Indian Standard Time (UTC+05:30) on every physical MySQL connection
if ((pool as any).pool && typeof (pool as any).pool.on === 'function') {
  (pool as any).pool.on('connection', (connection: any) => {
    connection.query("SET time_zone = '+05:30'", () => {});
  });
}

let isDbConnected = false;

/**
 * Days a director marked Present / Half-Day / WFH without punches before status_override existed only had
 * their status stored, so the salary report still counted them as absent. The audit log says which days
 * were set by hand: mark those as such. Safe to run on every start (restored days no longer match).
 */
async function restoreHandSetStatuses(connection: mysql.PoolConnection): Promise<void> {
  const [days]: any = await connection.query(
    `SELECT id, employee_id, DATE_FORMAT(work_date, '%Y-%m-%d') AS d, status
     FROM attendance_records
     WHERE status_override IS NULL AND first_check_in IS NULL AND status IN ('PRESENT', 'HALF_DAY', 'WFH')`
  );
  let restored = 0;
  for (const day of days || []) {
    // Only the latest change counts: a later "Auto" means the status is no longer set by hand
    const [audit]: any = await connection.query(
      `SELECT note FROM attendance_audit_log
       WHERE employee_id = ? AND work_date = ? AND action <> 'CORRECTION_REJECTED'
       ORDER BY created_at DESC, id DESC LIMIT 1`,
      [day.employee_id, day.d]
    );
    if (!String(audit?.[0]?.note || '').startsWith(`[Status → ${day.status}]`)) continue;
    if (day.status === 'HALF_DAY') {
      // An approved half-day leave stores the same status; that day belongs to the leave
      const [leave]: any = await connection.query(
        `SELECT id FROM employee_leaves
         WHERE employee_id = ? AND ? BETWEEN start_date AND end_date AND status = 'APPROVED'
           AND (is_half_day = 1 OR leave_type = 'HALF_DAY') LIMIT 1`,
        [day.employee_id, day.d]
      );
      if (leave?.length) continue;
    }
    await connection.query('UPDATE attendance_records SET status_override = status WHERE id = ? AND status_override IS NULL', [day.id]);
    restored++;
  }
  if (restored > 0) console.log(`Restored ${restored} day status(es) set by hand by a director.`);
}

export async function testDbConnection(): Promise<boolean> {
  try {
    const connection = await pool.getConnection();
    await connection.ping();

    // Enforce session timezone to IST
    await connection.query("SET time_zone = '+05:30'").catch(() => {});

    // Auto-migrate schema: ensure employees.phone is nullable
    await connection.query('ALTER TABLE employees MODIFY COLUMN phone VARCHAR(20) NULL DEFAULT NULL').catch(() => {});

    // Auto-migrate schema: ensure companies has pin_hash for Quick PIN unlock
    await connection.query('ALTER TABLE companies ADD COLUMN pin_hash VARCHAR(255) NULL').catch(() => {});

    // Auto-migrate schema: ensure break columns exist in company_policy_tiers
    await connection.query("ALTER TABLE company_policy_tiers ADD COLUMN break_type VARCHAR(20) DEFAULT 'FLEXIBLE'").catch(() => {});
    await connection.query("ALTER TABLE company_policy_tiers ADD COLUMN lunch_break_start TIME NULL DEFAULT '13:30:00'").catch(() => {});
    await connection.query("ALTER TABLE company_policy_tiers ADD COLUMN lunch_break_end TIME NULL DEFAULT '14:15:00'").catch(() => {});
    await connection.query("ALTER TABLE company_policy_tiers ADD COLUMN tea_break_start TIME NULL DEFAULT '16:30:00'").catch(() => {});
    await connection.query("ALTER TABLE company_policy_tiers ADD COLUMN tea_break_end TIME NULL DEFAULT '16:45:00'").catch(() => {});
    // Windows for breaks 3..6 as JSON [{start, end}] (break 1 = lunch, break 2 = tea)
    await connection.query('ALTER TABLE company_policy_tiers ADD COLUMN extra_break_windows TEXT NULL').catch(() => {});

    // Auto-migrate schema: employees.shift_custom = 1 only when the employee has their own timings;
    // 0 means the shift follows the policy tier. When the column is first added, mark as custom only the
    // stored shifts that are not an old onboarding default and not the tier's own timing.
    const shiftCustomAdded = await connection
      .query('ALTER TABLE employees ADD COLUMN shift_custom TINYINT(1) NOT NULL DEFAULT 0')
      .then(() => true)
      .catch(() => false);
    if (shiftCustomAdded) {
      await connection
        .query(
          `UPDATE employees e
           LEFT JOIN company_policy_tiers t
             ON t.company_id = e.company_id AND t.tier_code = COALESCE(e.policy_tier_code, 'FULL_TIME')
           SET e.shift_custom = 1
           WHERE e.shift_start IS NOT NULL AND e.shift_end IS NOT NULL
             AND (e.shift_start, e.shift_end) NOT IN (
               ('09:30:00', '18:30:00'), ('10:00:00', '16:00:00'), ('10:30:00', '19:00:00'), ('11:00:00', '19:30:00')
             )
             AND NOT (t.id IS NOT NULL AND e.shift_start = t.shift_start_time AND e.shift_end = t.shift_end_time)`
        )
        .catch((err: any) => console.error('shift_custom backfill failed:', err?.message));
    }

    // Auto-migrate schema: ensure break columns exist in company_settings
    await connection.query("ALTER TABLE company_settings ADD COLUMN break_type VARCHAR(20) DEFAULT 'FLEXIBLE'").catch(() => {});
    await connection.query("ALTER TABLE company_settings ADD COLUMN lunch_break_start TIME NULL DEFAULT '13:30:00'").catch(() => {});
    await connection.query("ALTER TABLE company_settings ADD COLUMN lunch_break_end TIME NULL DEFAULT '14:15:00'").catch(() => {});
    await connection.query("ALTER TABLE company_settings ADD COLUMN tea_break_start TIME NULL DEFAULT '16:30:00'").catch(() => {});
    await connection.query("ALTER TABLE company_settings ADD COLUMN tea_break_end TIME NULL DEFAULT '16:45:00'").catch(() => {});

    // Auto-migrate schema: ensure total_break_minutes, in_office_minutes, out_of_office_minutes, current_work_mode, last_mode_switch_time exist in attendance_records
    await connection.query("ALTER TABLE attendance_records ADD COLUMN total_break_minutes INT DEFAULT 0").catch(() => {});
    await connection.query("ALTER TABLE attendance_records ADD COLUMN in_office_minutes INT DEFAULT 0").catch(() => {});
    await connection.query("ALTER TABLE attendance_records ADD COLUMN out_of_office_minutes INT DEFAULT 0").catch(() => {});
    await connection.query("ALTER TABLE attendance_records ADD COLUMN current_work_mode VARCHAR(20) DEFAULT 'OFFICE'").catch(() => {});
    await connection.query("ALTER TABLE attendance_records ADD COLUMN last_mode_switch_time TIME NULL").catch(() => {});

    // Auto-migrate schema: ensure director approval columns exist in attendance_records
    await connection.query("ALTER TABLE attendance_records ADD COLUMN approval_status VARCHAR(20) DEFAULT 'APPROVED'").catch(() => {});
    await connection.query("ALTER TABLE attendance_records ADD COLUMN approval_type VARCHAR(20) DEFAULT 'NONE'").catch(() => {});
    await connection.query("ALTER TABLE attendance_records ADD COLUMN approval_token VARCHAR(100) NULL").catch(() => {});
    await connection.query("ALTER TABLE attendance_records ADD COLUMN approval_notes TEXT NULL").catch(() => {});
    await connection.query("ALTER TABLE attendance_records ADD COLUMN approved_by VARCHAR(100) NULL").catch(() => {});
    await connection.query("ALTER TABLE attendance_records ADD COLUMN approved_at TIMESTAMP NULL").catch(() => {});

    // Auto-migrate schema: ensure approval columns exist in employee_leaves
    await connection.query("ALTER TABLE employee_leaves ADD COLUMN approval_token VARCHAR(100) NULL").catch(() => {});
    await connection.query("ALTER TABLE employee_leaves ADD COLUMN approved_at TIMESTAMP NULL").catch(() => {});

    // Auto-migrate schema: ensure attendance_punches accepts shoot/custom punches and has work_mode & exception_reason
    await connection.query("ALTER TABLE attendance_punches MODIFY COLUMN punch_type VARCHAR(30) NOT NULL").catch(() => {});
    await connection.query("ALTER TABLE attendance_punches ADD COLUMN work_mode VARCHAR(20) DEFAULT 'OFFICE'").catch(() => {});
    await connection.query("ALTER TABLE attendance_punches ADD COLUMN exception_reason VARCHAR(255) NULL").catch(() => {});

    // Schema: a day status set by hand by a director; it wins over every calculated status (NULL = calculated)
    await connection.query('ALTER TABLE attendance_records ADD COLUMN status_override VARCHAR(20) NULL').catch(() => {});

    // Schema: WFH is a first-class daily status (previously silently rejected by the ENUM)
    await connection.query(
      "ALTER TABLE attendance_records MODIFY COLUMN status ENUM('PRESENT', 'LATE', 'HALF_DAY', 'ON_LEAVE', 'ABSENT', 'WFH') DEFAULT 'PRESENT'"
    ).catch(() => {});

    // Schema: punches without GPS store NULL location instead of fake office coordinates
    await connection.query('ALTER TABLE attendance_punches MODIFY COLUMN latitude DECIMAL(10, 8) NULL').catch(() => {});
    await connection.query('ALTER TABLE attendance_punches MODIFY COLUMN longitude DECIMAL(11, 8) NULL').catch(() => {});
    await connection.query('ALTER TABLE attendance_punches MODIFY COLUMN distance_from_office_meters DECIMAL(10, 2) NULL').catch(() => {});

    // Schema: record of every outgoing email (reset links, approvals, onboarding) for troubleshooting
    await connection.query(`
      CREATE TABLE IF NOT EXISTS email_log (
        id VARCHAR(40) PRIMARY KEY,
        kind VARCHAR(30) NOT NULL,
        recipient VARCHAR(190) NOT NULL,
        subject VARCHAR(200) NULL,
        status VARCHAR(20) NOT NULL,
        detail VARCHAR(500) NULL,
        message_id VARCHAR(190) NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_email_log_recipient (recipient, created_at)
      ) ENGINE=InnoDB
    `).catch((e: any) => console.warn('email_log migration:', e?.message));

    // Schema: company holiday calendar + weekly offs (managed by directors)
    await connection.query(`
      CREATE TABLE IF NOT EXISTS company_holidays (
        id VARCHAR(40) PRIMARY KEY,
        company_id VARCHAR(36) NOT NULL,
        holiday_date DATE NOT NULL,
        name VARCHAR(120) NOT NULL,
        created_by VARCHAR(150) NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE KEY uk_company_holiday (company_id, holiday_date)
      ) ENGINE=InnoDB
    `).catch((e: any) => console.warn('company_holidays migration:', e?.message));
    await connection.query("ALTER TABLE company_settings ADD COLUMN weekly_off_days VARCHAR(20) DEFAULT '0'").catch(() => {});
    await connection.query('ALTER TABLE company_settings ADD COLUMN second_fourth_saturday_off TINYINT(1) DEFAULT 0').catch(() => {});

    // Schema: attendance correction requests (missed punch-in/out, break resume, shoot switches)
    await connection.query(`
      CREATE TABLE IF NOT EXISTS attendance_corrections (
        id VARCHAR(40) PRIMARY KEY,
        company_id VARCHAR(36) NULL,
        employee_id VARCHAR(36) NOT NULL,
        work_date DATE NOT NULL,
        punches_json TEXT NOT NULL,
        reason VARCHAR(500) NOT NULL,
        status VARCHAR(20) NOT NULL DEFAULT 'PENDING',
        approval_token VARCHAR(100) NULL,
        decided_by VARCHAR(150) NULL,
        decided_at TIMESTAMP NULL,
        decision_note VARCHAR(500) NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_corr_emp_date (employee_id, work_date),
        INDEX idx_corr_company_status (company_id, status),
        INDEX idx_corr_token (approval_token),
        FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE
      ) ENGINE=InnoDB
    `).catch((e: any) => console.warn('attendance_corrections migration:', e?.message));

    // Schema: audit trail of every manual change to an employee's attendance timeline
    await connection.query(`
      CREATE TABLE IF NOT EXISTS attendance_audit_log (
        id VARCHAR(40) PRIMARY KEY,
        company_id VARCHAR(36) NULL,
        employee_id VARCHAR(36) NOT NULL,
        work_date DATE NOT NULL,
        action VARCHAR(30) NOT NULL,
        actor_id VARCHAR(36) NULL,
        actor_name VARCHAR(150) NULL,
        note VARCHAR(500) NULL,
        before_json TEXT NULL,
        after_json TEXT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_audit_emp_date (employee_id, work_date),
        INDEX idx_audit_company (company_id)
      ) ENGINE=InnoDB
    `).catch((e: any) => console.warn('attendance_audit_log migration:', e?.message));
    await restoreHandSetStatuses(connection).catch((e: any) => console.warn('Restoring hand-set day statuses failed:', e?.message));

    // Schema: where a punch came from (device punch, approved correction, director edit)
    await connection.query("ALTER TABLE attendance_punches ADD COLUMN source VARCHAR(20) DEFAULT 'DEVICE'").catch(() => {});
    await connection.query('ALTER TABLE attendance_punches ADD COLUMN edited_by VARCHAR(150) NULL').catch(() => {});

    // Schema: salary configuration (directors only)
    await connection.query(`
      CREATE TABLE IF NOT EXISTS employee_salaries (
        employee_id VARCHAR(36) PRIMARY KEY,
        monthly_gross DECIMAL(12, 2) NOT NULL DEFAULT 0,
        fixed_allowance DECIMAL(12, 2) NOT NULL DEFAULT 0,
        fixed_deduction DECIMAL(12, 2) NOT NULL DEFAULT 0,
        notes VARCHAR(255) NULL,
        joining_date DATE NULL,
        updated_by VARCHAR(150) NULL,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE
      ) ENGINE=InnoDB
    `).catch((e: any) => console.warn('employee_salaries migration:', e?.message));
    await connection.query('ALTER TABLE employee_salaries ADD COLUMN joining_date DATE NULL').catch(() => {});
    await connection.query("ALTER TABLE company_settings ADD COLUMN payroll_day_basis VARCHAR(10) DEFAULT 'CALENDAR'").catch(() => {});
    await connection.query('ALTER TABLE company_settings ADD COLUMN overtime_enabled TINYINT(1) DEFAULT 0').catch(() => {});
    await connection.query('ALTER TABLE company_settings ADD COLUMN overtime_multiplier DECIMAL(4, 2) DEFAULT 1.00').catch(() => {});
    await connection.query('ALTER TABLE company_settings ADD COLUMN late_marks_per_half_day INT DEFAULT 0').catch(() => {});

    // Schema: paid half days allowed each month, per policy tier (0 = every unapproved half day is deducted)
    await connection.query('ALTER TABLE company_policy_tiers ADD COLUMN half_days_allowed_monthly INT NOT NULL DEFAULT 0').catch(() => {});

    // Schema: approver names are longer than 36 characters
    await connection.query('ALTER TABLE employee_leaves MODIFY COLUMN approved_by VARCHAR(150) NULL').catch(() => {});

    // Schema: per-company integration keys for the THRM ATS sync (replaces storing a director's 30-day sign-in token)
    const { ensureIntegrationKeysTable } = await import('../utils/integrationKeys');
    await ensureIntegrationKeysTable(connection).catch((e: any) => console.warn('company_integration_keys migration:', e?.message));

    // Schema: password reset / onboarding tokens
    await connection.query(`
      CREATE TABLE IF NOT EXISTS password_reset_tokens (
        id VARCHAR(36) PRIMARY KEY,
        employee_id VARCHAR(36) NOT NULL,
        token_hash VARCHAR(64) NOT NULL UNIQUE,
        expires_at DATETIME NOT NULL,
        used TINYINT(1) NOT NULL DEFAULT 0,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_token (token_hash),
        INDEX idx_employee (employee_id)
      ) ENGINE=InnoDB
    `).catch(() => {});

    // Schema: Employee Onboarding & Documentation Gate
    // Default is COMPLETED so existing employees stay unlocked; newly onboarded non-directors start as PENDING_DOCS
    await connection.query("ALTER TABLE employees ADD COLUMN onboarding_status VARCHAR(30) DEFAULT 'COMPLETED'").catch(() => {});
    await connection.query('ALTER TABLE employees ADD COLUMN onboarding_submitted_at TIMESTAMP NULL').catch(() => {});
    // Tokens issued before this moment are rejected (set on password reset / "sign out everywhere")
    await connection.query('ALTER TABLE employees ADD COLUMN sessions_valid_after TIMESTAMP NULL').catch(() => {});
    await connection.query('ALTER TABLE employees ADD COLUMN onboarding_verified_at TIMESTAMP NULL').catch(() => {});
    await connection.query('ALTER TABLE employees ADD COLUMN onboarding_verified_by VARCHAR(150) NULL').catch(() => {});
    await connection.query('ALTER TABLE employees ADD COLUMN onboarding_notes TEXT NULL').catch(() => {});
    await connection.query('ALTER TABLE company_settings ADD COLUMN require_doc_approval_before_punch TINYINT(1) DEFAULT 0').catch(() => {});
    // Off for companies that never work on shoots / in the field: hides the Shoot / Field punch options
    await connection.query('ALTER TABLE company_settings ADD COLUMN allow_shoot_mode TINYINT(1) NOT NULL DEFAULT 1').catch(() => {});
    // On: office staff can pick Work From Home, and remote staff can pick the office, when punching in
    await connection.query('ALTER TABLE company_settings ADD COLUMN allow_work_mode_choice TINYINT(1) NOT NULL DEFAULT 0').catch(() => {});

    await connection.query(`
      CREATE TABLE IF NOT EXISTS employee_onboarding_profiles (
        employee_id VARCHAR(36) PRIMARY KEY,
        company_id VARCHAR(36) NULL,
        full_name VARCHAR(150) NULL,
        date_of_birth DATE NULL,
        gender VARCHAR(20) NULL,
        blood_group VARCHAR(15) NULL,
        current_address TEXT NULL,
        permanent_address TEXT NULL,
        aadhaar_number VARCHAR(20) NULL,
        pan_number VARCHAR(20) NULL,
        bank_account_holder VARCHAR(150) NULL,
        bank_name VARCHAR(120) NULL,
        bank_account_number VARCHAR(40) NULL,
        bank_ifsc VARCHAR(20) NULL,
        upi_id VARCHAR(100) NULL,
        emergency_contact_name VARCHAR(150) NULL,
        emergency_contact_relation VARCHAR(60) NULL,
        emergency_contact_phone VARCHAR(30) NULL,
        highest_qualification VARCHAR(150) NULL,
        is_fresher TINYINT(1) DEFAULT 0,
        previous_employer VARCHAR(150) NULL,
        nda_accepted TINYINT(1) DEFAULT 0,
        policy_accepted TINYINT(1) DEFAULT 0,
        nda_signed_at TIMESTAMP NULL,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE
      ) ENGINE=InnoDB
    `).catch((e: any) => console.warn('employee_onboarding_profiles migration:', e?.message));

    await connection.query(`
      CREATE TABLE IF NOT EXISTS employee_documents (
        id VARCHAR(40) PRIMARY KEY,
        employee_id VARCHAR(36) NOT NULL,
        company_id VARCHAR(36) NULL,
        doc_type VARCHAR(40) NOT NULL,
        doc_label VARCHAR(120) NOT NULL,
        file_name VARCHAR(255) NOT NULL,
        mime_type VARCHAR(100) NOT NULL,
        file_size INT NOT NULL,
        file_data LONGBLOB NOT NULL,
        status VARCHAR(20) NOT NULL DEFAULT 'PENDING',
        review_note VARCHAR(500) NULL,
        reviewed_by VARCHAR(150) NULL,
        reviewed_at TIMESTAMP NULL,
        uploaded_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        UNIQUE KEY uk_emp_doc_type (employee_id, doc_type),
        INDEX idx_doc_company (company_id, status),
        FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE
      ) ENGINE=InnoDB
    `).catch((e: any) => console.warn('employee_documents migration:', e?.message));

    await connection.query(`
      CREATE TABLE IF NOT EXISTS company_logos (
        company_id VARCHAR(36) PRIMARY KEY,
        mime_type VARCHAR(50) NOT NULL,
        file_data MEDIUMBLOB NOT NULL,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      ) ENGINE=InnoDB
    `).catch((e: any) => console.warn('company_logos migration:', e?.message));

    // Data: every employee must belong to a company for access control. When the installation has
    // exactly one company, attach employees with no company (legacy self-registrations) to it.
    await connection.query(`
      UPDATE employees e
      JOIN (SELECT MIN(id) AS only_id, COUNT(*) AS n FROM companies) c ON c.n = 1
      SET e.company_id = c.only_id
      WHERE e.company_id IS NULL OR e.company_id = '' OR e.company_id = 'default'
    `).catch(() => {});

    // Data: leave rows recorded with company 'default' inherit the employee's real company
    await connection.query(`
      UPDATE employee_leaves l JOIN employees e ON e.id = l.employee_id
      SET l.company_id = e.company_id
      WHERE e.company_id IS NOT NULL AND (l.company_id IS NULL OR l.company_id = 'default' OR l.company_id <> e.company_id)
    `).catch(() => {});

    // NOTE: Startup must never fabricate or rewrite attendance punches/records. Earlier hardcoded
    // "auto-repair"/backfill queries here inserted fake 10:30 AM punches and shifted real ones on every
    // restart. Fix bad data with a one-off reviewed SQL script instead.

    // NOTE: startup no longer rewrites attendance statuses or company policies. Those queries ran on every
    // restart for every company (a hard-coded 1 PM half-day cutoff, resetting 90-minute break policies to 60)
    // and silently overrode what each company configured. Status is computed when punches are recorded.

    // One-time migration: admin rights now come only from the DIRECTOR policy tier (not job titles).
    // Employees who were admins because of their title keep their access by moving to the Director tier.
    await connection.query(`CREATE TABLE IF NOT EXISTS schema_migrations (id VARCHAR(100) PRIMARY KEY, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`).catch(() => {});
    const [doneRows]: any = await connection
      .query("SELECT id FROM schema_migrations WHERE id = 'title-admins-to-director-tier' LIMIT 1")
      .catch(() => [[]]);
    if (!doneRows || doneRows.length === 0) {
      const [promoted]: any = await connection
        .query(`
          UPDATE employees
          SET policy_tier_code = 'DIRECTOR', role = 'ADMIN'
          WHERE IFNULL(status, 'ACTIVE') = 'ACTIVE'
            AND (policy_tier_code IS NULL OR policy_tier_code <> 'DIRECTOR')
            AND (role = 'ADMIN'
                 OR LOWER(IFNULL(designation, '')) LIKE '%director%'
                 OR LOWER(IFNULL(designation, '')) LIKE '%founder%'
                 OR LOWER(IFNULL(designation, '')) LIKE '%partner%')
        `)
        .catch(() => [{ affectedRows: 0 }]);
      await connection.query("INSERT IGNORE INTO schema_migrations (id) VALUES ('title-admins-to-director-tier')").catch(() => {});
      console.log(`[Migration] Moved ${promoted?.affectedRows || 0} title-based director(s) to the Director tier.`);
    }

    // Role always follows the policy tier
    await connection.query(`
      UPDATE employees
      SET role = IF(policy_tier_code = 'DIRECTOR', 'ADMIN', 'EMPLOYEE')
      WHERE role <> IF(policy_tier_code = 'DIRECTOR', 'ADMIN', 'EMPLOYEE') OR role IS NULL
    `).catch(() => {});

    // Every company owner also needs an employees row (id = company id) to punch and appear on dashboards.
    // Plain INSERTs only: an upsert keyed on the shared 'ADMIN' employee_code would overwrite another owner.
    const [ownerlessCompanies]: any = await connection
      .query('SELECT c.* FROM companies c LEFT JOIN employees e ON e.id = c.id WHERE e.id IS NULL')
      .catch(() => [[]]);
    if (ownerlessCompanies && ownerlessCompanies.length > 0) {
      const { ensureOwnerEmployeeRow } = await import('../utils/owner');
      for (const comp of ownerlessCompanies) {
        await ensureOwnerEmployeeRow(comp).catch((e: any) => console.warn('Could not create owner employee row:', e?.message));
      }
    }

    connection.release();
    isDbConnected = true;
    console.log('✅ [MySQL] Connected successfully to database:', process.env.DB_NAME || 'thrm_hrms');
    return true;
  } catch (error: any) {
    isDbConnected = false;
    console.warn('⚠️ [MySQL] Connection warning:', error.message);
    console.warn('💡 Tip: Make sure MySQL is running in XAMPP on port 3306.');
    return false;
  }
}

export function getDbStatus(): boolean {
  return isDbConnected;
}

