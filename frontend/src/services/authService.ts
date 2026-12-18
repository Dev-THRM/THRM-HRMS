import { getOrCreateDeviceId, getDeviceName } from './deviceService';
import { API_BASE } from '../config/api';
import { getPersistentItem, setPersistentItem, removePersistentItem } from '../utils/persistentStorage';

export interface AuthenticatedEmployee {
  id: string;
  employeeCode: string;
  name: string;
  email: string;
  phone?: string | null;
  department: string;
  designation: string;
  avatarText: string;
  companyId?: string;
  role?: string;
  policyTierCode?: string;
  onboardingStatus?: string;
  registeredDevice?: {
    id: string;
    name: string;
  };
}

export interface AuthState {
  isAuthenticated: boolean;
  token: string | null;
  employee: AuthenticatedEmployee | null;
  hasPin: boolean;
  isLockedWithPin: boolean;
}

const TOKEN_KEY = 'thrm_auth_token';
const EMPLOYEE_KEY = 'thrm_auth_employee';
const REMEMBERED_KEY = 'thrm_remembered_employee';
const HAS_PIN_KEY = 'thrm_auth_has_pin';
// Legacy key: the PIN used to be stored here in plain text. It is now only verified server-side.
const LEGACY_PIN_KEY = 'thrm_auth_pin_code';
removePersistentItem(LEGACY_PIN_KEY);
// Set by an explicit "Sign Out": the next visit shows the sign-in page, not someone's quick-unlock PIN pad
const SIGNED_OUT_KEY = 'thrm_signed_out';
// "Remember me": keep the session across browser restarts and prefill the email next time
const REMEMBER_ME_KEY = 'thrm_remember_me';
const LAST_EMAIL_KEY = 'thrm_last_login_email';
const SESSION_ALIVE_KEY = 'thrm_session_alive';
// Signed in with a password but the required 4-digit PIN is not chosen yet: a refresh must not skip it
const PIN_SETUP_PENDING_KEY = 'thrm_pin_setup_pending';

/** Fired after the signed-in user changes their own name, so every header shows it straight away. */
export const PROFILE_CHANGED_EVENT = 'thrm-profile-changed';

export const authService = {
  // Get active session token
  getToken(): string | null {
    return getPersistentItem(TOKEN_KEY) || getPersistentItem('thrm_company_token');
  },

  // Get active session employee profile
  getStoredEmployee(): AuthenticatedEmployee | null {
    const raw = getPersistentItem(EMPLOYEE_KEY);
    if (raw) {
      try {
        const emp = JSON.parse(raw);
        if (emp && (emp.id || emp.email)) return emp;
      } catch {
        // continue
      }
    }

    // Check company admin stored session
    const token = this.getToken();
    const adminRaw = getPersistentItem('thrm_company_admin');
    if (token && adminRaw) {
      try {
        const admin = JSON.parse(adminRaw);
        const compRaw = getPersistentItem('thrm_company_data');
        const comp = compRaw ? JSON.parse(compRaw) : null;
        if (admin && admin.email) {
          return {
            id: admin.id || comp?.id || 'admin',
            employeeCode: 'ADMIN',
            name: admin.name || 'Company Director',
            email: admin.email,
            phone: admin.phone || '',
            department: 'Direction & Management',
            designation: 'Company Director & Owner',
            avatarText: (admin.name || 'CD').split(' ').map((n: string) => n[0]).join('').substring(0, 2).toUpperCase(),
            companyId: comp?.id,
            role: 'ADMIN',
          };
        }
      } catch {
        // continue
      }
    }

    return null;
  },

  // Get remembered employee on this device (persists across logout & cache clears for quick PIN unlock)
  getRememberedEmployee(): AuthenticatedEmployee | null {
    const raw = getPersistentItem(REMEMBERED_KEY) || getPersistentItem(EMPLOYEE_KEY);
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (parsed && (parsed.id || parsed.email)) {
          return parsed;
        }
      } catch {
        // continue to check admin fallback
      }
    }

    // Admin fallback: check if company administrator is stored on this device
    const adminRaw = getPersistentItem('thrm_company_admin');
    if (adminRaw) {
      try {
        const admin = JSON.parse(adminRaw);
        const compRaw = getPersistentItem('thrm_company_data');
        const comp = compRaw ? JSON.parse(compRaw) : null;
        if (admin && admin.email) {
          const adminEmp: AuthenticatedEmployee = {
            id: admin.id || comp?.id || 'admin',
            employeeCode: 'ADMIN',
            name: admin.name || 'Company Director',
            email: admin.email,
            phone: admin.phone || '',
            department: 'Direction & Management',
            designation: 'Company Director & Owner',
            avatarText: (admin.name || 'CD').split(' ').map((n: string) => n[0]).join('').substring(0, 2).toUpperCase(),
            companyId: comp?.id,
            role: 'ADMIN',
          };
          setPersistentItem(REMEMBERED_KEY, JSON.stringify(adminEmp));
          return adminEmp;
        }
      } catch {
        // continue
      }
    }

    return null;
  },

  isPinSetupPending(): boolean {
    return getPersistentItem(PIN_SETUP_PENDING_KEY) === 'true';
  },

  setPinSetupPending(pending: boolean) {
    if (pending) setPersistentItem(PIN_SETUP_PENDING_KEY, 'true');
    else removePersistentItem(PIN_SETUP_PENDING_KEY);
  },

  isSignedOut(): boolean {
    return getPersistentItem(SIGNED_OUT_KEY) === 'true';
  },

  getRememberMe(): boolean {
    return getPersistentItem(REMEMBER_ME_KEY) !== 'false';
  },

  getLastLoginEmail(): string {
    return this.getRememberMe() ? getPersistentItem(LAST_EMAIL_KEY) || '' : '';
  },

  /** Store the Remember me choice made on the sign-in form (call before saveSession). */
  setRememberMe(remember: boolean, email?: string) {
    setPersistentItem(REMEMBER_ME_KEY, remember ? 'true' : 'false');
    if (remember && email) setPersistentItem(LAST_EMAIL_KEY, email.trim());
    if (!remember) removePersistentItem(LAST_EMAIL_KEY);
  },

  /**
   * Without "Remember me" the session lasts only until the browser is closed: sessionStorage is
   * cleared on close, so a missing marker means this is a new browser session. Call once at app start.
   */
  enforceRememberMe() {
    if (this.getRememberMe()) return;
    let alive = false;
    try {
      alive = sessionStorage.getItem(SESSION_ALIVE_KEY) === '1';
    } catch {
      alive = true;
    }
    if (!alive && this.getToken()) {
      this.signOut();
    }
  },

  // Whether the remembered employee has a Quick PIN set on the server
  hasPinConfigured(): boolean {
    return getPersistentItem(HAS_PIN_KEY) === 'true';
  },

  // Save session to multi-tier persistent storage (LocalStorage + 10-year Cookie)
  saveSession(token: string, employee: AuthenticatedEmployee, hasPin?: boolean) {
    setPersistentItem(TOKEN_KEY, token);
    setPersistentItem(EMPLOYEE_KEY, JSON.stringify(employee));
    setPersistentItem(REMEMBERED_KEY, JSON.stringify(employee));

    if (hasPin === true) {
      setPersistentItem(HAS_PIN_KEY, 'true');
    } else if (hasPin === false) {
      setPersistentItem(HAS_PIN_KEY, 'false');
    }

    removePersistentItem(SIGNED_OUT_KEY);
    try {
      sessionStorage.setItem(SESSION_ALIVE_KEY, '1');
    } catch {
      // ignore
    }
    if (!this.getRememberMe()) {
      // Not remembered: no quick-unlock profile is kept for the next visit
      removePersistentItem(REMEMBERED_KEY);
    }

    // Keep registered device id durable in cookies
    const deviceId = getOrCreateDeviceId();
    setPersistentItem('thrm_registered_device_id', deviceId);
  },

  // Clear active session (Logout)
  // Keeps remembered employee and PIN on this device so they can unlock with their 4-digit code in 1 second!
  logout() {
    removePersistentItem(TOKEN_KEY);
    removePersistentItem(EMPLOYEE_KEY);
    removePersistentItem('thrm_company_token');
  },

  /**
   * Explicit "Sign Out": end the session AND forget the quick-unlock profile, so the next screen is the
   * normal sign-in page (not this user's PIN pad, which would show their name to the next person).
   * Session expiry uses logout() instead and keeps the PIN pad for a fast unlock.
   */
  signOut() {
    this.clearRememberedEmployee();
    setPersistentItem(SIGNED_OUT_KEY, 'true');
    try {
      sessionStorage.removeItem(SESSION_ALIVE_KEY);
    } catch {
      // ignore
    }
  },

  // Explicitly forget employee on this device (Switch Account)
  clearRememberedEmployee() {
    removePersistentItem(PIN_SETUP_PENDING_KEY);
    removePersistentItem(TOKEN_KEY);
    removePersistentItem(EMPLOYEE_KEY);
    removePersistentItem(REMEMBERED_KEY);
    removePersistentItem(HAS_PIN_KEY);
    removePersistentItem(LEGACY_PIN_KEY);
    removePersistentItem('thrm_company_token');
    removePersistentItem('thrm_company_admin');
    removePersistentItem('thrm_company_data');
  },

  /**
   * Check backend server for registered employee on this device
   * (Allows zero-friction recovery when phone clears webclip cache)
   */
  async checkRememberedDevice(): Promise<{ success: boolean; found: boolean; employee?: AuthenticatedEmployee; hasPin?: boolean }> {
    const deviceId = getOrCreateDeviceId();
    // After an explicit sign-out (or without Remember me) the device must not re-surface anyone's PIN pad
    if (this.isSignedOut() || !this.getRememberMe()) return { success: false, found: false };
    try {
      const response = await fetch(`${API_BASE}/auth/remembered-device?deviceId=${encodeURIComponent(deviceId)}`);
      const res = await response.json();
      if (res.success && res.found && res.employee) {
        setPersistentItem(REMEMBERED_KEY, JSON.stringify(res.employee));
        setPersistentItem(HAS_PIN_KEY, res.hasPin ? 'true' : 'false');
        return { success: true, found: true, employee: res.employee, hasPin: Boolean(res.hasPin) };
      }
    } catch {
      // Offline fallback
    }

    if (this.isSignedOut()) return { success: false, found: false };
    const localRem = this.getRememberedEmployee();
    return {
      success: Boolean(localRem),
      found: Boolean(localRem),
      employee: localRem || undefined,
      hasPin: this.hasPinConfigured(),
    };
  },

  /**
   * Register a new employee account + bind this device
   */
  async register(data: {
    name: string;
    email: string;
    password: string;
    department?: string;
    designation?: string;
    phone?: string;
    pin?: string;
  }): Promise<{ success: boolean; message: string; data?: AuthenticatedEmployee }> {
    void data;
    // Employees are added by their company's directors/admins; self-registration is disabled.
    return { success: false, message: 'Self-registration is disabled. Ask your company director/admin to add you.' };
  },

  /**
   * 1. Initial Login (Work Email / Code + Password)
   */
  async login(identifier: string, password: string, portal: 'employee' | 'any' = 'employee'): Promise<{ success: boolean; message: string; data?: AuthenticatedEmployee; hasPin?: boolean; deviceMismatch?: boolean; adminAccount?: boolean }> {
    const deviceId = getOrCreateDeviceId();
    const deviceName = getDeviceName();

    try {
      const response = await fetch(`${API_BASE}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier, password, deviceId, deviceName, portal }),
      });

      const res = await response.json();

      if (response.ok && res.success) {
        const emp: AuthenticatedEmployee = {
          ...res.employee,
          avatarText: res.employee.name.split(' ').map((n: string) => n[0]).join('').substring(0, 2).toUpperCase(),
        };
        const hasPin = Boolean(res.hasPin);
        this.saveSession(res.token, emp, hasPin);
        return { success: true, message: res.message, data: emp, hasPin };
      }

      return {
        success: false,
        message: res.message || 'Login failed.',
        deviceMismatch: Boolean(res.deviceMismatch),
        adminAccount: Boolean(res.adminAccount),
      };
    } catch {
      return {
        success: false,
        message: `Could not connect to backend server at ${API_BASE}`,
      };
    }
  },

  /**
   * 2. Quick 4-Digit PIN Unlock
   */
  async pinLogin(employeeId: string, pin: string): Promise<{ success: boolean; message: string; data?: AuthenticatedEmployee; deviceMismatch?: boolean; pinNotSet?: boolean }> {
    const deviceId = getOrCreateDeviceId();
    const deviceName = getDeviceName();

    try {
      const response = await fetch(`${API_BASE}/auth/pin-login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ employeeId, pin, deviceId, deviceName }),
      });

      const res = await response.json();

      if (response.ok && res.success) {
        const emp: AuthenticatedEmployee = {
          ...res.employee,
          avatarText: res.employee.name.split(' ').map((n: string) => n[0]).join('').substring(0, 2).toUpperCase(),
        };
        this.saveSession(res.token, emp, true);
        return { success: true, message: res.message, data: emp };
      }

      if (res.pinNotSet) {
        setPersistentItem(HAS_PIN_KEY, 'false');
      }
      return {
        success: false,
        message: res.message || 'Incorrect PIN.',
        deviceMismatch: Boolean(res.deviceMismatch),
        pinNotSet: Boolean(res.pinNotSet),
      };
    } catch {
      return { success: false, message: 'Could not reach the server to verify your PIN. Check your connection.' };
    }
  },

  /**
   * 3. Set Quick PIN
   */
  async setPin(pin: string): Promise<{ success: boolean; message: string }> {
    if (!this.getToken()) {
      return { success: false, message: 'Please sign in with your email and password first.' };
    }
    try {
      // The signed-in user (from the session token) is the only account whose PIN can be set
      const response = await fetch(`${API_BASE}/auth/set-pin`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin }),
      });
      const res = await response.json().catch(() => ({}));
      if (response.ok && res.success) {
        setPersistentItem(HAS_PIN_KEY, 'true');
        removePersistentItem(PIN_SETUP_PENDING_KEY);
        const emp = this.getStoredEmployee();
        if (emp) setPersistentItem(REMEMBERED_KEY, JSON.stringify(emp));
        return { success: true, message: res.message || 'Quick PIN saved successfully!' };
      }
      return { success: false, message: res.message || 'Could not save your PIN. Please try again.' };
    } catch {
      return { success: false, message: 'Could not reach the server to save your PIN. Check your connection.' };
    }
  },

  /** After changing your own email: store the new session and the new email everywhere it is kept on this device. */
  applyEmailChange(token: string, email: string) {
    const patch = (key: string, field: string) => {
      const raw = getPersistentItem(key);
      if (!raw) return;
      try {
        setPersistentItem(key, JSON.stringify({ ...JSON.parse(raw), [field]: email }));
      } catch {
        // unreadable entry: leave it
      }
    };
    setPersistentItem(TOKEN_KEY, token);
    if (getPersistentItem('thrm_company_token')) setPersistentItem('thrm_company_token', token);
    patch(EMPLOYEE_KEY, 'email');
    patch(REMEMBERED_KEY, 'email');
    patch('thrm_company_admin', 'email');
    patch('thrm_company_data', 'adminEmail');
    if (getPersistentItem(LAST_EMAIL_KEY)) setPersistentItem(LAST_EMAIL_KEY, email);
  },

  /** After changing your own name: update it everywhere it is kept on this device. */
  applyNameChange(name: string) {
    const avatarText = name.split(' ').map((n) => n[0]).join('').substring(0, 2).toUpperCase();
    for (const key of [EMPLOYEE_KEY, REMEMBERED_KEY, 'thrm_company_admin']) {
      const raw = getPersistentItem(key);
      if (!raw) continue;
      try {
        setPersistentItem(key, JSON.stringify({ ...JSON.parse(raw), name, avatarText }));
      } catch {
        // unreadable entry: leave it
      }
    }
    window.dispatchEvent(new CustomEvent(PROFILE_CHANGED_EVENT, { detail: { name, avatarText } }));
  },

  /**
   * 4. Update Profile (Phone number, etc.)
   */
  async updateProfile(data: { phone?: string | null }): Promise<{ success: boolean; message: string; phone?: string | null }> {
    const token = this.getToken();
    if (!token) {
      return { success: false, message: 'You are not signed in.' };
    }

    try {
      const response = await fetch(`${API_BASE}/auth/profile`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });
      const res = await response.json();
      if (res.success) {
        const emp = this.getStoredEmployee();
        if (emp) {
          emp.phone = res.phone ?? null;
          setPersistentItem(EMPLOYEE_KEY, JSON.stringify(emp));
          setPersistentItem(REMEMBERED_KEY, JSON.stringify(emp));
        }
      }
      return res;
    } catch {
      return { success: false, message: 'Failed to update profile. Check connection.' };
    }
  },
};
