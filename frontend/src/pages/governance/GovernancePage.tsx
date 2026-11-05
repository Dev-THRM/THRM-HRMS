import React from 'react';
import { ShieldCheck, FileText, CheckCircle2, DownloadCloud, Network } from 'lucide-react';
import { PageHeader } from '../../components/common/PageHeader';
import { MOCK_DEPARTMENTS } from '../../data/mockData';

export const GovernancePage: React.FC = () => {
  const policies = [
    { title: 'THRM Code of Professional Ethics', version: 'v3.2', updated: 'Oct 2026', size: '1.2 MB' },
    { title: 'Anti-Harassment & POSH Compliance Policy', version: 'v2.0', updated: 'Aug 2026', size: '890 KB' },
    { title: 'Remote & Hybrid Work Protocol', version: 'v4.1', updated: 'Sep 2026', size: '1.4 MB' },
    { title: 'Intellectual Property & Non-Disclosure Agreement', version: 'v1.5', updated: 'Jan 2026', size: '2.1 MB' },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Workforce Governance & Org Tree"
        description="Hierarchy structures, reporting lines, compliance audit trails, and policy documentation."
        badge="Enterprise Standard"
      />

      {/* Grid: Org Chart structure & Policy vault */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Org Department Tree (2 cols) */}
        <div className="lg:col-span-2 bg-white rounded-2xl border border-slate-200/80 p-5 shadow-xs">
          <div className="flex items-center justify-between pb-4 border-b border-slate-100">
            <div>
              <h3 className="text-base font-bold text-slate-800">Organizational Department Hierarchy</h3>
              <p className="text-xs text-slate-500">Squad leads and executive reporting structure</p>
            </div>
            <span className="p-2 bg-teal-50 text-teal-700 rounded-xl">
              <Network className="w-4 h-4" />
            </span>
          </div>

          <div className="mt-5 space-y-3">
            {MOCK_DEPARTMENTS.map((dept, idx) => (
              <div
                key={dept.id}
                className="p-4 rounded-xl border border-slate-100 bg-slate-50/60 hover:border-teal-200 hover:bg-teal-50/20 transition-all flex items-center justify-between"
              >
                <div className="flex items-center gap-3">
                  <div className="w-8 h-8 rounded-lg bg-teal-600 text-white font-bold text-xs flex items-center justify-center">
                    0{idx + 1}
                  </div>
                  <div>
                    <h4 className="text-xs font-bold text-slate-800">{dept.name}</h4>
                    <p className="text-[11px] text-slate-500">Designated Lead: <span className="font-semibold text-teal-800">{dept.headName}</span></p>
                  </div>
                </div>

                <div className="flex items-center gap-4 text-xs">
                  <div className="text-right">
                    <p className="font-bold text-slate-800">{dept.employeeCount} Members</p>
                    <p className="text-[10px] text-teal-600">{dept.openPositions} Active Openings</p>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Corporate Policies & Compliance (1 col) */}
        <div className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-xs flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <h3 className="text-base font-bold text-slate-800">Policy Vault</h3>
              <ShieldCheck className="w-4 h-4 text-teal-600" />
            </div>

            <div className="mt-4 space-y-3">
              {policies.map((p, i) => (
                <div key={i} className="p-3 rounded-xl border border-slate-100 bg-slate-50/50 hover:border-teal-200 transition-all">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2">
                      <FileText className="w-4 h-4 text-teal-600 shrink-0 mt-0.5" />
                      <div>
                        <h5 className="text-xs font-bold text-slate-800 leading-tight">{p.title}</h5>
                        <p className="text-[10px] text-slate-400 mt-0.5">{p.version} • Updated {p.updated}</p>
                      </div>
                    </div>
                    <button className="text-slate-400 hover:text-teal-600 p-1">
                      <DownloadCloud className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="mt-5 p-3 rounded-xl bg-teal-50 border border-teal-200 text-teal-900 text-xs flex items-center gap-2.5">
            <CheckCircle2 className="w-4 h-4 text-teal-700 shrink-0" />
            <span>Statutory workforce compliance score: <strong className="font-bold">100%</strong></span>
          </div>
        </div>
      </div>
    </div>
  );
};
