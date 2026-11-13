import { getOrCreateDeviceId, getDeviceName } from './deviceService';
import { API_BASE } from '../config/api';

export interface AuthenticatedEmployee {
  id: string;
  employeeCode: string;
  name: string;
  email: string;
  phone: string;
  department: string;
  designation: string;
  avatarText: string;
  companyId?: string;
  role?: string;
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
const PIN_KEY = 'thrm_auth_pin_code';

export const authService = {
  // Get stored token
  getToken(): string | null {
    return localStorage.getItem(TOKEN_KEY);
  },

  // Get stored employee profile
  getStoredEmployee(): AuthenticatedEmployee | null {
    const raw = localStorage.getItem(EMPLOYEE_KEY);
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  },

  // Check if PIN is configured
  hasPinConfigured(): boolean {
    return Boolean(localStorage.getItem(PIN_KEY));
  },

  // Get stored PIN
  getStoredPin(): string | null {
    return localStorage.getItem(PIN_KEY);
  },

  // Save session to localStorage
  saveSession(token: string, employee: AuthenticatedEmployee, pin?: string) {
    localStorage.setItem(TOKEN_KEY, token);
    localStorage.setItem(EMPLOYEE_KEY, JSON.stringify(employee));
    if (pin) {
      localStorage.setItem(PIN_KEY, pin);
    }
  },

  // Clear session (Logout)
  // NOTE: We intentionally do NOT delete the per-employee punch cache on logout.
  // Each employee's punch state is keyed by their own ID, so there is no bleed-over
  // between accounts. The backend MySQL is the source of truth; the cache is only
  // a UI performance hint that is overridden by the backend fetch on the next login.
  logout() {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(EMPLOYEE_KEY);
    localStorage.removeItem(PIN_KEY);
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
    const deviceId = getOrCreateDeviceId();
    const deviceName = getDeviceName();

    try {
      const response = await fetch(`${API_BASE}/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...data, deviceId, deviceName }),
      });

      const res = await response.json();

      if (response.ok && res.success) {
        const emp: AuthenticatedEmployee = {
          ...res.employee,
          avatarText: res.employee.name.split(' ').map((n: string) => n[0]).join('').substring(0, 2).toUpperCase(),
        };
        // Clear any old mock punch cache so new user starts completely fresh (NOT_CLOCKED_IN)
        const todayStr = new Date().toISOString().split('T')[0];
        localStorage.removeItem(`thrm_punch_${emp.id}_${todayStr}`);
        localStorage.removeItem(`thrm_punch_guest_${todayStr}`);
        this.saveSession(res.token, emp, data.pin);
        return { success: true, message: res.message, data: emp };
      }

      return { success: false, message: res.message || 'Registration failed.' };
    } catch {
      return { success: false, message: `Could not connect to backend server at ${API_BASE}` };
    }
  },

  /**
   * 1. Initial Login (Work Email / Code + Password)
   */
  async login(identifier: string, password: string): Promise<{ success: boolean; message: string; data?: AuthenticatedEmployee; deviceMismatch?: boolean }> {
    const deviceId = getOrCreateDeviceId();
    const deviceName = getDeviceName();

    try {
      const response = await fetch(`${API_BASE}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier, password, deviceId, deviceName }),
      });

      const res = await response.json();

      if (response.ok && res.success) {
        const emp: AuthenticatedEmployee = {
          ...res.employee,
          avatarText: res.employee.name.split(' ').map((n: string) => n[0]).join('').substring(0, 2).toUpperCase(),
        };
        this.saveSession(res.token, emp);
        return { success: true, message: res.message, data: emp };
      }

      return {
        success: false,
        message: res.message || 'Login failed.',
        deviceMismatch: Boolean(res.deviceMismatch),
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
  async pinLogin(employeeId: string, pin: string): Promise<{ success: boolean; message: string; data?: AuthenticatedEmployee; deviceMismatch?: boolean }> {
    const deviceId = getOrCreateDeviceId();

    try {
      const response = await fetch(`${API_BASE}/auth/pin-login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ employeeId, pin, deviceId }),
      });

      const res = await response.json();

      if (response.ok && res.success) {
        const emp: AuthenticatedEmployee = {
          ...res.employee,
          avatarText: res.employee.name.split(' ').map((n: string) => n[0]).join('').substring(0, 2).toUpperCase(),
        };
        this.saveSession(res.token, emp, pin);
        return { success: true, message: res.message, data: emp };
      }

      return {
        success: false,
        message: res.message || 'Incorrect PIN.',
        deviceMismatch: Boolean(res.deviceMismatch),
      };
    } catch {
      const storedPin = this.getStoredPin();
      if (storedPin && pin === storedPin) {
        const stored = this.getStoredEmployee();
        if (stored) {
          return { success: true, message: 'PIN verified!', data: stored };
        }
      }
      return { success: false, message: 'Could not verify PIN with backend server.' };
    }
  },

  /**
   * 3. Set Quick PIN
   */
  async setPin(employeeId: string, pin: string): Promise<{ success: boolean; message: string }> {
    localStorage.setItem(PIN_KEY, pin);
    try {
      await fetch(`${API_BASE}/auth/set-pin`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ employeeId, pin }),
      });
    } catch {
      // Ignored
    }
    return { success: true, message: 'Quick PIN saved successfully!' };
  },
};
