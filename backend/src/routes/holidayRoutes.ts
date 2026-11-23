import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import { pool, getDbStatus } from '../config/db';
import { requireAdmin, authCompanyId } from '../middleware/auth';
import { getISTDate } from '../utils/timeUtils';
import { loadWorkCalendar, parseWeeklyOff, classifyDay } from '../services/workCalendar';
import { recomputeDay } from '../services/attendanceDay';

/**
 * Re-applies the attendance rules (late / half-day / minimum hours) to already-recorded days after the
 * work calendar changes, e.g. a day that was punched as a working day is later declared a holiday.
 */
async function recomputeCompanyDays(companyId: string, opts: { date?: string; sinceDays?: number }): Promise<number> {
  const params: any[] = [companyId];
  let where = 'e.company_id = ? AND ar.first_check_in IS NOT NULL';
  if (opts.date) {
    where += ' AND ar.work_date = ?';
    params.push(opts.date);
  } else {
    where += ' AND ar.work_date >= DATE_SUB(?, INTERVAL ? DAY)';
    params.push(getISTDate().dateStr, opts.sinceDays || 62);
  }
  const [rows]: any = await pool.query(
    `SELECT ar.employee_id, DATE_FORMAT(ar.work_date, '%Y-%m-%d') AS d
     FROM attendance_records ar JOIN employees e ON e.id = ar.employee_id
     WHERE ${where}`,
    params
  );
  for (const r of rows || []) {
    await recomputeDay(r.employee_id, r.d).catch((err) => console.warn('Recompute after calendar change failed:', err?.message));
  }
  return (rows || []).length;
}

/**
 * Company holiday calendar and weekly offs.
 * Mounted at /api/company/holidays. Everyone in the company can read it; only directors can change it.
 */
export const holidayRouter = Router();

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * GET /api/company/holidays?year=2026
 */
holidayRouter.get('/', async (req: Request, res: Response): Promise<void> => {
  try {
    if (!getDbStatus()) {
      res.status(503).json({ success: false, message: 'Database is unavailable.' });
      return;
    }
    const companyId = authCompanyId(req);
    const year = Number(req.query.year) || getISTDate().year;
    const cal = await loadWorkCalendar(companyId);
    const [rows]: any = await pool.query(
      `SELECT id, DATE_FORMAT(holiday_date, '%Y-%m-%d') AS date, name, created_by
       FROM company_holidays WHERE company_id = ? AND YEAR(holiday_date) = ?
       ORDER BY holiday_date ASC`,
      [companyId, year]
    );
    const today = getISTDate().dateStr;
    const [upcoming]: any = await pool.query(
      `SELECT id, DATE_FORMAT(holiday_date, '%Y-%m-%d') AS date, name
       FROM company_holidays WHERE company_id = ? AND holiday_date >= ?
       ORDER BY holiday_date ASC LIMIT 5`,
      [companyId, today]
    );
    res.json({
      success: true,
      year,
      weeklyOffDays: cal.weeklyOffDays,
      secondFourthSaturdayOff: cal.secondFourthSaturdayOff,
      today: { date: today, ...classifyDay(cal, today) },
      holidays: rows || [],
      upcoming: upcoming || [],
    });
  } catch (err: any) {
    console.error('Get holidays error:', err);
    res.status(500).json({ success: false, message: 'Server error loading holidays.' });
  }
});

/**
 * Add a holiday. POST /api/company/holidays { date, name }
 */
holidayRouter.post('/', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  try {
    const companyId = authCompanyId(req);
    const date = String(req.body?.date || '');
    const name = String(req.body?.name || '').trim().slice(0, 120);
    if (!DATE_RE.test(date) || isNaN(Date.parse(`${date}T00:00:00Z`))) {
      res.status(400).json({ success: false, message: 'Choose a valid date.' });
      return;
    }
    if (name.length < 2) {
      res.status(400).json({ success: false, message: 'Give the holiday a name (e.g. Diwali).' });
      return;
    }
    const [existing]: any = await pool.query('SELECT name FROM company_holidays WHERE company_id = ? AND holiday_date = ? LIMIT 1', [companyId, date]);
    if (existing && existing.length > 0) {
      res.status(409).json({ success: false, message: `${date} is already a holiday (${existing[0].name}).` });
      return;
    }
    const id = `hol-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
    await pool.query('INSERT INTO company_holidays (id, company_id, holiday_date, name, created_by) VALUES (?, ?, ?, ?, ?)', [
      id,
      companyId,
      date,
      name,
      req.authUser?.name || 'Director',
    ]);
    const updated = await recomputeCompanyDays(companyId, { date });
    res.status(201).json({
      success: true,
      message: `${name} added.${updated ? ` Recalculated ${updated} attendance record(s) for that day.` : ''}`,
      holiday: { id, date, name },
    });
  } catch (err: any) {
    console.error('Add holiday error:', err);
    res.status(500).json({ success: false, message: 'Server error adding holiday.' });
  }
});

/**
 * Remove a holiday. DELETE /api/company/holidays/:id
 */
holidayRouter.delete('/:id', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  try {
    const companyId = authCompanyId(req);
    const [found]: any = await pool.query(
      "SELECT DATE_FORMAT(holiday_date, '%Y-%m-%d') AS d FROM company_holidays WHERE id = ? AND company_id = ? LIMIT 1",
      [req.params.id, companyId]
    );
    if (!found || found.length === 0) {
      res.status(404).json({ success: false, message: 'Holiday not found.' });
      return;
    }
    await pool.query('DELETE FROM company_holidays WHERE id = ? AND company_id = ?', [req.params.id, companyId]);
    const updated = await recomputeCompanyDays(companyId, { date: found[0].d });
    res.json({ success: true, message: `Holiday removed.${updated ? ` Recalculated ${updated} attendance record(s) for that day.` : ''}` });
  } catch (err: any) {
    console.error('Delete holiday error:', err);
    res.status(500).json({ success: false, message: 'Server error removing holiday.' });
  }
});

/**
 * Set weekly offs. PUT /api/company/holidays/weekly-offs { weeklyOffDays: number[], secondFourthSaturdayOff: boolean }
 */
holidayRouter.put('/weekly-offs', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  try {
    const companyId = authCompanyId(req);
    const days = parseWeeklyOff(Array.isArray(req.body?.weeklyOffDays) ? req.body.weeklyOffDays.join(',') : '');
    if (days.length > 3) {
      res.status(400).json({ success: false, message: 'At most 3 weekly off days.' });
      return;
    }
    const secondFourth = Boolean(req.body?.secondFourthSaturdayOff) && !days.includes(6);

    const [existing]: any = await pool.query('SELECT id FROM company_settings WHERE company_id = ? LIMIT 1', [companyId]);
    if (!existing || existing.length === 0) {
      await pool.query('INSERT INTO company_settings (id, company_id, office_name) VALUES (?, ?, ?)', [`set-${companyId}`, companyId, 'Main Office']);
    }
    await pool.query('UPDATE company_settings SET weekly_off_days = ?, second_fourth_saturday_off = ? WHERE company_id = ?', [
      days.join(','),
      secondFourth ? 1 : 0,
      companyId,
    ]);
    // Re-apply the rules to the last ~2 months of recorded days in the background
    void recomputeCompanyDays(companyId, { sinceDays: 62 });
    res.json({ success: true, message: 'Weekly offs saved. Recent attendance is being recalculated.', weeklyOffDays: days, secondFourthSaturdayOff: secondFourth });
  } catch (err: any) {
    console.error('Save weekly offs error:', err);
    res.status(500).json({ success: false, message: 'Server error saving weekly offs.' });
  }
});
