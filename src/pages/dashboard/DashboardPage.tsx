import React from 'react';
import { Link } from 'react-router-dom';
import { 
  Users, 
  Clock, 
  CalendarDays, 
  ArrowUpRight, 
  UserPlus, 
  FileCheck, 
  CheckCircle, 
  XCircle,
  Briefcase,
  Smartphone
} from 'lucide-react';
import { StatCard } from '../../components/common/StatCard';
import { MOCK_LEAVES, MOCK_DEPARTMENTS } from '../../data/mockData';
import { HRMS_THEME } from '../../config/theme';
import { useAttendance } from '../../context/useAttendance';

export const DashboardPage: React.FC = () => {
  const { hrAttendanceList } = useAttendance();
  return (
    <div className="space-y-6">
      {/* Hero Banner with Official HRMS Gradient */}
      <div className="relative overflow-hidden rounded-3xl bg-gradient-to-r from-[#0D9488] via-[#0f766e] to-[#115e59] text-white p-7 shadow-xl shadow-teal-950/15">
        <div className="relative z-10 max-w-2xl">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/10 backdrop-blur-md border border-white/20 text-xs font-semibold text-teal-100 mb-3">
            <span className="w-2 h-2 rounded-full bg-teal-300 animate-ping"></span>
            {HRMS_THEME.badgeText}
          </div>
          <h2 className="text-2xl lg:text-3xl font-extrabold tracking-tight font-display">
            {HRMS_THEME.heroPitch}
          </h2>
          <p className="mt-2 text-sm text-teal-100/90 leading-relaxed font-light">
            {HRMS_THEME.heroSub}
          </p>

          <div className="mt-5 flex flex-wrap items-center gap-3">
            <Link
              to="/portal"
              className="flex items-center gap-2 px-4 py-2.5 bg-white text-teal-900 rounded-xl text-xs font-bold hover:bg-teal-50 transition-all shadow-md shadow-teal-950/20 cursor-pointer"
            >
              <Smartphone className="w-4 h-4 text-teal-700" />
              Employee Mobile Punch (No Machine)
            </Link>
            <button className="flex items-center gap-2 px-4 py-2.5 bg-teal-800/60 hover:bg-teal-800 border border-teal-400/30 text-white rounded-xl text-xs font-semibold transition-all cursor-pointer">
              <UserPlus className="w-4 h-4 text-teal-300" />
              Onboard Employee
            </button>
            <button className="flex items-center gap-2 px-4 py-2.5 bg-teal-800/60 hover:bg-teal-800 border border-teal-400/30 text-white rounded-xl text-xs font-semibold transition-all cursor-pointer">
              <FileCheck className="w-4 h-4 text-teal-300" />
              Approve Leaves (2)
            </button>
          </div>
        </div>

        {/* Decorative background glow */}
        <div className="absolute right-0 bottom-0 translate-x-12 translate-y-12 w-80 h-80 rounded-full bg-teal-400/20 blur-3xl pointer-events-none"></div>
        <div className="absolute top-0 right-1/4 -translate-y-8 w-48 h-48 rounded-full bg-emerald-400/20 blur-2xl pointer-events-none"></div>
      </div>

      {/* KPI Stats Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
        <StatCard
          title="Total Workforce"
          value={84}
          change="+4 this mo"
          isPositive={true}
          icon={Users}
          subtext="Active full-time & contractors"
        />
        <StatCard
          title="Today's Attendance"
          value="94.2%"
          change="+1.5%"
          isPositive={true}
          icon={Clock}
          subtext="79 Present • 2 Late • 3 On Leave"
        />
        <StatCard
          title="Pending Leaves"
          value={2}
          change="Action required"
          isPositive={false}
          icon={CalendarDays}
          subtext="Awaiting manager approval"
        />
        <StatCard
          title="Departments"
          value={MOCK_DEPARTMENTS.length}
          change="5 Teams"
          isPositive={true}
          icon={Briefcase}
          subtext="Headcount & unit structure"
        />
      </div>

      {/* Main Grid: Live Attendance & Leave Approvals */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Real-Time Attendance Feed (2 cols) */}
        <div className="lg:col-span-2 bg-white rounded-2xl border border-slate-200/80 p-5 shadow-xs">
          <div className="flex items-center justify-between pb-4 border-b border-slate-100">
            <div>
              <h3 className="text-base font-bold text-slate-800">Today's Attendance Overview</h3>
              <p className="text-xs text-slate-500">Live check-in stream for all shifts</p>
            </div>
            <span className="px-2.5 py-1 text-xs font-semibold rounded-lg bg-teal-50 text-teal-700 border border-teal-200">
              Shift: General (09:00 - 18:00)
            </span>
          </div>

          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="text-slate-400 font-semibold border-b border-slate-100 pb-2">
                  <th className="pb-3 font-semibold">Employee</th>
                  <th className="pb-3 font-semibold">Check-In</th>
                  <th className="pb-3 font-semibold">Working Hours</th>
                  <th className="pb-3 font-semibold">Status</th>
                  <th className="pb-3 font-semibold text-right">Shift</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {hrAttendanceList.map((record) => (
                  <tr key={record.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-3 font-medium text-slate-800 flex items-center gap-2.5">
                      <div className="w-7 h-7 rounded-lg bg-teal-100 text-teal-800 flex items-center justify-center font-bold text-[11px]">
                        {record.employeeName.charAt(0)}
                      </div>
                      <span>{record.employeeName}</span>
                    </td>
                    <td className="py-3 text-slate-600">{record.checkIn}</td>
                    <td className="py-3 text-slate-600">{record.workingHours}</td>
                    <td className="py-3">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                          record.status === 'Present'
                            ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                            : record.status === 'Late'
                            ? 'bg-amber-50 text-amber-700 border border-amber-200'
                            : 'bg-purple-50 text-purple-700 border border-purple-200'
                        }`}
                      >
                        {record.status}
                      </span>
                    </td>
                    <td className="py-3 text-right text-slate-500">{record.shift.split(' ')[0]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Leave Requests & Actions (1 col) */}
        <div className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-xs flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <h3 className="text-base font-bold text-slate-800">Pending Leave Approvals</h3>
              <span className="w-6 h-6 rounded-full bg-teal-500 text-white text-[11px] font-bold flex items-center justify-center">
                {MOCK_LEAVES.filter((l) => l.status === 'Pending').length}
              </span>
            </div>

            <div className="mt-4 space-y-3.5">
              {MOCK_LEAVES.map((leave) => (
                <div
                  key={leave.id}
                  className="p-3.5 rounded-xl border border-slate-100 bg-slate-50/60 hover:border-teal-200 transition-all"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-800">{leave.employeeName}</span>
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-teal-100/70 text-teal-800 border border-teal-200">
                      {leave.leaveType}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1 line-clamp-1">"{leave.reason}"</p>
                  <div className="mt-2 text-[10px] text-slate-400 flex items-center justify-between">
                    <span>{leave.startDate} to {leave.endDate} ({leave.totalDays}d)</span>
                    <span className="font-semibold text-teal-700">{leave.status}</span>
                  </div>

                  {leave.status === 'Pending' && (
                    <div className="mt-3 flex items-center gap-2 pt-2 border-t border-slate-200/60">
                      <button className="flex-1 py-1 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-[11px] font-semibold flex items-center justify-center gap-1 transition-all cursor-pointer">
                        <CheckCircle className="w-3 h-3" /> Approve
                      </button>
                      <button className="flex-1 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[11px] font-semibold flex items-center justify-center gap-1 transition-all cursor-pointer">
                        <XCircle className="w-3 h-3" /> Reject
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>

          <div className="mt-4 pt-3 border-t border-slate-100 text-center">
            <a href="/leaves" className="text-xs font-bold text-teal-600 hover:text-teal-700 inline-flex items-center gap-1">
              View all requests & records <ArrowUpRight className="w-3.5 h-3.5" />
            </a>
          </div>
        </div>
      </div>

      {/* Department Breakdown Section */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-xs">
        <h3 className="text-base font-bold text-slate-800 mb-1">Department Workforce & Structure</h3>
        <p className="text-xs text-slate-500 mb-4">Live headcount distribution across THRM enterprise units</p>
        
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
          {MOCK_DEPARTMENTS.map((dept) => (
            <div key={dept.id} className="p-4 rounded-xl border border-slate-100 bg-slate-50/50 hover:bg-teal-50/30 hover:border-teal-200 transition-all">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-700">{dept.name}</span>
                <Briefcase className="w-3.5 h-3.5 text-teal-600" />
              </div>
              <p className="text-xl font-bold text-slate-900 mt-2">{dept.employeeCount} <span className="text-xs font-normal text-slate-400">members</span></p>
              <div className="mt-2 text-[10px] text-slate-500 flex items-center justify-between">
                <span>Lead: {dept.headName.split(' ')[0]}</span>
                <span className="text-teal-700 font-semibold">{dept.openPositions} open</span>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
