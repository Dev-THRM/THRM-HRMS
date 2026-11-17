/**
 * Multi-layer persistent storage helper for Mobile Safari WebClips, PWAs, and Desktop Browsers.
 * Synchronizes and mirrors keys across:
 * 1. window.localStorage (Primary synchronous store)
 * 2. document.cookie (Durable storage with 10-year expiration that survives iOS WebClip termination & cache clearing)
 */

export function getPersistentItem(key: string): string | null {
  // 1. Check LocalStorage
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const val = localStorage.getItem(key);
      if (val !== null && val !== undefined && val !== '') {
        return val;
      }
    }
  } catch {
    // LocalStorage might throw in strict/private mode or when quota exceeded
  }

  // 2. Fallback to Persistent Cookie
  if (typeof document !== 'undefined') {
    try {
      const escaped = key.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&');
      const match = document.cookie.match(new RegExp('(?:^|;\\s*)' + escaped + '=([^;]*)'));
      if (match && match[1]) {
        const decoded = decodeURIComponent(match[1]);
        if (decoded) {
          // Self-heal: restore back to LocalStorage
          try {
            if (typeof window !== 'undefined' && window.localStorage) {
              localStorage.setItem(key, decoded);
            }
          } catch {}
          return decoded;
        }
      }
    } catch {}
  }

  return null;
}

export function setPersistentItem(key: string, value: string, days: number = 3650): void {
  // 1. Save to LocalStorage
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      localStorage.setItem(key, value);
    }
  } catch {}

  // 2. Save to durable Cookie (survives iOS WebClip process dismissal)
  if (typeof document !== 'undefined') {
    try {
      const expires = new Date(Date.now() + days * 864e5).toUTCString();
      document.cookie = `${key}=${encodeURIComponent(value)}; expires=${expires}; path=/; SameSite=Lax`;
    } catch {}
  }
}

export function removePersistentItem(key: string): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      localStorage.removeItem(key);
    }
  } catch {}

  if (typeof document !== 'undefined') {
    try {
      document.cookie = `${key}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/; SameSite=Lax`;
    } catch {}
  }
}

// Request persistent storage permission on supported mobile browsers
if (typeof navigator !== 'undefined' && navigator.storage && navigator.storage.persist) {
  navigator.storage.persist().catch(() => {});
}
