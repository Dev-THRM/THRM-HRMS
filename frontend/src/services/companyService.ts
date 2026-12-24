import { API_BASE } from '../config/api';
import { authService, type AuthenticatedEmployee } from './authService';
import { getOrCreateDeviceId, getDeviceName } from './deviceService';
import { getPersistentItem, setPersistentItem, removePersistentItem } from '../utils/persistentStorage';

export interface CompanyConfig {
  companyId: string;
  companyName?: string | null;
  companyCode?: string | null;
  /** Version of the uploaded company logo (changes on every upload), or null when there is none. */
  logoVersion?: number | null;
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
  breakType?: 'FIXED' | 'FLEXIBLE';
  lunchBreakStart?: string;
  lunchBreakEnd?: string;
  teaBreakStart?: string;
  teaBreakEnd?: string;
  minHalfDayHours: number;
  minFullDayHours: number;
  allowWfh: boolean;
  maxWfhDaysMonthly: number;
  requireWfhApproval: boolean;
  casualLeaveQuota: number;
  sickLeaveQuota: number;
  paidLeaveQuota: number;
  requireDocApprovalBeforePunch?: boolean;
  /** Company setting: offer On Shoot / Field on the punch screen (default on) */
  allowShootMode?: boolean;
  /** Company setting: office staff can pick WFH, and remote staff the office, when punching in (default off) */
  allowWorkModeChoice?: boolean;
  office?: {
    name?: string;
    address?: string;
    latitude?: number;
    longitude?: number;
    radiusMeters?: number;
  };
  officeLat?: number;
  officeLng?: number;
  leaveBalances?: {
    casual: number;
    sick: number;
    /** PL left this month (monthly limit, no carry forward) */
    paid: number;
    /** PL allowed this month */
    paidMonthAllowance?: number;
    total: number;
    /** Working days absent without approved leave this year (counted as leave) */
    absentDays?: number;
    /** Of those, days paid from the month's PL */
    absentCoveredByPaid?: number;
    /** Of those, days beyond the month's PL (loss of pay) */
    absentUnpaid?: number;
    /** Paid half days allowed each month */
    halfDayMonthAllowance?: number;
    /** Paid half days left this month */
    halfDaysLeft?: number;
    /** Half days beyond the allowance this year (half a day's pay each) */
    halfDaysUnpaid?: number;
  };
}

export interface DashboardKPI {
  totalEmployees: number;
  presentToday: number;
  onShootToday?: number;
  onBreakToday?: number;
  lateToday: number;
  halfDaysToday: number;
  onLeaveToday: number;
  wfhToday: number;
  absentToday: number;
  onTimeRate: string;
}

export interface EmployeeRosterItem {
  id: string;
  employeeCode: string;
  name: string;
  email: string;
  phone?: string | null;
  department: string;
  designation: string;
  policyTierCode: string;
  tierName: string;
  shiftStart: string;
  shiftEnd: string;
  registeredDeviceName?: string | null;
  registeredDeviceId?: string | null;
  registeredDeviceCount?: number;
  registeredDevices?: { id: string; name: string }[];
  todayAttendance: {
    status: 'PRESENT' | 'LATE' | 'HALF_DAY' | 'WFH' | 'ON_LEAVE' | 'NOT_IN' | 'ON_BREAK' | 'ON_SHOOT' | 'ABSENT';
    checkIn: string | null;
    checkOut: string | null;
    totalWorkMinutes: number;
    totalBreakMinutes?: number;
    /** Break minutes beyond the allowance today (0 when within it) */
    breakOverMinutes?: number;
    inOfficeMinutes?: number;
    outOfOfficeMinutes?: number;
    inOfficeHours?: string;
    outOfOfficeHours?: string;
    currentWorkMode?: 'OFFICE' | 'SHOOT';
    hoursWorked: string;
    isLate: boolean;
    isHalfDay: boolean;
    isWfh: boolean;
    deviceUsed?: string | null;
    distanceMeters?: number | null;
    breakPolicy?: {
      breakType?: 'FIXED' | 'FLEXIBLE';
      maxBreaksPerDay: number;
      maxBreakMinutesTotal: number;
      lunchBreakStart: string;
      lunchBreakEnd: string;
      teaBreakStart: string;
      teaBreakEnd: string;
      breakWindows?: { label: string; start: string; end: string }[];
    };
  };
  monthlyMetrics: {
    daysPresent: number;
    halfDaysCount: number;
    totalHours: number;
    wfhDaysUsed: number;
    maxWfhAllowed: number;
    leavesTaken: {
      casual: number;
      sick: number;
      paid: number;
      unpaid: number;
      halfDay: number;
      total: number;
      /** Working days absent without approved leave this year (counted as leave) */
      absentDays?: number;
      /** Of those, days paid from the month's PL */
      absentCoveredByPaid?: number;
      /** Of those, days beyond the month's PL (loss of pay) */
      absentUnpaid?: number;
    };
    leaveQuotas: {
      casual: number;
      sick: number;
      /** PL for the year */
      paid: number;
      /** PL allowed this month */
      paidMonthly?: number;
      /** Paid half days allowed each month */
      halfDaysMonthly?: number;
      total: number;
    };
    leaveBalance: {
      casual: number;
      sick: number;
      paid: number;
      /** Paid half days left this month */
      halfDays?: number;
      total: number;
    };
  };
}

export interface CompanyLeaveRecord {
  id: string;
  company_id: string;
  employee_id: string;
  leave_type: 'CASUAL' | 'SICK' | 'PAID' | 'UNPAID' | 'HALF_DAY';
  start_date: string;
  end_date: string;
  days_count: number;
  is_half_day: number | boolean;
  half_day_session?: 'FIRST_HALF' | 'SECOND_HALF' | null;
  reason?: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  approval_token?: string;
  created_formatted: string;
  employee_name: string;
  employee_code: string;
  department: string;
  designation: string;
}

export interface RecordLeavePayload {
  companyId?: string;
  employeeId: string;
  leaveType: 'CASUAL' | 'SICK' | 'PAID' | 'UNPAID' | 'HALF_DAY';
  startDate: string;
  endDate?: string;
  daysCount?: number;
  isHalfDay?: boolean;
  halfDaySession?: 'FIRST_HALF' | 'SECOND_HALF';
  reason?: string;
  status?: 'APPROVED' | 'PENDING' | 'REJECTED';
}

export interface AdminDashboardOverview {
  kpi: DashboardKPI;
  roster: EmployeeRosterItem[];
}

export interface MonthDayPunch {
  id: string;
  time: string;
  type: string;
  workMode: string;
  distanceMeters: number | null;
  verified: boolean;
  device: string | null;
  reason: string | null;
}

export interface MonthDayAttendance {
  dayNumber: number;
  date: string;
  dayOfWeek: number;
  dayOfWeekShort: string;
  status: 'PRESENT' | 'ABSENT' | 'ON_LEAVE' | 'HALF_DAY' | 'WEEK_OFF' | 'SHOOT' | 'UPCOMING';
  statusBadgeLabel: string;
  isToday: boolean;
  isPast: boolean;
  isFuture: boolean;
  isSunday: boolean;
  isLate: boolean;
  isShoot: boolean;
  isWfh?: boolean;
  isHoliday?: boolean;
  hasPunchError: boolean;
  firstCheckIn: string | null;
  lastCheckOut: string | null;
  totalWorkMinutes: number;
  inOfficeMinutes: number;
  outOfOfficeMinutes: number;
  approvalStatus: string | null;
  approvalType: string | null;
  approvalNotes: string | null;
  punches: MonthDayPunch[];
}

export interface MonthlyAttendanceSummary {
  daysPresent: number;
  daysAbsent: number;
  shootDays: number;
  leaveDays: number;
  halfDays: number;
  weekOffs: number;
  totalWorkHours: number;
  inOfficeHours: number;
  shootHours: number;
  avgDailyHours: number;
  onTimeRate: string;
  pendingRegularizationCount: number;
  lateCutoff?: string;
  gracePeriodMinutes?: number;
}

export interface MonthlyAttendanceResponse {
  success: boolean;
  year: number;
  month: number;
  monthName: string;
  employee: {
    id: string;
    name: string;
    employeeCode: string;
    department: string;
    designation: string;
    email?: string;
  };
  days: MonthDayAttendance[];
  summary: MonthlyAttendanceSummary;
  message?: string;
}

export interface PolicyTier {
  id?: string;
  companyId?: string;
  tierCode: 'FULL_TIME' | 'INTERN' | 'DIRECTOR' | string;
  tierName: string;
  description: string;
  shiftType: 'FIXED' | 'FLEXIBLE';
  shiftStartTime: string;
  shiftEndTime: string;
  gracePeriodMinutes: number;
  minHalfDayHours: number;
  minFullDayHours: number;
  geofenceEnforced: boolean;
  allowedRadiusMeters: number;
  maxDevicesPerEmployee: number;
  allowDeviceResetByEmployee: boolean;
  allowWfh: boolean;
  maxWfhDaysMonthly: number;
  requireWfhApproval: boolean;
  maxBreaksPerDay: number;
  maxBreakMinutesTotal: number;
  breakType?: 'FIXED' | 'FLEXIBLE';
  lunchBreakStart?: string;
  lunchBreakEnd?: string;
  teaBreakStart?: string;
  teaBreakEnd?: string;
  /** Windows for breaks 3..6 */
  extraBreakWindows?: { start: string; end: string }[];
  /** Windows that apply, one per allowed break (effective policy only) */
  breakWindows?: { label: string; start: string; end: string }[];
  casualLeaveQuota: number;
  sickLeaveQuota: number;
  paidLeaveQuota: number;
  /** Paid half days allowed each month without approved leave (0 = every one is deducted) */
  halfDaysAllowedMonthly?: number;
  requireDocApprovalBeforePunch?: boolean;
  /** Company setting: offer On Shoot / Field on the punch screen (default on) */
  allowShootMode?: boolean;
  /** Company setting: office staff can pick WFH, and remote staff the office, when punching in (default off) */
  allowWorkModeChoice?: boolean;
  /** Effective policy only: remote staff, whose usual punch-in is Work From Home */
  wfhOnly?: boolean;
  office?: {
    name?: string;
    address?: string;
    latitude?: number;
    longitude?: number;
    radiusMeters?: number;
  };
  officeLat?: number;
  officeLng?: number;
  leaveBalances?: {
    casual: number;
    sick: number;
    /** PL left this month (monthly limit, no carry forward) */
    paid: number;
    /** PL allowed this month */
    paidMonthAllowance?: number;
    total: number;
  };
}

export interface CompanyEmployee {
  id: string;
  employeeCode: string;
  name: string;
  email: string;
  phone?: string | null;
  department: string;
  designation: string;
  role: string;
  policyTierCode: string;
  shiftName?: string;
  /** The shift that applies: the employee's custom timings, or their tier's */
  shiftStart?: string;
  shiftEnd?: string;
  /** True when the employee has their own timings instead of following the tier */
  customShift?: boolean;
  registeredDeviceName?: string | null;
  registeredDeviceId?: string | null;
  registeredDeviceCount?: number;
  registeredDevices?: { id: string; name: string }[];
  initialPassword?: string;
}

export interface OnboardEmployeePayload {
  name: string;
  email: string;
  phone?: string;
  department?: string;
  designation?: string;
  policyTierCode: string;
  shiftStart?: string;
  shiftEnd?: string;
  initialPassword?: string;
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
  phone?: string | null;
  role: 'ADMIN';
}

const COMPANY_TOKEN_KEY = 'thrm_company_token';
const COMPANY_DATA_KEY = 'thrm_company_data';
const COMPANY_ADMIN_KEY = 'thrm_company_admin';

export const companyService = {
  getToken(): string | null {
    return getPersistentItem(COMPANY_TOKEN_KEY);
  },

  getStoredCompany(): RegisteredCompany | null {
    const raw = getPersistentItem(COMPANY_DATA_KEY);
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  },

  getStoredAdmin(): CompanyAdmin | null {
    const raw = getPersistentItem(COMPANY_ADMIN_KEY);
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  },

  saveCompanySession(token: string, company: RegisteredCompany, admin: CompanyAdmin, pin?: string, hasPin?: boolean) {
    setPersistentItem(COMPANY_TOKEN_KEY, token);
    setPersistentItem(COMPANY_DATA_KEY, JSON.stringify(company));
    setPersistentItem(COMPANY_ADMIN_KEY, JSON.stringify(admin));

    const adminEmployee: AuthenticatedEmployee = {
      id: admin.id || company.id,
      employeeCode: 'ADMIN',
      name: admin.name || 'Company Director',
      email: admin.email,
      phone: admin.phone || '',
      department: 'Direction & Management',
      designation: 'Company Director & Owner',
      avatarText: (admin.name || 'CD').split(' ').map((n) => n[0]).join('').substring(0, 2).toUpperCase(),
      companyId: company.id,
      role: 'ADMIN',
    };
    void pin;
    authService.saveSession(token, adminEmployee, hasPin);
  },

  logoutCompany() {
    removePersistentItem(COMPANY_TOKEN_KEY);
    removePersistentItem(COMPANY_DATA_KEY);
    removePersistentItem(COMPANY_ADMIN_KEY);
    authService.logout();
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
        // No session after registering: the owner signs in from the Admin Sign In page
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

  /** Email a 6-digit verification code to the registering admin. */
  async sendRegistrationCode(email: string, name: string): Promise<{ success: boolean; message: string }> {
    try {
      const response = await fetch(`${API_BASE}/company/register/send-code`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, name }),
      });
      const res = await response.json().catch(() => ({}));
      return { success: Boolean(response.ok && res.success), message: res.message || 'Could not send the verification code.' };
    } catch {
      return { success: false, message: 'Could not connect to backend server at ' + API_BASE };
    }
  },

  /** Confirm the emailed verification code. */
  async verifyRegistrationCode(email: string, code: string): Promise<{ success: boolean; message: string }> {
    try {
      const response = await fetch(`${API_BASE}/company/register/verify-code`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, code }),
      });
      const res = await response.json().catch(() => ({}));
      return { success: Boolean(response.ok && res.success), message: res.message || 'Verification failed.' };
    } catch {
      return { success: false, message: 'Could not connect to backend server at ' + API_BASE };
    }
  },

  /**
   * Login as company administrator
   */
  async loginCompany(email: string, password: string): Promise<{ success: boolean; message: string; company?: RegisteredCompany; admin?: CompanyAdmin; hasPin?: boolean }> {
    try {
      const deviceId = getOrCreateDeviceId();
      const deviceName = getDeviceName();
      const response = await fetch(`${API_BASE}/company/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password, deviceId, deviceName }),
      });

      const res = await response.json();

      if (response.ok && res.success) {
        this.saveCompanySession(res.token, res.company, res.admin, undefined, Boolean(res.hasPin));
        return { 
          success: true, 
          message: res.message, 
          company: res.company, 
          admin: res.admin,
          hasPin: Boolean(res.hasPin),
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

  /** Director: upload or replace the company logo (PNG, JPG or WEBP, max 1 MB). */
  async uploadCompanyLogo(file: File): Promise<{ success: boolean; message: string; logoVersion?: number | null }> {
    try {
      const body = new FormData();
      body.append('file', file);
      const response = await fetch(`${API_BASE}/company/logo`, { method: 'POST', body });
      const res = await response.json().catch(() => null);
      return res || { success: false, message: 'Could not upload the logo.' };
    } catch {
      return { success: false, message: 'Could not connect to backend server.' };
    }
  },

  /** Director: remove the company logo (headers go back to the initials). */
  async removeCompanyLogo(): Promise<{ success: boolean; message: string }> {
    try {
      const response = await fetch(`${API_BASE}/company/logo`, { method: 'DELETE' });
      const res = await response.json().catch(() => null);
      return res || { success: false, message: 'Could not remove the logo.' };
    } catch {
      return { success: false, message: 'Could not connect to backend server.' };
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

  /**
   * Fetch all Policy Tiers for Company (Full-time, Interns, Directors)
   */
  async getPolicyTiers(companyId: string = 'default'): Promise<{ success: boolean; tiers: PolicyTier[]; message?: string }> {
    try {
      const response = await fetch(`${API_BASE}/company/policies/${encodeURIComponent(companyId)}`);
      const res = await response.json();
      return res;
    } catch {
      return { success: false, tiers: [], message: 'Could not fetch policy tiers.' };
    }
  },

  /**
   * Update a specific Policy Tier
   */
  async updatePolicyTier(companyId: string, tierCode: string, data: Partial<PolicyTier>): Promise<{ success: boolean; tier?: PolicyTier; message: string }> {
    try {
      const response = await fetch(`${API_BASE}/company/policies/${encodeURIComponent(companyId)}/${encodeURIComponent(tierCode)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });
      const res = await response.json();
      return res;
    } catch {
      return { success: false, message: 'Could not update policy tier.' };
    }
  },

  /**
   * Get all Employees of a Company with their assigned policy tiers
   */
  async getCompanyEmployees(companyId: string = 'default'): Promise<{ success: boolean; employees: CompanyEmployee[]; message?: string }> {
    try {
      const response = await fetch(`${API_BASE}/company/employees/${encodeURIComponent(companyId)}`);
      const res = await response.json();
      return res;
    } catch {
      return { success: false, employees: [], message: 'Could not fetch employees.' };
    }
  },

  /**
   * Assign Policy Tier or Custom Shift to an Employee
   */
  async updateEmployeePolicy(employeeId: string, data: { policyTierCode: string; shiftName?: string; shiftStart?: string; shiftEnd?: string; useTierShift?: boolean }): Promise<{ success: boolean; message: string }> {
    try {
      const response = await fetch(`${API_BASE}/company/employee-policy/${encodeURIComponent(employeeId)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });
      const res = await response.json();
      return res;
    } catch {
      return { success: false, message: 'Could not update employee policy.' };
    }
  },

  /**
   * Get the Effective Policy for an Employee (used by punch clock & dashboard)
   */
  async getEmployeeEffectivePolicy(employeeId: string, companyId?: string): Promise<{ success: boolean; effectivePolicy: PolicyTier; employee?: any; message?: string }> {
    try {
      const url = companyId
        ? `${API_BASE}/company/employee-effective-policy/${encodeURIComponent(employeeId)}?companyId=${encodeURIComponent(companyId)}`
        : `${API_BASE}/company/employee-effective-policy/${encodeURIComponent(employeeId)}`;
      const response = await fetch(url);
      const res = await response.json();
      return res;
    } catch {
      return { success: false, effectivePolicy: null as any, message: 'Could not fetch effective policy.' };
    }
  },

  /**
   * Onboard / Register New Employee by Company Admin
   */
  async createCompanyEmployee(companyId: string, data: OnboardEmployeePayload): Promise<{
    success: boolean;
    employee?: CompanyEmployee;
    emailSent?: boolean;
    emailError?: string;
    changePasswordUrl?: string;
    message: string;
  }> {
    try {
      const response = await fetch(`${API_BASE}/company/employees/create`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ companyId, ...data }),
      });
      const res = await response.json();
      return res;
    } catch {
      return { success: false, message: 'Could not onboard employee.' };
    }
  },

  /**
   * Reset / Clear Employee Device Binding
   */
  async resetEmployeeDevice(employeeId: string): Promise<{ success: boolean; message: string }> {
    try {
      const response = await fetch(`${API_BASE}/company/employees/reset-device/${encodeURIComponent(employeeId)}`, {
        method: 'POST',
      });
      const res = await response.json();
      return res;
    } catch {
      return { success: false, message: 'Could not reset employee device.' };
    }
  },

  /**
   * Delete & Offboard Employee (Admin & Directors only: Fired or Resigned)
   */
  async deleteEmployee(employeeId: string, reason?: string, notes?: string): Promise<{
    success: boolean;
    message: string;
    deletedEmployee?: { id: string; name: string; employeeCode: string; email: string };
  }> {
    try {
      const response = await fetch(`${API_BASE}/company/employees/${encodeURIComponent(employeeId)}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason, notes }),
      });
      const res = await response.json();
      return res;
    } catch {
      return { success: false, message: 'Could not delete employee. Please check connection and try again.' };
    }
  },

  /**
   * Get Comprehensive Admin Dashboard Overview (KPIs, live attendance, shift timings, leave ledger)
   */
  async getCompanyDashboardOverview(companyId: string = 'default', date?: string): Promise<{
    success: boolean;
    selectedDate?: string;
    isToday?: boolean;
    availableDates?: string[];
    kpi?: DashboardKPI;
    roster?: EmployeeRosterItem[];
    message?: string;
  }> {
    try {
      const url = new URL(`${API_BASE}/company/dashboard/overview/${encodeURIComponent(companyId)}`);
      if (date) {
        url.searchParams.set('date', date);
      }
      const response = await fetch(url.toString());
      const res = await response.json();
      return res;
    } catch {
      return { success: false, message: 'Could not load admin dashboard overview.' };
    }
  },

  /**
   * Get Leave Records & History for Company
   */
  async getCompanyLeaves(companyId: string = 'default'): Promise<{
    success: boolean;
    leaves: CompanyLeaveRecord[];
    message?: string;
  }> {
    try {
      const response = await fetch(`${API_BASE}/company/leaves/${encodeURIComponent(companyId)}`);
      const res = await response.json();
      return res;
    } catch {
      return { success: false, leaves: [], message: 'Could not fetch leave records.' };
    }
  },

  /**
   * Record or Grant Leave / Half-Day for an Employee
   */
  async recordCompanyLeave(data: RecordLeavePayload): Promise<{
    success: boolean;
    message: string;
    leaveId?: string;
  }> {
    try {
      const response = await fetch(`${API_BASE}/company/leaves/record`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });
      const res = await response.json();
      return res;
    } catch {
      return { success: false, message: 'Could not record employee leave.' };
    }
  },

  /**
   * Update an existing Leave / Half-Day record (Directors/Admin only)
   */
  async updateCompanyLeave(
    leaveId: string,
    data: Partial<RecordLeavePayload>
  ): Promise<{ success: boolean; message: string }> {
    try {
      const response = await fetch(`${API_BASE}/company/leaves/${encodeURIComponent(leaveId)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });
      return await response.json();
    } catch {
      return { success: false, message: 'Could not update leave record.' };
    }
  },

  /**
   * Remove / Cancel Leave Record
   */
  async deleteCompanyLeave(leaveId: string): Promise<{
    success: boolean;
    message: string;
  }> {
    try {
      const response = await fetch(`${API_BASE}/company/leaves/${encodeURIComponent(leaveId)}`, {
        method: 'DELETE',
      });
      const res = await response.json();
      return res;
    } catch {
      return { success: false, message: 'Could not delete leave record.' };
    }
  },

  /**
   * Fetch complete monthly attendance calendar & day ledger for employee or director
   */
  async getMonthlyAttendance(employeeId: string, year?: number, month?: number): Promise<MonthlyAttendanceResponse> {
    try {
      const url = new URL(`${API_BASE}/attendance/month/${encodeURIComponent(employeeId)}`);
      if (year) url.searchParams.set('year', String(year));
      if (month) url.searchParams.set('month', String(month));
      const response = await fetch(url.toString());
      const res = await response.json();
      return res;
    } catch {
      return {
        success: false,
        year: year || new Date().getFullYear(),
        month: month || (new Date().getMonth() + 1),
        monthName: '',
        employee: { id: employeeId, name: '', employeeCode: '', department: '', designation: '' },
        days: [],
        summary: {
          daysPresent: 0,
          daysAbsent: 0,
          shootDays: 0,
          leaveDays: 0,
          halfDays: 0,
          weekOffs: 0,
          totalWorkHours: 0,
          inOfficeHours: 0,
          shootHours: 0,
          avgDailyHours: 0,
          onTimeRate: '100%',
          pendingRegularizationCount: 0,
        },
        message: 'Could not connect to attendance service.'
      };
    }
  },
};

