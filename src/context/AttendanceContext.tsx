import React, { useState, useEffect } from 'react';
import type { AttendanceRecord, AttendanceStatus } from '../types';
import { MOCK_ATTENDANCE } from '../data/mockData';
import { 
  AttendanceContext, 
  type PunchState, 
  type PunchAuditItem, 
  type BreakRecord, 
  type EmployeeProfile 
} from './AttendanceContextValue';

const DEFAULT_EMPLOYEE: EmployeeProfile = {
  id: 'emp-01',
  employeeCode: 'THRM-1001',
  name: 'Aarav Sharma',
  designation: 'Lead Full-Stack Architect',
  department: 'Engineering',
  avatarText: 'AS',
  shift: 'General Shift',
  shiftTiming: '09:30 AM – 06:30 PM',
};

const OFFICE_NAME = 'THRM Tech Hub, Indiranagar, Bengaluru';

export const AttendanceProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [currentEmployee, setCurrentEmployee] = useState<EmployeeProfile>(DEFAULT_EMPLOYEE);
  
  // Punch State
  const [punchState, setPunchState] = useState<PunchState>('CLOCKED_IN');
  const [clockInTime, setClockInTime] = useState<string | null>('09:14 AM');
  const [clockOutTime, setClockOutTime] = useState<string | null>(null);
  const [elapsedSeconds, setElapsedSeconds] = useState<number>(4 * 3600 + 18 * 60 + 25);
  const [breakSeconds, setBreakSeconds] = useState<number>(0);

  // Office Location / Geofence Simulation
  const [isInOfficeGeofence, setIsInOfficeGeofence] = useState<boolean>(true);
  const [currentDistanceMeters, setCurrentDistanceMeters] = useState<number>(14);
  const [officeWifiConnected, setOfficeWifiConnected] = useState<boolean>(true);

  // Breaks
  const [breaks, setBreaks] = useState<BreakRecord[]>([
    {
      id: 'brk-1',
      type: 'Morning Tea',
      startTime: '11:15 AM',
      endTime: '11:30 AM',
      durationMinutes: 15,
    },
  ]);

  // Granular Punches
  const [todayPunches, setTodayPunches] = useState<PunchAuditItem[]>([
    {
      id: 'p-1',
      type: 'IN',
      label: 'Punch In (Shift Start)',
      time: '09:14 AM',
      location: 'Office Gate A • Geo-Fence Verified (12m)',
      verified: true,
      network: 'THRM-Corp-5G (Office WiFi)',
      device: 'Mobile Browser (Chrome / iOS)',
    },
    {
      id: 'p-2',
      type: 'BREAK_START',
      label: 'Break Out (Tea)',
      time: '11:15 AM',
      location: 'Cafeteria Zone B',
      verified: true,
      network: 'THRM-Corp-5G',
      device: 'Mobile Browser',
    },
    {
      id: 'p-3',
      type: 'BREAK_END',
      label: 'Break In (Resumed)',
      time: '11:30 AM',
      location: 'Workstation 4B',
      verified: true,
      network: 'THRM-Corp-5G',
      device: 'Mobile Browser',
    },
  ]);

  // HR Master Attendance List
  const [hrAttendanceList, setHrAttendanceList] = useState<AttendanceRecord[]>(MOCK_ATTENDANCE);

  // Timer Effect
  useEffect(() => {
    let timer: ReturnType<typeof setInterval>;
    if (punchState === 'CLOCKED_IN') {
      timer = setInterval(() => {
        setElapsedSeconds((prev) => prev + 1);
      }, 1000);
    } else if (punchState === 'ON_BREAK') {
      timer = setInterval(() => {
        setBreakSeconds((prev) => prev + 1);
      }, 1000);
    }
    return () => clearInterval(timer);
  }, [punchState]);

  // Toggle Location Simulation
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
    return now.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true });
  };

  // Punch In
  const punchIn = (isRemote = false, _note?: string) => {
    if (!isInOfficeGeofence && !isRemote) {
      return {
        success: false,
        message: 'You are outside the office geofence! Please connect to office WiFi or request remote punch.',
      };
    }

    const timeStr = formatCurrentTime();
    setPunchState('CLOCKED_IN');
    setClockInTime(timeStr);
    setClockOutTime(null);
    setElapsedSeconds(0);

    const newPunch: PunchAuditItem = {
      id: `p-${Date.now()}`,
      type: 'IN',
      label: isRemote ? 'Punch In (Remote / Field)' : 'Punch In (Office Geofence)',
      time: timeStr,
      location: isRemote ? 'Remote / Client Site (GPS Stamped)' : 'Office Gate A • Geo-Fence Verified',
      verified: true,
      network: officeWifiConnected ? 'THRM-Corp-5G' : 'Cellular 5G',
      device: 'Mobile Device • No Machine Required',
    };

    setTodayPunches((prev) => [newPunch, ...prev]);

    // Update HR Master list
    setHrAttendanceList((prev) =>
      prev.map((item) =>
        item.employeeId === currentEmployee.id
          ? {
              ...item,
              checkIn: timeStr,
              status: 'Present' as AttendanceStatus,
              checkOut: null,
            }
          : item
      )
    );

    return {
      success: true,
      message: `Punch In recorded at ${timeStr}! Welcome to work.`,
    };
  };

  // Punch Out
  const punchOut = () => {
    const timeStr = formatCurrentTime();
    setPunchState('CLOCKED_OUT');
    setClockOutTime(timeStr);

    const hours = Math.floor(elapsedSeconds / 3600);
    const mins = Math.floor((elapsedSeconds % 3600) / 60);
    const totalWorkingHoursStr = `${hours}h ${mins}m`;

    const newPunch: PunchAuditItem = {
      id: `p-${Date.now()}`,
      type: 'OUT',
      label: 'Punch Out (End of Day)',
      time: timeStr,
      location: isInOfficeGeofence ? 'Office Exit • Geo-Verified' : 'Outside Office Boundary',
      verified: true,
      network: officeWifiConnected ? 'THRM-Corp-5G' : 'Cellular 5G',
      device: 'Mobile Device',
    };

    setTodayPunches((prev) => [newPunch, ...prev]);

    // Update HR Master list
    setHrAttendanceList((prev) =>
      prev.map((item) =>
        item.employeeId === currentEmployee.id
          ? {
              ...item,
              checkOut: timeStr,
              workingHours: totalWorkingHoursStr,
            }
          : item
      )
    );

    return {
      success: true,
      message: `Punch Out recorded at ${timeStr}. Total time: ${totalWorkingHoursStr}. Have a great evening!`,
    };
  };

  // Start Break
  const startBreak = (breakType: string = 'Lunch Break') => {
    const timeStr = formatCurrentTime();
    setPunchState('ON_BREAK');

    const newBreak: BreakRecord = {
      id: `brk-${Date.now()}`,
      type: breakType,
      startTime: timeStr,
      durationMinutes: 0,
    };
    setBreaks((prev) => [newBreak, ...prev]);

    const newPunch: PunchAuditItem = {
      id: `p-${Date.now()}`,
      type: 'BREAK_START',
      label: `Break Out (${breakType})`,
      time: timeStr,
      location: 'Cafeteria / Lounge',
      verified: true,
      network: 'THRM-Corp-5G',
      device: 'Mobile Device',
    };
    setTodayPunches((prev) => [newPunch, ...prev]);
  };

  // Resume Work
  const resumeFromBreak = () => {
    const timeStr = formatCurrentTime();
    setPunchState('CLOCKED_IN');

    setBreaks((prev) =>
      prev.map((b, idx) =>
        idx === 0
          ? {
              ...b,
              endTime: timeStr,
              durationMinutes: Math.max(1, Math.floor(breakSeconds / 60)),
            }
          : b
      )
    );
    setBreakSeconds(0);

    const newPunch: PunchAuditItem = {
      id: `p-${Date.now()}`,
      type: 'BREAK_END',
      label: 'Break In (Resumed Work)',
      time: timeStr,
      location: 'Office Workstation',
      verified: true,
      network: 'THRM-Corp-5G',
      device: 'Mobile Device',
    };
    setTodayPunches((prev) => [newPunch, ...prev]);
  };

  // Reset Today For Demo
  const resetTodayForDemo = () => {
    setPunchState('NOT_CLOCKED_IN');
    setClockInTime(null);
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
        isInOfficeGeofence,
        officeName: OFFICE_NAME,
        currentDistanceMeters,
        officeWifiConnected,
        toggleSimulatedLocation,
        punchIn,
        punchOut,
        startBreak,
        resumeFromBreak,
        resetTodayForDemo,
        hrAttendanceList,
      }}
    >
      {children}
    </AttendanceContext.Provider>
  );
};
