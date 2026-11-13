import mysql from 'mysql2/promise';
import dotenv from 'dotenv';

dotenv.config();

export const pool = mysql.createPool({
  host: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT) || 3306,
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'thrm_hrms',
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
});

let isDbConnected = false;

export async function testDbConnection(): Promise<boolean> {
  try {
    const connection = await pool.getConnection();
    await connection.ping();

    // Auto-migrate schema: ensure employees.phone is nullable
    await connection.query('ALTER TABLE employees MODIFY COLUMN phone VARCHAR(20) NULL DEFAULT NULL').catch(() => {});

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

