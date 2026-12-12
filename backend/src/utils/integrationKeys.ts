import crypto from 'crypto';
import { pool } from '../config/db';

/**
 * Company integration keys let another THRM product (the ATS) call a fixed set of HRMS endpoints on
 * behalf of one company. Unlike a director's sign-in token they do not expire after 30 days and are not
 * logged out by a password reset; a director revokes them explicitly. Only the SHA-256 hash is stored.
 */
export const INTEGRATION_KEY_PREFIX = 'thrm_ik_';

/** The only endpoints an integration key may call: what the ATS ↔ HRMS sync needs, nothing else. */
const INTEGRATION_ROUTES: Array<[string, RegExp]> = [
  ['GET', /^\/api\/company\/employees\/[^/]+\/?$/],
  ['POST', /^\/api\/company\/employees\/create\/?$/],
  ['GET', /^\/api\/company\/policies\/[^/]+\/?$/],
  ['GET', /^\/api\/company\/dashboard\/overview\/[^/]+\/?$/],
  ['GET', /^\/api\/company\/reports\/salary-config\/?$/],
  ['PUT', /^\/api\/company\/reports\/salary-config\/employee\/[^/]+\/?$/],
  ['GET', /^\/api\/company\/reports\/attendance\/?$/],
  ['GET', /^\/api\/attendance\/day\/[^/]+\/[^/]+\/?$/],
  ['PUT', /^\/api\/attendance\/timeline\/[^/]+\/[^/]+\/?$/],
  // A key may revoke itself (the ATS does this when you disconnect HRMS)
  ['DELETE', /^\/api\/company\/integration-keys\/self\/?$/],
];

export function isIntegrationKey(token: string): boolean {
  return token.startsWith(INTEGRATION_KEY_PREFIX);
}

export function integrationRouteAllowed(method: string, originalUrl: string): boolean {
  const path = originalUrl.split('?')[0];
  return INTEGRATION_ROUTES.some(([m, re]) => m === method && re.test(path));
}

export function hashIntegrationKey(key: string): string {
  return crypto.createHash('sha256').update(key).digest('hex');
}

export async function ensureIntegrationKeysTable(connection: { query: (sql: string) => Promise<any> }): Promise<void> {
  await connection.query(`
    CREATE TABLE IF NOT EXISTS company_integration_keys (
      id VARCHAR(40) PRIMARY KEY,
      company_id VARCHAR(36) NOT NULL,
      label VARCHAR(100) NOT NULL,
      key_hash CHAR(64) NOT NULL UNIQUE,
      key_hint VARCHAR(12) NOT NULL,
      created_by VARCHAR(150) NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      last_used_at TIMESTAMP NULL,
      revoked_at TIMESTAMP NULL,
      INDEX idx_ik_company (company_id)
    ) ENGINE=InnoDB
  `);
}

/** Creates a key and returns it in plain text. This is the only time the full key is available. */
export async function createIntegrationKey(companyId: string, label: string, createdBy: string): Promise<{ id: string; key: string; hint: string }> {
  const key = `${INTEGRATION_KEY_PREFIX}${crypto.randomBytes(32).toString('base64url')}`;
  const id = `ik-${crypto.randomUUID()}`;
  const hint = key.slice(-6);
  await pool.query(
    'INSERT INTO company_integration_keys (id, company_id, label, key_hash, key_hint, created_by) VALUES (?, ?, ?, ?, ?, ?)',
    [id, companyId, label.slice(0, 100), hashIntegrationKey(key), hint, createdBy.slice(0, 150)]
  );
  return { id, key, hint };
}

/** The company and label of an active (not revoked) key, or null. */
export async function findActiveIntegrationKey(key: string): Promise<{ id: string; companyId: string; label: string } | null> {
  const [rows]: any = await pool.query(
    `SELECT k.id, k.company_id, k.label FROM company_integration_keys k
     JOIN companies c ON c.id = k.company_id
     WHERE k.key_hash = ? AND k.revoked_at IS NULL LIMIT 1`,
    [hashIntegrationKey(key)]
  );
  if (!rows || rows.length === 0) return null;
  pool.query('UPDATE company_integration_keys SET last_used_at = NOW() WHERE id = ?', [rows[0].id]).catch(() => {});
  return { id: rows[0].id, companyId: rows[0].company_id, label: rows[0].label };
}
