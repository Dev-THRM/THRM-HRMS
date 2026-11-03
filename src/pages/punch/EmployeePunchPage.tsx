import React, { useState, useEffect } from 'react';
import { 
  MapPin, 
  Clock, 
  Coffee, 
  Play, 
  LogOut, 
  CheckCircle2, 
  RotateCcw,
  User,
  ShieldCheck
} from 'lucide-react';
import { useAttendance } from '../../context/useAttendance';
import { MOCK_EMPLOYEES } from '../../data/mockData';

export const EmployeePunchPage: React.FC = () => {
  const {
    currentEmployee,
    setCurrentEmployee,
    punchState,
    clockInTime,
    clockOutTime,
    elapsedSeconds,
    breakSeconds,
    todayPunches,
    isInOfficeGeofence,
    toggleSimulatedLocation,
    punchIn,
    punchOut,
    startBreak,
    resumeFromBreak,
    resetTodayForDemo,
  } = useAttendance();

  // Current live wall-clock time
  const [liveTime, setLiveTime] = useState<string>('');
  const [liveDate, setLiveDate] = useState<string>('');
  const [toast, setToast] = useState<string | null>(null);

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

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3000);
  };

  const handlePunchIn = () => {
    const res = punchIn(!isInOfficeGeofence);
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
    <div className="min-h-screen bg-slate-100/80 sm:py-8 flex flex-col justify-between selection:bg-teal-500 selection:text-white font-sans">
      {/* Mobile Punch Card (Centered on Desktop, Full Screen on Mobile) */}
      <div className="w-full max-w-md mx-auto flex-1 flex flex-col justify-between p-6 bg-white sm:rounded-3xl sm:shadow-xl sm:border sm:border-slate-200/80 text-slate-900 relative">
        
        {/* Top Header: Brand & Office Location Verification */}
        <div>
          <div className="flex items-center justify-between pb-4 border-b border-slate-100">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-[#0D9488] via-teal-600 to-teal-400 flex items-center justify-center text-white font-extrabold text-sm shadow-md shadow-teal-700/20">
                TH
              </div>
              <div>
                <h1 className="text-sm font-extrabold text-slate-900 tracking-tight font-display">THRM Punch</h1>
                <p className="text-[10px] text-slate-400 font-medium">Employee Mobile Attendance</p>
              </div>
            </div>

            {/* Geofence Status Pill (Tap to toggle for testing) */}
            <button
              onClick={toggleSimulatedLocation}
              title="Tap to toggle simulated office location"
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border transition-all cursor-pointer ${
                isInOfficeGeofence
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                  : 'bg-amber-50 text-amber-700 border-amber-200 hover:bg-amber-100'
              }`}
            >
              <span className={`w-2 h-2 rounded-full ${isInOfficeGeofence ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500'}`}></span>
              <MapPin className="w-3.5 h-3.5 text-teal-600" />
              <span>{isInOfficeGeofence ? 'In Office' : 'Outside'}</span>
            </button>
          </div>

          {/* Employee Profile Selector */}
          <div className="mt-4 p-3 rounded-2xl bg-slate-50 border border-slate-200/70 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-teal-100 border border-teal-200 text-teal-800 font-bold flex items-center justify-center text-xs">
                {currentEmployee.avatarText}
              </div>
              <div>
                <p className="text-xs font-bold text-slate-900 leading-tight">{currentEmployee.name}</p>
                <p className="text-[10px] text-slate-500">{currentEmployee.designation}</p>
              </div>
            </div>

            {/* Switch Employee Dropdown for demo convenience */}
            <select
              value={currentEmployee.id}
              onChange={(e) => {
                const found = MOCK_EMPLOYEES.find((emp) => emp.id === e.target.value);
                if (found) {
                  setCurrentEmployee({
                    id: found.id,
                    employeeCode: found.employeeCode,
                    name: found.name,
                    designation: found.designation,
                    department: found.department,
                    avatarText: found.name.split(' ').map((n) => n[0]).join(''),
                    shift: 'General Shift',
                    shiftTiming: '09:30 AM – 06:30 PM',
                  });
                }
              }}
              className="text-[11px] font-semibold text-teal-700 bg-white border border-slate-200 rounded-lg px-2 py-1 outline-none cursor-pointer"
            >
              {MOCK_EMPLOYEES.map((emp) => (
                <option key={emp.id} value={emp.id}>
                  {emp.name.split(' ')[0]}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Live Wall Clock */}
        <div className="text-center py-6">
          <p className="text-xs uppercase tracking-widest text-slate-400 font-bold">{liveDate}</p>
          <h2 className="text-4xl sm:text-5xl font-extrabold tracking-tight mt-1 text-slate-900 font-mono">
            {liveTime || '09:00:00 AM'}
          </h2>
          <div className="inline-flex items-center gap-1.5 mt-2 px-2.5 py-0.5 rounded-full bg-teal-50 text-teal-700 text-xs font-medium border border-teal-100">
            <Clock className="w-3 h-3 text-teal-600" />
            <span>General Shift: 09:30 AM – 06:30 PM</span>
          </div>
        </div>

        {/* Main Punch Action Area */}
        <div className="flex flex-col items-center justify-center my-auto py-2">
          {/* STATE 1: NOT PUNCHED IN */}
          {punchState === 'NOT_CLOCKED_IN' && (
            <div className="flex flex-col items-center text-center space-y-5">
              <button
                onClick={handlePunchIn}
                className="group relative w-48 h-48 rounded-full bg-gradient-to-tr from-[#0D9488] via-teal-600 to-teal-500 text-white font-extrabold text-xl flex flex-col items-center justify-center shadow-2xl shadow-teal-700/30 hover:scale-105 active:scale-95 transition-all cursor-pointer"
              >
                {/* Subtle pulsing outer ring */}
                <span className="absolute inset-0 rounded-full border-2 border-teal-500/40 animate-ping pointer-events-none"></span>
                <Play className="w-9 h-9 fill-white mb-1" />
                <span className="tracking-wider">PUNCH IN</span>
                <span className="text-[10px] font-semibold text-teal-100 mt-0.5">Start Workday</span>
              </button>

              <div className="flex items-center gap-1.5 text-xs text-slate-500 font-medium">
                <ShieldCheck className="w-4 h-4 text-teal-600" />
                <span>
                  {isInOfficeGeofence
                    ? 'In-office geofence verified. Tap to punch in.'
                    : 'Outside office perimeter. Tap to submit remote punch.'}
                </span>
              </div>
            </div>
          )}

          {/* STATE 2: CLOCKED IN */}
          {punchState === 'CLOCKED_IN' && (
            <div className="flex flex-col items-center text-center space-y-6 w-full">
              <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold shadow-xs">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-ping"></span>
                <span>Clocked In • In at {clockInTime}</span>
              </div>

              {/* Big Elapsed Stopwatch */}
              <div>
                <p className="text-[11px] text-slate-400 uppercase tracking-widest font-bold">Today's Shift Hours</p>
                <div className="text-5xl font-extrabold font-mono text-slate-900 mt-1 tracking-tight">
                  {formatTimer(elapsedSeconds)}
                </div>
              </div>

              {/* Large Punch Out Button */}
              <button
                onClick={handlePunchOut}
                className="w-full max-w-xs py-4 rounded-2xl bg-gradient-to-r from-rose-600 to-rose-500 hover:from-rose-500 hover:to-rose-600 text-white font-bold text-sm flex items-center justify-center gap-2 shadow-xl shadow-rose-600/25 active:scale-98 transition-all cursor-pointer"
              >
                <LogOut className="w-5 h-5" />
                <span>PUNCH OUT (LEAVE OFFICE)</span>
              </button>

              {/* Break Button */}
              <button
                onClick={() => startBreak('Lunch Break')}
                className="flex items-center gap-2 text-xs font-semibold text-slate-500 hover:text-amber-600 transition-colors cursor-pointer"
              >
                <Coffee className="w-4 h-4 text-amber-500" />
                <span>Take Lunch / Tea Break</span>
              </button>
            </div>
          )}

          {/* STATE 3: ON BREAK */}
          {punchState === 'ON_BREAK' && (
            <div className="flex flex-col items-center text-center space-y-5 w-full">
              <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-xs font-bold">
                <Coffee className="w-4 h-4 text-amber-600" />
                <span>On Lunch / Tea Break</span>
              </div>

              <div>
                <p className="text-[11px] text-slate-400 uppercase tracking-widest font-bold">Break Duration</p>
                <div className="text-4xl font-extrabold font-mono text-amber-600 mt-1">
                  {formatTimer(breakSeconds)}
                </div>
              </div>

              <button
                onClick={resumeFromBreak}
                className="w-full max-w-xs py-4 rounded-2xl bg-gradient-to-r from-[#0D9488] to-teal-600 text-white font-bold text-sm flex items-center justify-center gap-2 shadow-xl shadow-teal-700/25 active:scale-98 transition-all cursor-pointer"
              >
                <Play className="w-5 h-5 fill-white" />
                <span>RESUME WORK (PUNCH BACK IN)</span>
              </button>
            </div>
          )}

          {/* STATE 4: CLOCKED OUT */}
          {punchState === 'CLOCKED_OUT' && (
            <div className="flex flex-col items-center text-center space-y-5 w-full">
              <div className="w-16 h-16 rounded-full bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-600 shadow-xs">
                <CheckCircle2 className="w-8 h-8" />
              </div>

              <div>
                <h3 className="text-xl font-bold text-slate-900">Shift Completed!</h3>
                <p className="text-xs text-slate-500 mt-1 font-medium">
                  In: <strong className="text-slate-800">{clockInTime}</strong> • Out: <strong className="text-slate-800">{clockOutTime}</strong>
                </p>
                <p className="text-sm font-bold text-teal-700 mt-1 font-mono">
                  Total Time: {formatTimer(elapsedSeconds)}
                </p>
              </div>

              <button
                onClick={handlePunchIn}
                className="text-xs text-teal-600 hover:text-teal-700 font-bold flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Punch in again</span>
              </button>
            </div>
          )}
        </div>

        {/* Today's Punch History */}
        <div className="bg-slate-50 rounded-2xl p-4 border border-slate-200/80 my-3">
          <div className="flex items-center justify-between pb-2 mb-2 border-b border-slate-200/80 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
            <span>Today's Punches</span>
            <Clock className="w-3.5 h-3.5 text-teal-600" />
          </div>

          <div className="space-y-2">
            {todayPunches.length === 0 ? (
              <p className="text-xs text-slate-400 text-center py-2 font-medium">No punches recorded today yet.</p>
            ) : (
              todayPunches.map((p) => (
                <div key={p.id} className="flex items-center justify-between text-xs">
                  <div className="flex items-center gap-2">
                    <span className={`w-2 h-2 rounded-full ${
                      p.type === 'IN' ? 'bg-teal-500' : p.type === 'OUT' ? 'bg-rose-500' : 'bg-amber-500'
                    }`}></span>
                    <span className="text-slate-800 font-medium">{p.label}</span>
                  </div>
                  <span className="font-mono text-slate-600 font-bold">{p.time}</span>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Clean Minimal Footer */}
        <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-400">
          <div className="flex items-center gap-1.5">
            <User className="w-3.5 h-3.5 text-slate-400" />
            <span>{currentEmployee.name} ({currentEmployee.employeeCode})</span>
          </div>

          <button
            onClick={resetTodayForDemo}
            title="Reset today's punch for testing"
            className="text-slate-400 hover:text-slate-600 font-medium cursor-pointer"
          >
            Reset
          </button>
        </div>
      </div>

      {/* Toast Notification */}
      {toast && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-xl bg-teal-700 text-white text-xs font-bold shadow-2xl flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-teal-200" />
          <span>{toast}</span>
        </div>
      )}
    </div>
  );
};

