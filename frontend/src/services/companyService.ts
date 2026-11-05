export interface CompanyConfig {
  companyId: string;
  officeName: string;
  officeAddress: string;
  latitude: number;
  longitude: number;
  geofenceRadiusMeters: number;
  maxDevicesPerEmployee: number;
  allowDeviceResetByEmployee: boolean;
  shiftStartTime: string;
  shiftEndTime: string;
  gracePeriodMinutes: number;
  maxBreaksPerDay: number;
  maxBreakMinutesTotal: number;
  minHalfDayHours: number;
  minFullDayHours: number;
  allowWfh: boolean;
  maxWfhDaysMonthly: number;
  requireWfhApproval: boolean;
  casualLeaveQuota: number;
  sickLeaveQuota: number;
  paidLeaveQuota: number;
}

export interface RegisteredCompany {
  id: string;
  name: string;
  code: string;
  adminEmail: string;
  phone?: string;
  address?: string;
  latitude?: number;
  longitude?: number;
  radiusMeters?: number;
}

export interface CompanyAdmin {
  id: string;
  employeeCode?: string;
  name: string;
  email: string;
  role: 'ADMIN';
}

const API_BASE = 'http://localhost:5000/api';
const COMPANY_TOKEN_KEY = 'thrm_company_token';
const COMPANY_DATA_KEY = 'thrm_company_data';
const COMPANY_ADMIN_KEY = 'thrm_company_admin';

export const companyService = {
  getToken(): string | null {
    return localStorage.getItem(COMPANY_TOKEN_KEY);
  },

  getStoredCompany(): RegisteredCompany | null {
    const raw = localStorage.getItem(COMPANY_DATA_KEY);
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  },

  getStoredAdmin(): CompanyAdmin | null {
    const raw = localStorage.getItem(COMPANY_ADMIN_KEY);
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  },

  saveCompanySession(token: string, company: RegisteredCompany, admin: CompanyAdmin) {
    localStorage.setItem(COMPANY_TOKEN_KEY, token);
    localStorage.setItem(COMPANY_DATA_KEY, JSON.stringify(company));
    localStorage.setItem(COMPANY_ADMIN_KEY, JSON.stringify(admin));
  },

  logoutCompany() {
    localStorage.removeItem(COMPANY_TOKEN_KEY);
    localStorage.removeItem(COMPANY_DATA_KEY);
    localStorage.removeItem(COMPANY_ADMIN_KEY);
  },

  /**
   * Register a new company and administrator
   */
  async registerCompany(data: {
    companyName: string;
    companyCode?: string;
    adminName: string;
    adminEmail: string;
    adminPassword: string;
    phone?: string;
    address?: string;
    latitude?: number;
    longitude?: number;
    radiusMeters?: number;
  }): Promise<{ success: boolean; message: string; company?: RegisteredCompany; admin?: CompanyAdmin }> {
    try {
      const response = await fetch(`${API_BASE}/company/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });

      const res = await response.json();

      if (response.ok && res.success) {
        this.saveCompanySession(res.token, res.company, res.admin);
        return { 
          success: true, 
          message: res.message, 
          company: res.company, 
          admin: res.admin 
        };
      }

      return { success: false, message: res.message || 'Company registration failed.' };
    } catch {
      return { success: false, message: 'Could not connect to backend server at ' + API_BASE };
    }
  },

  /**
   * Login as company administrator
   */
  async loginCompany(email: string, password: string): Promise<{ success: boolean; message: string; company?: RegisteredCompany; admin?: CompanyAdmin }> {
    try {
      const response = await fetch(`${API_BASE}/company/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });

      const res = await response.json();

      if (response.ok && res.success) {
        this.saveCompanySession(res.token, res.company, res.admin);
        return { 
          success: true, 
          message: res.message, 
          company: res.company, 
          admin: res.admin 
        };
      }

      return { success: false, message: res.message || 'Company login failed.' };
    } catch {
      return { success: false, message: 'Could not connect to backend server at ' + API_BASE };
    }
  },

  /**
   * Lookup company by code
   */
  async lookupCompany(code: string): Promise<{ success: boolean; company?: any; message?: string }> {
    try {
      const response = await fetch(`${API_BASE}/company/lookup/${encodeURIComponent(code)}`);
      const res = await response.json();
      return res;
    } catch {
      return { success: false, message: 'Failed to look up company.' };
    }
  },

  /**
   * Load company configuration & workplace policies
   */
  async getCompanyConfig(companyId: string = 'default'): Promise<{ success: boolean; config?: CompanyConfig; message?: string }> {
    try {
      const response = await fetch(`${API_BASE}/company/config/${encodeURIComponent(companyId)}`);
      const res = await response.json();
      return res;
    } catch {
      return { success: false, message: 'Could not connect to backend server.' };
    }
  },

  /**
   * Save company configuration & workplace policies
   */
  async updateCompanyConfig(companyId: string, data: Partial<CompanyConfig>): Promise<{ success: boolean; message: string; config?: CompanyConfig }> {
    try {
      const response = await fetch(`${API_BASE}/company/config/${encodeURIComponent(companyId)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });
      const res = await response.json();
      return res;
    } catch {
      return { success: false, message: 'Could not connect to backend server.' };
    }
  },
};

