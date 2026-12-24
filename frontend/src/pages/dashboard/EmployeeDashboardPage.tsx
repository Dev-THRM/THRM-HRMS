import React, { useState, useEffect } from 'react';
import { 
  Clock, 
  CalendarDays, 
  CheckCircle2, 
  MapPin, 
  Phone,
  Building2, 
  LogOut, 
  Play, 
  Coffee, 
  Send, 
  X, 
  Calendar,
  Hourglass,
  Edit3,
  User,
  Clapperboard,
  FileText,
  House
} from 'lucide-react';
import { authService, type AuthenticatedEmployee } from '../../services/authService';
import { useAttendance } from '../../context/useAttendance';
import { getDeviceName } from '../../services/deviceService';
import { companyService } from '../../services/companyService';
import { API_BASE } from '../../config/api';
import { format12Hour } from '../../utils/timeUtils';
import { DesktopNavTabs, MobileBottomNav } from '../../components/navigation/NavigationTabs';
import { MonthlyAttendanceCalendar } from '../../components/attendance/MonthlyAttendanceCalendar';
import { EmployeeOnboardingPage } from '../onboarding/EmployeeOnboardingPage';
import { StatusIcon } from '../../components/common/StatusIcon';
import { useCompanyBrand } from '../../hooks/useCompanyBrand';
import { BrandMark } from '../../components/common/BrandMark';
import { ProfileMenu } from '../../components/common/ProfileMenu';

interface EmployeeDashboardPageProps {
  authenticatedEmployee: AuthenticatedEmployee;
  onLogout: () => void;
  currentView: 'punch' | 'dashboard' | 'config';
  onNavigate: (view: 'punch' | 'dashboard' | 'config') => void;
}

interface AttendanceHistoryItem {
  id: string;
  workDate: string;
  formattedDate: string;
  checkIn: string | null;
  checkOut: string | null;
  totalMinutes: number;
  status: string;
}

export const EmployeeDashboardPage: React.FC<EmployeeDashboardPageProps> = ({
  authenticatedEmployee,
  onLogout,
  currentView,
  onNavigate,
}) => {
  const brand = useCompanyBrand(authenticatedEmployee.companyId);
  const {
    punchState,
    currentWorkMode,
    inOfficeMinutes,
    outOfOfficeMinutes,
    clockInTime,
    clockOutTime,
    elapsedSeconds,
    isInOfficeGeofence,
    currentDistanceMeters,
    toggleSimulatedLocation,
    punchIn,
    punchOut,
    returnToOffice,
    startBreak,
    resumeFromBreak,
    approvalType,
    dayWorkMode,
  } = useAttendance();

  // History State
  const [history, setHistory] = useState<AttendanceHistoryItem[]>([]);
  const [toast, setToast] = useState<string | null>(null);

  const [showDocsPortal, setShowDocsPortal] = useState(false);

  // Leave Modal State
  const getTodayYmd = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const [showLeaveModal, setShowLeaveModal] = useState(false);
  const [leaveType, setLeaveType] = useState<'CASUAL' | 'SICK' | 'PAID' | 'HALF_DAY_1' | 'HALF_DAY_2' | 'UNPAID'>('CASUAL');
  const [leaveStartDate, setLeaveStartDate] = useState(getTodayYmd);
  const [leaveEndDate, setLeaveEndDate] = useState(getTodayYmd);
  const [leaveReason, setLeaveReason] = useState('');
  const [leaveSubmitted, setLeaveSubmitted] = useState(false);

  // Edit Profile / Phone Modal State
  const [employeePhone, setEmployeePhone] = useState<string | null>(authenticatedEmployee.phone || null);
  const [showEditProfileModal, setShowEditProfileModal] = useState(false);
  const [phoneDraft, setPhoneDraft] = useState(authenticatedEmployee.phone || '');
  const [isUpdatingProfile, setIsUpdatingProfile] = useState(false);

  const handleSavePhone = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsUpdatingProfile(true);
    try {
      const res = await authService.updateProfile({ phone: phoneDraft.trim() || null });
      if (res.success) {
        setEmployeePhone(res.phone ?? null);
        setShowEditProfileModal(false);
        showToast('Profile phone number updated successfully!');
      } else {
        showToast(res.message || 'Failed to update phone number.');
      }
    } catch {
      showToast('Error updating profile.');
    } finally {
      setIsUpdatingProfile(false);
    }
  };

  // Live wall-clock
  const [liveTime, setLiveTime] = useState('');
  const [liveDate, setLiveDate] = useState('');
  const [effectivePolicy, setEffectivePolicy] = useState<any>(null);

  // Companies that never work on shoots / in the field turn this off in Config
  const shootAllowed = effectivePolicy !== null && effectivePolicy.allowShootMode !== false; // hidden until the setting loads, so it never flashes
  // Keep showing shoot hours already logged today, even after the setting is turned off
  const showShootHours = shootAllowed || outOfOfficeMinutes > 0;

  const deviceName = getDeviceName();

  // Load employee effective workplace policy & leave balances
  useEffect(() => {
    if (authenticatedEmployee?.id) {
      companyService.getEmployeeEffectivePolicy(authenticatedEmployee.id, authenticatedEmployee.companyId).then((res) => {
        if (res.success && res.effectivePolicy) {
          setEffectivePolicy(res.effectivePolicy);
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
          weekday: 'short',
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

  // Fetch History from Backend API
  useEffect(() => {
    fetch(`${API_BASE}/attendance/history/${authenticatedEmployee.id}`)
      .then((res) => res.json())
      .then((data) => {
        if (data.success && Array.isArray(data.history)) {
          setHistory(data.history);
        }
      })
      .catch(() => {});
  }, [authenticatedEmployee.id, punchState]);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2500);
  };

  const handleQuickPunchIn = async () => {
    void effectivePolicy;
    void isInOfficeGeofence;
    // The server verifies the geofence. If the employee is outside the office, send them to the
    // Punch Clock where they can choose Work From Home or Field/Shoot (with a reason).
    // No mode: the server uses the employee's usual one. To pick another, they use the Punch Clock.
    const res = await punchIn();
    if (!res.success && res.needsChoice && onNavigate) {
      showToast(res.message);
      onNavigate('punch');
      return;
    }
    showToast(res.message);
  };

  const handleQuickPunchOut = async () => {
    const res = await punchOut();
    showToast(res.message);
  };

  const isHalfDayLeave = leaveType === 'HALF_DAY_1' || leaveType === 'HALF_DAY_2';
  const effectiveLeaveEndDate = isHalfDayLeave ? leaveStartDate : (leaveEndDate || leaveStartDate);
  const selectedLeaveSpanDays = (() => {
    if (isHalfDayLeave) return 0.5;
    if (!leaveStartDate || !effectiveLeaveEndDate || effectiveLeaveEndDate < leaveStartDate) return 0;
    const s = Date.parse(`${leaveStartDate}T00:00:00Z`);
    const e = Date.parse(`${effectiveLeaveEndDate}T00:00:00Z`);
    return Math.round((e - s) / 86400000) + 1;
  })();

  const handleLeaveSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!leaveStartDate || !leaveReason.trim()) {
      showToast('Please select dates and enter a reason');
      return;
    }
    if (!isHalfDayLeave && effectiveLeaveEndDate < leaveStartDate) {
      showToast('End date cannot be before start date');
      return;
    }
    setLeaveSubmitted(true);
    try {
      const halfDaySession =
        leaveType === 'HALF_DAY_1'
          ? ('FIRST_HALF' as const)
          : leaveType === 'HALF_DAY_2'
          ? ('SECOND_HALF' as const)
          : undefined;

      const mappedType: 'CASUAL' | 'SICK' | 'PAID' | 'UNPAID' | 'HALF_DAY' = isHalfDayLeave
        ? 'HALF_DAY'
        : leaveType;

      const res = await companyService.recordCompanyLeave({
        companyId: authenticatedEmployee.companyId || 'default',
        employeeId: authenticatedEmployee.id,
        leaveType: mappedType,
        startDate: leaveStartDate,
        endDate: effectiveLeaveEndDate,
        daysCount: isHalfDayLeave ? 0.5 : Math.max(1, selectedLeaveSpanDays),
        isHalfDay: isHalfDayLeave,
        halfDaySession,
        reason: leaveReason.trim(),
        status: 'PENDING',
      });

      if (res.success) {
        showToast(res.message || 'Leave request submitted to your directors for approval!');
        setShowLeaveModal(false);
        const todayStr = getTodayYmd();
        setLeaveStartDate(todayStr);
        setLeaveEndDate(todayStr);
        setLeaveReason('');
      } else {
        showToast(res.message || 'Failed to submit leave request');
      }
    } catch {
      showToast('Error submitting leave request');
    } finally {
      setLeaveSubmitted(false);
    }
  };

  const formatTimer = (sec: number) => {
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  };

  if (showDocsPortal) {
    return (
      <EmployeeOnboardingPage
        employee={authenticatedEmployee}
        onLogout={onLogout}
        onUnlocked={() => setShowDocsPortal(false)}
        optionalMode={true}
        onCloseOptional={() => setShowDocsPortal(false)}
      />
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-between selection:bg-teal-500 selection:text-white font-sans text-slate-900 pb-16 md:pb-0">
      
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
          
          {/* Logo & Portal Identity */}
          <div className="flex items-center gap-3">
            <BrandMark brand={brand} />
            <div>
              <div className="flex items-center gap-2">
                <span className="font-extrabold text-slate-900 text-sm tracking-tight truncate max-w-[160px] sm:max-w-[240px]" title={brand.name}>{brand.name}</span>
                <span className="hidden sm:inline-block text-[11px] font-semibold text-teal-700 bg-teal-50 px-2 py-0.5 rounded-md border border-teal-200/60">
                  Employee Portal
                </span>
              </div>
              <p className="text-[10px] text-slate-400 font-medium">Workplace Dashboard</p>
            </div>
          </div>

          {/* Center Navigation Tabs: Dashboard vs Punch Clock vs Config */}
          <DesktopNavTabs currentView={currentView} onNavigate={onNavigate} />

          {/* Right Controls */}
          <div className="flex items-center gap-2 sm:gap-3">

            {/* Geofence Status Pill (remote staff and WFH days have no office geofence) */}
            {approvalType === 'WFH' || (effectivePolicy?.wfhOnly && !(effectivePolicy?.allowWorkModeChoice && dayWorkMode === 'OFFICE')) ? (
              <span className="flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-full text-xs font-semibold border bg-sky-50 text-sky-700 border-sky-200">
                <House className="w-3.5 h-3.5" />
                <span>Work From Home</span>
              </span>
            ) : (
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => void toggleSimulatedLocation()}
                title="Tap to refresh live GPS distance"
                className={`flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-full text-xs font-semibold border cursor-pointer ${
                  currentDistanceMeters === null
                    ? 'bg-slate-50 text-slate-600 border-slate-200'
                    : isInOfficeGeofence
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : 'bg-rose-50 text-rose-700 border-rose-200'
                }`}
              >
                <span className={`w-2 h-2 rounded-full ${isInOfficeGeofence ? 'bg-emerald-500 animate-pulse' : 'bg-rose-500'}`} />
                <MapPin className="w-3.5 h-3.5 text-teal-600" />
                <span>
                  {currentDistanceMeters === null
                    ? 'Tap to Check GPS'
                    : isInOfficeGeofence
                    ? `In Office (~${currentDistanceMeters}m)`
                    : `Outside (~${currentDistanceMeters}m)`}
                </span>
              </button>
            </div>
            )}

            {/* Profile Avatar & Sign Out */}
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

      {/* MAIN DASHBOARD CONTENT */}
      <main className="flex-1 max-w-6xl mx-auto w-full px-4 sm:px-6 py-6 space-y-6">
        
        {/* Row 1: Welcome Header */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <h1 className="text-2xl font-black text-slate-900 tracking-tight">
              Welcome back, {authenticatedEmployee.name}
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              {authenticatedEmployee.designation} • {authenticatedEmployee.department} • ID: {authenticatedEmployee.employeeCode}
            </p>
          </div>

          <div className="text-left sm:text-right">
            <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">{liveDate}</p>
            <p className="text-lg font-extrabold font-mono text-slate-900">{liveTime || '09:00:00 AM'}</p>
          </div>
        </div>

        {/* Row 2: Today's Punch Widget (Interactive Fast Action) */}
        <div className="bg-white rounded-3xl border border-slate-200/80 shadow-md p-6 flex flex-col md:flex-row md:items-center md:justify-between gap-6">
          <div className="flex items-start sm:items-center gap-4">
            <div className={`w-14 h-14 rounded-2xl flex items-center justify-center shrink-0 ${
              punchState === 'CLOCKED_IN'
                ? 'bg-emerald-50 text-emerald-600 border border-emerald-200'
                : punchState === 'ON_BREAK'
                ? 'bg-amber-50 text-amber-600 border border-amber-200'
                : punchState === 'CLOCKED_OUT'
                ? 'bg-teal-50 text-teal-600 border border-teal-200'
                : 'bg-slate-100 text-slate-400 border border-slate-200'
            }`}>
              {punchState === 'CLOCKED_IN' ? (
                <Hourglass className="w-7 h-7 animate-spin" />
              ) : punchState === 'ON_BREAK' ? (
                <Coffee className="w-7 h-7" />
              ) : punchState === 'CLOCKED_OUT' ? (
                <CheckCircle2 className="w-7 h-7" />
              ) : (
                <Clock className="w-7 h-7" />
              )}
            </div>

            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-bold ${
                  punchState === 'CLOCKED_IN'
                    ? currentWorkMode === 'SHOOT'
                      ? 'bg-indigo-50 text-indigo-700 border border-indigo-200'
                      : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                    : punchState === 'ON_BREAK'
                    ? 'bg-amber-50 text-amber-700 border border-amber-200'
                    : punchState === 'CLOCKED_OUT'
                    ? 'bg-teal-50 text-teal-700 border border-teal-200'
                    : 'bg-slate-100 text-slate-600'
                }`}>
                  <span className={`w-2 h-2 rounded-full ${
                    punchState === 'CLOCKED_IN'
                      ? currentWorkMode === 'SHOOT'
                        ? 'bg-indigo-500 animate-ping'
                        : 'bg-emerald-500 animate-ping'
                      : punchState === 'ON_BREAK'
                      ? 'bg-amber-500'
                      : punchState === 'CLOCKED_OUT'
                      ? 'bg-teal-500'
                      : 'bg-slate-400'
                  }`} />
                  <span>
                    {punchState === 'CLOCKED_IN'
                      ? currentWorkMode === 'SHOOT'
                        ? `On Shoot / Field Work • In at ${clockInTime}`
                        : `In-Office • In at ${clockInTime}`
                      : punchState === 'ON_BREAK'
                      ? 'Currently On Break'
                      : punchState === 'CLOCKED_OUT'
                      ? `Shift Completed • Out at ${clockOutTime}`
                      : 'Not Punched In Today'}
                  </span>
                </span>
              </div>

              {punchState === 'CLOCKED_IN' ? (
                <div>
                  <p className="text-3xl font-extrabold font-mono text-slate-900 mt-1">
                    {formatTimer(elapsedSeconds)}
                  </p>
                  <div className="flex flex-wrap items-center gap-2.5 text-[11px] text-slate-500 mt-0.5 font-mono">
                    <span className="text-teal-700 font-bold"><StatusIcon name="office" /> Office: {Math.floor(inOfficeMinutes / 60)}h {(inOfficeMinutes % 60).toString().padStart(2, '0')}m</span>
                    {showShootHours && (
                      <>
                        <span className="text-slate-300">•</span>
                        <span className="text-indigo-600 font-bold"><StatusIcon name="shoot" /> Shoot: {Math.floor(outOfOfficeMinutes / 60)}h {(outOfOfficeMinutes % 60).toString().padStart(2, '0')}m</span>
                      </>
                    )}
                  </div>
                </div>
              ) : punchState === 'CLOCKED_OUT' ? (
                <div>
                  <p className="text-sm font-bold text-slate-800 mt-1">
                    Total Time: {formatTimer(elapsedSeconds)}
                  </p>
                  <div className="flex flex-wrap items-center gap-2.5 text-[11px] text-slate-500 mt-0.5 font-mono">
                    <span className="text-teal-700 font-medium"><StatusIcon name="office" /> Office: {Math.floor(inOfficeMinutes / 60)}h {(inOfficeMinutes % 60).toString().padStart(2, '0')}m</span>
                    {showShootHours && (
                      <>
                        <span className="text-slate-300">•</span>
                        <span className="text-indigo-600 font-medium"><StatusIcon name="shoot" /> Shoot: {Math.floor(outOfOfficeMinutes / 60)}h {(outOfOfficeMinutes % 60).toString().padStart(2, '0')}m</span>
                      </>
                    )}
                  </div>
                </div>
              ) : (
                <p className="text-xs text-slate-500 mt-1">
                  {effectivePolicy?.tierName || 'Configured Shift'}: {format12Hour(effectivePolicy?.shiftStartTime || '10:30')} – {format12Hour(effectivePolicy?.shiftEndTime || '19:00')} ({effectivePolicy?.office?.name || (effectivePolicy as any)?.officeName || 'THRM Main Office'})
                </p>
              )}
            </div>
          </div>

          {/* Quick Action Buttons */}
          <div className="flex flex-wrap items-center gap-3">
            {punchState === 'NOT_CLOCKED_IN' && (
              <button
                type="button"
                onClick={handleQuickPunchIn}
                className="px-6 py-3 rounded-2xl bg-[#0D9488] hover:bg-teal-700 text-white font-bold text-xs shadow-md shadow-teal-700/20 active:scale-98 transition-all flex items-center gap-2 cursor-pointer"
              >
                <Play className="w-4 h-4 fill-white" />
                <span>Punch In Now</span>
              </button>
            )}

            {punchState === 'CLOCKED_IN' && (
              <>
                {currentWorkMode === 'OFFICE' ? (
                  shootAllowed && (
                  <button
                    type="button"
                    onClick={() => {
                      // A shoot / field switch needs a reason for the directors — handled on the Punch Clock
                      if (onNavigate) onNavigate('punch');
                    }}
                    className="px-3.5 py-2.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-800 text-xs font-bold border border-indigo-200 transition-colors flex items-center gap-1.5 cursor-pointer"
                  >
                    <Clapperboard className="w-3.5 h-3.5 text-indigo-600" />
                    <span>Go to Shoot</span>
                  </button>
                  )
                ) : (
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await returnToOffice();
                      showToast(res.message);
                    }}
                    className="px-3.5 py-2.5 rounded-xl bg-teal-50 hover:bg-teal-100 text-teal-800 text-xs font-bold border border-teal-200 transition-colors flex items-center gap-1.5 cursor-pointer"
                  >
                    <Building2 className="w-3.5 h-3.5 text-teal-600" />
                    <span>Back to Office</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleQuickPunchOut}
                  className="px-5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs shadow-sm active:scale-98 transition-all flex items-center gap-1.5 cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Punch Out</span>
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    const res = await startBreak('Break');
                    showToast(res.message);
                  }}
                  className="px-4 py-2.5 rounded-xl bg-slate-50 hover:bg-amber-50 text-slate-600 hover:text-amber-700 text-xs font-semibold border border-slate-200 transition-colors flex items-center gap-1.5 cursor-pointer"
                >
                  <Coffee className="w-3.5 h-3.5 text-amber-500" />
                  <span>Take Break</span>
                </button>
              </>
            )}

            {punchState === 'ON_BREAK' && (
              <button
                type="button"
                onClick={async () => {
                  const res = await resumeFromBreak();
                  showToast(res.message);
                }}
                className="px-6 py-3 rounded-2xl bg-[#0D9488] hover:bg-teal-700 text-white font-bold text-xs shadow-md active:scale-98 transition-all flex items-center gap-2 cursor-pointer"
              >
                <Play className="w-4 h-4 fill-white" />
                <span>Resume Work</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => onNavigate('punch')}
              className="px-4 py-2.5 rounded-xl bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-semibold border border-slate-200 transition-all cursor-pointer"
            >
              Full Punch Clock →
            </button>
            <button
              type="button"
              onClick={() => setShowDocsPortal(true)}
              className="px-4 py-2.5 rounded-xl bg-teal-50 hover:bg-teal-100 text-teal-800 text-xs font-bold border border-teal-200 transition-all cursor-pointer flex items-center gap-1.5"
            >
              <FileText className="w-3.5 h-3.5 text-teal-600" />
              <span>My Onboarding Docs & PDF</span>
            </button>
          </div>
        </div>

        {/* Row 3: Interactive Monthly Attendance Calendar & Day Ledger */}
        <div className="w-full">
          <MonthlyAttendanceCalendar
            employeeId={authenticatedEmployee.id}
            employeeName={authenticatedEmployee.name}
            shootAllowed={shootAllowed}
          />
        </div>

        {/* Row 4: Two-Column Section: Leaves & Workplace Profile */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          
          {/* Left Column (6 cols): Leave Balances Card */}
          <div className="lg:col-span-6 bg-white rounded-3xl border border-slate-200/80 shadow-md p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Leave Balance & Annual Quota</h3>
                <p className="text-[11px] text-slate-400">Available paid leave entitlements</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  const todayStr = getTodayYmd();
                  setLeaveStartDate(todayStr);
                  setLeaveEndDate(todayStr);
                  setShowLeaveModal(true);
                }}
                className="px-3.5 py-1.5 rounded-xl bg-teal-50 hover:bg-teal-100 text-teal-700 text-xs font-bold border border-teal-200 transition-colors cursor-pointer"
              >
                + Apply Leave
              </button>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div className="p-3 rounded-2xl bg-slate-50 border border-slate-100 text-center">
                <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Casual (CL)</span>
                <span className="text-xl font-black text-slate-900 mt-1 block">
                  {effectivePolicy?.leaveBalances?.casual ?? effectivePolicy?.casualLeaveQuota ?? 8}
                </span>
                <span className="text-[10px] text-slate-400 font-medium">Days Left</span>
              </div>
              <div className="p-3 rounded-2xl bg-slate-50 border border-slate-100 text-center">
                <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Sick (SL)</span>
                <span className="text-xl font-black text-slate-900 mt-1 block">
                  {effectivePolicy?.leaveBalances?.sick ?? effectivePolicy?.sickLeaveQuota ?? 6}
                </span>
                <span className="text-[10px] text-slate-400 font-medium">Days Left</span>
              </div>
              <div className="p-3 rounded-2xl bg-slate-50 border border-slate-100 text-center">
                <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Paid (PL)</span>
                <span className="text-xl font-black text-slate-900 mt-1 block">
                  {effectivePolicy?.leaveBalances?.paid ?? '—'}
                </span>
                <span className="text-[10px] text-slate-400 font-medium">Left This Month</span>
              </div>
            </div>

            {((effectivePolicy?.leaveBalances?.halfDayMonthAllowance ?? 0) > 0 || (effectivePolicy?.leaveBalances?.halfDaysUnpaid ?? 0) > 0) && (
              <p className="text-[11px] text-slate-600 bg-slate-50 border border-slate-100 rounded-xl px-3 py-2">
                Paid half days left this month: <strong>{effectivePolicy?.leaveBalances?.halfDaysLeft ?? 0}</strong> of{' '}
                {effectivePolicy?.leaveBalances?.halfDayMonthAllowance ?? 0}.
                {(effectivePolicy?.leaveBalances?.halfDaysUnpaid ?? 0) > 0 &&
                  ` ${effectivePolicy?.leaveBalances?.halfDaysUnpaid} half day(s) beyond the allowance this year (half a day's salary deducted for each).`}
              </p>
            )}

            {(effectivePolicy?.leaveBalances?.absentDays ?? 0) > 0 && (
              <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
                {effectivePolicy?.leaveBalances?.absentDays} day(s) absent without applying for leave this year:{' '}
                {effectivePolicy?.leaveBalances?.absentCoveredByPaid ?? 0} taken from Paid Leave,{' '}
                {effectivePolicy?.leaveBalances?.absentUnpaid ?? 0} unpaid (salary deducted).
              </p>
            )}
          </div>

          {/* Right Column (6 cols): Workplace Profile Card */}
          <div className="lg:col-span-6 bg-white rounded-3xl border border-slate-200/80 shadow-md p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm font-bold text-slate-900">Workplace Info & Profile</p>
                <p className="text-[11px] text-slate-400">Policy tier, shifts & phone</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setPhoneDraft(employeePhone || '');
                  setShowEditProfileModal(true);
                }}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-teal-700 hover:text-teal-800 bg-teal-50 hover:bg-teal-100 px-2.5 py-1 rounded-xl border border-teal-200 transition-colors cursor-pointer"
              >
                <Edit3 className="w-3 h-3" />
                <span>{employeePhone ? 'Edit Phone' : '+ Add Phone'}</span>
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
              <div className="p-3 rounded-2xl bg-slate-50 border border-slate-100">
                <span className="text-slate-400 text-[10px] block font-bold uppercase">Phone</span>
                <span className="font-semibold text-slate-800 mt-0.5 block truncate">
                  {employeePhone || <span className="text-amber-600 font-medium italic text-[11px]">Not provided</span>}
                </span>
              </div>
              <div className="p-3 rounded-2xl bg-slate-50 border border-slate-100">
                <span className="text-slate-400 text-[10px] block font-bold uppercase">Shift</span>
                <span className="font-mono font-bold text-slate-800 mt-0.5 block">
                  {format12Hour(effectivePolicy?.shiftStartTime || '10:30')} – {format12Hour(effectivePolicy?.shiftEndTime || '19:00')}
                </span>
              </div>
              <div className="p-3 rounded-2xl bg-slate-50 border border-slate-100 col-span-2 sm:col-span-1">
                <span className="text-slate-400 text-[10px] block font-bold uppercase">Active Device</span>
                <span className="font-mono font-bold text-slate-800 mt-0.5 block truncate">
                  {deviceName}
                </span>
              </div>
            </div>
          </div>

        </div>

        {/* Row 5: Collapsible / Recent Attendance Logs */}
        <div className="bg-white rounded-3xl border border-slate-200/80 shadow-md p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-base font-bold text-slate-900">Recent Attendance Logs (Past 30 Days)</h2>
              <p className="text-xs text-slate-400">Tabular punch history</p>
            </div>
            <Calendar className="w-4 h-4 text-slate-400" />
          </div>

          {history.length === 0 ? (
            <div className="py-8 text-center space-y-1">
              <Clock className="w-7 h-7 text-slate-300 mx-auto" />
              <p className="text-xs font-semibold text-slate-600">No past attendance logs</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-100 text-slate-400 font-bold uppercase text-[10px] tracking-wider">
                    <th className="pb-3">Date</th>
                    <th className="pb-3">Check In</th>
                    <th className="pb-3">Check Out</th>
                    <th className="pb-3">Hours</th>
                    <th className="pb-3 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {history.map((item) => (
                    <tr key={item.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-3 font-semibold text-slate-800">{item.formattedDate}</td>
                      <td className="py-3 font-mono text-slate-600">{item.checkIn || '—'}</td>
                      <td className="py-3 font-mono text-slate-600">{item.checkOut || '—'}</td>
                      <td className="py-3 font-mono text-slate-800 font-bold">
                        {item.totalMinutes > 0
                          ? `${Math.floor(item.totalMinutes / 60)}h ${item.totalMinutes % 60}m`
                          : '—'}
                      </td>
                      <td className="py-3 text-right">
                        <span className={`inline-block px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                          item.status === 'PRESENT'
                            ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                            : 'bg-amber-50 text-amber-700 border border-amber-200'
                        }`}>
                          {item.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

      </main>

      {/* MOBILE BOTTOM NAVIGATION BAR (Visible on mobile screens) */}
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
      </nav>

      {/* LEAVE REQUEST MODAL */}
      {showLeaveModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs">
          <div className="w-full max-w-md bg-white rounded-3xl border border-slate-200 shadow-2xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900">Request Leave or Half-Day</h3>
                <p className="text-xs text-slate-400">Submit a single day or date-range request to your directors</p>
              </div>
              <button
                type="button"
                onClick={() => setShowLeaveModal(false)}
                className="p-1 rounded-full text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleLeaveSubmit} className="space-y-3.5">
              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1">
                  Category / Schedule <span className="text-rose-500">*</span>
                </label>
                <select
                  value={leaveType}
                  onChange={(e) => {
                    const next = e.target.value as typeof leaveType;
                    setLeaveType(next);
                    if (next === 'HALF_DAY_1' || next === 'HALF_DAY_2') {
                      setLeaveEndDate(leaveStartDate);
                    }
                  }}
                  className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium outline-none focus:border-teal-500"
                >
                  <option value="CASUAL">Casual Leave (CL) — 100% Paid</option>
                  <option value="SICK">Sick Leave (SL) — 100% Paid</option>
                  <option value="PAID">Privilege / Paid Leave (PL) — 100% Paid</option>
                  <option value="HALF_DAY_1">Half-Day (1st Half Session)</option>
                  <option value="HALF_DAY_2">Half-Day (2nd Half Session)</option>
                  <option value="UNPAID">Unpaid Leave (Loss of Pay / LOP)</option>
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1">
                    Start Date <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="date"
                    required
                    value={leaveStartDate}
                    onChange={(e) => {
                      const nextStart = e.target.value;
                      setLeaveStartDate(nextStart);
                      if (!leaveEndDate || leaveEndDate < nextStart || isHalfDayLeave) {
                        setLeaveEndDate(nextStart);
                      }
                    }}
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium outline-none focus:border-teal-500"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1">End Date</label>
                  <input
                    type="date"
                    required={!isHalfDayLeave}
                    disabled={isHalfDayLeave}
                    min={leaveStartDate || undefined}
                    value={effectiveLeaveEndDate}
                    onChange={(e) => setLeaveEndDate(e.target.value)}
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium outline-none focus:border-teal-500 disabled:bg-slate-100 disabled:text-slate-400"
                  />
                </div>
              </div>

              {selectedLeaveSpanDays > 0 && (
                <div className="px-3 py-2 rounded-xl bg-teal-50/70 border border-teal-200/70 text-[11px] font-medium text-teal-800 flex items-center justify-between">
                  <span>
                    {isHalfDayLeave
                      ? `Half-Day on ${leaveStartDate}`
                      : effectiveLeaveEndDate === leaveStartDate
                      ? `Single day: ${leaveStartDate}`
                      : `Range: ${leaveStartDate} to ${effectiveLeaveEndDate}`}
                  </span>
                  <span className="font-bold">
                    {selectedLeaveSpanDays === 0.5
                      ? '0.5 day'
                      : `${selectedLeaveSpanDays} ${selectedLeaveSpanDays === 1 ? 'day' : 'days'}`}
                  </span>
                </div>
              )}

              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1">Reason</label>
                <textarea
                  rows={3}
                  required
                  value={leaveReason}
                  onChange={(e) => setLeaveReason(e.target.value)}
                  placeholder="Brief reason for leave..."
                  className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium outline-none focus:border-teal-500 resize-none"
                />
              </div>

              <button
                type="submit"
                disabled={leaveSubmitted}
                className="w-full py-3 rounded-xl bg-[#0D9488] hover:bg-teal-700 text-white font-bold text-xs shadow-md shadow-teal-700/20 active:scale-98 transition-all flex items-center justify-center gap-2 cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{leaveSubmitted ? 'Submitting...' : 'Submit Request'}</span>
              </button>
            </form>
          </div>
        </div>
      )}

      {/* EDIT PROFILE / PHONE NUMBER MODAL */}
      {showEditProfileModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs">
          <div className="w-full max-w-sm bg-white rounded-3xl border border-slate-200 shadow-2xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-teal-50 text-teal-700 flex items-center justify-center">
                  <User className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">Personal Details</h3>
                  <p className="text-[11px] text-slate-400">View and update your contact phone</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowEditProfileModal(false)}
                className="p-1 rounded-full text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="bg-slate-50 border border-slate-100 rounded-2xl p-3.5 space-y-2 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-400">Employee ID</span>
                <span className="font-mono font-bold text-teal-700">{authenticatedEmployee.employeeCode}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Name</span>
                <span className="font-bold text-slate-800">{authenticatedEmployee.name}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Work Email</span>
                <span className="font-medium text-slate-800">{authenticatedEmployee.email}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Department</span>
                <span className="font-medium text-slate-800">{authenticatedEmployee.department}</span>
              </div>
            </div>

            <form onSubmit={handleSavePhone} className="space-y-4 text-xs">
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Mobile / Phone Number
                </label>
                <div className="relative">
                  <Phone className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="tel"
                    value={phoneDraft}
                    onChange={(e) => setPhoneDraft(e.target.value)}
                    placeholder="e.g. +91 98765 43210 (or leave empty)"
                    className="w-full pl-8 pr-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 focus:bg-white focus:border-teal-500 outline-none font-medium"
                  />
                </div>
                <p className="text-[10px] text-slate-400 mt-1">
                  Used by company management for official alerts.
                </p>
              </div>

              <div className="flex items-center gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowEditProfileModal(false)}
                  className="w-1/2 py-2.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isUpdatingProfile}
                  className="w-1/2 py-2.5 rounded-xl bg-[#0D9488] hover:bg-teal-700 text-white text-xs font-bold transition-all shadow-md shadow-teal-700/20 cursor-pointer disabled:opacity-50"
                >
                  {isUpdatingProfile ? 'Saving...' : 'Save Phone'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Floating Toast */}
      {toast && (
        <div className="fixed bottom-16 md:bottom-6 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-medium shadow-xl">
          {toast}
        </div>
      )}

      {/* Mobile Bottom Navigation Bar */}
      <MobileBottomNav currentView={currentView} onNavigate={onNavigate} />

      {/* Subtle Footer */}
      <footer className="text-center text-[11px] text-slate-400 py-3 border-t border-slate-200/60 bg-white hidden sm:block">
        THRM Employee Self-Service Dashboard
      </footer>

    </div>
  );
};