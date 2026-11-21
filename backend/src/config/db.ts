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

    // NOTE: Startup must never fabricate or rewrite attendance punches/records. Earlier hardcoded
    // "auto-repair"/backfill queries here inserted fake 10:30 AM punches and shifted real ones on every
    // restart. Fix bad data with a one-off reviewed SQL script instead.

    // Auto-correct status if incorrectly marked LATE for employees whose punch was on time
    await connection.query(`
      UPDATE attendance_records ar
      JOIN employees e ON ar.employee_id = e.id
      LEFT JOIN company_policy_tiers t ON e.policy_tier_code = t.tier_code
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

    // Ensure Company Admin / Director (Sneha Dewani) exists in employees table
    await connection.query(`
      INSERT INTO employees (
        id, company_id, employee_code, name, email, phone,
        password_hash, department, designation, policy_tier_code,
        role, status, shift_name, shift_start, shift_end,
        registered_device_id, registered_device_name, device_registered_at
      )
      SELECT c.id, c.id, 'ADMIN', c.admin_name, c.admin_email, IFNULL(c.phone, '+919999999999'),
             IFNULL(c.password_hash, '$2a$10$defaultAdminPasswordHash'), 'Direction & Management', 'Company Director & Owner', 'DIRECTOR',
             'ADMIN', 'ACTIVE', 'Leadership Flexible Shift', '10:30:00', '19:00:00',
             c.registered_device_id, 'Primary Device', NOW()
      FROM companies c
      ON DUPLICATE KEY UPDATE 
        name = VALUES(name),
        role = 'ADMIN',
        policy_tier_code = 'DIRECTOR'
    `).catch(() => {});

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

