import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { 
  MapPin, 
  Clock, 
  Coffee, 
  Play, 
  LogOut, 
  CheckCircle2, 
  Calendar, 
  LayoutDashboard,
  X,
  Send,
  RotateCcw
} from 'lucide-react';
import { useAttendance } from '../../context/useAttendance';

export const EmployeePortalPage: React.FC = () => {
  const {
    currentEmployee,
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
  } = useAttendance();

  // Current live wall-clock time
  const [liveTime, setLiveTime] = useState<string>('');
  const [liveDate, setLiveDate] = useState<string>('');
  const [showLeaveModal, setShowLeaveModal] = useState(false);
  const [leaveType, setLeaveType] = useState('Casual Leave');
  const [leaveDays, setLeaveDays] = useState('1');
  const [leaveReason, setLeaveReason] = useState('');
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
          weekday: 'short',
          month: 'short',
          day: 'numeric',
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
    <div className="min-h-screen bg-slate-100/80 sm:py-6 flex flex-col justify-between selection:bg-teal-500 selection:text-white">
      {/* Mobile Screen Card: Pure Light Theme */}
      <div className="w-full max-w-md mx-auto flex-1 flex flex-col justify-between p-6 bg-white sm:rounded-3xl sm:shadow-xl sm:border sm:border-slate-200/80 text-slate-900 relative">
        
        {/* Header: Employee profile & Location Toggle */}
        <div className="flex items-center justify-between pb-4 border-b border-slate-100">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-full bg-gradient-to-tr from-[#0D9488] via-teal-600 to-teal-400 flex items-center justify-center font-bold text-sm text-white shadow-md shadow-teal-700/20">
              {currentEmployee.avatarText}
            </div>
            <div>
              <h2 className="font-bold text-sm text-slate-900 leading-tight">{currentEmployee.name}</h2>
              <p className="text-[11px] text-slate-500 font-medium">{currentEmployee.department}</p>
            </div>
          </div>

          {/* Quick Location Pill (Clickable to simulate in/out for testing) */}
          <button
            onClick={toggleSimulatedLocation}
            title="Tap to toggle simulated office geofence"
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

        {/* Live Clock & Date */}
        <div className="text-center py-6">
          <p className="text-xs uppercase tracking-widest text-slate-500 font-bold">{liveDate}</p>
          <h1 className="text-4xl sm:text-5xl font-extrabold tracking-tight mt-1 text-slate-900 font-mono">{liveTime || '09:00 AM'}</h1>
          <p className="text-xs text-teal-700 mt-1 font-semibold">Shift: 09:30 AM – 06:30 PM</p>
        </div>

        {/* Main Punch Centerpiece */}
        <div className="flex flex-col items-center justify-center my-auto py-4">
          {/* STATE 1: NOT CLOCKED IN */}
          {punchState === 'NOT_CLOCKED_IN' && (
            <div className="flex flex-col items-center text-center space-y-5">
              <button
                onClick={handlePunchIn}
                className="group relative w-48 h-48 rounded-full bg-gradient-to-tr from-[#0D9488] via-teal-600 to-teal-500 text-white font-extrabold text-lg flex flex-col items-center justify-center shadow-2xl shadow-teal-700/30 hover:scale-105 active:scale-95 transition-all cursor-pointer"
              >
                {/* Subtle pulsing outer ring */}
                <span className="absolute inset-0 rounded-full border-2 border-teal-500/40 animate-ping pointer-events-none"></span>
                <Play className="w-8 h-8 fill-white mb-1" />
                <span className="tracking-wider font-display">PUNCH IN</span>
                <span className="text-[10px] font-semibold text-teal-100 mt-0.5">Start Workday</span>
              </button>

              <p className="text-xs text-slate-500 font-medium">
                {isInOfficeGeofence
                  ? 'Office geofence verified. Tap above to log in.'
                  : 'You are outside office. Tap to submit remote punch.'}
              </p>
            </div>
          )}

          {/* STATE 2: CLOCKED IN */}
          {punchState === 'CLOCKED_IN' && (
            <div className="flex flex-col items-center text-center space-y-6 w-full">
              <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold">
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-ping"></span>
                <span>Working • In at {clockInTime}</span>
              </div>

              {/* Big Stopwatch */}
              <div>
                <p className="text-[11px] text-slate-400 uppercase tracking-widest font-bold">Shift Hours</p>
                <div className="text-5xl font-extrabold font-mono text-slate-900 mt-1 tracking-tight">
                  {formatTimer(elapsedSeconds)}
                </div>
              </div>

              {/* Big Punch Out Button */}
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
              <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-xs font-bold">
                <Coffee className="w-4 h-4 text-amber-600" />
                <span>On Break</span>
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
                <span>RESUME WORK</span>
              </button>
            </div>
          )}

          {/* STATE 4: CLOCKED OUT */}
          {punchState === 'CLOCKED_OUT' && (
            <div className="flex flex-col items-center text-center space-y-5 w-full">
              <div className="w-16 h-16 rounded-full bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-600">
                <CheckCircle2 className="w-8 h-8" />
              </div>

              <div>
                <h3 className="text-lg font-bold text-slate-900">Shift Finished</h3>
                <p className="text-xs text-slate-500 mt-1 font-medium">
                  In: <strong className="text-slate-800">{clockInTime}</strong> • Out: <strong className="text-slate-800">{clockOutTime}</strong>
                </p>
                <p className="text-sm font-bold text-teal-700 mt-1 font-mono">
                  Total: {formatTimer(elapsedSeconds)}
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

        {/* Today's Punch History (Compact Light Card) */}
        <div className="bg-slate-50 rounded-2xl p-4 border border-slate-200/80 my-3">
          <div className="flex items-center justify-between pb-2 mb-2 border-b border-slate-200/80 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
            <span>Today's Punches</span>
            <Clock className="w-3.5 h-3.5 text-teal-600" />
          </div>

          <div className="space-y-2">
            {todayPunches.length === 0 ? (
              <p className="text-xs text-slate-400 text-center py-2 font-medium">No punches recorded yet.</p>
            ) : (
              todayPunches.map((p) => (
                <div key={p.id} className="flex items-center justify-between text-xs">
                  <div className="flex items-center gap-2">
                    <span className={`w-2 h-2 rounded-full ${p.type === 'IN' ? 'bg-teal-500' : p.type === 'OUT' ? 'bg-rose-500' : 'bg-amber-500'}`}></span>
                    <span className="text-slate-800 font-medium">{p.label}</span>
                  </div>
                  <span className="font-mono text-slate-600 font-bold">{p.time}</span>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Minimal Bottom Bar */}
        <div className="pt-3 border-t border-slate-100 flex items-center justify-around text-xs text-slate-500 font-medium">
          <button
            onClick={() => setShowLeaveModal(true)}
            className="flex items-center gap-1.5 hover:text-teal-700 py-1 transition-colors cursor-pointer"
          >
            <Calendar className="w-4 h-4 text-teal-600" />
            <span>Apply Leave</span>
          </button>

          <span className="text-slate-200">•</span>

          <Link
            to="/"
            className="flex items-center gap-1.5 hover:text-teal-700 py-1 transition-colors cursor-pointer"
          >
            <LayoutDashboard className="w-4 h-4 text-slate-500" />
            <span>HR Admin View</span>
          </Link>
        </div>
      </div>

      {/* Super Simple Leave Modal (Light Theme) */}
      {showLeaveModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-xs w-full p-5 space-y-4 text-slate-900 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-sm text-slate-900">Request Leave</h3>
              <button onClick={() => setShowLeaveModal(false)} className="text-slate-400 hover:text-slate-600">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                setShowLeaveModal(false);
                showToast(`Leave request for ${leaveDays} day(s) submitted!`);
              }}
              className="space-y-3"
            >
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Type</label>
                <select
                  value={leaveType}
                  onChange={(e) => setLeaveType(e.target.value)}
                  className="w-full p-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800 focus:bg-white focus:border-teal-500 outline-none"
                >
                  <option>Casual Leave (CL)</option>
                  <option>Sick Leave (SL)</option>
                  <option>Half Day</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Days</label>
                <input
                  type="number"
                  min="0.5"
                  step="0.5"
                  max="5"
                  value={leaveDays}
                  onChange={(e) => setLeaveDays(e.target.value)}
                  className="w-full p-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800 focus:bg-white focus:border-teal-500 outline-none"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Reason</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Personal work"
                  value={leaveReason}
                  onChange={(e) => setLeaveReason(e.target.value)}
                  className="w-full p-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800 placeholder:text-slate-400 focus:bg-white focus:border-teal-500 outline-none"
                />
              </div>

              <button
                type="submit"
                className="w-full py-2.5 bg-teal-600 hover:bg-teal-700 text-white font-bold text-xs rounded-xl flex items-center justify-center gap-1.5 transition-all shadow-md shadow-teal-700/20 cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                <span>Submit</span>
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Toast Notification (Light / High Contrast) */}
      {toast && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-xl bg-teal-700 text-white text-xs font-bold shadow-2xl flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-teal-200" />
          <span>{toast}</span>
        </div>
      )}
    </div>
  );
};
