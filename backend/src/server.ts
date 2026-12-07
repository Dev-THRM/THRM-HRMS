import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import { testDbConnection } from './config/db';
import { authRouter } from './routes/authRoutes';
import { punchRouter } from './routes/punchRoutes';
import { companyRouter } from './routes/companyRoutes';
import { reportRouter } from './routes/reportRoutes';
import { correctionRouter } from './routes/correctionRoutes';
import { holidayRouter } from './routes/holidayRoutes';
import { supportRouter } from './routes/supportRoutes';
import { onboardingRouter } from './routes/onboardingRoutes';
import { requireAuth } from './middleware/auth';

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
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: false }));

// ─── Authentication gate ───
// Every /api route requires a valid sign-in token except this explicit allowlist.
const PUBLIC_ROUTES: Array<[string, RegExp]> = [
  ['GET', /^\/api\/health\/?$/],
  ['POST', /^\/api\/auth\/login\/?$/],
  ['POST', /^\/api\/auth\/pin-login\/?$/],
  ['GET', /^\/api\/auth\/remembered-device\/?$/],
  ['POST', /^\/api\/auth\/forgot-password\/?$/],
  ['POST', /^\/api\/auth\/reset-password\/?$/],
  ['POST', /^\/api\/company\/register\/?$/],
  ['POST', /^\/api\/company\/login\/?$/],
  ['GET', /^\/api\/company\/lookup\/[^/]+\/?$/],
  // Director approve/reject links from emails are protected by their random approval token.
  ['GET', /^\/api\/attendance\/approval\/[^/]+\/?$/],
  ['POST', /^\/api\/attendance\/approval\/[^/]+\/?$/],
];

app.use('/api', (req: Request, res: Response, next: NextFunction) => {
  const path = req.originalUrl.split('?')[0];
  const isPublic = PUBLIC_ROUTES.some(([method, pattern]) => method === req.method && pattern.test(path));
  if (isPublic) {
    next();
    return;
  }
  void requireAuth(req, res, next);
});

// API Routes
app.use('/api/auth', authRouter);
app.use('/api/attendance', correctionRouter);
app.use('/api/attendance', punchRouter);
app.use('/api/company/reports', reportRouter);
app.use('/api/company/holidays', holidayRouter);
app.use('/api/company', supportRouter);
app.use('/api/company', companyRouter);
app.use('/api/onboarding', onboardingRouter);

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
  const status = err.status || 500;
  res.status(status).json({
    success: false,
    // Never leak internal error details (SQL messages etc.) to clients on 500s
    message: status < 500 ? err.message || 'Request error' : 'Internal Server Error',
  });
});

// Start Server
app.listen(PORT, async () => {
  console.log(`🚀 [Server] Running on http://localhost:${PORT}`);
  console.log(`🛡️ [Security] Configurable Device Policy & GPS Geofence: ACTIVE`);
  await testDbConnection();
});

