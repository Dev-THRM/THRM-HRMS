/**
 * Break windows: one per allowed break.
 * Break 1 = Lunch, break 2 = Tea, breaks 3..6 = extra windows stored on the policy tier.
 */
export interface BreakWindowTime {
  start: string;
  end: string;
}
export interface BreakWindow extends BreakWindowTime {
  label: string;
}

export const MAX_BREAK_WINDOWS = 6;

/** Defaults for breaks 3..6 (must match the backend's DEFAULT_EXTRA_BREAK_WINDOWS) */
export const DEFAULT_EXTRA_BREAK_WINDOWS: BreakWindowTime[] = [
  { start: '11:30', end: '11:40' },
  { start: '17:30', end: '17:40' },
  { start: '12:30', end: '12:40' },
  { start: '15:30', end: '15:40' },
];

/** The four extra windows, falling back to defaults for any that are missing. */
export const normalizeExtraBreakWindows = (extras?: BreakWindowTime[] | null): BreakWindowTime[] =>
  DEFAULT_EXTRA_BREAK_WINDOWS.map((def, i) => ({
    start: extras?.[i]?.start || def.start,
    end: extras?.[i]?.end || def.end,
  }));

export const breakWindowCount = (maxBreaksPerDay?: number | null): number =>
  Math.min(MAX_BREAK_WINDOWS, Math.max(1, Math.floor(Number(maxBreaksPerDay) || 2)));

/** Windows that apply for a policy, from its lunch/tea times and extra windows. */
export const activeBreakWindows = (p: {
  maxBreaksPerDay?: number | null;
  lunchBreakStart?: string;
  lunchBreakEnd?: string;
  teaBreakStart?: string;
  teaBreakEnd?: string;
  extraBreakWindows?: BreakWindowTime[] | null;
}): BreakWindow[] =>
  [
    { label: 'Lunch Break', start: p.lunchBreakStart || '13:30', end: p.lunchBreakEnd || '14:15' },
    { label: 'Tea Break', start: p.teaBreakStart || '16:30', end: p.teaBreakEnd || '16:45' },
    ...normalizeExtraBreakWindows(p.extraBreakWindows).map((w, i) => ({ label: `Break ${i + 3}`, ...w })),
  ].slice(0, breakWindowCount(p.maxBreaksPerDay));
