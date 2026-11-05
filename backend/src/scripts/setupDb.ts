import mysql from 'mysql2/promise';
import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';

dotenv.config();

async function setupDatabase() {
  console.log('🔄 [Setup] Connecting to MySQL server...');
  
  const connection = await mysql.createConnection({
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT) || 3306,
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    multipleStatements: true,
  });

  try {
    const schemaPath = path.join(__dirname, '../../schema.sql');
    console.log('📂 [Setup] Reading schema from:', schemaPath);
    const sql = fs.readFileSync(schemaPath, 'utf8');

    console.log('⚡ [Setup] Executing schema.sql on MySQL...');
    await connection.query(sql);

    console.log('✅ [Setup] Database "thrm_hrms" and all tables created successfully!');
    console.log('🏢 [Setup] Office Geofence (150m) & Default Employees seeded.');
  } catch (err: any) {
    console.error('❌ [Setup] Database initialization failed:', err.message);
  } finally {
    await connection.end();
  }
}

setupDatabase();

