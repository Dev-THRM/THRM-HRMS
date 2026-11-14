import { createContext } from 'react';
import type { AttendanceRecord } from '../types';

export type PunchState = 'NOT_CLOCKED_IN' | 'CLOCKED_IN' | 'ON_BREAK' | 'CLOCKED_OUT';

export interface PunchAuditItem {
  id: string;
  type: 'IN' | 'OUT' | 'BREAK_START' | 'BREAK_END';
  label: string;
  time: string;
  location: string;
  verified: boolean;
  network: string;
  device: string;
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
  currentDistanceMeters: number;
  officeWifiConnected: boolean;
  toggleSimulatedLocation: () => void;

  // Actions
  punchIn: (isRemote?: boolean, note?: string) => { success: boolean; message: string };
  punchOut: () => { success: boolean; message: string };
  startBreak: (breakType?: string) => void;
  resumeFromBreak: () => void;
  resetTodayForDemo: () => void;

  // Shared HR attendance records
  hrAttendanceList: AttendanceRecord[];
}

export const AttendanceContext = createContext<AttendanceContextType | undefined>(undefined);

