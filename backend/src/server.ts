import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import { testDbConnection } from './config/db';
import { authRouter } from './routes/authRoutes';
import { punchRouter } from './routes/punchRoutes';
import { companyRouter } from './routes/companyRoutes';

dotenv.config();

const app = express();
const PORT = process.env.PORT || 5000;

// Middleware
app.use(cors({ origin: true, credentials: true }));
app.use(express.json());

// API Routes
app.use('/api/auth', authRouter);
app.use('/api/attendance', punchRouter);
app.use('/api/company', companyRouter);

// Healthcheck Route
app.get('/api/health', (_req, res) => {
  res.json({
    status: 'online',
    timestamp: new Date().toISOString(),
    service: 'THRM HRMS Employee Portal API',
  });
});

// Start Server
app.listen(PORT, async () => {
  console.log(`🚀 [Server] Running on http://localhost:${PORT}`);
  console.log(`🛡️ [Security] 1-Device Rule: ACTIVE | GPS Geofence: 150m Mandatory`);
  await testDbConnection();
});

