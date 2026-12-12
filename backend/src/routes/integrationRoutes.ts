import { Router, Request, Response, NextFunction } from 'express';
import { pool } from '../config/db';
import { requireAdmin, authCompanyId } from '../middleware/auth';
import { createIntegrationKey } from '../utils/integrationKeys';

/**
 * Company integration keys (used by the THRM ATS to sync hires, salaries and attendance).
 * Mounted at /api/company/integration-keys. Directors only, signed in as a person:
 * an integration key can never create, list or revoke keys.
 */
export const integrationRouter = Router();

function requirePersonDirector(req: Request, res: Response, next: NextFunction): void {
  if (req.authUser?.integrationKeyId) {
    res.status(403).json({ success: false, message: 'Integration keys cannot manage integration keys.' });
    return;
  }
  requireAdmin(req, res, next);
}

/** DELETE /api/company/integration-keys/self → a key revokes itself (used when the ATS disconnects) */
integrationRouter.delete('/self', async (req: Request, res: Response): Promise<void> => {
  const keyId = req.authUser?.integrationKeyId;
  if (!keyId) {
    res.status(400).json({ success: false, message: 'Only an integration key can revoke itself.' });
    return;
  }
  try {
    await pool.query('UPDATE company_integration_keys SET revoked_at = NOW() WHERE id = ? AND revoked_at IS NULL', [keyId]);
    res.json({ success: true, message: 'Integration key revoked.' });
  } catch (err: any) {
    console.error('Self-revoke integration key error:', err);
    res.status(500).json({ success: false, message: 'Server error revoking integration key.' });
  }
});

integrationRouter.use(requirePersonDirector);

/** POST /api/company/integration-keys  { label? } → { key } (shown once) */
integrationRouter.post('/', async (req: Request, res: Response): Promise<void> => {
  try {
    const label = String(req.body?.label || 'THRM ATS').trim().slice(0, 100) || 'THRM ATS';
    const created = await createIntegrationKey(authCompanyId(req), label, req.authUser!.name || req.authUser!.email || 'Director');
    res.status(201).json({
      success: true,
      message: 'Integration key created. Copy it now: it will not be shown again.',
      id: created.id,
      key: created.key,
      label,
      hint: created.hint,
    });
  } catch (err: any) {
    console.error('Create integration key error:', err);
    res.status(500).json({ success: false, message: 'Server error creating integration key.' });
  }
});

/** GET /api/company/integration-keys → keys of the signed-in director's company (never the key itself) */
integrationRouter.get('/', async (req: Request, res: Response): Promise<void> => {
  try {
    const [rows]: any = await pool.query(
      `SELECT id, label, key_hint, created_by, created_at, last_used_at, revoked_at
       FROM company_integration_keys WHERE company_id = ? ORDER BY created_at DESC`,
      [authCompanyId(req)]
    );
    res.json({
      success: true,
      keys: (rows || []).map((r: any) => ({
        id: r.id,
        label: r.label,
        hint: r.key_hint,
        createdBy: r.created_by,
        createdAt: r.created_at,
        lastUsedAt: r.last_used_at,
        revokedAt: r.revoked_at,
        active: !r.revoked_at,
      })),
    });
  } catch (err: any) {
    console.error('List integration keys error:', err);
    res.status(500).json({ success: false, message: 'Server error listing integration keys.' });
  }
});

/** DELETE /api/company/integration-keys/:keyId → revoke (only keys of your own company) */
integrationRouter.delete('/:keyId', async (req: Request, res: Response): Promise<void> => {
  try {
    const [result]: any = await pool.query(
      'UPDATE company_integration_keys SET revoked_at = NOW() WHERE id = ? AND company_id = ? AND revoked_at IS NULL',
      [req.params.keyId, authCompanyId(req)]
    );
    if (!result || result.affectedRows === 0) {
      res.status(404).json({ success: false, message: 'Integration key not found.' });
      return;
    }
    res.json({ success: true, message: 'Integration key revoked.' });
  } catch (err: any) {
    console.error('Revoke integration key error:', err);
    res.status(500).json({ success: false, message: 'Server error revoking integration key.' });
  }
});
