import { Request, Response, NextFunction } from 'express';
import { pool, getDbStatus } from '../config/db';
import { verifyAuthToken } from '../config/jwt';
import { findActiveIntegrationKey, integrationRouteAllowed, isIntegrationKey } from '../utils/integrationKeys';

export interface AuthUser {
  /** Canonical employee id used for attendance (company owners use their company id). */
  id: string;
  /** Every id this account is known by (e.g. 'comp-1' and the legacy alias 'admin-comp-1'). */
  ids: string[];
  companyId: string | null;
  role: 'ADMIN' | 'EMPLOYEE';
  name: string;
  email: string;
  deviceId: string | null;
  /** Set when the request was made with a company integration key (e.g. the THRM ATS), not a person's sign-in. */
  integrationKeyId?: string;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      authUser?: AuthUser;
    }
  }
}

/**
 * Admin rights come ONLY from the DIRECTOR policy tier (plus company ownership, handled in loadAuthUser).
 * Job titles are never used: "Assistant Director", "Art Director" or "Creative Partner" are ordinary
 * employees unless a director explicitly puts them on the Director tier.
 */
export function resolveEffectiveRole(user: any): 'ADMIN' | 'EMPLOYEE' {
  if (!user) return 'EMPLOYEE';
  const policyTier = String(user.policy_tier_code || '').toUpperCase().trim();
  return policyTier === 'DIRECTOR' ? 'ADMIN' : 'EMPLOYEE';
}

function extractBearer(req: Request): string | null {
  const header = req.headers.authorization;
  if (header && header.startsWith('Bearer ')) {
    const token = header.slice(7).trim();
    return token || null;
  }
  return null;
}

async function loadAuthUser(token: string): Promise<AuthUser | null> {
  const payload = verifyAuthToken(token);
  if (!payload) return null;

  const rawId = String(payload.id);
  const baseId = rawId.replace(/^admin-/, '');

  const [empRows]: any = await pool.query(
    `SELECT id, company_id, name, email, designation, role, policy_tier_code, status, sessions_valid_after
     FROM employees WHERE id IN (?, ?) LIMIT 1`,
    [rawId, baseId]
  );

  const [compRows]: any = await pool.query(
    'SELECT id, admin_name, admin_email FROM companies WHERE id = ? LIMIT 1',
    [baseId]
  );
  const ownedCompany = compRows && compRows.length > 0 ? compRows[0] : null;

  if (empRows && empRows.length > 0) {
    const emp = empRows[0];
    if (emp.status && emp.status !== 'ACTIVE') return null;
    // Revoked: the password was reset (or sessions were cleared) after this token was issued
    const issuedAtMs = Number((payload as any).iat || 0) * 1000;
    if (emp.sessions_valid_after && issuedAtMs < new Date(emp.sessions_valid_after).getTime() - 1000) return null;
    const role = ownedCompany ? 'ADMIN' : resolveEffectiveRole(emp);
    return {
      id: emp.id,
      ids: Array.from(new Set([emp.id, rawId, baseId, `admin-${baseId}`])),
      companyId: emp.company_id || ownedCompany?.id || payload.companyId || null,
      role,
      name: emp.name || '',
      email: emp.email || '',
      deviceId: payload.deviceId || null,
    };
  }

  if (ownedCompany) {
    return {
      id: ownedCompany.id,
      ids: [ownedCompany.id, `admin-${ownedCompany.id}`],
      companyId: ownedCompany.id,
      role: 'ADMIN',
      name: ownedCompany.admin_name || 'Company Director',
      email: ownedCompany.admin_email || '',
      deviceId: payload.deviceId || null,
    };
  }

  return null;
}

/** Rejects the request with 401 unless it carries a valid token for an active account. */
export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const token = extractBearer(req);
    if (!token) {
      res.status(401).json({ success: false, authRequired: true, message: 'Please sign in to continue.' });
      return;
    }
    if (!getDbStatus()) {
      res.status(503).json({ success: false, message: 'Database is unavailable. Please try again shortly.' });
      return;
    }
    if (isIntegrationKey(token)) {
      const key = await findActiveIntegrationKey(token);
      if (!key) {
        res.status(401).json({ success: false, message: 'This integration key is invalid or has been revoked.' });
        return;
      }
      if (!integrationRouteAllowed(req.method, req.originalUrl)) {
        res.status(403).json({ success: false, message: 'Integration keys cannot use this endpoint.' });
        return;
      }
      req.authUser = {
        id: key.companyId,
        ids: [key.companyId, `admin-${key.companyId}`],
        companyId: key.companyId,
        role: 'ADMIN',
        name: key.label,
        email: '',
        deviceId: null,
        integrationKeyId: key.id,
      };
      next();
      return;
    }
    const user = await loadAuthUser(token);
    if (!user) {
      res.status(401).json({ success: false, authRequired: true, message: 'Your session has expired. Please sign in again.' });
      return;
    }
    req.authUser = user;
    next();
  } catch (err) {
    console.error('Auth middleware error:', err);
    res.status(500).json({ success: false, message: 'Server error validating session.' });
  }
}

/** Attaches req.authUser when a valid token is present, but never rejects. */
export async function optionalAuth(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    const token = extractBearer(req);
    if (token && getDbStatus()) {
      const user = await loadAuthUser(token);
      if (user) req.authUser = user;
    }
  } catch {
    // ignore — the route decides what anonymous callers may do
  }
  next();
}

/** Must run after requireAuth. Allows only directors / company admins. */
export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  if (!req.authUser) {
    res.status(401).json({ success: false, authRequired: true, message: 'Please sign in to continue.' });
    return;
  }
  if (req.authUser.role !== 'ADMIN') {
    res.status(403).json({ success: false, message: 'Only directors and company admins can do this.' });
    return;
  }
  next();
}

/** The company the signed-in user belongs to. Route params like ':companyId' / 'default' are ignored. */
export function authCompanyId(req: Request): string {
  return req.authUser?.companyId || 'default';
}

/** Company id of any employee (or company owner) id, or null when unknown. */
export async function getCompanyIdOfEmployee(employeeId: string): Promise<string | null> {
  const baseId = String(employeeId || '').replace(/^admin-/, '');
  const [rows]: any = await pool.query(
    'SELECT company_id FROM employees WHERE id IN (?, ?) OR email = ? LIMIT 1',
    [employeeId, baseId, employeeId]
  );
  if (rows && rows.length > 0) return rows[0].company_id || null;
  const [compRows]: any = await pool.query('SELECT id FROM companies WHERE id = ? LIMIT 1', [baseId]);
  if (compRows && compRows.length > 0) return compRows[0].id;
  return null;
}

/**
 * True when the signed-in user may read/act on the given employee's data:
 * the employee themself, or an admin of the same company.
 */
export async function canAccessEmployee(user: AuthUser | undefined, employeeId: string): Promise<boolean> {
  if (!user || !employeeId) return false;
  if (user.ids.includes(employeeId) || user.email.toLowerCase() === String(employeeId).toLowerCase()) return true;
  if (user.role !== 'ADMIN') return false;
  const targetCompany = await getCompanyIdOfEmployee(employeeId);
  return Boolean(targetCompany && user.companyId && targetCompany === user.companyId);
}

/** Express guard for routes with an ':employeeId' param. */
export async function requireEmployeeAccess(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const ok = await canAccessEmployee(req.authUser, String(req.params.employeeId || ''));
    if (!ok) {
      res.status(403).json({ success: false, message: 'You do not have access to this employee.' });
      return;
    }
    next();
  } catch (err) {
    console.error('Employee access check error:', err);
    res.status(500).json({ success: false, message: 'Server error checking access.' });
  }
}
