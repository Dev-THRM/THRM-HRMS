import express, { Request, Response, NextFunction } from 'express';
import dotenv from 'dotenv';
import { testDbConnection } from './config/db';
import { authRouter } from './routes/authRoutes';
import { punchRouter } from './routes/punchRoutes';
import { companyRouter } from './routes/companyRoutes';
import { companyLogoRouter } from './routes/companyLogoRoutes';
import { reportRouter } from './routes/reportRoutes';
import { correctionRouter } from './routes/correctionRoutes';
import { holidayRouter } from './routes/holidayRoutes';
import { supportRouter } from './routes/supportRoutes';
import { emailChangeRouter } from './routes/emailChangeRoutes';
import { onboardingRouter } from './routes/onboardingRoutes';
import { integrationRouter } from './routes/integrationRoutes';
import { requireAuth } from './middleware/auth';

dotenv.config();

const app = express();
const PORT = process.env.PORT || 5000;

// Universal CORS & Preflight handling
// Guarantees CORS headers are attached to EVERY response (including errors and 500s)
// Only our own web apps may call the API from a browser. Extra sites (a client's own domain):
// CORS_ORIGINS=https://hr.client.com,https://other.example (comma separated) in the server env.
const EXTRA_ORIGINS = new Set(
  [process.env.FRONTEND_URL, ...(process.env.CORS_ORIGINS || '').split(',')]
    .map((o) => String(o || '').trim().replace(/\/+$/, '').toLowerCase())
    .filter(Boolean)
);
function isAllowedOrigin(origin: string): boolean {
  try {
    const u = new URL(origin);
    const host = u.hostname.toLowerCase();
    if (EXTRA_ORIGINS.has(origin.replace(/\/+$/, '').toLowerCase())) return true;
    if (u.protocol === 'https:' && (host === 'thrmuniverse.in' || host.endsWith('.thrmuniverse.in'))) return true;
    if (process.env.NODE_ENV !== 'production' && (host === 'localhost' || host === '127.0.0.1')) return true;
    return false;
  } catch {
    return false;
  }
}

app.disable('x-powered-by');
app.use((req: Request, res: Response, next: NextFunction) => {
  // Basic hardening headers (uploaded documents are served inline, so nosniff matters)
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  if (req.secure || req.headers['x-forwarded-proto'] === 'https') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }

  const origin = req.headers.origin;
  if (origin && isAllowedOrigin(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
  }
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
  ['POST', /^\/api\/company\/register\/(send-code|verify-code)\/?$/],
  ['POST', /^\/api\/company\/login\/?$/],
  ['GET', /^\/api\/company\/lookup\/[^/]+\/?$/],
  // Company logos are public images so portal headers can show them with a plain <img>
  ['GET', /^\/api\/company\/logo\/[^/]+\/?$/],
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
app.use('/api/company/integration-keys', integrationRouter);
app.use('/api/company', companyLogoRouter);
app.use('/api/company', supportRouter);
app.use('/api/company', emailChangeRouter);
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

// Start Server: connect and run the schema auto-migrations first, so no request is served
// before new columns exist (the server still starts if the database is unreachable)
testDbConnection()
  .catch(() => false)
  .then(() => {
    app.listen(PORT, () => {
      console.log(`🚀 [Server] Running on http://localhost:${PORT}`);
      console.log(`🛡️ [Security] Configurable Device Policy & GPS Geofence: ACTIVE`);
    });
  });

