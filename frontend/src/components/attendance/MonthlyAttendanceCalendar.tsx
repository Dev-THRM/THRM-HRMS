import React, { useState, useEffect } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Calendar as CalendarIcon,
  Clock,
  CheckCircle2,
  AlertTriangle,
  Clapperboard,
  Building2,
  RefreshCw,
  Crown,
  Pencil
} from 'lucide-react';
import {
  companyService,
  type MonthDayAttendance,
  type MonthlyAttendanceResponse
} from '../../services/companyService';
import { API_BASE } from '../../config/api';
import { TimelineEditorModal } from './TimelineEditorModal';

interface MonthlyAttendanceCalendarProps {
  employeeId: string;
  employeeName?: string;
  isDirectorView?: boolean;
  onRefreshParent?: () => void;
}

export const MonthlyAttendanceCalendar: React.FC<MonthlyAttendanceCalendarProps> = ({
  employeeId,
  employeeName,
  isDirectorView = false,
  onRefreshParent,
}) => {
  // Current calendar view (year and month 1-12)
  const now = new Date();
  const [currentYear, setCurrentYear] = useState<number>(now.getFullYear());
  const [currentMonth, setCurrentMonth] = useState<number>(now.getMonth() + 1);

  // Data states
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [monthData, setMonthData] = useState<MonthlyAttendanceResponse | null>(null);
  const [selectedDay, setSelectedDay] = useState<MonthDayAttendance | null>(null);

  // Approval action & Timeline Editor in progress
  const [isApproving, setIsApproving] = useState<boolean>(false);
  const [editingDate, setEditingDate] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3000);
  };

  // Fetch monthly attendance data
  const loadMonthData = async (y: number, m: number, keepDate?: string) => {
    setIsLoading(true);
    try {
      const res = await companyService.getMonthlyAttendance(employeeId, y, m);
      if (res.success) {
        setMonthData(res);
        const kept = keepDate ? res.days.find((d) => d.date === keepDate) : null;
        if (kept) {
          setSelectedDay(kept);
        } else {
          // Default selected day: today if in this month, or the latest past day with data, or day 1
          const todayDay = res.days.find((d) => d.isToday);
          if (todayDay) {
            setSelectedDay(todayDay);
          } else if (res.days.length > 0) {
            // Find latest past day
            const pastDays = res.days.filter((d) => d.isPast || d.status !== 'UPCOMING');
            setSelectedDay(pastDays.length > 0 ? pastDays[pastDays.length - 1] : res.days[0]);
          }
        }
      }
    } catch (e) {
      console.error('Failed to load monthly attendance:', e);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (employeeId) {
      loadMonthData(currentYear, currentMonth);
    }
  }, [employeeId, currentYear, currentMonth]);

  // Month navigation handlers
  const handlePrevMonth = () => {
    if (currentMonth === 1) {
      setCurrentMonth(12);
      setCurrentYear((y) => y - 1);
    } else {
      setCurrentMonth((m) => m - 1);
    }
  };

  const handleNextMonth = () => {
    if (currentMonth === 12) {
      setCurrentMonth(1);
      setCurrentYear((y) => y + 1);
    } else {
      setCurrentMonth((m) => m + 1);
    }
  };

  const handleJumpToToday = () => {
    const today = new Date();
    setCurrentYear(today.getFullYear());
    setCurrentMonth(today.getMonth() + 1);
  };

  // Handle director approval/rejection right from calendar details
  const handleDirectorApproval = async (token: string, action: 'approve' | 'reject') => {
    if (!token) return;
    setIsApproving(true);
    try {
      const response = await fetch(`${API_BASE}/attendance/approval/${encodeURIComponent(token)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      if (response.ok) {
        showToast(action === 'approve' ? 'Punch regularized & approved!' : 'Punch marked rejected.');
        await loadMonthData(currentYear, currentMonth);
        if (onRefreshParent) onRefreshParent();
      } else {
        const data = await response.json().catch(() => null);
        showToast(data?.message || 'Approval action failed.');
      }
    } catch {
      showToast('Error sending approval.');
    } finally {
      setIsApproving(false);
    }
  };

  // Calculate grid padding for Monday-first calendar
  // dayOfWeek: 0 = Sunday, 1 = Monday, ..., 6 = Saturday
  const daysInMonth = monthData?.days || [];
  const firstDayOfWeek = daysInMonth.length > 0 ? daysInMonth[0].dayOfWeek : 1;
  // Monday is column 0, Sunday is column 6
  const leadingEmptyCells = firstDayOfWeek === 0 ? 6 : firstDayOfWeek - 1;

  const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

  const monthNames = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'
  ];
  const currentMonthName = monthNames[currentMonth - 1];

  const isCurrentMonthThisMonth =
    currentYear === now.getFullYear() && currentMonth === (now.getMonth() + 1);

  // Director / Leadership check - Directors are exempt from arrival times and late markings
  const isDirectorUser = Boolean(
    isDirectorView ||
    (monthData?.employee as any)?.isDirector ||
    monthData?.employee?.designation?.toLowerCase().includes('director') ||
    monthData?.employee?.designation?.toLowerCase().includes('founder') ||
    monthData?.employee?.designation?.toLowerCase().includes('partner') ||
    monthData?.employee?.department?.toLowerCase().includes('leadership') ||
    monthData?.employee?.department?.toLowerCase().includes('filmmaking') ||
    employeeName?.toLowerCase().includes('dewani') ||
    employeeName?.toLowerCase().includes('rathod') ||
    employeeName?.toLowerCase().includes('jadhav') ||
    employeeName?.toLowerCase().includes('bijlani')
  );

  // Helper for styling each calendar day cell
  const getDayCellClasses = (day: MonthDayAttendance) => {
    const isSelected = selectedDay?.date === day.date;
    let base = 'relative rounded-xl flex flex-col items-center justify-between p-1.5 sm:p-2 transition-all cursor-pointer aspect-square select-none ';

    if (isSelected) {
      base += ' ring-2 ring-cyan-400 ring-offset-2 ring-offset-slate-900 shadow-lg scale-105 z-10 ';
    }

    if (day.isToday) {
      base += ' border-2 border-cyan-400 font-extrabold shadow-sm ';
    }

    const effectiveStatus = (isDirectorUser && (day.status as string) === 'LATE') ? 'PRESENT' : day.status;

    switch (effectiveStatus) {
      case 'PRESENT':
        return base + ' bg-emerald-950/80 hover:bg-emerald-900/90 text-emerald-200 border border-emerald-600/50';
      case 'SHOOT':
        return base + ' bg-indigo-950/80 hover:bg-indigo-900/90 text-indigo-200 border border-indigo-500/60';
      case 'ABSENT':
        return base + ' bg-rose-950/80 hover:bg-rose-900/90 text-rose-300 border border-rose-800/60';
      case 'ON_LEAVE':
        return base + ' bg-purple-950/80 hover:bg-purple-900/90 text-purple-200 border border-purple-600/60';
      case 'HALF_DAY':
        return base + ' bg-amber-950/80 hover:bg-amber-900/90 text-amber-200 border border-amber-600/60';
      case 'WEEK_OFF':
        return base + ' bg-slate-900/60 hover:bg-slate-800/80 text-slate-500 border border-slate-800/80';
      case 'UPCOMING':
      default:
        if (day.isToday) {
          return base + ' bg-cyan-950/40 text-cyan-200 border border-cyan-500/50';
        }
        return base + ' bg-slate-800/30 hover:bg-slate-800/60 text-slate-500 border border-slate-800/40';
    }
  };

  const summary = monthData?.summary;

  return (
    <div className="w-full bg-[#0f172a] text-slate-100 rounded-3xl border border-slate-800/90 shadow-2xl p-4 sm:p-6 space-y-6">
      
      {/* Toast Notification */}
      {toastMessage && (
        <div className="fixed top-5 right-5 z-50 bg-teal-600 text-white font-bold text-xs px-4 py-2.5 rounded-xl shadow-xl flex items-center gap-2 animate-bounce">
          <CheckCircle2 className="w-4 h-4" />
          <span>{toastMessage}</span>
        </div>
      )}

      {/* TOP HEADER: Month Switcher & Title */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-4 border-b border-slate-800">
        <div>
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-gradient-to-tr from-teal-500 to-cyan-500 flex items-center justify-center text-white shadow-sm">
              <CalendarIcon className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-lg font-black text-white tracking-tight">
                Monthly Attendance & Ledger
              </h2>
              <p className="text-xs text-slate-400">
                {monthData?.employee?.name || employeeName || 'Employee'} • ID: {monthData?.employee?.employeeCode || 'THRM'}
              </p>
            </div>
          </div>
        </div>

        {/* Month Navigator Controls: < November 2026 > */}
        <div className="flex items-center gap-2 self-start sm:self-auto">
          <button
            type="button"
            onClick={handlePrevMonth}
            className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition-colors cursor-pointer border border-slate-700/60"
            title="Previous Month"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>

          <div className="px-4 py-1.5 rounded-xl bg-slate-800/90 border border-slate-700/80 text-center min-w-[150px]">
            <span className="text-sm font-extrabold text-white tracking-wide">
              {currentMonthName} {currentYear}
            </span>
          </div>

          <button
            type="button"
            onClick={handleNextMonth}
            className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition-colors cursor-pointer border border-slate-700/60"
            title="Next Month"
          >
            <ChevronRight className="w-4 h-4" />
          </button>

          {!isCurrentMonthThisMonth && (
            <button
              type="button"
              onClick={handleJumpToToday}
              className="ml-1 text-[11px] font-bold px-2.5 py-2 rounded-xl bg-teal-500/20 text-teal-300 hover:bg-teal-500/30 border border-teal-500/30 transition-colors cursor-pointer"
            >
              Today
            </button>
          )}

          <button
            type="button"
            onClick={() => loadMonthData(currentYear, currentMonth)}
            disabled={isLoading}
            className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white transition-colors cursor-pointer border border-slate-700/60"
            title="Refresh Month Data"
          >
            <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin text-teal-400' : ''}`} />
          </button>
        </div>
      </div>

      {/* MONTH SUMMARY STAT CARDS */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        <div className="bg-slate-900/90 rounded-2xl p-3 border border-slate-800">
          <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Days Worked</p>
          <p className="text-xl font-black text-emerald-400 mt-1">
            {summary?.daysPresent ?? 0} <span className="text-xs font-normal text-slate-400">days</span>
          </p>
          <p className="text-[10px] text-slate-500 mt-0.5">
            {summary?.shootDays ? `${summary.shootDays} on shoot` : 'Office & Shoot'}
          </p>
        </div>

        <div className="bg-slate-900/90 rounded-2xl p-3 border border-slate-800">
          <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Total Work Hours</p>
          <p className="text-xl font-black text-white mt-1">
            {summary?.totalWorkHours ?? 0} <span className="text-xs font-normal text-slate-400">hrs</span>
          </p>
          <p className="text-[10px] text-teal-400 mt-0.5">
            🏢 {summary?.inOfficeHours ?? 0}h • 🎬 {summary?.shootHours ?? 0}h
          </p>
        </div>

        <div className="bg-slate-900/90 rounded-2xl p-3 border border-slate-800">
          <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Daily Average</p>
          <p className="text-xl font-black text-white mt-1">
            {summary?.avgDailyHours ?? 0} <span className="text-xs font-normal text-slate-400">h/day</span>
          </p>
          <p className="text-[10px] text-slate-500 mt-0.5">Approved records</p>
        </div>

        <div className="bg-slate-900/90 rounded-2xl p-3 border border-slate-800">
          <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Leaves & Halves</p>
          <p className="text-xl font-black text-purple-400 mt-1">
            {summary?.leaveDays ?? 0} <span className="text-xs font-normal text-slate-400">leaves</span>
          </p>
          <p className="text-[10px] text-amber-400 mt-0.5">
            {summary?.halfDays ? `${summary.halfDays} half-days` : '0 half-days'}
          </p>
        </div>

        <div className="bg-slate-900/90 rounded-2xl p-3 border border-slate-800 col-span-2 sm:col-span-1">
          <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">On-Time Rate</p>
          <p className="text-xl font-black text-cyan-400 mt-1">
            {isDirectorUser ? '100%' : (summary?.onTimeRate ?? '100%')}
          </p>
          <p className="text-[10px] text-slate-500 mt-0.5">
            {isDirectorUser ? '✨ Flexible (No Late Policy)' : `Arrival by ${summary?.lateCutoff ?? '10:45 AM'}`}
          </p>
        </div>
      </div>

      {/* CALENDAR & DAY INSPECTION SPLIT */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        
        {/* LEFT / CENTER: Interactive Calendar Grid (8 cols) */}
        <div className="lg:col-span-7 xl:col-span-8 space-y-4">
          
          {/* Weekday Column Headers: Mon Tue Wed Thu Fri Sat Sun */}
          <div className="grid grid-cols-7 gap-1.5 sm:gap-2 text-center text-xs font-bold text-slate-400 pb-1">
            {weekdays.map((w) => (
              <div key={w} className={`py-1.5 rounded-lg ${w === 'Sun' ? 'text-rose-400' : 'text-slate-400'}`}>
                {w}
              </div>
            ))}
          </div>

          {/* Days Grid */}
          <div className="grid grid-cols-7 gap-1.5 sm:gap-2">
            {/* Empty padding cells for first day offset */}
            {Array.from({ length: leadingEmptyCells }).map((_, idx) => (
              <div key={`empty-${idx}`} className="aspect-square rounded-xl bg-slate-900/20 border border-slate-900/40" />
            ))}

            {/* Actual Month Days */}
            {daysInMonth.map((day) => (
              <div
                key={day.date}
                onClick={() => setSelectedDay(day)}
                className={getDayCellClasses(day)}
              >
                {/* Day Number */}
                <div className="w-full flex items-center justify-between">
                  <span className={`text-xs sm:text-sm leading-none ${day.isToday ? 'text-cyan-300 font-black' : ''}`}>
                    {day.dayNumber}
                  </span>
                  {day.isToday && (
                    <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 animate-ping" />
                  )}
                </div>

                {/* Sub-status icons at bottom of cell */}
                <div className="w-full flex items-center justify-end gap-1 mt-auto">
                  {day.isShoot && (
                    <span title="On Shoot / Field Work">
                      <Clapperboard className="w-3 h-3 text-indigo-300 shrink-0" />
                    </span>
                  )}
                  {day.isLate && !isDirectorUser && (
                    <span title="Late Arrival">
                      <Clock className="w-3 h-3 text-amber-400 shrink-0" />
                    </span>
                  )}
                  {(day.hasPunchError || day.approvalStatus === 'PENDING') && (
                    <span title={day.approvalStatus === 'PENDING' ? 'Pending Approval' : 'Outside Geofence'}>
                      <AlertTriangle className="w-3 h-3 text-amber-400 shrink-0" />
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>

          {/* STATUS LEGEND (Matching Screenshot Visual Style) */}
          <div className="pt-3 border-t border-slate-800">
            <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-2">Legend & Status Colors</p>
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-medium text-slate-300">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-cyan-950/70 border border-cyan-500/50 text-cyan-300">
                <span className="w-2 h-2 rounded-full bg-cyan-400" /> Today
              </span>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-950/70 border border-emerald-600/50 text-emerald-300">
                <span className="w-2 h-2 rounded-full bg-emerald-400" /> Present
              </span>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-indigo-950/70 border border-indigo-500/50 text-indigo-300">
                <span className="w-2 h-2 rounded-full bg-indigo-400" /> On Shoot
              </span>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-rose-950/70 border border-rose-800/60 text-rose-300">
                <span className="w-2 h-2 rounded-full bg-rose-400" /> Absent
              </span>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-purple-950/70 border border-purple-600/60 text-purple-300">
                <span className="w-2 h-2 rounded-full bg-purple-400" /> On Leave
              </span>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-950/70 border border-amber-600/60 text-amber-300">
                <span className="w-2 h-2 rounded-full bg-amber-400" /> Half Day
              </span>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-900 border border-slate-800 text-slate-400">
                <span className="w-2 h-2 rounded-full bg-slate-500" /> Week Off
              </span>
              {isDirectorUser ? (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-950/70 border border-amber-500/50 text-amber-300">
                  <Crown className="w-3 h-3 text-amber-400" /> Flexible Hours (No Late Policy)
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-slate-800/80 border border-slate-700 text-amber-400">
                  <Clock className="w-3 h-3 text-amber-400" /> Late
                </span>
              )}
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-slate-800/80 border border-slate-700 text-amber-400">
                <AlertTriangle className="w-3 h-3 text-amber-400" /> Punch Error / Regularization
              </span>
            </div>
          </div>

        </div>

        {/* RIGHT: Detailed Day Inspection Drawer (4 or 5 cols) */}
        <div className="lg:col-span-5 xl:col-span-4 bg-slate-900/90 rounded-2xl border border-slate-800 p-5 space-y-5">
          {selectedDay ? (
            <>
              {/* Day Details Header */}
              <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-800">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-black text-white">
                      {selectedDay.dayOfWeekShort}, {new Date(selectedDay.date + 'T00:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' })}
                    </span>
                    {selectedDay.isToday && (
                      <span className="text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-md bg-cyan-950 text-cyan-300 border border-cyan-800">
                        Today
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-400 mt-0.5">Daily Attendance Snapshot</p>
                </div>

                {/* Status Badge & Director Edit Button */}
                <div className="flex items-center gap-2 shrink-0">
                  <span className={`px-2.5 py-1 rounded-full text-xs font-bold ${
                    (selectedDay.status === 'PRESENT' || (isDirectorUser && (selectedDay.status as string) === 'LATE'))
                      ? 'bg-emerald-950 text-emerald-300 border border-emerald-600/50'
                      : selectedDay.status === 'SHOOT'
                      ? 'bg-indigo-950 text-indigo-300 border border-indigo-500/60'
                      : selectedDay.status === 'ABSENT'
                      ? 'bg-rose-950 text-rose-300 border border-rose-800/60'
                      : selectedDay.status === 'ON_LEAVE'
                      ? 'bg-purple-950 text-purple-300 border border-purple-600/60'
                      : selectedDay.status === 'HALF_DAY'
                      ? 'bg-amber-950 text-amber-300 border border-amber-600/60'
                      : selectedDay.status === 'WEEK_OFF'
                      ? 'bg-slate-800 text-slate-400 border border-slate-700'
                      : 'bg-slate-800 text-slate-500'
                  }`}>
                    {isDirectorUser && (selectedDay.status as string) === 'LATE' ? 'Present' : selectedDay.statusBadgeLabel}
                  </span>
                  {isDirectorView && (selectedDay.isToday || selectedDay.isPast) && (
                    <button
                      type="button"
                      onClick={() => setEditingDate(selectedDay.date)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-cyan-300 border border-slate-700 text-[11px] font-bold transition-colors cursor-pointer"
                      title="Edit punches or mark Half-Day / Present / Absent"
                    >
                      <Pencil className="w-3 h-3" />
                      <span>Edit</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Working Hours Breakdown */}
              <div className="grid grid-cols-2 gap-2.5">
                <div className="bg-slate-950/70 rounded-xl p-2.5 border border-slate-800">
                  <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">First In</span>
                  <span className="text-sm font-mono font-bold text-white mt-0.5 block">
                    {selectedDay.firstCheckIn || '—'}
                  </span>
                  {selectedDay.isLate && !isDirectorUser && (
                    <span className="text-[10px] text-amber-400 font-semibold block mt-0.5">⚠️ Late Arrival</span>
                  )}
                  {isDirectorUser && (
                    <span className="text-[10px] text-emerald-400 font-semibold block mt-0.5">✨ Flexible Hours</span>
                  )}
                </div>

                <div className="bg-slate-950/70 rounded-xl p-2.5 border border-slate-800">
                  <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Last Out</span>
                  <span className="text-sm font-mono font-bold text-white mt-0.5 block">
                    {selectedDay.lastCheckOut || (selectedDay.isToday && selectedDay.firstCheckIn ? 'Active Shift' : '—')}
                  </span>
                </div>
              </div>

              {/* Mode Duration Split */}
              {(selectedDay.totalWorkMinutes > 0 || selectedDay.isShoot) && (
                <div className="bg-slate-950/70 rounded-xl p-3 border border-slate-800 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-400 font-medium">Total Work Time</span>
                    <span className="text-sm font-mono font-extrabold text-white">
                      {Math.floor(selectedDay.totalWorkMinutes / 60)}h {(selectedDay.totalWorkMinutes % 60).toString().padStart(2, '0')}m
                    </span>
                  </div>

                  <div className="flex items-center justify-between text-xs pt-1 border-t border-slate-800">
                    <span className="text-teal-400 font-semibold flex items-center gap-1.5">
                      <Building2 className="w-3.5 h-3.5" /> In-Office
                    </span>
                    <span className="font-mono font-bold text-teal-300">
                      {Math.floor(selectedDay.inOfficeMinutes / 60)}h {(selectedDay.inOfficeMinutes % 60).toString().padStart(2, '0')}m
                    </span>
                  </div>

                  <div className="flex items-center justify-between text-xs">
                    <span className="text-indigo-400 font-semibold flex items-center gap-1.5">
                      <Clapperboard className="w-3.5 h-3.5" /> Shoot / Field
                    </span>
                    <span className="font-mono font-bold text-indigo-300">
                      {Math.floor(selectedDay.outOfOfficeMinutes / 60)}h {(selectedDay.outOfOfficeMinutes % 60).toString().padStart(2, '0')}m
                    </span>
                  </div>
                </div>
              )}

              {/* Approval & Reason Card */}
              {(selectedDay.approvalNotes || selectedDay.approvalStatus) && (
                <div className="bg-slate-950/80 rounded-xl p-3 border border-slate-800 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                      Note / Regularization
                    </span>
                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md ${
                      selectedDay.approvalStatus === 'APPROVED'
                        ? 'bg-emerald-950 text-emerald-300 border border-emerald-800'
                        : selectedDay.approvalStatus === 'REJECTED'
                        ? 'bg-rose-950 text-rose-300 border border-rose-800'
                        : 'bg-amber-950 text-amber-300 border border-amber-800 animate-pulse'
                    }`}>
                      {selectedDay.approvalStatus || 'APPROVED'}
                    </span>
                  </div>
                  {selectedDay.approvalNotes && (
                    <p className="text-xs text-slate-300 italic bg-slate-900/90 p-2 rounded-lg border border-slate-800">
                      "{selectedDay.approvalNotes}"
                    </p>
                  )}
                  {isDirectorView && selectedDay.approvalStatus === 'PENDING' && (selectedDay as any).approvalToken && (
                    <div className="flex items-center gap-2 pt-2 border-t border-slate-800">
                      <button
                        type="button"
                        disabled={isApproving}
                        onClick={() => handleDirectorApproval((selectedDay as any).approvalToken, 'approve')}
                        className="px-3 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold transition-colors cursor-pointer"
                      >
                        {isApproving ? '...' : 'Approve'}
                      </button>
                      <button
                        type="button"
                        disabled={isApproving}
                        onClick={() => handleDirectorApproval((selectedDay as any).approvalToken, 'reject')}
                        className="px-3 py-1 bg-rose-600 hover:bg-rose-700 text-white rounded-lg text-xs font-bold transition-colors cursor-pointer"
                      >
                        {isApproving ? '...' : 'Reject'}
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Chronological Punches List */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-bold text-slate-300">Punches on this Day ({selectedDay.punches.length})</p>
                  <Clock className="w-3.5 h-3.5 text-slate-500" />
                </div>

                {selectedDay.punches.length === 0 ? (
                  <p className="text-xs text-slate-500 py-3 text-center italic">No punch logs recorded for this day.</p>
                ) : (
                  <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
                    {selectedDay.punches.map((p, idx) => (
                      <div
                        key={p.id || idx}
                        className="bg-slate-950/70 rounded-xl p-2.5 border border-slate-800 flex items-center justify-between text-xs"
                      >
                        <div className="space-y-0.5">
                          <div className="flex items-center gap-1.5">
                            <span className={`w-2 h-2 rounded-full ${
                              p.type.includes('IN')
                                ? 'bg-emerald-400'
                                : p.type.includes('OUT')
                                ? 'bg-rose-400'
                                : p.type.includes('SHOOT') || p.workMode === 'SHOOT'
                                ? 'bg-indigo-400'
                                : 'bg-amber-400'
                            }`} />
                            <span className="font-bold text-white">{p.type}</span>
                            <span className="text-[10px] text-slate-400">({p.workMode})</span>
                          </div>
                          {p.reason && (
                            <p className="text-[11px] text-teal-300 pl-3.5">Reason: {p.reason}</p>
                          )}
                          <p className="text-[10px] text-slate-500 pl-3.5">
                            {p.device || 'Mobile Device'} • {p.verified ? '📍 Verified Office' : `📍 ${p.distanceMeters ? `~${p.distanceMeters}m` : 'Field'}`}
                          </p>
                        </div>

                        <span className="font-mono font-bold text-slate-200 shrink-0">
                          {p.time}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

            </>
          ) : (
            <div className="py-12 text-center text-slate-500 text-xs">
              <CalendarIcon className="w-8 h-8 text-slate-700 mx-auto mb-2" />
              <span>Select any date from the calendar to inspect full attendance details.</span>
            </div>
          )}
        </div>

      </div>

      {editingDate && (
        <TimelineEditorModal
          employeeId={employeeId}
          employeeName={monthData?.employee?.name || employeeName || 'Employee'}
          date={editingDate}
          onClose={() => setEditingDate(null)}
          onSaved={() => {
            void loadMonthData(currentYear, currentMonth, editingDate);
            onRefreshParent?.();
          }}
        />
      )}

    </div>
  );
};
