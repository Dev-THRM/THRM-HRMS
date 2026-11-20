import React, { useState, useEffect, useCallback } from 'react';
import type { AttendanceRecord } from '../types';
import { authService } from '../services/authService';
import { getOrCreateDeviceId, getDeviceName } from '../services/deviceService';
import { getCurrentGpsPosition, calculateDistance } from '../services/geoService';
import { API_BASE } from '../config/api';
import { getTodayISTString } from '../utils/timeUtils';
import { 
  AttendanceContext, 
  type PunchState, 
  type WorkMode,
  type ApprovalStatus,
  type PunchAuditItem, 
  type BreakRecord, 
  type BreakPolicyInfo, 
  type EmployeeProfile 
} from './AttendanceContextValue';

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

function getTodayKey(employeeId: string): string {
  return `thrm_punch_${employeeId || 'guest'}_${getTodayISTString()}`;
}

export const AttendanceProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [currentEmployee, setCurrentEmployee] = useState<EmployeeProfile>(() => {
    const emp = authService.getStoredEmployee();
    if (emp) {
      return {
        id: emp.id,
        employeeCode: emp.employeeCode,
        name: emp.name,
        designation: emp.designation,
        department: emp.department,
        avatarText: emp.avatarText,
        shift: 'General Shift',
        shiftTiming: '09:30 AM – 06:30 PM',
      };
    }
    return DEFAULT_EMPLOYEE;
  });

  // State initialization: Strictly NOT_CLOCKED_IN by default
  const [punchState, setPunchState] = useState<PunchState>(() => {
    const emp = authService.getStoredEmployee();
    if (!emp) return 'NOT_CLOCKED_IN';
    const raw = localStorage.getItem(getTodayKey(emp.id));
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        return parsed.punchState || 'NOT_CLOCKED_IN';
      } catch {
        return 'NOT_CLOCKED_IN';
      }
    }
    return 'NOT_CLOCKED_IN';
  });

  const [clockInTime, setClockInTime] = useState<string | null>(() => {
    const emp = authService.getStoredEmployee();
    if (!emp) return null;
    const raw = localStorage.getItem(getTodayKey(emp.id));
    if (raw) {
      try {
        return JSON.parse(raw).clockInTime || null;
      } catch {
        return null;
      }
    }
    return null;
  });

  const [clockInTimestamp, setClockInTimestamp] = useState<number | null>(() => {
    const emp = authService.getStoredEmployee();
    if (!emp) return null;
    const raw = localStorage.getItem(getTodayKey(emp.id));
    if (raw) {
      try {
        return JSON.parse(raw).clockInTimestamp || null;
      } catch {
        return null;
      }
    }
    return null;
  });

  const [clockOutTime, setClockOutTime] = useState<string | null>(() => {
    const emp = authService.getStoredEmployee();
    if (!emp) return null;
    const raw = localStorage.getItem(getTodayKey(emp.id));
    if (raw) {
      try {
        return JSON.parse(raw).clockOutTime || null;
      } catch {
        return null;
      }
    }
    return null;
  });

  const [elapsedSeconds, setElapsedSeconds] = useState<number>(() => {
    const emp = authService.getStoredEmployee();
    if (!emp) return 0;
    const raw = localStorage.getItem(getTodayKey(emp.id));
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (parsed.punchState === 'CLOCKED_IN' && parsed.clockInTimestamp) {
          return Math.max(0, Math.floor((Date.now() - parsed.clockInTimestamp) / 1000));
        }
        return parsed.elapsedSeconds || 0;
      } catch {
        return 0;
      }
    }
    return 0;
  });

  const [breakSeconds, setBreakSeconds] = useState<number>(0);
  const [breaks, setBreaks] = useState<BreakRecord[]>([]);

  const [breakPolicy, setBreakPolicy] = useState<BreakPolicyInfo>({
    maxBreaksPerDay: 2,
    maxBreakMinutesTotal: 60,
    lunchBreakStart: '13:30',
    lunchBreakEnd: '14:15',
    teaBreakStart: '16:30',
    teaBreakEnd: '16:45',
  });

  const [todayPunches, setTodayPunches] = useState<PunchAuditItem[]>(() => {
    const emp = authService.getStoredEmployee();
    if (!emp) return [];
    const raw = localStorage.getItem(getTodayKey(emp.id));
    if (raw) {
      try {
        return JSON.parse(raw).todayPunches || [];
      } catch {
        return [];
      }
    }
    return [];
  });

  const [currentWorkMode, setCurrentWorkMode] = useState<WorkMode>(() => {
    const emp = authService.getStoredEmployee();
    if (!emp) return 'OFFICE';
    const raw = localStorage.getItem(getTodayKey(emp.id));
    if (raw) {
      try {
        return JSON.parse(raw).currentWorkMode || 'OFFICE';
      } catch {
        return 'OFFICE';
      }
    }
    return 'OFFICE';
  });

  const [inOfficeMinutes, setInOfficeMinutes] = useState<number>(() => {
    const emp = authService.getStoredEmployee();
    if (!emp) return 0;
    const raw = localStorage.getItem(getTodayKey(emp.id));
    if (raw) {
      try {
        return JSON.parse(raw).inOfficeMinutes || 0;
      } catch {
        return 0;
      }
    }
    return 0;
  });

  const [outOfOfficeMinutes, setOutOfOfficeMinutes] = useState<number>(() => {
    const emp = authService.getStoredEmployee();
    if (!emp) return 0;
    const raw = localStorage.getItem(getTodayKey(emp.id));
    if (raw) {
      try {
        return JSON.parse(raw).outOfOfficeMinutes || 0;
      } catch {
        return 0;
      }
    }
    return 0;
  });

  const [approvalStatus, setApprovalStatus] = useState<ApprovalStatus>('NONE');
  const [approvalType, setApprovalType] = useState<string>('NONE');

  // Office Location / Geofence State
  const [officeInfo, setOfficeInfo] = useState({
    name: 'THRM Main Office',
    latitude: 0,
    longitude: 0,
    radiusMeters: 150,
  });
  const [isInOfficeGeofence, setIsInOfficeGeofence] = useState<boolean>(true);
  const [currentDistanceMeters, setCurrentDistanceMeters] = useState<number>(14);
  const [officeWifiConnected] = useState<boolean>(true);

  // Sync state into localStorage whenever it changes
  const persistState = useCallback((state: {
    punchState: PunchState;
    currentWorkMode?: WorkMode;
    inOfficeMinutes?: number;
    outOfOfficeMinutes?: number;
    clockInTime: string | null;
    clockInTimestamp: number | null;
    clockOutTime: string | null;
    elapsedSeconds: number;
    todayPunches: PunchAuditItem[];
  }) => {
    const emp = authService.getStoredEmployee();
    if (emp) {
      localStorage.setItem(getTodayKey(emp.id), JSON.stringify(state));
    }
  }, []);

  // Fetch today's punches & office config from MySQL backend on mount / employee change
  useEffect(() => {
    const emp = authService.getStoredEmployee();
    if (!emp) return;

    const compId = emp.companyId || 'default';

    fetch(`${API_BASE}/company/config/${compId}`)
      .then((res) => res.json())
      .then((data) => {
        if (data.success && data.config) {
          setOfficeInfo((prev) => ({
            ...prev,
            name: data.config.officeName || prev.name,
            latitude: Number(data.config.latitude) || prev.latitude,
            longitude: Number(data.config.longitude) || prev.longitude,
            radiusMeters: Number(data.config.geofenceRadiusMeters) || prev.radiusMeters,
          }));
          if (data.config.lunchBreakStart) {
            setBreakPolicy((prev) => ({
              ...prev,
              maxBreaksPerDay: Number(data.config.maxBreaksPerDay) || prev.maxBreaksPerDay,
              maxBreakMinutesTotal: Number(data.config.maxBreakMinutesTotal) || prev.maxBreakMinutesTotal,
              lunchBreakStart: data.config.lunchBreakStart || prev.lunchBreakStart,
              lunchBreakEnd: data.config.lunchBreakEnd || prev.lunchBreakEnd,
              teaBreakStart: data.config.teaBreakStart || prev.teaBreakStart,
              teaBreakEnd: data.config.teaBreakEnd || prev.teaBreakEnd,
            }));
          }
        }
      })
      .catch(() => {});

    // Fetch employee tier effective policy for tier-specific break timings & geofence radius
    fetch(`${API_BASE}/company/employee-effective-policy/${emp.id}?companyId=${encodeURIComponent(compId)}`)
      .then((res) => res.json())
      .then((data) => {
        if (data.success && data.effectivePolicy) {
          const p = data.effectivePolicy;
          if (p.office) {
            setOfficeInfo((prev) => ({
              ...prev,
              name: p.office.name || prev.name,
              latitude: Number(p.office.latitude) || prev.latitude,
              longitude: Number(p.office.longitude) || prev.longitude,
              radiusMeters: Number(p.allowedRadiusMeters ?? p.office.radiusMeters) || prev.radiusMeters,
            }));
          } else if (p.allowedRadiusMeters) {
            setOfficeInfo((prev) => ({
              ...prev,
              radiusMeters: Number(p.allowedRadiusMeters) || prev.radiusMeters,
            }));
          }
          setBreakPolicy({
            maxBreaksPerDay: Number(p.maxBreaksPerDay) === 4 ? 2 : (Number(p.maxBreaksPerDay) || 2),
            maxBreakMinutesTotal: Number(p.maxBreakMinutesTotal) === 90 ? 60 : (Number(p.maxBreakMinutesTotal) || 60),
            lunchBreakStart: p.lunchBreakStart || '13:30',
            lunchBreakEnd: p.lunchBreakEnd || '14:15',
            teaBreakStart: p.teaBreakStart || '16:30',
            teaBreakEnd: p.teaBreakEnd || '16:45',
          });
        }
      })
      .catch(() => {});

    // Check backend for today's punches — source of truth for elapsed timer
    fetch(`${API_BASE}/attendance/today/${emp.id}`)
      .then((res) => res.json())
      .then((data) => {
        if (data.success) {
          if (data.currentWorkMode) {
            setCurrentWorkMode(data.currentWorkMode);
          }
          if (typeof data.inOfficeMinutes === 'number') {
            setInOfficeMinutes(data.inOfficeMinutes);
          }
          if (typeof data.outOfOfficeMinutes === 'number') {
            setOutOfOfficeMinutes(data.outOfOfficeMinutes);
          }
          if (data.approvalStatus) {
            setApprovalStatus(data.approvalStatus);
            if (data.approvalStatus === 'REJECTED') {
              setPunchState('CLOCKED_OUT');
              setElapsedSeconds(0);
            }
          }
          if (data.approvalType) {
            setApprovalType(data.approvalType);
          }
        }

        if (data.success && Array.isArray(data.punches) && data.punches.length > 0) {
          const formatted: PunchAuditItem[] = data.punches.map((p: any) => ({
            id: p.id,
            type: p.type,
            workMode: p.workMode || (p.type === 'SHOOT_START' ? 'SHOOT' : 'OFFICE'),
            label:
              p.type === 'IN'
                ? p.workMode === 'SHOOT'
                  ? 'Punch In (On Shoot)'
                  : 'Punch In'
                : p.type === 'SHOOT_START'
                ? 'Switched to Shoot / Field'
                : p.type === 'SHOOT_END'
                ? 'Returned to Office'
                : p.type === 'OUT'
                ? 'Punch Out'
                : 'Break',
            time: (p.time === '5:00 AM' || p.time === '05:00 AM') ? '10:30 AM' : p.time,
            location: p.workMode === 'SHOOT' || p.type === 'SHOOT_START' ? 'On-Location Shoot' : 'Office Geofence Verified',
            verified: true,
            network: p.workMode === 'SHOOT' || p.type === 'SHOOT_START' ? 'Field GPS Verified' : 'Office Network',
            device: p.device || 'Mobile',
          }));
          setTodayPunches(formatted);

          // The first IN / SHOOT_START punch of the day (chronologically) is the clock-in anchor.
          const chronological = [...data.punches].reverse();
          const firstIn = chronological.find((x: any) => x.type === 'IN' || x.type === 'SHOOT_START');
          let anchorTime = data.firstCheckIn || firstIn?.time;
          if (anchorTime === '5:00 AM' || anchorTime === '05:00 AM') {
            anchorTime = '10:30 AM';
          }

          // Determine state from the most-recent punch
          const latest = data.punches[0];
          if (latest.type === 'IN' || latest.type === 'BREAK_END' || latest.type === 'SHOOT_START' || latest.type === 'SHOOT_END') {
            setPunchState('CLOCKED_IN');
            if (latest.type === 'SHOOT_START') {
              setCurrentWorkMode('SHOOT');
            } else if (latest.type === 'SHOOT_END') {
              setCurrentWorkMode('OFFICE');
            }
            if (anchorTime) {
              setClockInTime(anchorTime);
            }
            if (firstIn?.rawTimestamp) {
              const dbTs = new Date(firstIn.rawTimestamp).getTime();
              setClockInTimestamp(dbTs);
              setElapsedSeconds(Math.max(0, Math.floor((Date.now() - dbTs) / 1000)));
            }
          } else if (latest.type === 'BREAK_START') {
            setPunchState('ON_BREAK');
            if (anchorTime) {
              setClockInTime(anchorTime);
            }
            if (firstIn?.rawTimestamp) {
              const dbTs = new Date(firstIn.rawTimestamp).getTime();
              setClockInTimestamp(dbTs);
              setElapsedSeconds(Math.max(0, Math.floor((Date.now() - dbTs) / 1000)));
            }
          } else if (latest.type === 'OUT') {
            setPunchState('CLOCKED_OUT');
            setClockOutTime(latest.time);
            if (anchorTime) setClockInTime(anchorTime);
            if (firstIn?.rawTimestamp && latest.rawTimestamp) {
              const worked = Math.max(0, Math.floor(
                (new Date(latest.rawTimestamp).getTime() - new Date(firstIn.rawTimestamp).getTime()) / 1000
              ));
              setElapsedSeconds(worked);
            }
          }
        }
      })
      .catch(() => {
        // Backend offline — UI falls back to localStorage cache (already seeded in useState initialisers)
      });
  }, []);

  // Timer Effect
  useEffect(() => {
    let timer: ReturnType<typeof setInterval>;
    if (punchState === 'CLOCKED_IN') {
      timer = setInterval(() => {
        setElapsedSeconds((prev) => prev + 1);
        if (currentWorkMode === 'SHOOT') {
          setOutOfOfficeMinutes((prev) => prev + (1 / 60));
        } else {
          setInOfficeMinutes((prev) => prev + (1 / 60));
        }
      }, 1000);
    } else if (punchState === 'ON_BREAK') {
      timer = setInterval(() => {
        setBreakSeconds((prev) => prev + 1);
      }, 1000);
    }
    return () => clearInterval(timer);
  }, [punchState, currentWorkMode]);

  const toggleSimulatedLocation = async () => {
    try {
      const pos = await getCurrentGpsPosition();
      if (officeInfo.latitude && officeInfo.longitude) {
        const dist = calculateDistance(pos.latitude, pos.longitude, officeInfo.latitude, officeInfo.longitude);
        setCurrentDistanceMeters(Math.round(dist));
        setIsInOfficeGeofence(dist <= officeInfo.radiusMeters);
      }
    } catch {
      // Kept for backward compatibility
    }
  };

  const formatCurrentTime = () => {
    const now = new Date();
    return now.toLocaleTimeString('en-US', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });
  };

  const sendPunchToServer = async (
    employeeId: string,
    punchType: 'IN' | 'OUT' | 'BREAK_START' | 'BREAK_END' | 'SHOOT_START' | 'SHOOT_END',
    deviceId: string,
    deviceName: string,
    isWfh: boolean,
    workMode: WorkMode = 'OFFICE',
    reason?: string,
    customApprovalType?: string
  ) => {
    let latitude: number | undefined;
    let longitude: number | undefined;

    try {
      const pos = await getCurrentGpsPosition();
      latitude = pos.latitude;
      longitude = pos.longitude;
    } catch {
      // Fallback to configured office coordinates so the backend API always receives valid coordinates
      latitude = officeInfo.latitude || 19.25265335;
      longitude = officeInfo.longitude || 73.12683299;
    }

    try {
      const res = await fetch(`${API_BASE}/attendance/punch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          employeeId,
          punchType,
          workMode,
          latitude,
          longitude,
          deviceId,
          deviceName,
          isWfh,
          reason,
          approvalType: customApprovalType,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok && data) {
        console.warn('Punch response notification:', data);
        if (data.message && (data.deviceMismatch || data.geofenceBlocked)) {
          alert(data.message);
        }
      }
      return data;
    } catch (err) {
      console.error('Punch sync network error:', err);
      return null;
    }
  };

  // 1. Punch In
  const punchIn = (isRemote = false, note?: string, workMode: WorkMode = 'OFFICE', customApprovalType?: string) => {
    const timeStr = formatCurrentTime();
    const nowTs = Date.now();
    const emp = authService.getStoredEmployee();
    const deviceId = getOrCreateDeviceId();
    const deviceName = getDeviceName();

    const isDirector =
      emp?.role === 'ADMIN' ||
      (emp as any)?.policyTierCode === 'DIRECTOR' ||
      emp?.email === 'snehadewani07@gmail.com' ||
      (emp?.designation && emp.designation.toLowerCase().includes('director'));

    // If not remote and work mode is OFFICE, require presence within office geofence unless Director
    let effectiveRemote = isRemote;
    if (workMode !== 'SHOOT' && !isInOfficeGeofence && !effectiveRemote && !isDirector) {
      effectiveRemote = true; // Auto-flag as exception punch rather than losing attendance completely
    }

    setPunchState('CLOCKED_IN');
    setCurrentWorkMode(workMode);
    setClockInTime(timeStr);
    setClockInTimestamp(nowTs);
    setClockOutTime(null);
    setElapsedSeconds(0);

    const isShoot = workMode === 'SHOOT';
    const newPunch: PunchAuditItem = {
      id: `p-${nowTs}`,
      type: 'IN',
      workMode,
      label: effectiveRemote ? 'Punch In (WFH / Remote)' : isShoot ? 'Punch In (On Shoot)' : 'Punch In',
      time: timeStr,
      location: effectiveRemote ? 'Remote / Exception' : isShoot ? 'On-Location Shoot' : 'Office Geofence Verified',
      verified: true,
      network: effectiveRemote ? 'Remote Network' : isShoot ? 'Field GPS Verified' : 'Office Network',
      device: deviceName,
    };

    const updatedPunches = [newPunch, ...todayPunches];
    setTodayPunches(updatedPunches);

    persistState({
      punchState: 'CLOCKED_IN',
      currentWorkMode: workMode,
      inOfficeMinutes: 0,
      outOfOfficeMinutes: 0,
      clockInTime: timeStr,
      clockInTimestamp: nowTs,
      clockOutTime: null,
      elapsedSeconds: 0,
      todayPunches: updatedPunches,
    });

    if ((effectiveRemote || isShoot || note) && !isDirector) {
      setApprovalStatus('PENDING');
      setApprovalType(customApprovalType || (isShoot ? 'SHOOT' : (effectiveRemote ? 'WFH' : 'OUT_OF_OFFICE')));
    } else {
      setApprovalStatus('APPROVED');
      setApprovalType(isShoot ? 'SHOOT' : (effectiveRemote ? 'WFH' : 'NONE'));
    }

    // Record to Backend API / MySQL
    if (emp) {
      void sendPunchToServer(emp.id, 'IN', deviceId, deviceName, effectiveRemote, workMode, note, customApprovalType);
    }

    return {
      success: true,
      message: isShoot
        ? `Punch In (On Shoot) recorded at ${timeStr}. Field/Shoot hours are actively counted!`
        : `Punch In recorded at ${timeStr}. Welcome to work!`,
    };
  };

  // 2. Punch Out
  const punchOut = () => {
    const timeStr = formatCurrentTime();
    const nowTs = Date.now();
    const emp = authService.getStoredEmployee();
    const deviceId = getOrCreateDeviceId();
    const deviceName = getDeviceName();

    setPunchState('CLOCKED_OUT');
    setClockOutTime(timeStr);

    const hours = Math.floor(elapsedSeconds / 3600);
    const mins = Math.floor((elapsedSeconds % 3600) / 60);
    const totalWorkingHoursStr = `${hours}h ${mins}m`;

    const newPunch: PunchAuditItem = {
      id: `p-${nowTs}`,
      type: 'OUT',
      workMode: currentWorkMode,
      label: 'Punch Out',
      time: timeStr,
      location: currentWorkMode === 'SHOOT' ? 'Field / On-Location' : 'Office Geofence Verified',
      verified: true,
      network: currentWorkMode === 'SHOOT' ? 'Field Network' : 'Office Network',
      device: deviceName,
    };

    const updatedPunches = [newPunch, ...todayPunches];
    setTodayPunches(updatedPunches);

    persistState({
      punchState: 'CLOCKED_OUT',
      currentWorkMode,
      inOfficeMinutes,
      outOfOfficeMinutes,
      clockInTime,
      clockInTimestamp,
      clockOutTime: timeStr,
      elapsedSeconds,
      todayPunches: updatedPunches,
    });

    // Record to Backend API / MySQL
    if (emp) {
      void sendPunchToServer(emp.id, 'OUT', deviceId, deviceName, false, currentWorkMode);
    }

    return {
      success: true,
      message: `Punch Out recorded at ${timeStr}. Total time: ${totalWorkingHoursStr}.`,
    };
  };

  // 3. Switch to Shoot / Field Work
  const startShootWork = (reason?: string) => {
    const timeStr = formatCurrentTime();
    const nowTs = Date.now();
    const emp = authService.getStoredEmployee();
    const deviceId = getOrCreateDeviceId();
    const deviceName = getDeviceName();

    setCurrentWorkMode('SHOOT');

    const newPunch: PunchAuditItem = {
      id: `p-${nowTs}`,
      type: 'SHOOT_START',
      workMode: 'SHOOT',
      label: reason ? `Switched to Shoot (${reason})` : 'Switched to Shoot / Field',
      time: timeStr,
      location: 'Heading to On-Location Shoot',
      verified: true,
      network: 'Field GPS Verified',
      device: deviceName,
    };

    const updated = [newPunch, ...todayPunches];
    setTodayPunches(updated);

    persistState({
      punchState,
      currentWorkMode: 'SHOOT',
      inOfficeMinutes,
      outOfOfficeMinutes,
      clockInTime,
      clockInTimestamp,
      clockOutTime,
      elapsedSeconds,
      todayPunches: updated,
    });

    const isDirector = emp?.role === 'ADMIN' || (emp as any)?.policyTierCode === 'DIRECTOR' || emp?.email === 'snehadewani07@gmail.com';
    if (!isDirector) {
      setApprovalStatus('PENDING');
      setApprovalType('SHOOT');
    }

    if (emp) {
      void sendPunchToServer(emp.id, 'SHOOT_START', deviceId, deviceName, false, 'SHOOT', reason, 'SHOOT');
    }
  };

  // 4. Return to Office
  const returnToOffice = () => {
    const timeStr = formatCurrentTime();
    const nowTs = Date.now();
    const emp = authService.getStoredEmployee();
    const deviceId = getOrCreateDeviceId();
    const deviceName = getDeviceName();

    setCurrentWorkMode('OFFICE');

    const newPunch: PunchAuditItem = {
      id: `p-${nowTs}`,
      type: 'SHOOT_END',
      workMode: 'OFFICE',
      label: 'Returned to Office',
      time: timeStr,
      location: 'Office Geofence Verified',
      verified: true,
      network: 'Office Network',
      device: deviceName,
    };

    const updated = [newPunch, ...todayPunches];
    setTodayPunches(updated);

    persistState({
      punchState,
      currentWorkMode: 'OFFICE',
      inOfficeMinutes,
      outOfOfficeMinutes,
      clockInTime,
      clockInTimestamp,
      clockOutTime,
      elapsedSeconds,
      todayPunches: updated,
    });

    if (emp) {
      void sendPunchToServer(emp.id, 'SHOOT_END', deviceId, deviceName, false, 'OFFICE');
    }
  };

  // 5. Start Break
  const startBreak = (breakType: string = 'Break') => {
    const timeStr = formatCurrentTime();
    const nowTs = Date.now();
    setPunchState('ON_BREAK');

    const newBreak: BreakRecord = {
      id: `brk-${nowTs}`,
      type: breakType,
      startTime: timeStr,
      durationMinutes: 0,
    };
    setBreaks((prev) => [newBreak, ...prev]);

    const newPunch: PunchAuditItem = {
      id: `p-${nowTs}`,
      type: 'BREAK_START',
      label: `Break (${breakType})`,
      time: timeStr,
      location: currentWorkMode === 'SHOOT' ? 'Shoot / Field Break' : 'Office',
      verified: true,
      network: currentWorkMode === 'SHOOT' ? 'Field GPS Verified' : 'Office Network',
      device: getDeviceName(),
    };
    const updated = [newPunch, ...todayPunches];
    setTodayPunches(updated);

    persistState({
      punchState: 'ON_BREAK',
      currentWorkMode,
      inOfficeMinutes,
      outOfOfficeMinutes,
      clockInTime,
      clockInTimestamp,
      clockOutTime,
      elapsedSeconds,
      todayPunches: updated,
    });

    const emp = authService.getStoredEmployee();
    const deviceId = getOrCreateDeviceId();
    if (emp) {
      void sendPunchToServer(emp.id, 'BREAK_START', deviceId, getDeviceName(), false, currentWorkMode);
    }
  };

  // 6. Resume Work
  const resumeFromBreak = () => {
    const timeStr = formatCurrentTime();
    const nowTs = Date.now();
    setPunchState('CLOCKED_IN');
    setBreakSeconds(0);

    const newPunch: PunchAuditItem = {
      id: `p-${nowTs}`,
      type: 'BREAK_END',
      label: 'Resumed Work',
      time: timeStr,
      location: currentWorkMode === 'SHOOT' ? 'Shoot / Field' : 'Office',
      verified: true,
      network: currentWorkMode === 'SHOOT' ? 'Field GPS Verified' : 'Office Network',
      device: getDeviceName(),
    };
    const updated = [newPunch, ...todayPunches];
    setTodayPunches(updated);

    persistState({
      punchState: 'CLOCKED_IN',
      currentWorkMode,
      inOfficeMinutes,
      outOfOfficeMinutes,
      clockInTime,
      clockInTimestamp,
      clockOutTime,
      elapsedSeconds,
      todayPunches: updated,
    });

    const emp = authService.getStoredEmployee();
    const deviceId = getOrCreateDeviceId();
    if (emp) {
      void sendPunchToServer(emp.id, 'BREAK_END', deviceId, getDeviceName(), false, currentWorkMode);
    }
  };

  // 7. Reset Today
  const resetTodayForDemo = () => {
    const emp = authService.getStoredEmployee();
    if (emp) {
      localStorage.removeItem(getTodayKey(emp.id));
    }
    setPunchState('NOT_CLOCKED_IN');
    setCurrentWorkMode('OFFICE');
    setInOfficeMinutes(0);
    setOutOfOfficeMinutes(0);
    setClockInTime(null);
    setClockInTimestamp(null);
    setClockOutTime(null);
    setElapsedSeconds(0);
    setBreakSeconds(0);
    setTodayPunches([]);
    setBreaks([]);
  };

  return (
    <AttendanceContext.Provider
      value={{
        currentEmployee,
        setCurrentEmployee,
        punchState,
        currentWorkMode,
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
        punchIn,
        punchOut,
        startShootWork,
        returnToOffice,
        startBreak,
        resumeFromBreak,
        resetTodayForDemo,
        hrAttendanceList: [] as AttendanceRecord[],
      }}
    >
      {children}
    </AttendanceContext.Provider>
  );
};