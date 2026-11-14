/**
 * Time and Date utilities enforcing Indian Standard Time (IST, UTC+05:30)
 * Ensures consistency across Hostinger Linux servers, MySQL, and mobile clients.
 */

export function getISTDate(): {
  dateStr: string;      // YYYY-MM-DD in Asia/Kolkata
  timeStr24: string;    // HH:mm:ss in Asia/Kolkata
  timeStr12: string;    // h:mm A (e.g. "10:39 AM") in Asia/Kolkata
  year: number;
  month: number;
  day: number;
} {
  const now = new Date();

  // Format Date in IST (YYYY-MM-DD)
  const dateStr = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);

  // Format 24-hour Time in IST (HH:mm:ss)
  const timeStr24 = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(now);

  // Format 12-hour Time in IST (h:mm AM/PM)
  const timeStr12 = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kolkata',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(now);

  const [y, m, d] = dateStr.split('-').map(Number);

  return { dateStr, timeStr24, timeStr12, year: y, month: m, day: d };
}

/**
 * Format any ISO/UTC date, 24h string, or pre-formatted 12h string into a clean 12-hour AM/PM string.
 * Strips duplicate AM/PM tokens like "5:24 AM AM".
 */
export function formatTo12Hour(timeStr?: string | Date | null): string {
  if (!timeStr || timeStr === '—') return '—';

  if (timeStr instanceof Date) {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Kolkata',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    }).format(timeStr);
  }

  const raw = String(timeStr).trim();
  // Strip duplicated AM/PM markers if present (e.g., "5:24 AM AM" -> "5:24 AM")
  const cleaned = raw.replace(/(?:\s*[AaPp][Mm])+/g, (m) => m.trim().slice(0, 2).toUpperCase());

  const ampmMatch = cleaned.match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)?$/i);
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

  return raw;
}

