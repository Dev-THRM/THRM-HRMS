import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import { testDbConnection } from './config/db';
import { authRouter } from './routes/authRoutes';
import { punchRouter } from './routes/punchRoutes';
import { companyRouter } from './routes/companyRoutes';

dotenv.config();

const app = express();
const PORT = process.env.PORT || 5000;

// Universal CORS & Preflight handling
// Guarantees CORS headers are attached to EVERY response (including errors and 500s)
app.use((req: Request, res: Response, next: NextFunction) => {
  const origin = req.headers.origin;
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
  } else {
    res.setHeader('Access-Control-Allow-Origin', '*');
  }
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, PUT, PATCH, POST, DELETE, OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Origin, X-Requested-With, Content-Type, Accept, Authorization, Range, Client-Security-Token'
  );
  res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Range');

  if (req.method === 'OPTIONS') {
    res.sendStatus(204);
    return;
  }
  next();
});

app.use(cors({ origin: true, credentials: true }));
app.use(express.json());

// API Routes
app.use('/api/auth', authRouter);
app.use('/api/attendance', punchRouter);
app.use('/api/company', companyRouter);

// Healthcheck Route
app.get('/api/health', (_req: Request, res: Response) => {
  res.json({
    status: 'online',
    timestamp: new Date().toISOString(),
    service: 'THRM HRMS Employee Portal API',
  });
});

// Root API Route
app.get('/', (_req: Request, res: Response) => {
  res.json({
    status: 'online',
    service: 'THRM HRMS Employee Portal API',
    endpoints: ['/api/health', '/api/auth', '/api/attendance', '/api/company'],
  });
});

// Global Error Handler - keeps CORS headers and returns clean JSON
app.use((err: any, req: Request, res: Response, _next: NextFunction) => {
  console.error('Unhandled server error:', err);
  const origin = req.headers.origin;
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
  }
  res.status(err.status || 500).json({
    success: false,
    message: err.message || 'Internal Server Error',
  });
});

// Start Server
app.listen(PORT, async () => {
  console.log(`🚀 [Server] Running on http://localhost:${PORT}`);
  console.log(`🛡️ [Security] Configurable Device Policy & GPS Geofence: ACTIVE`);
  await testDbConnection();
});

