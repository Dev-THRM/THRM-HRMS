import { getOrCreateDeviceId, getDeviceName } from './deviceService';
import { API_BASE } from '../config/api';
import { getTodayISTString } from '../utils/timeUtils';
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

  // Check if PIN is configured for the remembered employee
  hasPinConfigured(): boolean {
    const hasPinFlag = getPersistentItem(HAS_PIN_KEY);
    const pinCode = getPersistentItem(PIN_KEY);
    if (hasPinFlag === 'true' || Boolean(pinCode)) return true;
    if (hasPinFlag === 'false') return false;
    // Fallback: If an employee is remembered on this device, allow PIN unlock by default
    return Boolean(this.getRememberedEmployee());
  },

  // Get stored PIN (fallback)
  getStoredPin(): string | null {
    return getPersistentItem(PIN_KEY);
  },

  // Save session to multi-tier persistent storage (LocalStorage + 10-year Cookie)
  saveSession(token: string, employee: AuthenticatedEmployee, pin?: string, hasPin?: boolean) {
    setPersistentItem(TOKEN_KEY, token);
    setPersistentItem(EMPLOYEE_KEY, JSON.stringify(employee));
    setPersistentItem(REMEMBERED_KEY, JSON.stringify(employee));

    const existingPin = getPersistentItem(PIN_KEY);
    const existingHasPin = getPersistentItem(HAS_PIN_KEY) === 'true';
    if (pin) {
      setPersistentItem(PIN_KEY, pin);
      setPersistentItem(HAS_PIN_KEY, 'true');
    } else if (hasPin === true || existingHasPin || Boolean(existingPin)) {
      setPersistentItem(HAS_PIN_KEY, 'true');
    } else if (hasPin === false) {
      setPersistentItem(HAS_PIN_KEY, 'false');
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

  // Explicitly forget employee on this device (Switch Account)
  clearRememberedEmployee() {
    removePersistentItem(TOKEN_KEY);
    removePersistentItem(EMPLOYEE_KEY);
    removePersistentItem(REMEMBERED_KEY);
    removePersistentItem(HAS_PIN_KEY);
    removePersistentItem(PIN_KEY);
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
    try {
      const response = await fetch(`${API_BASE}/auth/remembered-device?deviceId=${encodeURIComponent(deviceId)}`);
      const res = await response.json();
      if (res.success && res.found && res.employee) {
        setPersistentItem(REMEMBERED_KEY, JSON.stringify(res.employee));
        if (res.hasPin) {
          setPersistentItem(HAS_PIN_KEY, 'true');
        }
        return { success: true, found: true, employee: res.employee, hasPin: Boolean(res.hasPin) };
      }
    } catch {
      // Offline fallback
    }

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
    setPersistentItem(PIN_KEY, pin);
    setPersistentItem(HAS_PIN_KEY, 'true');
    const emp = this.getRememberedEmployee() || this.getStoredEmployee();
    if (emp) {
      setPersistentItem(REMEMBERED_KEY, JSON.stringify(emp));
    }
    const deviceId = getOrCreateDeviceId();
    try {
      await fetch(`${API_BASE}/auth/set-pin`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ employeeId, pin, deviceId }),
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
