import { API_BASE } from '../config/api';
import { getPersistentItem } from '../utils/persistentStorage';

/**
 * Installs a fetch wrapper that:
 *  1. Attaches `Authorization: Bearer <token>` to every request sent to our API.
 *  2. Emits `thrm:session-expired` when the API rejects the session (401 on a protected route),
 *     so the app can return to the PIN / sign-in screen instead of failing silently.
 *
 * Installed once from main.tsx, before the app renders.
 */
export const SESSION_EXPIRED_EVENT = 'thrm:session-expired';

const CREDENTIAL_ENDPOINTS = ['/auth/login', '/auth/pin-login', '/company/login', '/company/register', '/auth/reset-password', '/auth/forgot-password'];

function getToken(): string | null {
  return getPersistentItem('thrm_auth_token') || getPersistentItem('thrm_company_token');
}

let installed = false;

export function installApiClient(): void {
  if (installed || typeof window === 'undefined' || typeof window.fetch !== 'function') return;
  installed = true;

  const originalFetch = window.fetch.bind(window);

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const isApiCall = url.startsWith(API_BASE);
    if (!isApiCall) return originalFetch(input, init);

    const headers = new Headers(init?.headers || (input instanceof Request ? input.headers : undefined));
    const token = getToken();
    if (token && !headers.has('Authorization')) {
      headers.set('Authorization', `Bearer ${token}`);
    }

    const response = await originalFetch(input, { ...init, headers });

    if (response.status === 401 && !CREDENTIAL_ENDPOINTS.some((p) => url.includes(p))) {
      window.dispatchEvent(new CustomEvent(SESSION_EXPIRED_EVENT));
    }
    return response;
  };
}
