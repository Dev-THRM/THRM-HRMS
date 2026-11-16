import { getOrCreateDeviceId, getDeviceName } from './deviceService';
import { API_BASE } from '../config/api';
import { getTodayISTString } from '../utils/timeUtils';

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
const PIN_KEY = 'thrm_auth_pin_code';

export const authService = {
  // Get active session token
  getToken(): string | null {
    return localStorage.getItem(TOKEN_KEY);
  },

  // Get active session employee profile
  getStoredEmployee(): AuthenticatedEmployee | null {
    const raw = localStorage.getItem(EMPLOYEE_KEY);
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  },

  // Get remembered employee on this device (persists across logout for quick PIN unlock)
  getRememberedEmployee(): AuthenticatedEmployee | null {
    const raw = localStorage.getItem(REMEMBERED_KEY) || localStorage.getItem(EMPLOYEE_KEY);
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  },

  // Check if PIN is configured for the remembered employee
  hasPinConfigured(): boolean {
    return localStorage.getItem(HAS_PIN_KEY) === 'true' || Boolean(localStorage.getItem(PIN_KEY));
  },

  // Get stored PIN (fallback)
  getStoredPin(): string | null {
    return localStorage.getItem(PIN_KEY);
  },

  // Save session to localStorage
  saveSession(token: string, employee: AuthenticatedEmployee, pin?: string, hasPin?: boolean) {
    localStorage.setItem(TOKEN_KEY, token);
    localStorage.setItem(EMPLOYEE_KEY, JSON.stringify(employee));
    // Persist remembered employee on this device for Quick PIN unlock
    localStorage.setItem(REMEMBERED_KEY, JSON.stringify(employee));
    if (hasPin !== undefined) {
      localStorage.setItem(HAS_PIN_KEY, hasPin ? 'true' : 'false');
    }
    if (pin) {
      localStorage.setItem(PIN_KEY, pin);
      localStorage.setItem(HAS_PIN_KEY, 'true');
    }
  },

  // Clear active session (Logout)
  // Keeps remembered employee on this device so they can unlock with their existing PIN
  logout() {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(EMPLOYEE_KEY);
  },

  // Explicitly forget employee on this device (Switch Account)
  clearRememberedEmployee() {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(EMPLOYEE_KEY);
    localStorage.removeItem(REMEMBERED_KEY);
    localStorage.removeItem(HAS_PIN_KEY);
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
        const todayStr = getTodayISTString();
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
  async login(identifier: string, password: string): Promise<{ success: boolean; message: string; data?: AuthenticatedEmployee; hasPin?: boolean; deviceMismatch?: boolean }> {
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
        const hasPin = Boolean(res.hasPin);
        this.saveSession(res.token, emp, undefined, hasPin);
        return { success: true, message: res.message, data: emp, hasPin };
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
        const stored = this.getRememberedEmployee() || this.getStoredEmployee();
        if (stored) {
          this.saveSession('offline-pin-token', stored, pin, true);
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
    localStorage.setItem(HAS_PIN_KEY, 'true');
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
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(data),
      });
      const res = await response.json();
      if (res.success) {
        const emp = this.getStoredEmployee();
        if (emp) {
          emp.phone = res.phone ?? null;
          localStorage.setItem(EMPLOYEE_KEY, JSON.stringify(emp));
          localStorage.setItem(REMEMBERED_KEY, JSON.stringify(emp));
        }
      }
      return res;
    } catch {
      return { success: false, message: 'Failed to update profile. Check connection.' };
    }
  },
};
