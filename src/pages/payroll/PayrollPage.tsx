import React, { useState } from 'react';
import { CreditCard, Download, CheckCircle, FileText, DollarSign, ArrowUpRight } from 'lucide-react';
import { PageHeader } from '../../components/common/PageHeader';
import { StatCard } from '../../components/common/StatCard';
import { MOCK_PAYROLL } from '../../data/mockData';

export const PayrollPage: React.FC = () => {
  const [payrollList] = useState(MOCK_PAYROLL);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Payroll & Compliance Operations"
        description="Salary disbursements, tax withholdings, PF/ESI compliance, and digital payslips."
        badge="Cycle: Oct 2026"
      >
        <button className="flex items-center gap-2 px-4 py-2.5 bg-teal-600 hover:bg-teal-700 text-white rounded-xl text-xs font-bold transition-all shadow-md shadow-teal-700/20 cursor-pointer">
          <CreditCard className="w-4 h-4" />
          Run Payroll Batch
        </button>
      </PageHeader>

      {/* Payroll Stats */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
        <StatCard
          title="Total Net Payroll"
          value="₹4,31,500"
          change="3 Employees (Sample)"
          isPositive={true}
          icon={CreditCard}
          subtext="Net disbursed to bank accounts"
        />
        <StatCard
          title="Tax & PF Withheld"
          value="₹44,500"
          change="100% compliant"
          isPositive={true}
          icon={DollarSign}
          subtext="TDS, PF & ESI contributions"
        />
        <StatCard
          title="Payroll Status"
          value="Processing"
          change="Due 1st Nov"
          isPositive={true}
          icon={CheckCircle}
          subtext="Pending bank NEFT file upload"
        />
        <StatCard
          title="Average CTC"
          value="₹14.8 LPA"
          change="+8% YoY"
          isPositive={true}
          icon={ArrowUpRight}
          subtext="Across cross-functional squads"
        />
      </div>

      {/* Salary Breakdown Table */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-xs">
        <div className="flex items-center justify-between pb-4 border-b border-slate-100">
          <div>
            <h3 className="text-base font-bold text-slate-800">October 2026 Disbursement Registry</h3>
            <p className="text-xs text-slate-500">Itemized basic salary, allowances, and statutory deductions</p>
          </div>
          <button className="flex items-center gap-2 text-xs font-bold text-teal-600 hover:text-teal-800">
            <Download className="w-3.5 h-3.5" /> Export Bank CSV
          </button>
        </div>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="text-slate-400 font-semibold border-b border-slate-100 pb-2">
                <th className="pb-3 font-semibold">Employee</th>
                <th className="pb-3 font-semibold">Designation</th>
                <th className="pb-3 font-semibold">Basic Salary</th>
                <th className="pb-3 font-semibold">HRA</th>
                <th className="pb-3 font-semibold">Allowances</th>
                <th className="pb-3 font-semibold">Deductions (TDS/PF)</th>
                <th className="pb-3 font-semibold">Net Payout</th>
                <th className="pb-3 font-semibold">Status</th>
                <th className="pb-3 font-semibold text-right">Payslip</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {payrollList.map((item) => (
                <tr key={item.id} className="hover:bg-slate-50/70 transition-colors">
                  <td className="py-3.5 font-bold text-slate-800">{item.employeeName}</td>
                  <td className="py-3.5 text-slate-600">{item.designation}</td>
                  <td className="py-3.5 text-slate-700">₹{item.basicSalary.toLocaleString()}</td>
                  <td className="py-3.5 text-slate-700">₹{item.hra.toLocaleString()}</td>
                  <td className="py-3.5 text-slate-700">₹{item.allowances.toLocaleString()}</td>
                  <td className="py-3.5 text-rose-600 font-medium">-₹{item.deductions.toLocaleString()}</td>
                  <td className="py-3.5 font-extrabold text-teal-700 text-sm">
                    ₹{item.netSalary.toLocaleString()}
                  </td>
                  <td className="py-3.5">
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-[10px] font-semibold ${
                        item.paymentStatus === 'Paid'
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          : 'bg-amber-50 text-amber-700 border border-amber-200'
                      }`}
                    >
                      {item.paymentStatus}
                    </span>
                  </td>
                  <td className="py-3.5 text-right">
                    <button className="inline-flex items-center gap-1.5 px-3 py-1 bg-slate-50 hover:bg-teal-50 text-slate-700 hover:text-teal-700 border border-slate-200 hover:border-teal-200 rounded-lg text-[11px] font-semibold transition-all cursor-pointer">
                      <FileText className="w-3.5 h-3.5 text-teal-600" />
                      PDF
                    </button>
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
