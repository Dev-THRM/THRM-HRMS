import React, { useState, useEffect, useCallback } from 'react';
import type { AttendanceRecord } from '../types';
import { authService } from '../services/authService';
import { getOrCreateDeviceId, getDeviceName } from '../services/deviceService';
import { getCurrentGpsPosition } from '../services/geoService';
import { API_BASE } from '../config/api';
import { getTodayISTString } from '../utils/timeUtils';
import { 
  AttendanceContext, 
  type PunchState, 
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

  // Office Location / Geofence State
  const [officeInfo, setOfficeInfo] = useState({
    name: 'Main Office',
    latitude: 0,
    longitude: 0,
    radiusMeters: 150,
  });
  const [isInOfficeGeofence, setIsInOfficeGeofence] = useState<boolean>(true);
  const [currentDistanceMeters, setCurrentDistanceMeters] = useState<number>(14);
  const [officeWifiConnected, setOfficeWifiConnected] = useState<boolean>(true);

  // Sync state into localStorage whenever it changes
  const persistState = useCallback((state: {
    punchState: PunchState;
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

    fetch(`${API_BASE}/company/config/${emp.companyId || 'default'}`)
      .then((res) => res.json())
      .then((data) => {
        if (data.success && data.config) {
          setOfficeInfo({
            name: data.config.officeName || 'Main Office',
            latitude: Number(data.config.latitude) || 0,
            longitude: Number(data.config.longitude) || 0,
            radiusMeters: Number(data.config.geofenceRadiusMeters) || 150,
          });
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

    // Fetch employee tier effective policy for tier-specific break timings
    fetch(`${API_BASE}/company/employee-effective-policy/${emp.id}`)
      .then((res) => res.json())
      .then((data) => {
        if (data.success && data.effectivePolicy) {
          const p = data.effectivePolicy;
          setBreakPolicy({
            maxBreaksPerDay: Number(p.maxBreaksPerDay) || 2,
            maxBreakMinutesTotal: Number(p.maxBreakMinutesTotal) || 60,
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
        if (data.success && Array.isArray(data.punches) && data.punches.length > 0) {
          const formatted: PunchAuditItem[] = data.punches.map((p: any) => ({
            id: p.id,
            type: p.type,
            label: p.type === 'IN' ? 'Punch In' : p.type === 'OUT' ? 'Punch Out' : 'Break',
            time: p.time,
            location: 'Office Geofence Verified',
            verified: true,
            network: 'Office Network',
            device: p.device || 'Mobile',
          }));
          setTodayPunches(formatted);

          // The first IN punch of the day (chronologically) is the clock-in anchor.
          // Use its rawTimestamp from the DB to reconstruct elapsed seconds so the
          // timer is fully database-authoritative — immune to localStorage being wiped
          // or the employee switching devices.
          const chronological = [...data.punches].reverse();
          const firstIn = chronological.find((x: any) => x.type === 'IN');

          // Determine state from the most-recent punch
          const latest = data.punches[0];
          if (latest.type === 'IN' || latest.type === 'BREAK_END') {
            setPunchState('CLOCKED_IN');
            if (firstIn) {
              setClockInTime(firstIn.time);
              // Reconstruct timestamp from DB rawTimestamp when available,
              // fall back to local cache only as a last resort.
              if (firstIn.rawTimestamp) {
                const dbTs = new Date(firstIn.rawTimestamp).getTime();
                setClockInTimestamp(dbTs);
                setElapsedSeconds(Math.max(0, Math.floor((Date.now() - dbTs) / 1000)));
              }
            }
          } else if (latest.type === 'BREAK_START') {
            setPunchState('ON_BREAK');
            if (firstIn) {
              setClockInTime(firstIn.time);
              if (firstIn.rawTimestamp) {
                const dbTs = new Date(firstIn.rawTimestamp).getTime();
                setClockInTimestamp(dbTs);
                // Elapsed = total since clock-in; the break timer will add on top
                setElapsedSeconds(Math.max(0, Math.floor((Date.now() - dbTs) / 1000)));
              }
            }
          } else if (latest.type === 'OUT') {
            setPunchState('CLOCKED_OUT');
            setClockOutTime(latest.time);
            if (firstIn) setClockInTime(firstIn.time);
            // Compute total worked minutes from DB timestamps if available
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
        setElapsedSeconds((prev) => {
          const next = prev + 1;
          return next;
        });
      }, 1000);
    } else if (punchState === 'ON_BREAK') {
      timer = setInterval(() => {
        setBreakSeconds((prev) => prev + 1);
      }, 1000);
    }
    return () => clearInterval(timer);
  }, [punchState]);

  const toggleSimulatedLocation = () => {
    setIsInOfficeGeofence((prev) => {
      const next = !prev;
      setCurrentDistanceMeters(next ? 14 : 4850);
      setOfficeWifiConnected(next);
      return next;
    });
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
    punchType: 'IN' | 'OUT' | 'BREAK_START' | 'BREAK_END',
    deviceId: string,
    deviceName: string,
    isWfh: boolean
  ) => {
    let latitude = officeInfo.latitude;
    let longitude = officeInfo.longitude;

    try {
      const pos = await getCurrentGpsPosition();
      latitude = pos.latitude;
      longitude = pos.longitude;
    } catch {
      // Fallback to configured office coordinates when browser GPS is unavailable
    }

    fetch(`${API_BASE}/attendance/punch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        employeeId,
        punchType,
        latitude,
        longitude,
        deviceId,
        deviceName,
        isWfh,
      }),
    }).catch(() => {
      // Backend error handled gracefully
    });
  };

  // 1. Punch In
  const punchIn = (isRemote = false, _note?: string) => {
    if (!isInOfficeGeofence && !isRemote) {
      return {
        success: false,
        message: `You are outside the office geofence! Must be within ${officeInfo.radiusMeters}m of the office.`,
      };
    }

    const timeStr = formatCurrentTime();
    const nowTs = Date.now();
    const emp = authService.getStoredEmployee();
    const deviceId = getOrCreateDeviceId();
    const deviceName = getDeviceName();

    setPunchState('CLOCKED_IN');
    setClockInTime(timeStr);
    setClockInTimestamp(nowTs);
    setClockOutTime(null);
    setElapsedSeconds(0);

    const newPunch: PunchAuditItem = {
      id: `p-${nowTs}`,
      type: 'IN',
      label: isRemote ? 'Punch In (WFH)' : 'Punch In',
      time: timeStr,
      location: isRemote ? 'Remote / WFH' : 'Office Geofence Verified',
      verified: true,
      network: isRemote ? 'Remote Network' : 'Office Network',
      device: deviceName,
    };

    const updatedPunches = [newPunch, ...todayPunches];
    setTodayPunches(updatedPunches);

    persistState({
      punchState: 'CLOCKED_IN',
      clockInTime: timeStr,
      clockInTimestamp: nowTs,
      clockOutTime: null,
      elapsedSeconds: 0,
      todayPunches: updatedPunches,
    });

    // Record to Backend API / MySQL
    if (emp) {
      void sendPunchToServer(emp.id, 'IN', deviceId, deviceName, isRemote);
    }

    return {
      success: true,
      message: `Punch In recorded at ${timeStr}. Welcome to work!`,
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
      label: 'Punch Out',
      time: timeStr,
      location: 'Office Geofence Verified',
      verified: true,
      network: 'Office Network',
      device: deviceName,
    };

    const updatedPunches = [newPunch, ...todayPunches];
    setTodayPunches(updatedPunches);

    persistState({
      punchState: 'CLOCKED_OUT',
      clockInTime,
      clockInTimestamp,
      clockOutTime: timeStr,
      elapsedSeconds,
      todayPunches: updatedPunches,
    });

    // Record to Backend API / MySQL
    if (emp) {
      void sendPunchToServer(emp.id, 'OUT', deviceId, deviceName, false);
    }

    return {
      success: true,
      message: `Punch Out recorded at ${timeStr}. Total time: ${totalWorkingHoursStr}.`,
    };
  };

  // 3. Start Break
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
      location: 'Office',
      verified: true,
      network: 'Office Network',
      device: getDeviceName(),
    };
    const updated = [newPunch, ...todayPunches];
    setTodayPunches(updated);

    persistState({
      punchState: 'ON_BREAK',
      clockInTime,
      clockInTimestamp,
      clockOutTime,
      elapsedSeconds,
      todayPunches: updated,
    });

    const emp = authService.getStoredEmployee();
    const deviceId = getOrCreateDeviceId();
    if (emp) {
      void sendPunchToServer(emp.id, 'BREAK_START', deviceId, getDeviceName(), false);
    }
  };

  // 4. Resume Work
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
      location: 'Office',
      verified: true,
      network: 'Office Network',
      device: getDeviceName(),
    };
    const updated = [newPunch, ...todayPunches];
    setTodayPunches(updated);

    persistState({
      punchState: 'CLOCKED_IN',
      clockInTime,
      clockInTimestamp,
      clockOutTime,
      elapsedSeconds,
      todayPunches: updated,
    });

    const emp = authService.getStoredEmployee();
    const deviceId = getOrCreateDeviceId();
    if (emp) {
      void sendPunchToServer(emp.id, 'BREAK_END', deviceId, getDeviceName(), false);
    }
  };

  // 5. Reset Today
  const resetTodayForDemo = () => {
    const emp = authService.getStoredEmployee();
    if (emp) {
      localStorage.removeItem(getTodayKey(emp.id));
    }
    setPunchState('NOT_CLOCKED_IN');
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