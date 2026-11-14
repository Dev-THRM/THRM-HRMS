import React, { useState, useEffect } from 'react';
import { 
  MapPin, 
  Play, 
  LogOut, 
  Coffee,
  RotateCcw,
  LocateFixed,
  CheckCircle2,
  Smartphone,
  Building2,
  Clock,
  ShieldCheck,
  Sliders,
  CalendarDays,
  Crown,
  GraduationCap,
  Sparkles
} from 'lucide-react';
import { useAttendance } from '../../context/useAttendance';
import type { AuthenticatedEmployee } from '../../services/authService';
import { getDeviceName } from '../../services/deviceService';
import { calculateDistance, getCurrentGpsPosition } from '../../services/geoService';
import { companyService } from '../../services/companyService';
import { format12Hour } from '../../utils/timeUtils';

interface EmployeePunchPageProps {
  authenticatedEmployee: AuthenticatedEmployee;
  onLogout: () => void;
  currentView?: 'punch' | 'dashboard' | 'config';
  onNavigate?: (view: 'punch' | 'dashboard' | 'config') => void;
}

export const EmployeePunchPage: React.FC<EmployeePunchPageProps> = ({
  authenticatedEmployee,
  onLogout,
  currentView = 'punch',
  onNavigate,
}) => {
  const {
    punchState,
    clockInTime,
    clockOutTime,
    elapsedSeconds,
    breakSeconds,
    todayPunches,
    punchIn,
    punchOut,
    startBreak,
    resumeFromBreak,
    resetTodayForDemo,
  } = useAttendance();

  const [liveTime, setLiveTime] = useState<string>('');
  const [liveDate, setLiveDate] = useState<string>('');
  const [toast, setToast] = useState<string | null>(null);

  // Geofence state
  const [isInsideGeofence, setIsInsideGeofence] = useState<boolean>(true);
  const [isLocating, setIsLocating] = useState<boolean>(false);
  const [calculatedDistance, setCalculatedDistance] = useState<number>(18);

  // Office configuration state (dynamically loaded from company settings)
  const [officeConfig, setOfficeConfig] = useState({
    name: 'Main Office',
    address: '',
    latitude: 0,
    longitude: 0,
    radiusMeters: 150,
    shiftTiming: '09:30 – 18:30',
  });

  // Effective Policy for logged-in employee (Full-Time, Intern, Director)
  const [effectivePolicy, setEffectivePolicy] = useState<{
    tierCode: string;
    tierName: string;
    geofenceEnforced: boolean;
    allowedRadiusMeters: number;
    allowWfh: boolean;
    maxWfhDaysMonthly: number;
    minFullDayHours: number;
    minHalfDayHours: number;
    shiftStartTime?: string;
    shiftEndTime?: string;
    lunchBreakStart?: string;
    lunchBreakEnd?: string;
    teaBreakStart?: string;
    teaBreakEnd?: string;
    maxBreaksPerDay?: number;
    maxBreakMinutesTotal?: number;
    breakType?: 'FIXED' | 'FLEXIBLE';
  } | null>(null);

  const deviceName = getDeviceName();

  // Dynamically load company settings & employee effective policy
  useEffect(() => {
    const compId = authenticatedEmployee.companyId || 'default';
    companyService.getCompanyConfig(compId).then((res) => {
      if (res.success && res.config) {
        setOfficeConfig((prev) => ({
          ...prev,
          name: res.config!.officeName || 'Main Office',
          address: res.config!.officeAddress || '',
          latitude: res.config!.latitude || 0,
          longitude: res.config!.longitude || 0,
          radiusMeters: res.config!.geofenceRadiusMeters || prev.radiusMeters,
          shiftTiming: `${res.config!.shiftStartTime || '09:30'} – ${res.config!.shiftEndTime || '18:30'}`,
        }));
      }
    }).catch(() => {});

    if (authenticatedEmployee?.id) {
      companyService.getEmployeeEffectivePolicy(authenticatedEmployee.id, authenticatedEmployee.companyId).then((res) => {
        if (res.success && res.effectivePolicy) {
          setEffectivePolicy(res.effectivePolicy);
          setOfficeConfig((prev) => ({
            ...prev,
            radiusMeters: res.effectivePolicy.allowedRadiusMeters ?? prev.radiusMeters,
            shiftTiming:
              res.effectivePolicy.shiftStartTime && res.effectivePolicy.shiftEndTime
                ? `${res.effectivePolicy.shiftStartTime} – ${res.effectivePolicy.shiftEndTime}`
                : prev.shiftTiming,
          }));
          if (!res.effectivePolicy.geofenceEnforced) {
            setIsInsideGeofence(true);
          }
        }
      }).catch(() => {});
    }
  }, [authenticatedEmployee.id, authenticatedEmployee.companyId]);

  useEffect(() => {
    const update = () => {
      const now = new Date();
      setLiveTime(
        now.toLocaleTimeString('en-US', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hour12: true,
        })
      );
      setLiveDate(
        now.toLocaleDateString('en-US', {
          weekday: 'long',
          month: 'short',
          day: 'numeric',
          year: 'numeric',
        })
      );
    };
    update();
    const interval = setInterval(update, 1000);
    return () => clearInterval(interval);
  }, []);

  const fetchLiveGps = async () => {
    setIsLocating(true);
    try {
      const pos = await getCurrentGpsPosition();
      const dist = calculateDistance(
        pos.latitude,
        pos.longitude,
        officeConfig.latitude,
        officeConfig.longitude
      );
      const inside = dist <= officeConfig.radiusMeters;
      setCalculatedDistance(Math.round(dist));
      setIsInsideGeofence(inside);
      showToast(inside ? `GPS Locked: In office (${Math.round(dist)}m)` : `GPS Locked: Outside (${Math.round(dist)}m)`);
    } catch {
      showToast('GPS unavailable. Simulation mode active.');
    } finally {
      setIsLocating(false);
    }
  };

  const toggleLocation = () => {
    setIsInsideGeofence((prev) => {
      const next = !prev;
      setCalculatedDistance(next ? 18 : 380);
      return next;
    });
  };

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2500);
  };

  const handlePunchIn = () => {
    // If employee tier has geofence exemption (e.g. Director)
    if (effectivePolicy && !effectivePolicy.geofenceEnforced) {
      const res = punchIn(false);
      showToast(`${res.message} (Leadership Geofence Exempt)`);
      return;
    }

    if (!isInsideGeofence) {
      if (effectivePolicy?.allowWfh) {
        const res = punchIn(true);
        showToast(`${res.message} (Work From Home)`);
        return;
      }
      showToast('Must be within office premises to punch in');
      return;
    }
    const res = punchIn(false);
    showToast(res.message);
  };

  const handlePunchOut = () => {
    const res = punchOut();
    showToast(res.message);
  };

  const formatTimer = (sec: number) => {
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-between selection:bg-teal-500 selection:text-white font-sans text-slate-900 pb-16 sm:pb-0">
      
      {/* TOP NAVIGATION BAR */}
      <header className="bg-white border-b border-slate-200/80 sticky top-0 z-30 shadow-xs">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-3 flex items-center justify-between gap-4">
          
          {/* Logo & Portal Name */}
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-[#0D9488] via-teal-600 to-teal-400 flex items-center justify-center text-white font-black text-sm shadow-sm">
              TH
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-extrabold text-slate-900 text-sm tracking-tight">THRM</span>
                <span className="hidden sm:inline-block text-[11px] font-semibold text-teal-700 bg-teal-50 px-2 py-0.5 rounded-md border border-teal-200/60">
                  Employee Portal
                </span>
              </div>
              <p className="text-[10px] text-slate-400 font-medium">Workplace Attendance</p>
            </div>
          </div>

          {/* Center Navigation Tabs: Punch Clock vs Dashboard vs Config */}
          {onNavigate && (
            <div className="hidden sm:inline-flex items-center gap-1 bg-slate-100 p-1 rounded-full text-xs font-semibold">
              <button
                type="button"
                onClick={() => onNavigate('dashboard')}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full transition-all cursor-pointer ${
                  currentView === 'dashboard'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-500 hover:text-slate-900'
                }`}
              >
                <CalendarDays className="w-3.5 h-3.5 text-teal-600" />
                <span>Dashboard</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigate('punch')}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full transition-all cursor-pointer ${
                  currentView === 'punch'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-500 hover:text-slate-900'
                }`}
              >
                <Clock className="w-3.5 h-3.5 text-teal-600" />
                <span>Punch Clock</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigate('config')}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full transition-all cursor-pointer ${
                  currentView === 'config'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-500 hover:text-slate-900'
                }`}
              >
                <Sliders className="w-3.5 h-3.5 text-teal-600" />
                <span>Company Config</span>
              </button>
            </div>
          )}

          {/* Center/Right Controls */}
          <div className="flex items-center gap-2 sm:gap-3">

            {/* Geofence Status Pill */}
            <div className="flex items-center gap-1">
              <button
                onClick={toggleLocation}
                title="Tap to toggle in-office status"
                className={`flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-full text-xs font-semibold border transition-all cursor-pointer ${
                  isInsideGeofence
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                    : 'bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100'
                }`}
              >
                <span className={`w-2 h-2 rounded-full ${isInsideGeofence ? 'bg-emerald-500 animate-pulse' : 'bg-rose-500'}`} />
                <MapPin className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">
                  {isInsideGeofence ? `In Office (~${calculatedDistance}m)` : `Outside (~${calculatedDistance}m)`}
                </span>
                <span className="sm:hidden">
                  {isInsideGeofence ? 'In Office' : 'Outside'}
                </span>
              </button>

              <button
                onClick={fetchLiveGps}
                disabled={isLocating}
                title="Check live GPS"
                className="p-1.5 rounded-full bg-slate-50 hover:bg-slate-100 text-slate-500 border border-slate-200 cursor-pointer transition-colors"
              >
                <LocateFixed className={`w-3.5 h-3.5 ${isLocating ? 'animate-spin text-teal-600' : ''}`} />
              </button>
            </div>

            {/* User Profile Mini Bar */}
            <div className="flex items-center gap-2 pl-2 border-l border-slate-200">
              <div className="w-8 h-8 rounded-xl bg-gradient-to-tr from-[#0D9488] to-teal-500 text-white font-bold flex items-center justify-center text-xs shadow-xs">
                {authenticatedEmployee.avatarText || 'AS'}
              </div>
              <div className="hidden md:block text-left">
                <p className="text-xs font-bold text-slate-800 leading-tight">{authenticatedEmployee.name}</p>
                <p className="text-[10px] text-slate-400">{authenticatedEmployee.designation}</p>
              </div>

              <button
                onClick={onLogout}
                title="Sign Out"
                className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer ml-1"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>

          </div>
        </div>
      </header>

      {/* MAIN BODY: ADAPTS RESPONSIVELY TO DESKTOP & MOBILE */}
      <main className="flex-1 max-w-6xl mx-auto w-full px-4 sm:px-6 py-6 md:py-8 flex flex-col justify-center">
        
        <div className="w-full mx-auto transition-all duration-300 grid grid-cols-1 md:grid-cols-12 gap-6 max-w-sm md:max-w-5xl">

          {/* MAIN PUNCH ACTION CARD (Spans full on mobile, 7 cols on desktop) */}
          <div className="bg-white rounded-3xl border border-slate-200/80 shadow-xl p-6 sm:p-8 flex flex-col justify-between text-center relative overflow-hidden w-full md:col-span-7 lg:col-span-8 md:min-h-[460px]">
            {/* Live Clock Header */}
            <div className="space-y-1">
              <p className="text-xs font-bold text-slate-400 uppercase tracking-wider">{liveDate}</p>
              <h2 className="text-4xl sm:text-5xl font-extrabold font-mono text-slate-900 tracking-tight">
                {liveTime || '09:00:00 AM'}
              </h2>

              {effectivePolicy && (
                <div className="pt-2 flex items-center justify-center">
                  <span
                    className={`inline-flex items-center gap-1.5 text-[11px] font-semibold px-3 py-1 rounded-full border ${
                      effectivePolicy.tierCode === 'DIRECTOR'
                        ? 'bg-amber-50 text-amber-800 border-amber-200'
                        : effectivePolicy.tierCode === 'INTERN'
                        ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                        : 'bg-teal-50 text-teal-800 border-teal-200'
                    }`}
                  >
                    {effectivePolicy.tierCode === 'DIRECTOR' ? (
                      <>
                        <Crown className="w-3.5 h-3.5 text-amber-600" />
                        <span>
                          Director Tier • {effectivePolicy.geofenceEnforced ? `${effectivePolicy.allowedRadiusMeters}m Geofence` : 'Geofence Exempt'}
                        </span>
                      </>
                    ) : effectivePolicy.tierCode === 'INTERN' ? (
                      <>
                        <GraduationCap className="w-3.5 h-3.5 text-indigo-600" />
                        <span>Intern Policy • {effectivePolicy.minFullDayHours}h Target</span>
                      </>
                    ) : (
                      <>
                        <ShieldCheck className="w-3.5 h-3.5 text-teal-600" />
                        <span>Full-Time Staff • {effectivePolicy.minFullDayHours}h Target</span>
                      </>
                    )}
                  </span>
                </div>
              )}
            </div>

            {/* Punch Action Centerpiece */}
            <div className="my-auto py-6 flex flex-col items-center justify-center">
              
              {/* 1. NOT CLOCKED IN */}
              {punchState === 'NOT_CLOCKED_IN' && (
                <div className="flex flex-col items-center space-y-4">
                  <button
                    onClick={handlePunchIn}
                    disabled={!isInsideGeofence}
                    className={`relative w-44 h-44 sm:w-48 sm:h-48 rounded-full font-extrabold text-lg flex flex-col items-center justify-center shadow-lg transition-all cursor-pointer ${
                      isInsideGeofence
                        ? 'bg-gradient-to-tr from-[#0D9488] via-teal-600 to-teal-500 hover:scale-105 active:scale-95 text-white shadow-teal-600/30'
                        : 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed shadow-none'
                    }`}
                  >
                    {isInsideGeofence && (
                      <span className="absolute inset-0 rounded-full border-2 border-teal-500/40 animate-ping pointer-events-none" />
                    )}
                    <Play className={`w-9 h-9 mb-1.5 ${isInsideGeofence ? 'fill-white' : 'fill-slate-400'}`} />
                    <span className="tracking-wide">{isInsideGeofence ? 'PUNCH IN' : 'OUTSIDE'}</span>
                  </button>

                  <p className="text-xs font-semibold text-slate-500">
                    {isInsideGeofence ? '● Within office boundary' : `● Outside office boundary (${officeConfig.radiusMeters}m required)`}
                  </p>
                </div>
              )}

              {/* 2. CLOCKED IN */}
              {punchState === 'CLOCKED_IN' && (
                <div className="flex flex-col items-center space-y-6 w-full max-w-sm mx-auto">
                  <div className="text-center">
                    <span className="text-5xl font-mono font-black text-slate-900 tracking-tight">
                      {formatTimer(elapsedSeconds)}
                    </span>
                    <p className="text-xs text-teal-600 font-semibold mt-1.5 flex items-center justify-center gap-1">
                      <span className="w-2 h-2 rounded-full bg-teal-500 animate-ping"></span>
                      <span>Clocked in at {clockInTime}</span>
                    </p>
                  </div>

                  <div className="w-full space-y-3">
                    <button
                      onClick={handlePunchOut}
                      className="w-full py-4 rounded-2xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-sm shadow-md shadow-rose-600/25 active:scale-98 transition-all cursor-pointer flex items-center justify-center gap-2"
                    >
                      <LogOut className="w-4 h-4" />
                      <span>Punch Out</span>
                    </button>

                    <div className="grid grid-cols-2 gap-2">
                      <button
                        onClick={() => startBreak('Lunch')}
                        className="py-2.5 px-3 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-800 text-xs font-semibold border border-amber-200 transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <span>🍱 Lunch Break</span>
                      </button>

                      <button
                        onClick={() => startBreak('Tea')}
                        className="py-2.5 px-3 rounded-xl bg-orange-50 hover:bg-orange-100 text-orange-800 text-xs font-semibold border border-orange-200 transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Coffee className="w-3.5 h-3.5 text-orange-600" />
                        <span>Tea Break</span>
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* 3. ON BREAK */}
              {punchState === 'ON_BREAK' && (
                <div className="flex flex-col items-center space-y-6 w-full max-w-sm mx-auto">
                  <div className="text-center">
                    <span className="text-5xl font-mono font-black text-amber-600 tracking-tight">
                      {formatTimer(breakSeconds)}
                    </span>
                    <p className="text-xs text-amber-600 font-semibold mt-1.5 flex items-center justify-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-amber-500 animate-ping"></span>
                      <span>On Break • Max {effectivePolicy?.maxBreakMinutesTotal ?? 60}m allowed</span>
                    </p>
                  </div>

                  <button
                    onClick={resumeFromBreak}
                    className="w-full py-4 rounded-2xl bg-[#0D9488] hover:bg-teal-700 text-white font-bold text-sm shadow-md shadow-teal-700/25 active:scale-98 transition-all cursor-pointer flex items-center justify-center gap-2"
                  >
                    <Play className="w-4 h-4 fill-white" />
                    <span>Resume Work</span>
                  </button>
                </div>
              )}

              {/* 4. CLOCKED OUT */}
              {punchState === 'CLOCKED_OUT' && (
                <div className="flex flex-col items-center space-y-4 w-full text-center">
                  <div className="w-14 h-14 rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center mx-auto shadow-xs">
                    <CheckCircle2 className="w-8 h-8" />
                  </div>
                  <div>
                    <h3 className="text-lg font-bold text-slate-900">Shift Completed</h3>
                    <p className="text-xs text-slate-500 mt-1">
                      {clockInTime} – {clockOutTime} ({formatTimer(elapsedSeconds)})
                    </p>
                  </div>
                  <button
                    onClick={handlePunchIn}
                    className="text-xs text-teal-600 hover:text-teal-700 font-bold flex items-center gap-1.5 cursor-pointer pt-2"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Punch In Again</span>
                  </button>
                </div>
              )}

            </div>

            {/* Bottom Shift Info */}
            <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-400">
              <span className="flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-teal-600" />
                Shift: {officeConfig.shiftTiming}
              </span>
              <span className="truncate max-w-[200px]" title={officeConfig.name}>{officeConfig.name}</span>
            </div>

          </div>

          {/* SIDE INFORMATION & TIMELINE PANEL (Desktop right column, Mobile lower stack) */}
          <div className="space-y-4 w-full md:col-span-5 lg:col-span-4">
            
            {/* Device & Location Status Card */}
            <div className="bg-white rounded-3xl border border-slate-200/80 shadow-md p-5 space-y-3">
              <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">Attendance Status</p>

              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-500 flex items-center gap-1.5">
                    <Building2 className="w-3.5 h-3.5 text-teal-600" />
                    Office Zone
                  </span>
                  <span className="font-semibold text-slate-800 truncate max-w-[150px]" title={officeConfig.name}>
                    {officeConfig.name}
                  </span>
                </div>

                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-500 flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                    Geofence
                  </span>
                  {effectivePolicy && !effectivePolicy.geofenceEnforced ? (
                    <span className="font-bold text-amber-700 flex items-center gap-1">
                      <Crown className="w-3 h-3 text-amber-600" />
                      <span>Exempt (Director)</span>
                    </span>
                  ) : (
                    <span className={`font-semibold ${isInsideGeofence ? 'text-emerald-700' : 'text-rose-700'}`}>
                      {isInsideGeofence ? `Within ${officeConfig.radiusMeters}m` : `Outside ${officeConfig.radiusMeters}m`}
                    </span>
                  )}
                </div>

                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-500 flex items-center gap-1.5">
                    <Smartphone className="w-3.5 h-3.5 text-teal-600" />
                    Device
                  </span>
                  <span className="font-mono text-slate-600 truncate max-w-[130px]" title={deviceName}>
                    {deviceName}
                  </span>
                </div>
              </div>
            </div>

            {/* Break Windows & Allowances Card */}
            <div className="bg-white rounded-3xl border border-slate-200/80 shadow-md p-5 space-y-3">
              <div className="flex items-center justify-between">
                <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1.5">
                  <Coffee className="w-3.5 h-3.5 text-amber-500" />
                  <span>Company Break Timings</span>
                </p>
                <span className="text-[10px] font-bold text-amber-800 bg-amber-50 px-2.5 py-0.5 rounded-full border border-amber-200 flex items-center gap-1">
                  {effectivePolicy?.breakType === 'FIXED' ? (
                    <>
                      <Clock className="w-3 h-3 text-amber-600" />
                      <span>{effectivePolicy?.maxBreaksPerDay ?? 2} Breaks / {effectivePolicy?.maxBreakMinutesTotal ?? 60}m</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-3 h-3 text-amber-600" />
                      <span>Flexible • {effectivePolicy?.maxBreaksPerDay ?? 2} Breaks / {effectivePolicy?.maxBreakMinutesTotal ?? 60}m</span>
                    </>
                  )}
                </span>
              </div>

              {effectivePolicy?.breakType === 'FIXED' ? (
                <div className="grid grid-cols-2 gap-2 pt-1">
                  <div className="bg-amber-50/60 border border-amber-200/70 rounded-2xl p-2.5">
                    <span className="text-[10px] font-bold text-amber-800 uppercase tracking-wider block">🍱 Lunch Break</span>
                    <span className="text-xs font-extrabold text-slate-900 font-mono mt-0.5 block">
                      {format12Hour(effectivePolicy?.lunchBreakStart || '13:30')} – {format12Hour(effectivePolicy?.lunchBreakEnd || '14:15')}
                    </span>
                    <span className="text-[9px] text-amber-700/80">Designated Window</span>
                  </div>

                  <div className="bg-orange-50/60 border border-orange-200/70 rounded-2xl p-2.5">
                    <span className="text-[10px] font-bold text-orange-800 uppercase tracking-wider block">☕ Tea / Short Break</span>
                    <span className="text-xs font-extrabold text-slate-900 font-mono mt-0.5 block">
                      {format12Hour(effectivePolicy?.teaBreakStart || '16:30')} – {format12Hour(effectivePolicy?.teaBreakEnd || '16:45')}
                    </span>
                    <span className="text-[9px] text-orange-700/80">Designated Window</span>
                  </div>
                </div>
              ) : (
                <div className="space-y-2 pt-1">
                  <div className="grid grid-cols-2 gap-2">
                    <div className="bg-amber-50/60 border border-amber-200/70 rounded-2xl p-2.5">
                      <span className="text-[10px] font-bold text-amber-800 uppercase tracking-wider block">🍱 Lunch Break</span>
                      <span className="text-xs font-extrabold text-slate-900 font-mono mt-0.5 block">
                        Flexible
                      </span>
                      <span className="text-[9px] text-amber-700/80">Suggested ~45 mins</span>
                    </div>

                    <div className="bg-orange-50/60 border border-orange-200/70 rounded-2xl p-2.5">
                      <span className="text-[10px] font-bold text-orange-800 uppercase tracking-wider block">☕ Tea / Coffee</span>
                      <span className="text-xs font-extrabold text-slate-900 font-mono mt-0.5 block">
                        Flexible
                      </span>
                      <span className="text-[9px] text-orange-700/80">Suggested ~15 mins</span>
                    </div>
                  </div>
                  <p className="text-[10px] text-slate-400 text-center">
                    Take breaks flexibly at your convenience within daily shift limits.
                  </p>
                </div>
              )}
            </div>

            {/* Today's Punches Card */}
            <div className="bg-white rounded-3xl border border-slate-200/80 shadow-md p-5 space-y-3">
              <div className="flex items-center justify-between">
                <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">Today's Activity</p>
                <Clock className="w-3.5 h-3.5 text-slate-400" />
              </div>

              {todayPunches.length === 0 ? (
                <p className="text-xs text-slate-400 py-3 text-center">No punches recorded today</p>
              ) : (
                <div className="space-y-2">
                  {todayPunches.map((p) => (
                    <div key={p.id} className="flex items-center justify-between text-xs">
                      <div className="flex items-center gap-2">
                        <span
                          className={`w-2 h-2 rounded-full ${
                            p.type === 'IN' ? 'bg-teal-500' : p.type === 'OUT' ? 'bg-rose-500' : 'bg-amber-500'
                          }`}
                        />
                        <span className="text-slate-800 font-medium">{p.label}</span>
                      </div>
                      <span className="font-mono text-slate-600 font-bold">{p.time}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Demo Reset Card */}
            <div className="bg-white rounded-2xl border border-slate-200/80 p-3 flex items-center justify-between text-xs text-slate-500">
              <span>Demo State</span>
              <button
                onClick={resetTodayForDemo}
                className="text-teal-600 hover:text-teal-700 font-semibold cursor-pointer hover:underline"
              >
                Reset Today
              </button>
            </div>

          </div>

        </div>

      </main>

      {/* MOBILE BOTTOM NAVIGATION BAR */}
      {onNavigate && (
        <nav className="sm:hidden fixed bottom-0 left-0 right-0 bg-white border-t border-slate-200/80 z-40 px-6 py-2.5 flex items-center justify-around shadow-lg">
          <button
            type="button"
            onClick={() => onNavigate('dashboard')}
            className={`flex flex-col items-center gap-1 text-[11px] font-bold cursor-pointer ${
              currentView === 'dashboard' ? 'text-teal-600' : 'text-slate-400'
            }`}
          >
            <CalendarDays className="w-4 h-4" />
            <span>Dashboard</span>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('punch')}
            className={`flex flex-col items-center gap-1 text-[11px] font-bold cursor-pointer ${
              currentView === 'punch' ? 'text-teal-600' : 'text-slate-400'
            }`}
          >
            <Clock className="w-4 h-4" />
            <span>Punch Clock</span>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('config')}
            className={`flex flex-col items-center gap-1 text-[11px] font-bold cursor-pointer ${
              currentView === 'config' ? 'text-teal-600' : 'text-slate-400'
            }`}
          >
            <Sliders className="w-4 h-4" />
            <span>Config</span>
          </button>
        </nav>
      )}

      {/* Floating Toast */}
      {toast && (
        <div className="fixed bottom-16 sm:bottom-6 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-medium shadow-xl">
          {toast}
        </div>
      )}

      {/* Subtle Footer */}
      <footer className="text-center text-[11px] text-slate-400 py-3 border-t border-slate-200/60 bg-white hidden sm:block">
        THRM Workplace Attendance • Desktop & Mobile
      </footer>

    </div>
  );
};