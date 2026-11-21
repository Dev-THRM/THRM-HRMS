/**
 * Minimal in-memory failed-attempt limiter for login / PIN endpoints.
 * A 4-digit PIN has only 10,000 combinations, so without a lockout it can be brute-forced in minutes.
 */
interface AttemptState {
  failures: number;
  lockedUntil: number;
  firstFailureAt: number;
}

const attempts = new Map<string, AttemptState>();

const MAX_FAILURES = 5;
const WINDOW_MS = 15 * 60 * 1000;
const LOCK_MS = 15 * 60 * 1000;

/** Returns minutes remaining when the key is locked, otherwise 0. */
export function lockedMinutesRemaining(key: string): number {
  const state = attempts.get(key);
  if (!state) return 0;
  const now = Date.now();
  if (state.lockedUntil > now) return Math.ceil((state.lockedUntil - now) / 60000);
  if (now - state.firstFailureAt > WINDOW_MS) attempts.delete(key);
  return 0;
}

export function recordFailure(key: string): void {
  const now = Date.now();
  const state = attempts.get(key);
  if (!state || now - state.firstFailureAt > WINDOW_MS) {
    attempts.set(key, { failures: 1, lockedUntil: 0, firstFailureAt: now });
    return;
  }
  state.failures += 1;
  if (state.failures >= MAX_FAILURES) {
    state.lockedUntil = now + LOCK_MS;
  }
}

export function clearFailures(key: string): void {
  attempts.delete(key);
}

// Periodically drop stale entries so the map cannot grow without bound
setInterval(() => {
  const now = Date.now();
  for (const [key, state] of attempts) {
    if (state.lockedUntil < now && now - state.firstFailureAt > WINDOW_MS) attempts.delete(key);
  }
}, 10 * 60 * 1000).unref();
