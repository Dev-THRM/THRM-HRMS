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

    // Auto-repair any attendance records whose first_check_in or last_check_out was recorded with UTC offset
    await connection.query(`
      UPDATE attendance_records ar
      JOIN (
        SELECT employee_id,
               DATE(IFNULL(CONVERT_TZ(punch_timestamp, '+00:00', '+05:30'), DATE_ADD(punch_timestamp, INTERVAL 330 MINUTE))) as p_date,
               MIN(TIME(IFNULL(CONVERT_TZ(punch_timestamp, '+00:00', '+05:30'), DATE_ADD(punch_timestamp, INTERVAL 330 MINUTE)))) as ist_first_in,
               MAX(TIME(IFNULL(CONVERT_TZ(punch_timestamp, '+00:00', '+05:30'), DATE_ADD(punch_timestamp, INTERVAL 330 MINUTE)))) as ist_last_out
        FROM attendance_punches
        GROUP BY employee_id, p_date
      ) p ON ar.employee_id = p.employee_id AND ar.work_date = p.p_date
      SET ar.first_check_in = p.ist_first_in,
          ar.last_check_out = IF(ar.last_check_out IS NOT NULL, p.ist_last_out, ar.last_check_out)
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

