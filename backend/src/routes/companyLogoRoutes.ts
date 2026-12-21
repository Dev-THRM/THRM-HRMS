import { Router, Request, Response } from 'express';
import multer from 'multer';
import { pool, getDbStatus } from '../config/db';
import { requireAdmin, authCompanyId } from '../middleware/auth';

/**
 * Company logo shown in every portal header in place of the company's initials.
 *   GET    /api/company/logo/:companyId   public image (headers load it with a plain <img>)
 *   POST   /api/company/logo              director upload (multipart/form-data: file)
 *   DELETE /api/company/logo              director removes it (headers fall back to initials)
 */
export const companyLogoRouter = Router();

const MAX_LOGO_BYTES = 1024 * 1024; // 1 MB

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_LOGO_BYTES },
});

/** Detect the image type from its bytes (the browser-supplied mime type is not trusted). SVG is refused: it can carry script. */
function sniffImageType(buf: Buffer): 'image/png' | 'image/jpeg' | 'image/webp' | null {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

/** Version of the company's logo (seconds since epoch of its last change), or null when it has none. */
export async function getCompanyLogoVersion(companyId: string): Promise<number | null> {
  const [rows]: any = await pool
    .query('SELECT UNIX_TIMESTAMP(updated_at) AS v FROM company_logos WHERE company_id = ? LIMIT 1', [companyId])
    .catch(() => [[]]);
  return rows?.[0]?.v != null ? Number(rows[0].v) : null;
}

companyLogoRouter.get('/logo/:companyId', async (req: Request, res: Response) => {
  try {
    if (!getDbStatus()) {
      res.status(404).end();
      return;
    }
    const [rows]: any = await pool.query('SELECT mime_type, file_data FROM company_logos WHERE company_id = ? LIMIT 1', [
      String(req.params.companyId || ''),
    ]);
    const logo = rows?.[0];
    if (!logo) {
      res.status(404).end();
      return;
    }
    const buf = Buffer.isBuffer(logo.file_data) ? logo.file_data : Buffer.from(logo.file_data);
    res.setHeader('Content-Type', logo.mime_type);
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    // Headers request it as ?v=<version>, so a versioned URL never changes; the bare URL is revalidated
    res.setHeader('Cache-Control', req.query.v ? 'public, max-age=31536000, immutable' : 'no-cache');
    res.send(buf);
  } catch (err: any) {
    console.error('Get company logo error:', err);
    res.status(500).end();
  }
});

companyLogoRouter.post('/logo', requireAdmin, (req: Request, res: Response) => {
  upload.single('file')(req, res, async (uploadErr: any) => {
    if (uploadErr) {
      const tooBig = uploadErr.code === 'LIMIT_FILE_SIZE';
      res.status(tooBig ? 413 : 400).json({ success: false, message: tooBig ? 'The logo must be 1 MB or smaller.' : 'Invalid file upload.' });
      return;
    }
    try {
      if (!getDbStatus()) {
        res.status(503).json({ success: false, message: 'Database unavailable.' });
        return;
      }
      const file = req.file;
      if (!file?.buffer?.length) {
        res.status(400).json({ success: false, message: 'Choose a logo image to upload.' });
        return;
      }
      const mimeType = sniffImageType(file.buffer);
      if (!mimeType) {
        res.status(400).json({ success: false, message: 'The logo must be a PNG, JPG or WEBP image.' });
        return;
      }
      const companyId = authCompanyId(req);
      await pool.query(
        `INSERT INTO company_logos (company_id, mime_type, file_data) VALUES (?, ?, ?)
         ON DUPLICATE KEY UPDATE mime_type = VALUES(mime_type), file_data = VALUES(file_data), updated_at = CURRENT_TIMESTAMP`,
        [companyId, mimeType, file.buffer]
      );
      res.json({ success: true, message: 'Company logo updated.', logoVersion: await getCompanyLogoVersion(companyId) });
    } catch (err: any) {
      console.error('Upload company logo error:', err);
      res.status(500).json({ success: false, message: 'Server error saving the logo.' });
    }
  });
});

companyLogoRouter.delete('/logo', requireAdmin, async (req: Request, res: Response) => {
  try {
    if (!getDbStatus()) {
      res.status(503).json({ success: false, message: 'Database unavailable.' });
      return;
    }
    await pool.query('DELETE FROM company_logos WHERE company_id = ?', [authCompanyId(req)]);
    res.json({ success: true, message: 'Company logo removed.', logoVersion: null });
  } catch (err: any) {
    console.error('Delete company logo error:', err);
    res.status(500).json({ success: false, message: 'Server error removing the logo.' });
  }
});
