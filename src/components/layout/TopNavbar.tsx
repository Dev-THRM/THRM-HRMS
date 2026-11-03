import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { Search, Bell, Clock, CheckCircle2, ChevronDown, Smartphone, LogOut } from 'lucide-react';
import { useAttendance } from '../../context/useAttendance';

export const TopNavbar: React.FC = () => {
  const [currentTime, setCurrentTime] = useState<string>('');
  const { punchState, clockInTime, punchIn, punchOut } = useAttendance();

  useEffect(() => {
    const updateTime = () => {
      const now = new Date();
      setCurrentTime(
        now.toLocaleTimeString('en-US', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hour12: true,
        })
      );
    };
    updateTime();
    const timer = setInterval(updateTime, 1000);
    return () => clearInterval(timer);
  }, []);

  const isClocked = punchState === 'CLOCKED_IN' || punchState === 'ON_BREAK';

  return (
    <header className="h-16 bg-white border-b border-slate-200/80 px-4 sm:px-6 flex items-center justify-between sticky top-0 z-20 shadow-xs">
      {/* Search Input */}
      <div className="flex items-center gap-4 flex-1 max-w-md">
        <div className="relative w-full">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Search employees, attendance, leave requests..."
            className="w-full pl-10 pr-4 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-500/10 transition-all"
          />
        </div>
      </div>

      {/* Right Controls */}
      <div className="flex items-center gap-2.5 sm:gap-4">
        {/* Switch to Employee Mobile Punch Portal */}
        <Link
          to="/portal"
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-teal-50/80 hover:bg-teal-100/80 text-teal-900 border border-teal-200/80 text-xs font-bold transition-all shadow-xs"
        >
          <Smartphone className="w-3.5 h-3.5 text-teal-600" />
          <span className="hidden md:inline">Employee Mobile Punch</span>
          <span className="md:hidden">Portal</span>
        </Link>

        {/* Live Clock & Shift Status */}
        <div className="hidden xl:flex items-center gap-2 px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-slate-700 text-xs font-medium">
          <Clock className="w-3.5 h-3.5 text-teal-600 animate-pulse" />
          <span>{currentTime || 'Loading...'}</span>
          <span className="text-slate-300">|</span>
          <span className="text-[11px] font-semibold text-slate-600">General Shift</span>
        </div>

        {/* Quick Punch-In / Out Toggle */}
        <button
          onClick={() => {
            if (isClocked) {
              punchOut();
            } else {
              punchIn(true);
            }
          }}
          className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-semibold shadow-xs transition-all cursor-pointer ${
            isClocked
              ? 'bg-teal-600 hover:bg-teal-700 text-white shadow-teal-600/20'
              : 'bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300/80'
          }`}
        >
          {isClocked ? (
            <>
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Clocked In ({clockInTime || '09:14 AM'})</span>
            </>
          ) : (
            <>
              <LogOut className="w-3.5 h-3.5 rotate-180" />
              <span>Clock In</span>
            </>
          )}
        </button>

        {/* Notification Bell */}
        <button className="relative p-2 rounded-xl hover:bg-slate-100 text-slate-600 transition-colors">
          <Bell className="w-4 h-4" />
          <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-teal-500 ring-2 ring-white"></span>
        </button>

        <div className="h-6 w-px bg-slate-200 hidden sm:block"></div>

        {/* Admin Dropdown */}
        <div className="flex items-center gap-2.5 cursor-pointer hover:opacity-80 transition-opacity">
          <div className="w-8 h-8 rounded-full bg-teal-100 border border-teal-300 flex items-center justify-center text-teal-800 font-bold text-xs">
            PA
          </div>
          <div className="hidden lg:block text-left">
            <p className="text-xs font-bold text-slate-800 leading-tight">Priya Iyer</p>
            <p className="text-[10px] text-slate-400 font-medium">Head of People</p>
          </div>
          <ChevronDown className="w-3.5 h-3.5 text-slate-400 hidden lg:block" />
        </div>
      </div>
    </header>
  );
};
