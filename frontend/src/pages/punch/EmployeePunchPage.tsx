import React, { useState, useEffect, useRef } from 'react';
import { 
  MapPin, 
  Play, 
  LogOut, 
  Coffee,
  LocateFixed,
  CheckCircle2,
  Smartphone,
  Building2,
  Clock,
  ShieldCheck,
  Crown,
  GraduationCap,
  House,
  Sparkles,
  Clapperboard,
  X,
  AlertCircle
} from 'lucide-react';
import { useAttendance } from '../../context/useAttendance';
import type { PunchMode } from '../../context/AttendanceContextValue';
import type { AuthenticatedEmployee } from '../../services/authService';
import { getDeviceName } from '../../services/deviceService';
import { calculateDistance, getCurrentGpsPosition, formatGpsError } from '../../services/geoService';
import { companyService } from '../../services/companyService';
import { format12Hour } from '../../utils/timeUtils';
import { DesktopNavTabs, MobileBottomNav } from '../../components/navigation/NavigationTabs';
import { CorrectionRequestModal } from '../../components/attendance/CorrectionRequestModal';
import { API_BASE } from '../../config/api';
import { StatusIcon } from '../../components/common/StatusIcon';
import { activeBreakWindows } from '../../utils/breakWindows';
import { useCompanyBrand } from '../../hooks/useCompanyBrand';
import { BrandMark } from '../../components/common/BrandMark';
import { ProfileMenu } from '../../components/common/ProfileMenu';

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
  const brand = useCompanyBrand(authenticatedEmployee.companyId);
  const {
    punchState,
    currentWorkMode,
    approvalStatus,
    approvalType,
    inOfficeMinutes,
    outOfOfficeMinutes,
    clockInTime,
    clockOutTime,
    elapsedSeconds,
    breakSeconds,
    breaks,
    todayPunches,
    punchIn,
    punchOut,
    startShootWork,
    returnToOffice,
    startBreak,
    resumeFromBreak,
    isPunching,
    dayWorkMode,
  } = useAttendance();

  // Role is computed by the server (policy tier / designation / company ownership)
  const isDirectorAdmin = Boolean(
    authenticatedEmployee && (authenticatedEmployee.role === 'ADMIN' || (authenticatedEmployee as any).policyTierCode === 'DIRECTOR')
  );

  /** What the employee tapped in the mode selector (null = their usual mode) */
  const [pickedMode, setPickedMode] = useState<PunchMode | null>(null);
  const [liveTime, setLiveTime] = useState<string>('');
  const [liveDate, setLiveDate] = useState<string>('');
  const [toast, setToast] = useState<string | null>(null);

  // Reason Modal State (for outside geofence / shoot / GPS offline punches)
  const [isReasonModalOpen, setIsReasonModalOpen] = useState<boolean>(false);
  const [reasonCategory, setReasonCategory] = useState<'SHOOT' | 'MEETING' | 'WFH' | 'GPS_ISSUE' | 'FIELD_WORK'>('SHOOT');
  const [reasonText, setReasonText] = useState<string>('');
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<'PUNCH_IN' | 'REQUEST_WFH' | 'SWITCH_SHOOT' | 'LEFT_GEOFENCE' | null>(null);
  const [outsideNotice, setOutsideNotice] = useState<string | null>(null);
  const [isSubmittingReason, setIsSubmittingReason] = useState<boolean>(false);
  const [showCorrection, setShowCorrection] = useState<boolean>(false);
  const [holidayInfo, setHolidayInfo] = useState<{
    today: { off: boolean; kind: string; name: string | null };
    upcoming: { id: string; date: string; name: string }[];
  } | null>(null);

  useEffect(() => {
    fetch(`${API_BASE}/company/holidays`)
      .then((r) => r.json())
      .then((json) => {
        if (json?.success) setHolidayInfo({ today: json.today, upcoming: json.upcoming || [] });
      })
      .catch(() => {});
  }, []);
  const geofenceSnoozeUntil = useRef<number>(0);
  const outsideStreak = useRef<number>(0);
  const [pendingApprovalsCount, setPendingApprovalsCount] = useState<number>(0);

  // Geofence state (real-time device GPS)
  const [isInsideGeofence, setIsInsideGeofence] = useState<boolean>(true);
  const [isLocating, setIsLocating] = useState<boolean>(false);
  const [calculatedDistance, setCalculatedDistance] = useState<number | null>(null);

  // Office configuration state (dynamically loaded from company settings)
  const [officeConfig, setOfficeConfig] = useState({
    name: 'THRM Main Office',
    address: '',
    latitude: 0,
    longitude: 0,
    radiusMeters: 50,
    // Filled from the employee's effective policy (their custom shift, or their tier's)
    shiftTiming: '',
  });

  // Effective Policy for logged-in employee (Full-Time, Intern, Director)
  const [effectivePolicy, setEffectivePolicy] = useState<{
    tierCode: string;
    tierName: string;
    geofenceEnforced: boolean;
    allowedRadiusMeters: number;
    allowWfh: boolean;
    maxWfhDaysMonthly: number;
    requireWfhApproval?: boolean;
    minFullDayHours: number;
    minHalfDayHours: number;
    shiftStartTime?: string;
    shiftEndTime?: string;
    lunchBreakStart?: string;
    lunchBreakEnd?: string;
    teaBreakStart?: string;
    teaBreakEnd?: string;
    /** Windows for breaks 3..6 */
    extraBreakWindows?: { start: string; end: string }[];
    maxBreaksPerDay?: number;
    maxBreakMinutesTotal?: number;
    breakType?: 'FIXED' | 'FLEXIBLE';
    /** Remote tier: every punch-in is Work From Home (no office geofence) */
    wfhOnly?: boolean;
    /** Company setting: On Shoot / Field is offered (default on) */
    allowShootMode?: boolean;
    /** Company setting: office staff can pick WFH, and remote staff the office (default off) */
    allowWorkModeChoice?: boolean;
    office?: any;
    officeName?: string;
    officeAddress?: string;
    officeLat?: number;
    officeLng?: number;
  } | null>(null);

  const deviceName = getDeviceName();

  // Dynamically load company settings & employee effective policy
  useEffect(() => {
    const compId = authenticatedEmployee.companyId || 'default';
    companyService.getCompanyConfig(compId).then((res) => {
      if (res.success && res.config) {
        setOfficeConfig((prev) => ({
          ...prev,
          name: res.config!.officeName || prev.name,
          address: res.config!.officeAddress || prev.address,
          latitude: res.config!.latitude || prev.latitude,
          longitude: res.config!.longitude || prev.longitude,
          radiusMeters: res.config!.geofenceRadiusMeters || prev.radiusMeters,
        }));
        if (res.config!.maxBreaksPerDay) {
          setEffectivePolicy((prev) => prev ? ({
            ...prev,
            maxBreaksPerDay: Number(res.config!.maxBreaksPerDay) || 2,
            maxBreakMinutesTotal: Number(res.config!.maxBreakMinutesTotal) || 60,
            breakType: res.config!.breakType || prev.breakType || 'FLEXIBLE',
            lunchBreakStart: res.config!.lunchBreakStart || prev.lunchBreakStart,
            lunchBreakEnd: res.config!.lunchBreakEnd || prev.lunchBreakEnd,
            teaBreakStart: res.config!.teaBreakStart || prev.teaBreakStart,
            teaBreakEnd: res.config!.teaBreakEnd || prev.teaBreakEnd,
          }) : null);
        }
      }
    }).catch(() => {});

    if (authenticatedEmployee?.id) {
      companyService.getEmployeeEffectivePolicy(authenticatedEmployee.id, authenticatedEmployee.companyId).then((res) => {
        if (res.success && res.effectivePolicy) {
          const ep = res.effectivePolicy;
          setEffectivePolicy(ep);
          setOfficeConfig((prev) => ({
            ...prev,
            name: ep.office?.name || (ep as any).officeName || prev.name,
            address: ep.office?.address || (ep as any).officeAddress || prev.address,
            latitude: Number(ep.office?.latitude ?? (ep as any).officeLat) || prev.latitude,
            longitude: Number(ep.office?.longitude ?? (ep as any).officeLng) || prev.longitude,
            radiusMeters: Number(ep.allowedRadiusMeters ?? ep.office?.radiusMeters) || prev.radiusMeters,
            shiftTiming:
              ep.shiftStartTime && ep.shiftEndTime
                ? `${format12Hour(ep.shiftStartTime)} – ${format12Hour(ep.shiftEndTime)}`
                : prev.shiftTiming,
          }));
          if (!ep.geofenceEnforced && !(ep.wfhOnly && ep.allowWorkModeChoice)) {
            setIsInsideGeofence(true);
          }
        }
      }).catch(() => {});
    }
    if (isDirectorAdmin) {
      fetch(`${API_BASE}/attendance/pending-approvals`)
        .then((r) => r.json())
        .then((data) => {
          if (data && data.success) {
            setPendingApprovalsCount(data.totalPending || 0);
          }
        })
        .catch(() => {});
    }
  }, [authenticatedEmployee.id, authenticatedEmployee.companyId, isDirectorAdmin]);

  // Auto-fetch real-time GPS position on component mount or coordinate resolution
  useEffect(() => {
    if (officeConfig.latitude && officeConfig.longitude) {
      fetchLiveGps(true);
    }
  }, [officeConfig.latitude, officeConfig.longitude, officeConfig.radiusMeters, effectivePolicy?.geofenceEnforced]);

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

  const fetchLiveGps = async (silent = false) => {
    setIsLocating(true);
    try {
      const pos = await getCurrentGpsPosition();
      if (officeConfig.latitude && officeConfig.longitude) {
        const dist = calculateDistance(
          pos.latitude,
          pos.longitude,
          officeConfig.latitude,
          officeConfig.longitude
        );
        const radius = Number(effectivePolicy?.allowedRadiusMeters ?? officeConfig.radiusMeters) || 50;
        const inside = dist <= radius;
        const roundedDist = Math.round(dist);
        setCalculatedDistance(roundedDist);
        // Remote staff who may choose the office need the real answer: their office punch is location-checked
        if (effectivePolicy && !effectivePolicy.geofenceEnforced && !(effectivePolicy.wfhOnly && effectivePolicy.allowWorkModeChoice)) {
          setIsInsideGeofence(true);
        } else {
          setIsInsideGeofence(inside);
        }
        if (!silent) {
          showToast(inside ? `GPS Verified: In office (~${roundedDist}m away)` : `GPS Verified: Outside office (~${roundedDist}m away, allowed within ${radius}m)`);
        }
      } else {
        setCalculatedDistance(0);
        setIsInsideGeofence(true);
        if (!silent) {
          showToast('GPS Verified: Location acquired successfully.');
        }
      }
    } catch (err: any) {
      const friendlyMsg = formatGpsError(err);
      if (!silent) {
        showToast(friendlyMsg);
      }
    } finally {
      setIsLocating(false);
    }
  };                                                                        

  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showToast = (msg: string) => {
    setToast(msg);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), msg.length > 80 ? 6000 : 3500);
  };

  // Directors/founders (and tiers without geofence enforcement) are exempt from location prompts
  // Remote (WFH-only) staff have no geofence either, but they are NOT directors: shoots still need a reason
  const isWfhOnly = Boolean(effectivePolicy?.wfhOnly) && !isDirectorAdmin;
  const isDirectorUser = Boolean(isDirectorAdmin || (effectivePolicy && !effectivePolicy.geofenceEnforced && !isWfhOnly));
  // Companies that never work on shoots / in the field turn this off in Config
  const shootAllowed = effectivePolicy !== null && effectivePolicy.allowShootMode !== false; // hidden until the setting loads, so it never flashes
  // Keep showing shoot hours already logged today, even after the setting is turned off
  const showShootHours = shootAllowed || outOfOfficeMinutes > 0;
  // Left the office with no shoot mode: there is nothing to request, only stay or punch out
  const leftOfficeOnly = pendingAction === 'LEFT_GEOFENCE' && !shootAllowed;

  // Office / WFH choice (Config). The employee's tier still decides whether office staff get WFH at all.
  const workModeChoice = Boolean(effectivePolicy?.allowWorkModeChoice);
  const usualMode: PunchMode = isWfhOnly ? 'WFH' : 'OFFICE';
  const punchModes: PunchMode[] = [usualMode];
  if (workModeChoice && isWfhOnly) punchModes.push('OFFICE');
  if (workModeChoice && !isWfhOnly && effectivePolicy?.allowWfh !== false) punchModes.push('WFH');
  if (shootAllowed) punchModes.push('SHOOT');
  const selectedWorkMode: PunchMode = pickedMode && punchModes.includes(pickedMode) ? pickedMode : usualMode;
  // Is today a Work From Home day? Before punching in, that is whatever is selected.
  const isHomeDay =
    punchState === 'NOT_CLOCKED_IN'
      ? selectedWorkMode === 'WFH' || (isWfhOnly && selectedWorkMode === 'SHOOT')
      : approvalType === 'WFH' || dayWorkMode === 'WFH' || (isWfhOnly && !(workModeChoice && dayWorkMode === 'OFFICE'));
  // Name the office only when it is a real choice; otherwise the server uses the employee's usual mode
  const officeMode: PunchMode | undefined = workModeChoice ? 'OFFICE' : undefined;

  const openReasonModal = (action: 'PUNCH_IN' | 'REQUEST_WFH' | 'SWITCH_SHOOT' | 'LEFT_GEOFENCE', category: typeof reasonCategory, notice?: string | null) => {
    setPendingAction(action);
    setReasonCategory(category);
    setReasonText('');
    setReasonError(null);
    setOutsideNotice(notice || null);
    setIsReasonModalOpen(true);
  };

  const handlePunchIn = async () => {
    if (isPunching) return;
    if (punchState !== 'NOT_CLOCKED_IN') {
      showToast(
        punchState === 'CLOCKED_OUT'
          ? 'Your shift for today is already completed. Use Request a correction if needed.'
          : 'You are already punched in for this shift.'
      );
      return;
    }

    if (selectedWorkMode === 'SHOOT') {
      if (isDirectorUser) {
        const res = await punchIn('SHOOT');
        showToast(res.message);
      } else {
        // Shoot / field punch-in always needs the shoot or meeting details for the directors
        openReasonModal('PUNCH_IN', 'SHOOT');
      }
      return;
    }

    // Office staff asking to work from home today: the directors need the reason, unless no approval is needed
    if (selectedWorkMode === 'WFH' && !isWfhOnly && !isDirectorAdmin && effectivePolicy?.requireWfhApproval !== false) {
      openReasonModal('REQUEST_WFH', 'WFH');
      return;
    }

    // Work From Home (always the usual mode for remote employees): no office location check
    if (selectedWorkMode === 'WFH') {
      const wfhRes = await punchIn('WFH');
      showToast(wfhRes.message);
      return;
    }

    // Office punch: the SERVER verifies the geofence with the device's live GPS
    const res = await punchIn(officeMode);
    if (res.success) {
      showToast(res.message);
      return;
    }
    if (res.needsChoice) {
      if (typeof res.distanceMeters === 'number') {
        setCalculatedDistance(res.distanceMeters);
      }
      setIsInsideGeofence(false);
      const wfhAllowed = res.allowWfh !== false && effectivePolicy?.allowWfh !== false;
      openReasonModal(
        'PUNCH_IN',
        res.code === 'GPS_UNAVAILABLE' || isWfhOnly ? 'GPS_ISSUE' : wfhAllowed ? 'WFH' : shootAllowed ? 'FIELD_WORK' : 'MEETING',
        res.message
      );
      return;
    }
    showToast(res.message);
  };

  const handleSwitchToShoot = async () => {
    if (isPunching) return;
    if (isDirectorUser) {
      const res = await startShootWork();
      showToast(res.message);
      return;
    }
    openReasonModal('SWITCH_SHOOT', 'SHOOT');
  };

  const handleReasonSubmit = async () => {
    if (isSubmittingReason) return;
    if ((pendingAction === 'PUNCH_IN' || pendingAction === 'REQUEST_WFH') && punchState !== 'NOT_CLOCKED_IN') {
      setIsReasonModalOpen(false);
      showToast(
        punchState === 'CLOCKED_OUT'
          ? 'Your shift for today is already completed.'
          : 'You are already punched in for this shift.'
      );
      return;
    }
    if (!reasonText.trim()) {
      setReasonError('Please write the reason or project details before submitting.');
      return;
    }

    const categoryNames: Record<string, string> = {
      SHOOT: 'Shoot / Production',
      MEETING: 'Client Meeting',
      WFH: 'Work From Home',
      GPS_ISSUE: 'GPS Issue',
      FIELD_WORK: 'Field Work',
    };
    const fullReason = `${categoryNames[reasonCategory] || 'Field Work'} - ${reasonText.trim()}`;

    setIsSubmittingReason(true);
    let res;
    if (pendingAction === 'SWITCH_SHOOT' || pendingAction === 'LEFT_GEOFENCE') {
      res = await startShootWork(fullReason);
    } else if (reasonCategory === 'WFH') {
      res = await punchIn('WFH', reasonText.trim());
    } else if (reasonCategory === 'GPS_ISSUE' || !shootAllowed) {
      // Office punch with an explanation: recorded and sent to directors for approval
      res = await punchIn(officeMode, fullReason);
    } else {
      res = await punchIn('SHOOT', fullReason);
    }
    setIsSubmittingReason(false);

    if (!res.success) {
      setReasonError(res.message);
      return;
    }
    setIsReasonModalOpen(false);
    showToast(res.message);
  };

  const handlePunchOut = async () => {
    if (isPunching) return;
    const res = await punchOut();
    showToast(res.message);
  };

  const runAction = async (action: () => Promise<{ message: string }>) => {
    if (isPunching) return;
    const res = await action();
    showToast(res.message);
  };

  // ── Left-the-office detection ──
  // While punched in at the office, watch the device location. If the employee moves outside the
  // allowed radius (two consecutive readings, allowing for GPS accuracy), ask why and send the
  // directors a field-work request. Works while the app is open (browsers pause GPS in the background).
  useEffect(() => {
    // Not on WFH days either (remote staff, or a regular employee who punched in as Work From Home)
    if (punchState !== 'CLOCKED_IN' || currentWorkMode !== 'OFFICE' || isDirectorUser || isHomeDay) return;
    if (!officeConfig.latitude || !officeConfig.longitude || typeof navigator === 'undefined' || !navigator.geolocation) return;

    const radius = Number(effectivePolicy?.allowedRadiusMeters ?? officeConfig.radiusMeters) || 50;
    outsideStreak.current = 0;
    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const dist = calculateDistance(pos.coords.latitude, pos.coords.longitude, officeConfig.latitude, officeConfig.longitude);
        const slack = Math.min(Math.max(pos.coords.accuracy || 0, 20), 100);
        setCalculatedDistance(Math.round(dist));
        if (dist > radius + slack) {
          outsideStreak.current += 1;
        } else {
          outsideStreak.current = 0;
          setIsInsideGeofence(true);
          return;
        }
        if (outsideStreak.current >= 2 && Date.now() > geofenceSnoozeUntil.current) {
          setIsInsideGeofence(false);
          geofenceSnoozeUntil.current = Date.now() + 10 * 60 * 1000;
          if (typeof navigator.vibrate === 'function') navigator.vibrate([200, 100, 200]);
          openReasonModal(
            'LEFT_GEOFENCE',
            'SHOOT',
            shootAllowed
              ? `You seem to have left the office (~${Math.round(dist)}m away, allowed ${radius}m). Tell your directors why, or punch out.`
              : `You seem to have left the office (~${Math.round(dist)}m away, allowed ${radius}m). Punch out if you are done for the day.`
          );
        }
      },
      () => {
        // GPS errors are ignored here; the server still verifies each punch
      },
      { enableHighAccuracy: true, maximumAge: 30000, timeout: 30000 }
    );
    return () => navigator.geolocation.clearWatch(watchId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [punchState, currentWorkMode, isDirectorUser, isHomeDay, shootAllowed, officeConfig.latitude, officeConfig.longitude, officeConfig.radiusMeters, effectivePolicy?.allowedRadiusMeters]);

  const formatTimer = (sec: number) => {
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-between selection:bg-teal-500 selection:text-white font-sans text-slate-900 pb-16 sm:pb-0">
      
      {/* IFRAME DOMAIN MASKING DETECTED BANNER */}
      {typeof window !== 'undefined' && window.self !== window.top && (
        <div className="bg-gradient-to-r from-amber-600 via-orange-600 to-amber-700 text-white text-xs px-4 py-2.5 flex items-center justify-between shadow-md z-50">
          <div className="flex items-center gap-2">
            <span className="text-base"><StatusIcon name="pin" /></span>
            <span>
              <strong>GPS Blocked by Frame:</strong> Mobile browsers block GPS inside embedded domain masking frames. Open directly at <strong>hrms.thrmuniverse.in</strong> to acquire GPS.
            </span>
          </div>
          <a
            href={window.location.href}
            target="_top"
            className="bg-white text-amber-950 font-bold px-3 py-1.5 rounded-md text-xs hover:bg-amber-50 shrink-0 ml-3 shadow-sm transition-transform active:scale-95"
          >
            Open Direct Portal ↗
          </a>
        </div>
      )}

      {/* TOP NAVIGATION BAR */}
      <header className="bg-white border-b border-slate-200/80 sticky top-0 z-30 shadow-xs">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-3 flex items-center justify-between gap-4">
          
          {/* Logo & Portal Name */}
          <div className="flex items-center gap-3">
            <BrandMark brand={brand} />
            <div>
              <div className="flex items-center gap-2">
                <span className="font-extrabold text-slate-900 text-sm tracking-tight truncate max-w-[160px] sm:max-w-[240px]" title={brand.name}>{brand.name}</span>
                <span className="hidden sm:inline-block text-[11px] font-semibold text-teal-700 bg-teal-50 px-2 py-0.5 rounded-md border border-teal-200/60">
                  Employee Portal
                </span>
              </div>
              <p className="text-[10px] text-slate-400 font-medium">Workplace Attendance</p>
            </div>
          </div>

          {/* Center Navigation Tabs: Dashboard vs Punch Clock vs Config */}
          {onNavigate && (
            <DesktopNavTabs currentView={currentView || 'punch'} onNavigate={onNavigate} showConfig={isDirectorAdmin} pendingApprovalsCount={pendingApprovalsCount} />
          )}

          {/* Center/Right Controls */}
          <div className="flex items-center gap-2 sm:gap-3">

            {/* Geofence Status Pill (remote staff and WFH days have no office geofence) */}
            {isHomeDay ? (
              <span className="flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-full text-xs font-semibold border bg-sky-50 text-sky-700 border-sky-200">
                <House className="w-3.5 h-3.5" />
                <span>Work From Home</span>
              </span>
            ) : (
            <div className="flex items-center gap-1">
              <button
                onClick={() => fetchLiveGps(false)}
                disabled={isLocating}
                title="Tap to verify live GPS location"
                className={`flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-full text-xs font-semibold border transition-all cursor-pointer ${
                  isLocating
                    ? 'bg-amber-50 text-amber-700 border-amber-200'
                    : isInsideGeofence
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                    : 'bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100'
                }`}
              >
                <span className={`w-2 h-2 rounded-full ${isLocating ? 'bg-amber-500 animate-ping' : isInsideGeofence ? 'bg-emerald-500 animate-pulse' : 'bg-rose-500'}`} />
                <MapPin className="w-3.5 h-3.5" />
                <span>
                  {isLocating
                    ? 'Acquiring GPS...'
                    : calculatedDistance !== null
                    ? (isInsideGeofence ? `In Office (~${calculatedDistance}m)` : `Outside (~${calculatedDistance}m)`)
                    : 'Tap to Check GPS'}
                </span>
              </button>

              <button
                onClick={() => fetchLiveGps(false)}
                disabled={isLocating}
                title="Refresh live GPS location"
                className="p-1.5 rounded-full bg-slate-50 hover:bg-slate-100 text-slate-500 border border-slate-200 cursor-pointer transition-colors"
              >
                <LocateFixed className={`w-3.5 h-3.5 ${isLocating ? 'animate-spin text-teal-600' : ''}`} />
              </button>
            </div>
            )}

            {/* User Profile Mini Bar */}
            <div className="flex items-center gap-2 pl-2 border-l border-slate-200">
              <ProfileMenu employee={authenticatedEmployee} onLogout={onLogout} />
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
        
        <div className="w-full mx-auto transition-all duration-300 grid grid-cols-1 md:grid-cols-12 gap-6 max-w-sm md:max-w-5xl md:items-start">

          {/* MAIN PUNCH ACTION CARD (Spans full on mobile, 7 cols on desktop).
              items-start keeps it at its own height instead of stretching with the punch-history column */}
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
                      effectivePolicy.tierCode === 'DIRECTOR' || isDirectorUser
                        ? 'bg-amber-50 text-amber-800 border-amber-200'
                        : effectivePolicy.tierCode === 'INTERN'
                        ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                        : isWfhOnly
                        ? 'bg-violet-50 text-violet-800 border-violet-200'
                        : 'bg-teal-50 text-teal-800 border-teal-200'
                    }`}
                  >
                    {effectivePolicy.tierCode === 'DIRECTOR' || isDirectorUser ? (
                      <>
                        <Crown className="w-3.5 h-3.5 text-amber-600" />
                        <span>
                          Director Tier • Flexible Hours (No Late Policy) • Geofence Exempt
                        </span>
                      </>
                    ) : effectivePolicy.tierCode === 'INTERN' ? (
                      <>
                        <GraduationCap className="w-3.5 h-3.5 text-indigo-600" />
                        <span>Intern Policy • {effectivePolicy.minFullDayHours}h Target</span>
                      </>
                    ) : isWfhOnly ? (
                      <>
                        <House className="w-3.5 h-3.5 text-violet-600" />
                        <span>Remote Staff • Work From Home • {effectivePolicy.minFullDayHours}h Target</span>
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
            <div className="my-auto py-5 flex flex-col items-center justify-center">
              
              {/* 1. NOT CLOCKED IN */}
              {punchState === 'NOT_CLOCKED_IN' && (
                <div className="flex flex-col items-center space-y-3.5 w-full max-w-sm">
                  {/* Rejection Alert if request was disapproved */}
                  {approvalStatus === 'REJECTED' && (
                    <div className="w-full bg-rose-50 border border-rose-200 rounded-2xl p-3 text-center shadow-2xs">
                      <div className="flex items-center justify-center gap-1.5 text-rose-800 text-xs font-bold">
                        <span><StatusIcon name="rejected" /> Today's Out-of-Office Request Disapproved</span>
                      </div>
                      <p className="text-[11px] text-rose-700 mt-0.5">
                        Request was rejected by your director. Logged hours are discarded and marked as Absent.
                      </p>
                    </div>
                  )}

                  {/* Mode Selector Pill (only when there is something to choose: see Config) */}
                  {punchModes.length > 1 && (
                  <div className="inline-flex flex-wrap justify-center p-1 rounded-2xl bg-slate-100 border border-slate-200/90 shadow-2xs">
                    {punchModes.filter((m) => m !== 'SHOOT').map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setPickedMode(m)}
                      className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                        selectedWorkMode === m
                          ? 'bg-white text-teal-800 shadow-xs'
                          : 'text-slate-500 hover:text-slate-900'
                      }`}
                    >
                      {m === 'WFH' ? (
                        <>
                          <House className="w-3.5 h-3.5 text-violet-600" />
                          <span>Work From Home</span>
                        </>
                      ) : (
                        <>
                          <Building2 className="w-3.5 h-3.5 text-teal-600" />
                          <span>Office Punch</span>
                        </>
                      )}
                    </button>
                    ))}
                    {shootAllowed && (
                    <button
                      type="button"
                      onClick={() => setPickedMode('SHOOT')}
                      className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                        selectedWorkMode === 'SHOOT'
                          ? 'bg-indigo-600 text-white shadow-xs'
                          : 'text-slate-500 hover:text-slate-900'
                      }`}
                    >
                      <Clapperboard className="w-3.5 h-3.5 text-amber-300" />
                      <span>On Shoot / Field</span>
                    </button>
                    )}
                  </div>
                  )}

                  {/* Punch Button (Adapts by mode) */}
                  {selectedWorkMode === 'SHOOT' ? (
                    <button
                      onClick={handlePunchIn}
                      disabled={isPunching}
                      className="disabled:opacity-60 disabled:cursor-wait relative w-44 h-44 sm:w-48 sm:h-48 rounded-full font-extrabold text-base flex flex-col items-center justify-center shadow-xl transition-all cursor-pointer bg-gradient-to-tr from-indigo-700 via-indigo-600 to-purple-600 hover:scale-105 active:scale-95 text-white shadow-indigo-600/35"
                    >
                      <span className="absolute inset-0 rounded-full border-2 border-indigo-400/50 animate-ping pointer-events-none" />
                      <Clapperboard className="w-8 h-8 mb-1 fill-white" />
                      <span className="tracking-wide">PUNCH IN</span>
                      <span className="text-[10px] font-bold text-amber-200 uppercase tracking-widest mt-0.5">ON SHOOT</span>
                    </button>
                  ) : selectedWorkMode === 'WFH' ? (
                    <button
                      onClick={handlePunchIn}
                      disabled={isPunching}
                      className="disabled:opacity-60 disabled:cursor-wait relative w-44 h-44 sm:w-48 sm:h-48 rounded-full font-extrabold text-base flex flex-col items-center justify-center shadow-lg transition-all cursor-pointer hover:scale-105 active:scale-95 text-white bg-gradient-to-tr from-violet-700 via-violet-600 to-purple-500 shadow-violet-600/30"
                    >
                      <span className="absolute inset-0 rounded-full border-2 border-violet-400/50 animate-ping pointer-events-none" />
                      <House className="w-9 h-9 mb-1.5" />
                      <span className="tracking-wide text-lg">{isPunching ? 'PUNCHING…' : 'PUNCH IN'}</span>
                      <span className="text-[10px] font-bold text-violet-100 uppercase tracking-widest mt-0.5">WORK FROM HOME</span>
                    </button>
                  ) : (
                    <button
                      onClick={handlePunchIn}
                      disabled={isPunching}
                      className={`disabled:opacity-60 disabled:cursor-wait relative w-44 h-44 sm:w-48 sm:h-48 rounded-full font-extrabold text-base flex flex-col items-center justify-center shadow-lg transition-all cursor-pointer hover:scale-105 active:scale-95 text-white ${
                        isInsideGeofence
                          ? 'bg-gradient-to-tr from-[#0D9488] via-teal-600 to-teal-500 shadow-teal-600/30'
                          : 'bg-gradient-to-tr from-amber-600 via-amber-500 to-orange-500 shadow-amber-600/30'
                      }`}
                    >
                      {isInsideGeofence ? (
                        <>
                          <span className="absolute inset-0 rounded-full border-2 border-teal-500/40 animate-ping pointer-events-none" />
                          <Play className="w-9 h-9 mb-1.5 fill-white" />
                          <span className="tracking-wide text-lg">{isPunching ? 'VERIFYING…' : 'PUNCH IN'}</span>
                          <span className="text-[10px] font-bold text-teal-100 uppercase tracking-widest mt-0.5">IN OFFICE</span>
                        </>
                      ) : (
                        <>
                          <span className="absolute inset-0 rounded-full border-2 border-amber-400/50 animate-ping pointer-events-none" />
                          <MapPin className="w-8 h-8 mb-1" />
                          <span className="tracking-wide text-base">{isPunching ? 'VERIFYING…' : 'PUNCH IN'}</span>
                          <span className="text-[10px] font-bold text-amber-100 uppercase tracking-widest mt-0.5">OUTSIDE OFFICE</span>
                        </>
                      )}
                    </button>
                  )}

                  {selectedWorkMode === 'SHOOT' ? (
                    <p className="text-xs font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200/80 px-3 py-1 rounded-full">
                      <StatusIcon name="shoot" /> Direct Shoot / Field Attendance • 100% active work hours
                    </p>
                  ) : selectedWorkMode === 'WFH' ? (
                    <p className="text-xs font-semibold text-violet-700 bg-violet-50 border border-violet-200/80 px-3 py-1 rounded-full">
                      {isWfhOnly
                        ? '● Remote employee • No office location check'
                        : isDirectorAdmin
                        ? '● Working from home today'
                        : `● Up to ${effectivePolicy?.maxWfhDaysMonthly} WFH day(s) a month${effectivePolicy?.requireWfhApproval !== false ? ' • Sent for approval' : ''}`}
                    </p>
                  ) : (
                    <p className={`text-xs font-semibold ${isLocating ? 'text-amber-600' : isInsideGeofence ? 'text-emerald-700' : 'text-rose-600'}`}>
                      {isLocating
                        ? '● Verifying real-time GPS distance...'
                        : calculatedDistance !== null
                        ? isInsideGeofence
                          ? `● In office (~${calculatedDistance}m away, allowed within ${officeConfig.radiusMeters}m)`
                          : `● Outside office (~${calculatedDistance}m away, allowed within ${officeConfig.radiusMeters}m)`
                        : `● Real GPS check required (allowed within ${officeConfig.radiusMeters}m)`}
                    </p>
                  )}
                </div>
              )}

              {/* 2. CLOCKED IN */}
              {punchState === 'CLOCKED_IN' && (
                <div className="flex flex-col items-center space-y-4 w-full max-w-sm mx-auto">
                  {/* Mode Badge & Clock Time */}
                  <div className="text-center space-y-1">
                    <span
                      className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold border ${
                        currentWorkMode === 'SHOOT'
                          ? 'bg-indigo-50 text-indigo-800 border-indigo-200 shadow-2xs'
                          : 'bg-emerald-50 text-emerald-800 border-emerald-200 shadow-2xs'
                      }`}
                    >
                      <span
                        className={`w-2 h-2 rounded-full ${
                          currentWorkMode === 'SHOOT' ? 'bg-indigo-600 animate-pulse' : 'bg-emerald-500 animate-pulse'
                        }`}
                      />
                      {currentWorkMode === 'SHOOT' ? 'Active On Shoot / Field' : isHomeDay ? 'Working From Home' : 'Active In-Office'}
                    </span>

                    <div className="pt-1">
                      <span className="text-5xl font-mono font-black text-slate-900 tracking-tight">
                        {formatTimer(elapsedSeconds)}
                      </span>
                      <p className="text-xs text-slate-500 font-medium mt-1">
                        Clocked in at <strong className="text-slate-800">{clockInTime}</strong>
                      </p>
                      {(() => {
                        // Minimum full-day hours include break time (e.g. 8h shift includes lunch/tea breaks)
                        const targetSec = Math.round((Number(effectivePolicy?.minFullDayHours) || 8) * 3600);
                        const remaining = targetSec - elapsedSeconds;
                        if (remaining <= 0) {
                          return (
                            <p className="text-[11px] font-semibold text-emerald-700 mt-1">
                              Full day of work completed ({(targetSec / 3600).toString()}h)
                            </p>
                          );
                        }
                        const eta = new Date(Date.now() + remaining * 1000).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
                        return (
                          <p className="text-[11px] text-slate-500 mt-1">
                            {Math.floor(remaining / 3600)}h {Math.floor((remaining % 3600) / 60)}m left • full day at ~
                            <strong className="text-slate-700">{eta}</strong> (breaks included)
                          </p>
                        );
                      })()}
                    </div>

                    {/* Director Approval Status Notice */}
                    {approvalStatus === 'PENDING' && (
                      <div className="mt-2 py-1.5 px-3 rounded-xl bg-amber-50 border border-amber-200/90 flex items-center justify-center gap-1.5 text-[11px] font-bold text-amber-800 shadow-2xs">
                        <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-ping" />
                        <span>
                          <StatusIcon name="pending" /> Pending Director Approval (
                          {approvalType === 'SHOOT' ? 'Shoot / Field' : approvalType === 'WFH' ? 'WFH' : approvalType === 'GPS_UNAVAILABLE' ? 'No GPS' : 'Outside Office'})
                        </span>
                      </div>
                    )}
                    {approvalStatus === 'APPROVED' && (currentWorkMode === 'SHOOT' || approvalType === 'WFH') && (
                      <div className="mt-2 py-1 px-3 rounded-xl bg-emerald-50 border border-emerald-200/90 inline-flex items-center gap-1 text-[11px] font-bold text-emerald-800">
                        <span><StatusIcon name="approved" /> Approved by your director</span>
                      </div>
                    )}
                    {approvalStatus === 'REJECTED' && (
                      <div className="mt-2 py-1.5 px-3 rounded-xl bg-rose-50 border border-rose-200/90 flex items-center justify-center gap-1.5 text-[11px] font-bold text-rose-800 shadow-2xs">
                        <span><StatusIcon name="rejected" /> Disapproved by Director (Marked Absent)</span>
                      </div>
                    )}
                  </div>

                  {/* Split Hours Bento Tile */}
                  <div className={`w-full bg-slate-50 border border-slate-200/90 rounded-2xl p-2.5 grid ${showShootHours ? 'grid-cols-2' : 'grid-cols-1'} gap-2 text-left`}>
                    <div className="bg-white p-2 rounded-xl border border-slate-200/70 shadow-2xs">
                      <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider block">
                        {isHomeDay ? <><StatusIcon name="wfh" /> Work From Home</> : <><StatusIcon name="office" /> In-Office</>}
                      </span>
                      <span className="text-sm font-black text-teal-800 font-mono">
                        {Math.floor(inOfficeMinutes / 60)}h {(inOfficeMinutes % 60).toString().padStart(2, '0')}m
                      </span>
                    </div>
                    {showShootHours && (
                    <div className="bg-white p-2 rounded-xl border border-slate-200/70 shadow-2xs">
                      <span className="text-[10px] text-indigo-600 font-bold uppercase tracking-wider block"><StatusIcon name="shoot" /> Shoot / Field</span>
                      <span className="text-sm font-black text-indigo-700 font-mono">
                        {Math.floor(outOfOfficeMinutes / 60)}h {(outOfOfficeMinutes % 60).toString().padStart(2, '0')}m
                      </span>
                    </div>
                    )}
                  </div>

                  {/* Mode Transition Button */}
                  {currentWorkMode === 'OFFICE' ? (
                    shootAllowed && (
                    <button
                      type="button"
                      onClick={handleSwitchToShoot}
                      className="w-full py-2.5 px-3 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-800 text-xs font-bold border border-indigo-200 transition-colors flex items-center justify-center gap-1.5 cursor-pointer shadow-2xs active:scale-98"
                    >
                      <Clapperboard className="w-4 h-4 text-indigo-600" />
                      <span>Head Out to Shoot / Field</span>
                    </button>
                    )
                  ) : (
                    <button
                      type="button"
                      disabled={isPunching}
                      onClick={() => runAction(returnToOffice)}
                      className="w-full py-2.5 px-3 rounded-xl bg-teal-50 hover:bg-teal-100 text-teal-800 text-xs font-bold border border-teal-200 transition-colors flex items-center justify-center gap-1.5 cursor-pointer shadow-2xs active:scale-98"
                    >
                      {isHomeDay ? <House className="w-4 h-4 text-teal-600" /> : <Building2 className="w-4 h-4 text-teal-600" />}
                      <span>{isHomeDay ? 'Back to Work From Home' : 'Return to Office Base'}</span>
                    </button>
                  )}

                  {/* Punch Out & Breaks */}
                  <div className="w-full space-y-2 pt-1">
                    <button
                      onClick={handlePunchOut}
                      disabled={isPunching}
                      className="disabled:opacity-60 w-full py-3.5 rounded-2xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-sm shadow-md shadow-rose-600/25 active:scale-98 transition-all cursor-pointer flex items-center justify-center gap-2"
                    >
                      <LogOut className="w-4 h-4" />
                      <span>Punch Out</span>
                    </button>

                    <div className="grid grid-cols-2 gap-2">
                      <button
                        disabled={isPunching}
                        onClick={() => runAction(() => startBreak('Lunch'))}
                        className="py-2 px-3 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-800 text-xs font-semibold border border-amber-200 transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <span><StatusIcon name="lunch" /> Lunch Break</span>
                      </button>

                      <button
                        disabled={isPunching}
                        onClick={() => runAction(() => startBreak('Tea'))}
                        className="py-2 px-3 rounded-xl bg-orange-50 hover:bg-orange-100 text-orange-800 text-xs font-semibold border border-orange-200 transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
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
                    {(() => {
                      // Today's earlier breaks plus the one running now, against the daily allowance
                      if (isDirectorAdmin) return null;
                      const allowedSec = (effectivePolicy?.maxBreakMinutesTotal ?? 60) * 60;
                      const earlierSec = breaks.filter((b) => b.endTime).reduce((sum, b) => sum + (b.durationMinutes || 0) * 60, 0);
                      const usedSec = earlierSec + breakSeconds;
                      const leftSec = allowedSec - usedSec;
                      if (leftSec >= 0) {
                        return (
                          <p className={`text-[11px] mt-1 font-medium ${leftSec <= 5 * 60 ? 'text-orange-600' : 'text-slate-500'}`}>
                            {Math.ceil(leftSec / 60)} min of today's break allowance left
                          </p>
                        );
                      }
                      return (
                        <p className="text-[11px] mt-1.5 font-bold text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-2.5 py-1 inline-block">
                          Over the break allowance by {Math.ceil(-leftSec / 60)} min — extra break time is not counted as working hours
                        </p>
                      );
                    })()}
                  </div>

                  <button
                    onClick={() => runAction(resumeFromBreak)}
                    disabled={isPunching}
                    className="disabled:opacity-60 w-full py-4 rounded-2xl bg-[#0D9488] hover:bg-teal-700 text-white font-bold text-sm shadow-md shadow-teal-700/25 active:scale-98 transition-all cursor-pointer flex items-center justify-center gap-2"
                  >
                    <Play className="w-4 h-4 fill-white" />
                    <span>Resume Work</span>
                  </button>
                </div>
              )}

              {/* 4. CLOCKED OUT */}
              {punchState === 'CLOCKED_OUT' && (
                <div className="flex flex-col items-center space-y-4 w-full max-w-sm text-center">
                  <div className="w-14 h-14 rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center mx-auto shadow-xs">
                    <CheckCircle2 className="w-8 h-8" />
                  </div>
                  <div>
                    <h3 className="text-lg font-bold text-slate-900">Shift Completed</h3>
                    <p className="text-xs text-slate-500 mt-1">
                      {clockInTime} – {clockOutTime} ({formatTimer(elapsedSeconds)})
                    </p>
                  </div>

                  {/* Split Summary */}
                  <div className={`w-full bg-slate-50 border border-slate-200/90 rounded-2xl p-3 grid ${showShootHours ? 'grid-cols-2' : 'grid-cols-1'} gap-2 text-left`}>
                    <div className="bg-white p-2.5 rounded-xl border border-slate-200/70 shadow-2xs">
                      <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider block">
                        {isHomeDay ? <><StatusIcon name="wfh" /> Work From Home</> : <><StatusIcon name="office" /> In-Office</>}
                      </span>
                      <span className="text-xs font-black text-teal-800 font-mono">
                        {Math.floor(inOfficeMinutes / 60)}h {(inOfficeMinutes % 60).toString().padStart(2, '0')}m
                      </span>
                    </div>
                    {showShootHours && (
                    <div className="bg-white p-2.5 rounded-xl border border-slate-200/70 shadow-2xs">
                      <span className="text-[10px] text-indigo-600 font-bold uppercase tracking-wider block"><StatusIcon name="shoot" /> Out of Office (Shoot)</span>
                      <span className="text-xs font-black text-indigo-700 font-mono">
                        {Math.floor(outOfOfficeMinutes / 60)}h {(outOfOfficeMinutes % 60).toString().padStart(2, '0')}m
                      </span>
                    </div>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => setShowCorrection(true)}
                    className="text-xs text-teal-700 hover:text-teal-800 font-bold cursor-pointer underline pt-1"
                  >
                    Wrong time recorded? Request a correction
                  </button>
                </div>
              )}

            </div>

            {/* Forgot-a-punch link: inside the main card so it is visible on phones without scrolling */}
            <button
              type="button"
              onClick={() => setShowCorrection(true)}
              className="mt-4 mb-3 mx-auto flex items-center gap-1.5 px-4 py-2 rounded-xl border border-teal-200 bg-teal-50 hover:bg-teal-100 text-teal-800 text-xs font-bold cursor-pointer"
            >
              <Clock className="w-3.5 h-3.5" />
              Forgot to punch? Request a correction
            </button>

            {/* Bottom Shift Info */}
            <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500 font-medium">
              <span className="flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-teal-600" />
                Shift: {officeConfig.shiftTiming || '—'}
              </span>
              <span className="truncate max-w-[200px] text-slate-600 font-semibold" title={officeConfig.name}>{officeConfig.name}</span>
            </div>

          </div>

          {/* SIDE INFORMATION & TIMELINE PANEL (Desktop right column, Mobile lower stack) */}
          <div className="space-y-4 w-full md:col-span-5 lg:col-span-4">
            
            {/* Device & Location Status Card */}
            <div className="bg-white rounded-3xl border border-slate-200/80 shadow-md p-5 space-y-3">
              <div className="flex items-center justify-between">
                <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">Attendance Status</p>
                <button
                  type="button"
                  onClick={() => fetchLiveGps(false)}
                  disabled={isLocating}
                  title="Refresh GPS Distance"
                  className="text-[11px] text-teal-600 font-semibold hover:text-teal-700 flex items-center gap-1 cursor-pointer"
                >
                  <MapPin className={`w-3 h-3 ${isLocating ? 'animate-spin' : ''}`} />
                  <span>{isLocating ? 'Locating...' : 'Refresh GPS'}</span>
                </button>
              </div>

              <div className="space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-500 flex items-center gap-1.5">
                    <Building2 className="w-3.5 h-3.5 text-teal-600" />
                    Office Zone
                  </span>
                  <span className="font-semibold text-slate-800 truncate max-w-[160px]" title={officeConfig.name}>
                    {officeConfig.name}
                  </span>
                </div>

                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-500 flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                    Geofence Policy
                  </span>
                  <span className="font-mono font-semibold text-slate-800">
                    Within {officeConfig.radiusMeters}m
                  </span>
                </div>

                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-500 flex items-center gap-1.5">
                    <MapPin className="w-3.5 h-3.5 text-teal-600" />
                    Live GPS Distance
                  </span>
                  {effectivePolicy && !effectivePolicy.geofenceEnforced && !(isWfhOnly && selectedWorkMode === 'OFFICE') ? (
                    <span className="font-bold text-amber-700 flex items-center gap-1">
                      <Crown className="w-3 h-3 text-amber-600" />
                      <span>{calculatedDistance === null ? "Not checked" : `~${calculatedDistance}m`} (Exempt)</span>
                    </span>
                  ) : (
                    <span className={`font-semibold flex items-center gap-1.5 ${isInsideGeofence ? 'text-emerald-700' : 'text-rose-700'}`}>
                      <span className="font-mono">{calculatedDistance === null ? "—" : `~${calculatedDistance}m`}</span>
                      <span className={`text-[10px] px-1.5 py-0.5 rounded font-bold uppercase tracking-wider ${
                        isInsideGeofence ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'
                      }`}>
                        {isInsideGeofence ? 'In Office' : 'Outside'}
                      </span>
                    </span>
                  )}
                </div>

                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-500 flex items-center gap-1.5">
                    <Smartphone className="w-3.5 h-3.5 text-teal-600" />
                    Device
                  </span>
                  <span className="font-mono text-slate-600 truncate max-w-[140px]" title={deviceName}>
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

              {/* One card per allowed break: 1 = Lunch, 2 = Tea, 3+ = extra breaks */}
              <div className="space-y-2 pt-1">
                <div className="grid grid-cols-2 gap-2">
                  {activeBreakWindows(effectivePolicy || {}).map((w, idx) => {
                    const isFixed = effectivePolicy?.breakType === 'FIXED';
                    const tone =
                      idx === 0
                        ? { box: 'bg-amber-50/60 border-amber-200/70', title: 'text-amber-800', sub: 'text-amber-700/80' }
                        : idx === 1
                        ? { box: 'bg-orange-50/60 border-orange-200/70', title: 'text-orange-800', sub: 'text-orange-700/80' }
                        : { box: 'bg-sky-50/60 border-sky-200/70', title: 'text-sky-800', sub: 'text-sky-700/80' };
                    return (
                      <div key={w.label} className={`border rounded-2xl p-2.5 ${tone.box}`}>
                        <span className={`text-[10px] font-bold uppercase tracking-wider block ${tone.title}`}>
                          {idx === 0 ? <StatusIcon name="lunch" /> : idx === 1 ? <StatusIcon name="tea" /> : <Coffee className="w-3 h-3 inline" />}{' '}
                          {idx === 1 ? (isFixed ? 'Tea / Short Break' : 'Tea / Coffee') : w.label}
                        </span>
                        <span className="text-xs font-extrabold text-slate-900 font-mono mt-0.5 block">
                          {isFixed ? `${format12Hour(w.start)} – ${format12Hour(w.end)}` : 'Flexible'}
                        </span>
                        <span className={`text-[9px] ${tone.sub}`}>
                          {isFixed ? 'Designated Window' : idx === 0 ? 'Suggested ~45 mins' : idx === 1 ? 'Suggested ~15 mins' : 'Short break'}
                        </span>
                      </div>
                    );
                  })}
                </div>
                {effectivePolicy?.breakType !== 'FIXED' && (
                  <p className="text-[10px] text-slate-400 text-center">
                    Take breaks flexibly at your convenience within daily shift limits.
                  </p>
                )}
              </div>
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
                <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                  {todayPunches.map((p) => (
                    <div key={p.id} className="flex items-center justify-between text-xs">
                      <div className="flex items-center gap-2">
                        <span
                          className={`w-2 h-2 rounded-full ${
                            p.workMode === 'SHOOT' || p.type === 'SHOOT_START'
                              ? 'bg-indigo-600'
                              : p.type === 'SHOOT_END'
                              ? 'bg-teal-600'
                              : p.type === 'IN'
                              ? 'bg-emerald-500'
                              : p.type === 'OUT'
                              ? 'bg-rose-500'
                              : 'bg-amber-500'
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

            {/* Holidays */}
            {holidayInfo && (holidayInfo.today.off || holidayInfo.upcoming.length > 0) && (
              <div className="bg-white rounded-2xl border border-slate-200/80 p-3 space-y-2 text-xs text-slate-600">
                {holidayInfo.today.off && (
                  <p className="p-2 rounded-xl bg-rose-50 border border-rose-200 text-rose-900 font-semibold">
                    <StatusIcon name="holiday" /> Today is {holidayInfo.today.kind === 'HOLIDAY' ? `a holiday — ${holidayInfo.today.name}` : `a week off`}. No punch needed; if you work, the hours count as extra.
                  </p>
                )}
                {holidayInfo.upcoming.length > 0 && (
                  <>
                    <p className="font-semibold text-slate-800">Upcoming holidays</p>
                    {holidayInfo.upcoming.map((h) => (
                      <div key={h.id} className="flex items-center justify-between">
                        <span className="text-slate-700">{h.name}</span>
                        <span className="text-slate-500 tabular-nums">
                          {new Date(`${h.date}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })}
                        </span>
                      </div>
                    ))}
                  </>
                )}
              </div>
            )}

          </div>

        </div>

      </main>

      {/* OUTSIDE OFFICE / SHOOT REASON PROMPT MODAL */}
      {isReasonModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-150">
          <div className="bg-white rounded-3xl max-w-lg w-full p-5 sm:p-6 shadow-2xl border border-slate-200/90 space-y-4 max-h-[90vh] overflow-y-auto">
            {/* Modal Header */}
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-100">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-gradient-to-tr from-amber-500 to-orange-500 text-white flex items-center justify-center text-lg font-black shadow-xs">
                  <StatusIcon
                    name={reasonCategory === 'SHOOT' ? 'shoot' : reasonCategory === 'MEETING' ? 'meeting' : reasonCategory === 'WFH' ? 'wfh' : reasonCategory === 'FIELD_WORK' ? 'field' : 'pin'}
                    className="w-5 h-5"
                  />
                </div>
                <div>
                  <h3 className="text-base font-extrabold text-slate-900 leading-snug">
                    {pendingAction === 'LEFT_GEOFENCE'
                      ? 'You left the office area'
                      : pendingAction === 'REQUEST_WFH'
                      ? 'Work From Home Today'
                      : pendingAction === 'SWITCH_SHOOT' || reasonCategory === 'SHOOT'
                      ? 'Shoot / Field Work Details'
                      : 'You are outside the office'}
                  </h3>
                  <p className="text-xs text-slate-500">
                    {leftOfficeOnly ? 'Punch out, or stay punched in if you are still at the office' : 'Your directors will be notified to approve or reject'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsReasonModalOpen(false)}
                className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 flex items-center justify-center transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {outsideNotice && (
              <div className="p-3 rounded-2xl bg-rose-50 border border-rose-200 text-[11px] font-semibold text-rose-800 leading-relaxed">
                {outsideNotice}
              </div>
            )}

            {!leftOfficeOnly && (
            <>
            {/* Quick Category Selector (a WFH request already has its type) */}
            {pendingAction !== 'REQUEST_WFH' && (
            <div>
              <label className="text-xs font-bold text-slate-700 block mb-2">
                Select Activity Type <span className="text-rose-500">*</span>
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {[
                  { id: 'SHOOT', label: 'Shoot / Prod', desc: 'On Shoot' },
                  { id: 'MEETING', label: 'Client Meeting', desc: 'Meeting' },
                  { id: 'FIELD_WORK', label: 'Field Work', desc: 'Errands / Scouting' },
                  { id: 'WFH', label: 'Work From Home', desc: isWfhOnly ? 'Punch in from home' : 'WFH request' },
                  { id: 'GPS_ISSUE', label: 'GPS Issue', desc: 'I am in office' },
                ]
                  .filter((cat) => shootAllowed || (cat.id !== 'SHOOT' && cat.id !== 'FIELD_WORK'))
                  .filter((cat) =>
                    pendingAction === 'PUNCH_IN'
                      ? cat.id !== 'WFH' || effectivePolicy?.allowWfh !== false
                      : cat.id === 'SHOOT' || cat.id === 'MEETING' || cat.id === 'FIELD_WORK'
                  )
                  .map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={async () => {
                      // Remote staff who are not at the office after all: WFH is their usual mode, no reason needed
                      if (cat.id === 'WFH' && isWfhOnly) {
                        setIsReasonModalOpen(false);
                        await runAction(() => punchIn('WFH'));
                        return;
                      }
                      setReasonCategory(cat.id as any);
                      setReasonError(null);
                    }}
                    className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                      reasonCategory === cat.id
                        ? 'border-amber-500 bg-amber-50/80 text-amber-950 font-bold ring-2 ring-amber-400/20'
                        : 'border-slate-200 hover:border-slate-300 bg-slate-50 text-slate-700 font-medium'
                    }`}
                  >
                    <span className="text-xs block leading-tight">{cat.label}</span>
                    <span className="text-[10px] text-slate-400 font-normal block mt-0.5">{cat.desc}</span>
                  </button>
                ))}
              </div>
            </div>
            )}

            {/* Reason Textarea */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-bold text-slate-700">
                  Specific Reason / Project Details <span className="text-rose-500">*</span>
                </label>
                {pendingAction !== 'REQUEST_WFH' && <span className="text-[10px] text-slate-400 font-medium">e.g., Shoot name or client</span>}
              </div>
              <textarea
                rows={3}
                value={reasonText}
                onChange={(e) => {
                  setReasonText(e.target.value);
                  if (reasonError) setReasonError(null);
                }}
                placeholder={
                  reasonCategory === 'SHOOT'
                    ? 'e.g., Shoot for XYZ Brand at Film City Studio 4'
                    : reasonCategory === 'MEETING'
                    ? 'e.g., Client pitch meeting with ABC Brand at Bandra'
                    : reasonCategory === 'WFH'
                    ? 'e.g., Authorized WFH for video editing'
                    : 'e.g., Phone GPS offline, reporting from client office'
                }
                className={`w-full p-3 rounded-2xl border text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/20 transition-all ${
                  reasonError ? 'border-rose-400 bg-rose-50/40' : 'border-slate-200 bg-slate-50 focus:border-amber-500'
                }`}
              />
              {reasonError && (
                <p className="text-[11px] font-bold text-rose-600 mt-1 flex items-center gap-1">
                  <AlertCircle className="w-3.5 h-3.5" />
                  <span>{reasonError}</span>
                </p>
              )}
            </div>

            {/* In-App Notification Info Notice */}
            <div className="p-3 bg-amber-50 border border-amber-200/80 rounded-2xl flex items-start gap-2.5">
              <span className="text-base shrink-0 mt-0.5"><StatusIcon name="bell" /></span>
              <p className="text-[11px] text-amber-900 leading-relaxed">
                An <strong>in-app authorization notification</strong> will be sent directly to all <strong>Directors & Admins</strong> with your reason. Once approved, all work hours are counted normally.
              </p>
            </div>
            </>
            )}

            {/* Action Buttons */}
            <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-100">
              {pendingAction === 'LEFT_GEOFENCE' ? (
                <>
                  <button
                    type="button"
                    onClick={() => setIsReasonModalOpen(false)}
                    className="px-3 py-2 text-xs font-bold text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-xl transition-colors cursor-pointer"
                  >
                    I'm still in office
                  </button>
                  <button
                    type="button"
                    disabled={isSubmittingReason || isPunching}
                    onClick={async () => {
                      setIsReasonModalOpen(false);
                      await handlePunchOut();
                    }}
                    className="px-3 py-2 text-xs font-bold text-rose-700 hover:bg-rose-50 rounded-xl transition-colors cursor-pointer"
                  >
                    Punch out
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => setIsReasonModalOpen(false)}
                  className="px-4 py-2 text-xs font-bold text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-xl transition-colors cursor-pointer"
                >
                  Cancel
                </button>
              )}
              {!leftOfficeOnly && (
              <button
                type="button"
                onClick={handleReasonSubmit}
                disabled={isSubmittingReason}
                className="disabled:opacity-60 disabled:cursor-wait px-5 py-2.5 text-xs font-bold text-white bg-gradient-to-r from-teal-600 to-emerald-600 hover:from-teal-700 hover:to-emerald-700 rounded-xl shadow-md transition-all cursor-pointer active:scale-95 flex items-center gap-1.5"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>
                  {isSubmittingReason
                    ? 'Submitting…'
                    : pendingAction === 'PUNCH_IN' || pendingAction === 'REQUEST_WFH'
                    ? reasonCategory === 'WFH'
                      ? 'Request WFH & Punch In'
                      : 'Submit & Punch In'
                    : 'Submit to Directors'}
                </span>
              </button>
              )}
            </div>
          </div>
        </div>
      )}

      {showCorrection && (
        <CorrectionRequestModal employeeId={authenticatedEmployee.id} shootAllowed={shootAllowed} onClose={() => setShowCorrection(false)} />
      )}

      {/* MOBILE BOTTOM NAVIGATION BAR */}
      {onNavigate && (
        <MobileBottomNav currentView={currentView || 'punch'} onNavigate={onNavigate} showConfig={isDirectorAdmin} pendingApprovalsCount={pendingApprovalsCount} />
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