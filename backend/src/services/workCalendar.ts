import { pool } from '../config/db';

/**
 * Company work calendar: weekly offs + declared holidays.
 * Used everywhere a day must be classified as a working day or a paid day off.
 */

export interface WorkCalendar {
  /** 0 = Sunday … 6 = Saturday */
  weeklyOffDays: number[];
  secondFourthSaturdayOff: boolean;
  /** YYYY-MM-DD → holiday name */
  holidays: Map<string, string>;
}

export interface DayKind {
  off: boolean;
  kind: 'WORKING' | 'WEEK_OFF' | 'HOLIDAY';
  name: string | null;
}

export function parseWeeklyOff(raw: any): number[] {
  const days = String(raw ?? '0')
    .split(',')
    .filter((s) => s.trim() !== '')
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isInteger(n) && n >= 0 && n <= 6);
  return Array.from(new Set(days)).sort();
}

export async function loadWorkCalendar(companyId: string | null | undefined, from?: string, to?: string): Promise<WorkCalendar> {
  const cid = companyId || 'default';
  const [settingRows]: any = await pool
    .query('SELECT weekly_off_days, second_fourth_saturday_off FROM company_settings WHERE company_id = ? LIMIT 1', [cid])
    .catch(() => [[]]);
  const s = settingRows?.[0] || {};

  const params: any[] = [cid];
  let range = '';
  if (from && to) {
    range = ' AND holiday_date BETWEEN ? AND ?';
    params.push(from, to);
  }
  const [rows]: any = await pool
    .query(`SELECT DATE_FORMAT(holiday_date, '%Y-%m-%d') AS d, name FROM company_holidays WHERE company_id = ?${range}`, params)
    .catch(() => [[]]);

  return {
    weeklyOffDays: s.weekly_off_days === undefined || s.weekly_off_days === null ? [0] : parseWeeklyOff(s.weekly_off_days),
    secondFourthSaturdayOff: Boolean(Number(s.second_fourth_saturday_off)),
    holidays: new Map((rows || []).map((r: any) => [r.d, r.name])),
  };
}

const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export function classifyDay(cal: WorkCalendar, date: string): DayKind {
  const holiday = cal.holidays.get(date);
  if (holiday) return { off: true, kind: 'HOLIDAY', name: holiday };
  const d = new Date(`${date}T00:00:00Z`);
  const wd = d.getUTCDay();
  if (cal.weeklyOffDays.includes(wd)) return { off: true, kind: 'WEEK_OFF', name: `Week off (${WEEKDAY_NAMES[wd]})` };
  if (wd === 6 && cal.secondFourthSaturdayOff) {
    const nth = Math.ceil(d.getUTCDate() / 7);
    if (nth === 2 || nth === 4) return { off: true, kind: 'WEEK_OFF', name: `${nth === 2 ? '2nd' : '4th'} Saturday off` };
  }
  return { off: false, kind: 'WORKING', name: null };
}

/** Convenience for a single day (one query pair). */
export async function classifyCompanyDay(companyId: string | null | undefined, date: string): Promise<DayKind> {
  return classifyDay(await loadWorkCalendar(companyId, date, date), date);
}
