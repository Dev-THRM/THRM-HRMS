import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { Clock, Calendar, AlertCircle, UserCheck, DownloadCloud, Smartphone, MapPin } from 'lucide-react';
import { PageHeader } from '../../components/common/PageHeader';
import { StatCard } from '../../components/common/StatCard';
import { useAttendance } from '../../context/useAttendance';

export const AttendancePage: React.FC = () => {
  const { hrAttendanceList } = useAttendance();
  const [selectedFilter, setSelectedFilter] = useState('All');

  const filtered = hrAttendanceList.filter((item) => {
    if (selectedFilter === 'All') return true;
    return item.status === selectedFilter;
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Attendance & Shift Roster"
        description="Smart mobile punch-in logs, geofence verification, and biometric-free attendance."
        badge="Biometric-Free HRMS"
      >
        <Link
          to="/portal"
          className="flex items-center gap-2 px-4 py-2.5 bg-teal-600 hover:bg-teal-700 text-white rounded-xl text-xs font-bold transition-all shadow-md shadow-teal-700/20 cursor-pointer"
        >
          <Smartphone className="w-4 h-4" />
          Employee Mobile Punch View
        </Link>
        <button className="flex items-center gap-2 px-4 py-2.5 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-xl text-xs font-bold transition-all shadow-xs cursor-pointer">
          <DownloadCloud className="w-4 h-4 text-teal-600" />
          Export Timesheet
        </button>
      </PageHeader>

      {/* KPI Stats */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
        <StatCard
          title="Present Today"
          value="79 / 84"
          change="94%"
          isPositive={true}
          icon={UserCheck}
          subtext="On-time punches"
        />
        <StatCard
          title="Late Arrivals"
          value="2"
          change="Grace period"
          isPositive={false}
          icon={AlertCircle}
          subtext=">15 mins post 09:00 AM"
        />
        <StatCard
          title="On Approved Leave"
          value="3"
          change="Planned"
          isPositive={true}
          icon={Calendar}
          subtext="Casual & Sick leaves"
        />
        <StatCard
          title="Avg Work Hours"
          value="8h 42m"
          change="Optimal"
          isPositive={true}
          icon={Clock}
          subtext="Across all engineering & ops"
        />
      </div>

      {/* Attendance Table */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-4 border-b border-slate-100 gap-4">
          <div className="flex items-center gap-2">
            {['All', 'Present', 'Late', 'On Leave'].map((tab) => (
              <button
                key={tab}
                onClick={() => setSelectedFilter(tab)}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
                  selectedFilter === tab
                    ? 'bg-teal-600 text-white shadow-xs'
                    : 'bg-slate-50 hover:bg-slate-100 text-slate-600 border border-slate-200'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>

          <div className="text-xs text-slate-500 font-medium">
            Showing records for: <span className="font-bold text-slate-700">29 October 2026</span>
          </div>
        </div>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="text-slate-400 font-semibold border-b border-slate-100 pb-2">
                <th className="pb-3 font-semibold">Employee</th>
                <th className="pb-3 font-semibold">Date</th>
                <th className="pb-3 font-semibold">Check-In</th>
                <th className="pb-3 font-semibold">Check-Out</th>
                <th className="pb-3 font-semibold">Gross Hours</th>
                <th className="pb-3 font-semibold">Shift Type</th>
                <th className="pb-3 font-semibold text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.map((item) => (
                <tr key={item.id} className="hover:bg-slate-50/70 transition-colors">
                  <td className="py-3.5 font-bold text-slate-800 flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-xl bg-teal-100 text-teal-800 flex items-center justify-center font-bold text-xs">
                      {item.employeeName.charAt(0)}
                    </div>
                    <div>
                      <p className="leading-tight">{item.employeeName}</p>
                      <div className="flex items-center gap-1.5 mt-0.5">
                        <span className="text-[10px] text-slate-400 font-mono font-normal">ID: {item.employeeId}</span>
                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded text-[9px] bg-teal-50 text-teal-700 font-medium border border-teal-200">
                          <MapPin className="w-2.5 h-2.5" /> Mobile Geo
                        </span>
                      </div>
                    </div>
                  </td>
                  <td className="py-3.5 text-slate-600">{item.date}</td>
                  <td className="py-3.5 font-semibold text-slate-700">{item.checkIn}</td>
                  <td className="py-3.5 text-slate-600">{item.checkOut || 'Active Now'}</td>
                  <td className="py-3.5 text-slate-600">{item.workingHours}</td>
                  <td className="py-3.5 text-slate-500">{item.shift}</td>
                  <td className="py-3.5 text-right">
                    <span
                      className={`px-2.5 py-1 rounded-full text-[10px] font-semibold ${
                        item.status === 'Present'
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          : item.status === 'Late'
                          ? 'bg-amber-50 text-amber-700 border border-amber-200'
                          : 'bg-purple-50 text-purple-700 border border-purple-200'
                      }`}
                    >
                      {item.status}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
