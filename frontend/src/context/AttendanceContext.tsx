import React, { useState, useEffect, useCallback, useRef } from 'react';
import type { AttendanceRecord } from '../types';
import { authService } from '../services/authService';
import { getOrCreateDeviceId, getDeviceName } from '../services/deviceService';
import { getCurrentGpsPosition, calculateDistance } from '../services/geoService';
import { API_BASE } from '../config/api';
import {
  AttendanceContext,
  type PunchState,
  type WorkMode,
  type PunchMode,
  type PunchResult,
  type ApprovalStatus,
  type PunchAuditItem,
  type BreakRecord,
  type BreakPolicyInfo,
  type EmployeeProfile,
} from './AttendanceContextValue';

type ServerPunchType = 'IN' | 'OUT' | 'BREAK_START' | 'BREAK_END' | 'SHOOT_START' | 'SHOOT_END';

const DEFAULT_EMPLOYEE: EmployeeProfile = {
  id: '',
  employeeCode: '',
  name: '',
  designation: '',
  department: '',
  avatarText: '',
  shift: 'General Shift',
  shiftTiming: '09:30 AM – 06:30 PM',
};

function punchLabel(p: any): string {
  switch (p.type) {
    case 'IN':
      return p.workMode === 'SHOOT' ? 'Punch In (On Shoot / Field)' : p.workMode === 'WFH' ? 'Punch In (Work From Home)' : 'Punch In';
    case 'SHOOT_START':
      return 'Switched to Shoot / Field';
    case 'SHOOT_END':
      return p.workMode === 'WFH' ? 'Back to Work From Home' : 'Returned to Office';
    case 'OUT':
      return 'Punch Out';
    case 'BREAK_START':
      return 'Break Started';
    case 'BREAK_END':
      return 'Resumed Work';
    default:
      return 'Punch';
  }
}

/**
 * Attendance state for the signed-in employee.
 * The server is the single source of truth: actions wait for the server to accept the punch and then
 * re-sync from GET /attendance/today. Nothing is shown as "punched in" unless the server recorded it.
 */
export const AttendanceProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [currentEmployee, setCurrentEmployee] = useState<EmployeeProfile>(() => {
    const emp = authService.getStoredEmployee();
    return emp
      ? {
          id: emp.id,
          employeeCode: emp.employeeCode,
          name: emp.name,
          designation: emp.designation,
          department: emp.department,
          avatarText: emp.avatarText,
          shift: 'General Shift',
          shiftTiming: '09:30 AM – 06:30 PM',
        }
      : DEFAULT_EMPLOYEE;
  });

  const [punchState, setPunchState] = useState<PunchState>('NOT_CLOCKED_IN');
  const [currentWorkMode, setCurrentWorkMode] = useState<WorkMode>('OFFICE');
  const [dayWorkMode, setDayWorkMode] = useState<PunchMode | null>(null);
  const [clockInTime, setClockInTime] = useState<string | null>(null);
  const [clockOutTime, setClockOutTime] = useState<string | null>(null);
  const [elapsedSeconds, setElapsedSeconds] = useState<number>(0);
  const [breakSeconds, setBreakSeconds] = useState<number>(0);
  const [breaks, setBreaks] = useState<BreakRecord[]>([]);
  const [todayPunches, setTodayPunches] = useState<PunchAuditItem[]>([]);
  const [inOfficeMinutes, setInOfficeMinutes] = useState<number>(0);
  const [outOfOfficeMinutes, setOutOfOfficeMinutes] = useState<number>(0);
  const [approvalStatus, setApprovalStatus] = useState<ApprovalStatus>('NONE');
  const [approvalType, setApprovalType] = useState<string>('NONE');
  const [isPunching, setIsPunching] = useState<boolean>(false);
  const punchingRef = useRef(false);
  const punchStateRef = useRef<PunchState>('NOT_CLOCKED_IN');
  punchStateRef.current = punchState;

  const [breakPolicy, setBreakPolicy] = useState<BreakPolicyInfo>({
    maxBreaksPerDay: 2,
    maxBreakMinutesTotal: 60,
    lunchBreakStart: '13:30',
    lunchBreakEnd: '14:15',
    teaBreakStart: '16:30',
    teaBreakEnd: '16:45',
  });

  const [officeInfo, setOfficeInfo] = useState({ name: 'Main Office', latitude: 0, longitude: 0, radiusMeters: 150 });
  const [isInOfficeGeofence, setIsInOfficeGeofence] = useState<boolean>(true);
  const [currentDistanceMeters, setCurrentDistanceMeters] = useState<number | null>(null);
  const [officeWifiConnected] = useState<boolean>(true);

  /** Re-load today's punches and totals from the server. */
  const refreshToday = useCallback(async () => {
    const emp = authService.getStoredEmployee();
    if (!emp) return;
    try {
      const res = await fetch(`${API_BASE}/attendance/today/${encodeURIComponent(emp.id)}`);
      const data = await res.json();
      if (!res.ok || !data.success) return;

      const rows: any[] = Array.isArray(data.punches) ? data.punches : []; // newest first
      const chronological = [...rows].reverse();

      setTodayPunches(
        rows.map((p: any) => ({
          id: p.id,
          type: p.type,
          workMode: p.workMode === 'SHOOT' || p.type === 'SHOOT_START' ? 'SHOOT' : 'OFFICE',
          label: punchLabel(p),
          time: p.time,
          location:
            p.workMode === 'SHOOT' || p.type === 'SHOOT_START'
              ? 'On-Location / Field'
              : p.workMode === 'WFH'
              ? 'Work From Home'
              : p.verified
              ? 'Office Geofence Verified'
              : p.distanceMeters != null
              ? `~${Math.round(Number(p.distanceMeters))}m from office`
              : 'Location unavailable',
          verified: Boolean(p.verified),
          network: p.workMode === 'SHOOT' ? 'Field' : 'Mobile',
          device: p.device || 'Mobile',
        }))
      );

      // Breaks list
      const brks: BreakRecord[] = [];
      let openBreak: BreakRecord | null = null;
      for (const p of chronological) {
        if (p.type === 'BREAK_START') {
          openBreak = { id: p.id, type: 'Break', startTime: p.time, durationMinutes: 0 };
          brks.unshift(openBreak);
        } else if (p.type === 'BREAK_END' && openBreak && p.rawTimestamp) {
          openBreak.endTime = p.time;
          const start = chronological.find((x) => x.id === openBreak!.id);
          if (start?.rawTimestamp) {
            openBreak.durationMinutes = Math.max(0, Math.round((new Date(p.rawTimestamp).getTime() - new Date(start.rawTimestamp).getTime()) / 60000));
          }
          openBreak = null;
        }
      }
      setBreaks(brks);

      setApprovalStatus((data.approvalStatus as ApprovalStatus) || 'NONE');
      setApprovalType(data.approvalType || 'NONE');
      setCurrentWorkMode(data.currentWorkMode === 'SHOOT' ? 'SHOOT' : 'OFFICE');
      setInOfficeMinutes(Number(data.inOfficeMinutes) || 0);
      setOutOfOfficeMinutes(Number(data.outOfOfficeMinutes) || 0);
      setElapsedSeconds(Math.max(0, Math.round((Number(data.totalWorkMinutes) || 0) * 60)));

      const firstIn = chronological.find((x) => x.type === 'IN' || x.type === 'SHOOT_START');
      setClockInTime(data.firstCheckIn || firstIn?.time || null);
      setDayWorkMode(
        !firstIn ? null : firstIn.type === 'SHOOT_START' || firstIn.workMode === 'SHOOT' ? 'SHOOT' : firstIn.workMode === 'WFH' ? 'WFH' : 'OFFICE'
      );

      const latest = rows[0];
      if (!latest) {
        setPunchState('NOT_CLOCKED_IN');
        setClockOutTime(null);
        setBreakSeconds(0);
      } else if (latest.type === 'OUT') {
        setPunchState('CLOCKED_OUT');
        setClockOutTime(latest.time);
        setBreakSeconds(0);
      } else if (latest.type === 'BREAK_START') {
        setPunchState('ON_BREAK');
        setClockOutTime(null);
        setBreakSeconds(latest.rawTimestamp ? Math.max(0, Math.floor((Date.now() - new Date(latest.rawTimestamp).getTime()) / 1000)) : 0);
      } else {
        setPunchState('CLOCKED_IN');
        setClockOutTime(null);
        setBreakSeconds(0);
      }
    } catch {
      // Network error: keep showing the last known server state
    }
  }, []);

  // Load office config, break policy and today's attendance on mount
  useEffect(() => {
    const emp = authService.getStoredEmployee();
    if (!emp) return;

    fetch(`${API_BASE}/company/employee-effective-policy/${encodeURIComponent(emp.id)}`)
      .then((res) => res.json())
      .then((data) => {
        if (!data.success || !data.effectivePolicy) return;
        const p = data.effectivePolicy;
        setOfficeInfo((prev) => ({
          name: p.office?.name || p.officeName || prev.name,
          latitude: Number(p.office?.latitude ?? p.officeLat) || prev.latitude,
          longitude: Number(p.office?.longitude ?? p.officeLng) || prev.longitude,
          radiusMeters: Number(p.allowedRadiusMeters ?? p.office?.radiusMeters) || prev.radiusMeters,
        }));
        setBreakPolicy({
          maxBreaksPerDay: Number(p.maxBreaksPerDay) || 2,
          maxBreakMinutesTotal: Number(p.maxBreakMinutesTotal) || 60,
          lunchBreakStart: p.lunchBreakStart || '13:30',
          lunchBreakEnd: p.lunchBreakEnd || '14:15',
          teaBreakStart: p.teaBreakStart || '16:30',
          teaBreakEnd: p.teaBreakEnd || '16:45',
        });
      })
      .catch(() => {});

    void refreshToday();

    // Re-sync when the app comes back to the foreground (e.g. after a director approves)
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refreshToday();
    };
    document.addEventListener('visibilitychange', onVisible);

    // Poll while visible so director edits (punch-time changes, approvals, rejections) show up
    // without the employee reloading the page
    const poll = setInterval(() => {
      if (document.visibilityState === 'visible' && !punchingRef.current) void refreshToday();
    }, 30000);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      clearInterval(poll);
    };
  }, [refreshToday]);

  // Live timers (display only — totals always come back from the server on refresh)
  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | undefined;
    if (punchState === 'CLOCKED_IN') {
      timer = setInterval(() => {
        setElapsedSeconds((prev) => prev + 1);
        if (currentWorkMode === 'SHOOT') setOutOfOfficeMinutes((prev) => prev + 1 / 60);
        else setInOfficeMinutes((prev) => prev + 1 / 60);
      }, 1000);
    } else if (punchState === 'ON_BREAK') {
      timer = setInterval(() => {
        // Working hours include breaks, so both the break timer and shift stopwatch keep ticking
        setBreakSeconds((prev) => prev + 1);
        setElapsedSeconds((prev) => prev + 1);
        if (currentWorkMode === 'SHOOT') setOutOfOfficeMinutes((prev) => prev + 1 / 60);
        else setInOfficeMinutes((prev) => prev + 1 / 60);
      }, 1000);
    }
    return () => {
      if (timer) clearInterval(timer);
    };
  }, [punchState, currentWorkMode]);

  /** Measure the live distance to the office (same calculation as the Punch Clock page). */
  const toggleSimulatedLocation = useCallback(async () => {
    if (!officeInfo.latitude || !officeInfo.longitude) return;
    try {
      const pos = await getCurrentGpsPosition();
      const dist = calculateDistance(pos.latitude, pos.longitude, officeInfo.latitude, officeInfo.longitude);
      setCurrentDistanceMeters(Math.round(dist));
      setIsInOfficeGeofence(dist <= officeInfo.radiusMeters);
    } catch {
      // GPS unavailable: keep "unknown" rather than showing a fake 0 m
    }
  }, [officeInfo.latitude, officeInfo.longitude, officeInfo.radiusMeters]);

  // Measure once the office coordinates are known, so the dashboard never shows a placeholder "0 m"
  useEffect(() => {
    void toggleSimulatedLocation();
  }, [toggleSimulatedLocation]);

  /**
   * Sends a punch to the server with the device's real GPS position.
   * If GPS is unavailable the location is omitted — the server then decides (it never trusts a client
   * claim of being in the office without coordinates).
   */
  const sendPunch = useCallback(
    async (punchType: ServerPunchType, extra: { workMode?: PunchMode; reason?: string } = {}): Promise<PunchResult> => {
      const emp = authService.getStoredEmployee();
      if (!emp) return { success: false, message: 'You are signed out. Please sign in again.' };
      if (punchType === 'IN' && punchStateRef.current !== 'NOT_CLOCKED_IN') {
        void refreshToday();
        return {
          success: false,
          message:
            punchStateRef.current === 'CLOCKED_OUT'
              ? 'Your shift for today is already completed. Duplicate punch-in is not allowed.'
              : 'You are already punched in for today.',
        };
      }
      if (punchingRef.current) return { success: false, message: 'Please wait — your previous punch is still being recorded.' };

      punchingRef.current = true;
      setIsPunching(true);
      try {
        let latitude: number | undefined;
        let longitude: number | undefined;
        let accuracy: number | undefined;
        try {
          const pos = await getCurrentGpsPosition();
          latitude = pos.latitude;
          longitude = pos.longitude;
          accuracy = pos.accuracy;
        } catch {
          // no GPS — send without coordinates
        }

        const res = await fetch(`${API_BASE}/attendance/punch`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            punchType,
            workMode: extra.workMode,
            reason: extra.reason,
            latitude,
            longitude,
            accuracy,
            deviceId: getOrCreateDeviceId(),
            deviceName: getDeviceName(),
          }),
        });
        const data = await res.json().catch(() => null);

        if (!res.ok || !data?.success) {
          // Something may still have changed (e.g. a duplicate punch from another tab): re-sync
          void refreshToday();
          return {
            success: false,
            message: data?.message || `Your punch was not recorded (error ${res.status}). Please try again.`,
            needsChoice: Boolean(data?.needsChoice),
            code: data?.code,
            distanceMeters: data?.distanceMeters ?? null,
            allowedRadiusMeters: data?.allowedRadiusMeters,
            allowWfh: data?.allowWfh,
          };
        }

        await refreshToday();
        return { success: true, message: data.message, approvalStatus: data.approvalStatus };
      } catch {
        return { success: false, message: 'No connection — your punch was NOT recorded. Check your internet and try again.' };
      } finally {
        punchingRef.current = false;
        setIsPunching(false);
      }
    },
    [refreshToday]
  );

  const punchIn = useCallback((mode?: PunchMode, reason?: string) => sendPunch('IN', { workMode: mode, reason }), [sendPunch]);
  const punchOut = useCallback(() => sendPunch('OUT'), [sendPunch]);
  const startShootWork = useCallback((reason?: string) => sendPunch('SHOOT_START', { reason }), [sendPunch]);
  const returnToOffice = useCallback(() => sendPunch('SHOOT_END'), [sendPunch]);
  const startBreak = useCallback((_breakType: string = 'Break') => sendPunch('BREAK_START'), [sendPunch]);
  const resumeFromBreak = useCallback(() => sendPunch('BREAK_END'), [sendPunch]);

  const resetTodayForDemo = () => {
    void refreshToday();
  };

  return (
    <AttendanceContext.Provider
      value={{
        currentEmployee,
        setCurrentEmployee,
        punchState,
        currentWorkMode,
        dayWorkMode,
        approvalStatus,
        approvalType,
        inOfficeMinutes: Math.floor(inOfficeMinutes),
        outOfOfficeMinutes: Math.floor(outOfOfficeMinutes),
        clockInTime,
        clockOutTime,
        elapsedSeconds,
        breakSeconds,
        todayPunches,
        breaks,
        breakPolicy,
        isInOfficeGeofence,
        officeName: officeInfo.name,
        currentDistanceMeters,
        officeWifiConnected,
        toggleSimulatedLocation,
        isPunching,
        punchIn,
        punchOut,
        startShootWork,
        returnToOffice,
        startBreak,
        resumeFromBreak,
        refreshToday,
        resetTodayForDemo,
        hrAttendanceList: [] as AttendanceRecord[],
      }}
    >
      {children}
    </AttendanceContext.Provider>
  );
};
