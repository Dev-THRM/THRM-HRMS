import { createContext } from 'react';
import type { AttendanceRecord } from '../types';

export type PunchState = 'NOT_CLOCKED_IN' | 'CLOCKED_IN' | 'ON_BREAK' | 'CLOCKED_OUT';
export type WorkMode = 'OFFICE' | 'SHOOT';
export type ApprovalStatus = 'NONE' | 'PENDING' | 'APPROVED' | 'REJECTED';
/** How the employee is working when punching in. */
export type PunchMode = 'OFFICE' | 'WFH' | 'SHOOT';

export interface PunchResult {
  success: boolean;
  message: string;
  /** Server refused an office punch outside the geofence / without GPS: offer WFH, Field/Shoot or a reason. */
  needsChoice?: boolean;
  code?: 'OUTSIDE_GEOFENCE' | 'GPS_UNAVAILABLE' | string;
  distanceMeters?: number | null;
  allowedRadiusMeters?: number;
  allowWfh?: boolean;
  approvalStatus?: string;
}

export interface PunchAuditItem {
  id: string;
  type: 'IN' | 'OUT' | 'BREAK_START' | 'BREAK_END' | 'SHOOT_START' | 'SHOOT_END';
  label: string;
  time: string;
  location: string;
  verified: boolean;
  network: string;
  device: string;
  workMode?: WorkMode;
}

export interface BreakRecord {
  id: string;
  type: string;
  startTime: string;
  endTime?: string;
  durationMinutes: number;
}

export interface BreakPolicyInfo {
  maxBreaksPerDay: number;
  maxBreakMinutesTotal: number;
  lunchBreakStart: string;
  lunchBreakEnd: string;
  teaBreakStart: string;
  teaBreakEnd: string;
}

export interface EmployeeProfile {
  id: string;
  employeeCode: string;
  name: string;
  designation: string;
  department: string;
  avatarText: string;
  shift: string;
  shiftTiming: string;
}

export interface AttendanceContextType {
  // Current active user
  currentEmployee: EmployeeProfile;
  setCurrentEmployee: (emp: EmployeeProfile) => void;

  // Punch Status
  punchState: PunchState;
  currentWorkMode: WorkMode;
  /** Where today's first punch-in was made from (null = not punched in yet) */
  dayWorkMode: PunchMode | null;
  approvalStatus: ApprovalStatus;
  approvalType: string;
  inOfficeMinutes: number;
  outOfOfficeMinutes: number;
  clockInTime: string | null;
  clockOutTime: string | null;
  elapsedSeconds: number;
  breakSeconds: number;
  todayPunches: PunchAuditItem[];
  breaks: BreakRecord[];
  breakPolicy: BreakPolicyInfo;

  // Geofence & Office Simulation
  isInOfficeGeofence: boolean;
  officeName: string;
  currentDistanceMeters: number | null;
  officeWifiConnected: boolean;
  toggleSimulatedLocation: () => void;

  // Actions — every action waits for the server; UI state only changes once the punch is recorded.
  isPunching: boolean;
  /** Without a mode the server uses the employee's usual one (WFH for remote staff, office otherwise) */
  punchIn: (mode?: PunchMode, reason?: string) => Promise<PunchResult>;
  punchOut: () => Promise<PunchResult>;
  startShootWork: (reason?: string) => Promise<PunchResult>;
  returnToOffice: () => Promise<PunchResult>;
  startBreak: (breakType?: string) => Promise<PunchResult>;
  resumeFromBreak: () => Promise<PunchResult>;
  refreshToday: () => Promise<void>;
  resetTodayForDemo: () => void;

  // Shared HR attendance records
  hrAttendanceList: AttendanceRecord[];
}

export const AttendanceContext = createContext<AttendanceContextType | undefined>(undefined);

