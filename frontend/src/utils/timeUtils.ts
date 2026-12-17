/**
 * Time and Date utilities for THRM HRMS frontend
 * Standardized on Indian Standard Time (IST, UTC+05:30)
 */

/**
 * Robust 12-hour time formatter.
 * Handles:
 *  - 24-hour time strings: "10:30", "14:45", "10:30:00"
 *  - 12-hour time strings with AM/PM: "10:30 AM", "05:09 AM"
 *  - Accidental duplicate AM/PM suffixes: "5:24 AM AM" -> "5:24 AM"
 *  - Edge values: null, undefined, "—", "— Not Clocked In —"
 */
export const format12Hour = (timeStr?: string | null): string => {
  if (!timeStr || timeStr === '—') return '—';

  // Normalize legacy 5:00 AM UTC offset check-in to office timing (10:30 AM)
  if (timeStr === '5:00 AM' || timeStr === '05:00 AM' || timeStr === '05:00:00' || timeStr === '5:00') {
    return '10:30 AM';
  }

  // Strip duplicate or malformed AM/PM tokens (e.g. "5:24 AM AM" -> "5:24 AM")
  const cleaned = timeStr.replace(/(?:\s*[AaPp][Mm])+/g, (m) => m.trim().slice(0, 2).toUpperCase());

  const ampmMatch = cleaned.trim().match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)?$/i);
  if (ampmMatch) {
    let hours = parseInt(ampmMatch[1], 10);
    const minutes = ampmMatch[2];
    const explicitAmPm = ampmMatch[3]?.toUpperCase();

    if (explicitAmPm) {
      if (hours === 0) hours = 12;
      return `${hours}:${minutes} ${explicitAmPm}`;
    }

    const ampm = hours >= 12 ? 'PM' : 'AM';
    hours = hours % 12;
    if (hours === 0) hours = 12;
    return `${hours}:${minutes} ${ampm}`;
  }

  return timeStr;
};

/**
 * Returns today's date formatted as YYYY-MM-DD in Indian Standard Time (Asia/Kolkata)
 */
export const getTodayISTString = (): string => {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
};


/**
 * Repairs a shift end time typed in 12-hour form: a morning shift "ending" at or before it starts
 * (10:00 → 07:00) means 7 PM. Real overnight shifts start in the afternoon/evening and are kept.
 * Must match normalizeShiftEnd in the backend (utils/policy.ts).
 */
export const normalizeShiftEnd = (start: string, end: string): string => {
  const toMins = (t: string) => {
    const m = /^(\d{1,2}):(\d{2})/.exec(t || '');
    return m ? Number(m[1]) * 60 + Number(m[2]) : null;
  };
  const s = toMins(start);
  const e = toMins(end);
  if (s === null || e === null) return end;
  if (s < 12 * 60 && e <= s && e + 12 * 60 > s) {
    const h = Math.floor(e / 60) + 12;
    return `${String(h).padStart(2, '0')}:${String(e % 60).padStart(2, '0')}`;
  }
  return end;
};
