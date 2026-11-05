export type EmployeeStatus = 'Active' | 'On Leave' | 'Probation' | 'Terminated';

export interface Employee {
  id: string;
  employeeCode: string;
  name: string;
  email: string;
  phone: string;
  department: string;
  designation: string;
  role: 'Admin' | 'HR Manager' | 'Team Lead' | 'Employee';
  status: EmployeeStatus;
  joinDate: string;
  avatarUrl?: string;
  location: string;
  workMode: 'On-Site' | 'Remote' | 'Hybrid';
}

export type AttendanceStatus = 'Present' | 'Late' | 'Half-Day' | 'Absent' | 'On Leave';

export interface AttendanceRecord {
  id: string;
  employeeId: string;
  employeeName: string;
  date: string;
  checkIn: string;
  checkOut: string | null;
  workingHours: string;
  status: AttendanceStatus;
  shift: string;
}

export type LeaveType = 'Casual Leave' | 'Sick Leave' | 'Earned Leave' | 'Maternity/Paternity' | 'Comp-Off';
export type LeaveStatus = 'Pending' | 'Approved' | 'Rejected';

export interface LeaveRequest {
  id: string;
  employeeId: string;
  employeeName: string;
  avatarUrl?: string;
  leaveType: LeaveType;
  startDate: string;
  endDate: string;
  totalDays: number;
  reason: string;
  appliedOn: string;
  status: LeaveStatus;
}

export interface PayrollRecord {
  id: string;
  employeeId: string;
  employeeName: string;
  designation: string;
  month: string;
  basicSalary: number;
  hra: number;
  allowances: number;
  deductions: number;
  netSalary: number;
  paymentStatus: 'Paid' | 'Processing' | 'Pending';
  paymentDate?: string;
}

export interface DepartmentMetric {
  id: string;
  name: string;
  headName: string;
  employeeCount: number;
  openPositions: number;
}
