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

    // Schema: approver names are longer than 36 characters
    await connection.query('ALTER TABLE employee_leaves MODIFY COLUMN approved_by VARCHAR(150) NULL').catch(() => {});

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
    await connection.query('ALTER TABLE employees ADD COLUMN onboarding_verified_at TIMESTAMP NULL').catch(() => {});
    await connection.query('ALTER TABLE employees ADD COLUMN onboarding_verified_by VARCHAR(150) NULL').catch(() => {});
    await connection.query('ALTER TABLE employees ADD COLUMN onboarding_notes TEXT NULL').catch(() => {});
    await connection.query('ALTER TABLE company_settings ADD COLUMN require_doc_approval_before_punch TINYINT(1) DEFAULT 0').catch(() => {});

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

    // Auto-correct status if incorrectly marked LATE for employees whose punch was on time
    await connection.query(`
      UPDATE attendance_records ar
      JOIN employees e ON ar.employee_id = e.id
      LEFT JOIN company_policy_tiers t ON e.policy_tier_code = t.tier_code AND t.company_id = e.company_id
      SET ar.status = 'PRESENT'
      WHERE ar.status = 'LATE'
        AND ar.first_check_in IS NOT NULL
        AND TIME_TO_SEC(ar.first_check_in) <= (TIME_TO_SEC(IFNULL(e.shift_start, IFNULL(t.shift_start_time, '10:30:00'))) + (IFNULL(t.grace_period_minutes, 15) * 60))
    `).catch(() => {});

    // Auto-correct status if marked LATE for employees who took Half Day (punch in >= 13:00 / 1:00 PM)
    await connection.query(`
      UPDATE attendance_records ar
      SET ar.status = 'HALF_DAY'
      WHERE ar.status = 'LATE'
        AND ar.first_check_in IS NOT NULL
        AND TIME_TO_SEC(ar.first_check_in) >= 46800
    `).catch(() => {});

    // Ensure DIRECTOR policy tier has flexible shift type and is exempt from late arrival
    await connection.query(`
      UPDATE company_policy_tiers
      SET shift_type = 'FLEXIBLE', grace_period_minutes = 9999
      WHERE tier_code = 'DIRECTOR'
    `).catch(() => {});

    // Auto-correct status: Directors, Founders, and Admins are completely exempt from late arrival
    await connection.query(`
      UPDATE attendance_records ar
      JOIN employees e ON ar.employee_id = e.id
      SET ar.status = 'PRESENT'
      WHERE ar.status = 'LATE'
        AND (
          e.policy_tier_code = 'DIRECTOR'
          OR e.role = 'DIRECTOR'
          OR e.role = 'ADMIN'
          OR LOWER(e.designation) LIKE '%director%'
          OR LOWER(e.designation) LIKE '%founder%'
          OR LOWER(e.designation) LIKE '%partner%'
        )
    `).catch(() => {});

    // Auto-repair stale policy tiers break allowances (reset deprecated 4 breaks / 90m to 2 breaks / 60m)
    await connection.query(`
      UPDATE company_policy_tiers
      SET max_breaks_per_day = 2, max_break_minutes_total = 60
      WHERE max_breaks_per_day = 4 OR max_break_minutes_total = 90
    `).catch(() => {});

    // Ensure all non-directors have role = 'EMPLOYEE'
    await connection.query(`
      UPDATE employees
      SET role = 'EMPLOYEE'
      WHERE role = 'ADMIN'
        AND (policy_tier_code IS NULL OR policy_tier_code != 'DIRECTOR')
        AND LOWER(email) != 'snehadewani07@gmail.com'
        AND LOWER(IFNULL(designation, '')) NOT LIKE '%director%'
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

