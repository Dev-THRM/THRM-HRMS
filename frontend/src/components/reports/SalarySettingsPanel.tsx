import React, { useEffect, useMemo, useState } from 'react';
import { X, Save, Search, Check } from 'lucide-react';
import { API_BASE } from '../../config/api';

interface PayrollSettings {
  dayBasis: 'CALENDAR' | '26' | '30';
  overtimeEnabled: boolean;
  overtimeMultiplier: number;
  lateMarksPerHalfDay: number;
}

interface SalaryRow {
  id: string;
  code: string;
  name: string;
  department: string;
  designation: string;
  tier: string;
  monthlyGross: number;
  fixedAllowance: number;
  fixedDeduction: number;
  notes: string;
  joiningDate: string;
  updatedBy: string | null;
  updatedOn: string | null;
}

type Draft = { monthlyGross: string; fixedAllowance: string; fixedDeduction: string; notes: string; joiningDate: string };

const toDraft = (r: SalaryRow): Draft => ({
  monthlyGross: r.monthlyGross ? String(r.monthlyGross) : '',
  fixedAllowance: r.fixedAllowance ? String(r.fixedAllowance) : '',
  fixedDeduction: r.fixedDeduction ? String(r.fixedDeduction) : '',
  notes: r.notes || '',
  joiningDate: r.joiningDate || '',
});

const inr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;

/**
 * Directors-only salary setup: company pay rules + monthly salary per employee.
 * Saved values feed the pay columns of the Salary Audit report.
 */
export const SalarySettingsPanel: React.FC<{ onClose: () => void; onSaved: () => void }> = ({ onClose, onSaved }) => {
  const [settings, setSettings] = useState<PayrollSettings | null>(null);
  const [rows, setRows] = useState<SalaryRow[]>([]);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [rulesMsg, setRulesMsg] = useState<string | null>(null);
  const [savingRules, setSavingRules] = useState(false);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [rowMsg, setRowMsg] = useState<Record<string, { ok: boolean; text: string }>>({});
  const [query, setQuery] = useState('');
  const [changed, setChanged] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch(`${API_BASE}/company/reports/salary-config`);
        const json = await res.json();
        if (!res.ok || !json.success) throw new Error(json.message || 'Could not load salary setup.');
        setSettings(json.settings);
        setRows(json.employees);
        setDrafts(Object.fromEntries(json.employees.map((r: SalaryRow) => [r.id, toDraft(r)])));
      } catch (e: any) {
        setError(e?.message || 'Could not load salary setup.');
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const close = () => {
    if (changed) onSaved();
    onClose();
  };

  const saveRules = async () => {
    if (!settings) return;
    setSavingRules(true);
    setRulesMsg(null);
    try {
      const res = await fetch(`${API_BASE}/company/reports/salary-config/settings`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(settings),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || 'Could not save pay rules.');
      setSettings(json.settings);
      setRulesMsg('Pay rules saved.');
      setChanged(true);
    } catch (e: any) {
      setRulesMsg(e?.message || 'Could not save pay rules.');
    } finally {
      setSavingRules(false);
    }
  };

  const saveRow = async (row: SalaryRow) => {
    const d = drafts[row.id];
    setSavingId(row.id);
    setRowMsg((m) => ({ ...m, [row.id]: { ok: true, text: '' } }));
    try {
      const res = await fetch(`${API_BASE}/company/reports/salary-config/employee/${encodeURIComponent(row.id)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          monthlyGross: d.monthlyGross === '' ? 0 : Number(d.monthlyGross),
          fixedAllowance: d.fixedAllowance === '' ? 0 : Number(d.fixedAllowance),
          fixedDeduction: d.fixedDeduction === '' ? 0 : Number(d.fixedDeduction),
          notes: d.notes,
          joiningDate: d.joiningDate || null,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || 'Could not save.');
      setRows((rs) => rs.map((r) => (r.id === row.id ? { ...r, ...json.salary } : r)));
      setRowMsg((m) => ({ ...m, [row.id]: { ok: true, text: 'Saved' } }));
      setChanged(true);
    } catch (e: any) {
      setRowMsg((m) => ({ ...m, [row.id]: { ok: false, text: e?.message || 'Could not save.' } }));
    } finally {
      setSavingId(null);
    }
  };

  const isDirty = (r: SalaryRow) => {
    const d = drafts[r.id];
    if (!d) return false;
    const o = toDraft(r);
    return (
      d.monthlyGross !== o.monthlyGross ||
      d.fixedAllowance !== o.fixedAllowance ||
      d.fixedDeduction !== o.fixedDeduction ||
      d.notes !== o.notes ||
      d.joiningDate !== o.joiningDate
    );
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? rows.filter((r) => [r.name, r.code, r.department, r.designation].some((v) => String(v || '').toLowerCase().includes(q))) : rows;
  }, [rows, query]);

  const totalGross = rows.reduce((sum, r) => sum + (Number(r.monthlyGross) || 0), 0);
  const configured = rows.filter((r) => Number(r.monthlyGross) > 0).length;

  const setDraft = (id: string, key: keyof Draft, value: string) => {
    setDrafts((ds) => ({ ...ds, [id]: { ...ds[id], [key]: value } }));
    setRowMsg((m) => ({ ...m, [id]: { ok: true, text: '' } }));
  };

  const inputCls =
    'w-full px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-xs tabular-nums text-right focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500';

  return (
    <div className="fixed inset-0 z-50 flex items-start sm:items-center justify-center p-2 sm:p-4 bg-slate-900/60 backdrop-blur-xs" role="dialog" aria-modal="true">
      <div className="bg-white rounded-2xl w-full max-w-5xl max-h-[94vh] flex flex-col shadow-2xl border border-slate-200">
        <div className="flex items-start justify-between gap-3 px-4 sm:px-5 py-3 border-b border-slate-100">
          <div>
            <h3 className="text-base font-extrabold text-slate-900">Salary setup</h3>
            <p className="text-xs text-slate-500">
              Visible to directors only. {configured}/{rows.length} employees configured · monthly gross total {inr(totalGross)}
            </p>
          </div>
          <button type="button" onClick={close} className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 flex items-center justify-center cursor-pointer" aria-label="Close">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="overflow-y-auto px-4 sm:px-5 py-4 space-y-5">
          {loading && <p className="text-xs text-slate-400">Loading…</p>}
          {error && <p className="text-xs font-semibold text-rose-700">{error}</p>}

          {settings && (
            <section className="space-y-3">
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">Pay rules</h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <label className="block">
                  <span className="text-[11px] font-semibold text-slate-700">Daily rate based on</span>
                  <select
                    value={settings.dayBasis}
                    onChange={(e) => setSettings({ ...settings, dayBasis: e.target.value as PayrollSettings['dayBasis'] })}
                    className="mt-1 w-full px-2 py-2 rounded-lg border border-slate-200 bg-white text-xs"
                  >
                    <option value="CALENDAR">Days in the month (28–31)</option>
                    <option value="30">Fixed 30 days</option>
                    <option value="26">Fixed 26 days (excl. Sundays)</option>
                  </select>
                  <span className="text-[10px] text-slate-400">Daily rate = monthly gross ÷ this</span>
                </label>
                <label className="block">
                  <span className="text-[11px] font-semibold text-slate-700">Pay overtime</span>
                  <select
                    value={settings.overtimeEnabled ? 'yes' : 'no'}
                    onChange={(e) => setSettings({ ...settings, overtimeEnabled: e.target.value === 'yes' })}
                    className="mt-1 w-full px-2 py-2 rounded-lg border border-slate-200 bg-white text-xs"
                  >
                    <option value="no">No</option>
                    <option value="yes">Yes — for extra hours</option>
                  </select>
                  <span className="text-[10px] text-slate-400">Directors never get overtime</span>
                </label>
                <label className="block">
                  <span className="text-[11px] font-semibold text-slate-700">Overtime rate (× hourly)</span>
                  <input
                    type="number"
                    min={0.1}
                    max={5}
                    step={0.25}
                    disabled={!settings.overtimeEnabled}
                    value={settings.overtimeMultiplier}
                    onChange={(e) => setSettings({ ...settings, overtimeMultiplier: Number(e.target.value) })}
                    className="mt-1 w-full px-2 py-2 rounded-lg border border-slate-200 bg-white text-xs disabled:bg-slate-50 disabled:text-slate-400"
                  />
                  <span className="text-[10px] text-slate-400">Hourly = daily rate ÷ full-day hours</span>
                </label>
                <label className="block">
                  <span className="text-[11px] font-semibold text-slate-700">Late arrivals per half-day cut</span>
                  <input
                    type="number"
                    min={0}
                    max={31}
                    step={1}
                    value={settings.lateMarksPerHalfDay}
                    onChange={(e) => setSettings({ ...settings, lateMarksPerHalfDay: Math.max(0, Math.floor(Number(e.target.value) || 0)) })}
                    className="mt-1 w-full px-2 py-2 rounded-lg border border-slate-200 bg-white text-xs"
                  />
                  <span className="text-[10px] text-slate-400">0 = no penalty · e.g. 3 = every 3 lates cut half a day</span>
                </label>
              </div>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={saveRules}
                  disabled={savingRules}
                  className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#0D9488] hover:bg-teal-700 text-white text-xs font-bold cursor-pointer disabled:opacity-60"
                >
                  <Save className="w-3.5 h-3.5" />
                  {savingRules ? 'Saving…' : 'Save pay rules'}
                </button>
                {rulesMsg && <span className="text-xs font-semibold text-slate-600">{rulesMsg}</span>}
              </div>
            </section>
          )}

          {rows.length > 0 && (
            <section className="space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">Monthly salary per employee (₹)</h4>
                <div className="relative w-full sm:w-64">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search employee"
                    className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 bg-white text-xs focus:outline-none focus:ring-2 focus:ring-teal-500/20"
                  />
                </div>
              </div>
              <p className="text-[11px] text-slate-500">
                Set <strong>Joined on</strong> only for someone who joined during a month: days before it are not paid. Leave it empty for existing staff.
              </p>
              <div className="overflow-x-auto border border-slate-200 rounded-xl">
                <table className="min-w-[1000px] w-full text-xs">
                  <thead className="bg-slate-50 text-[10px] uppercase tracking-wider text-slate-500">
                    <tr>
                      <th className="text-left px-3 py-2 font-bold">Employee</th>
                      <th className="text-right px-2 py-2 font-bold w-32">Monthly gross</th>
                      <th className="text-right px-2 py-2 font-bold w-28">Fixed allowance</th>
                      <th className="text-right px-2 py-2 font-bold w-28" title="PF, professional tax, advance recovery, etc.">Fixed deduction</th>
                      <th className="text-left px-2 py-2 font-bold w-36" title="Only set for employees who joined during a month — days before it are not paid">Joined on</th>
                      <th className="text-left px-2 py-2 font-bold">Note</th>
                      <th className="px-3 py-2 w-28"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filtered.map((r) => {
                      const d = drafts[r.id] || toDraft(r);
                      const dirty = isDirty(r);
                      const msg = rowMsg[r.id];
                      return (
                        <tr key={r.id}>
                          <td className="px-3 py-2">
                            <p className="font-bold text-slate-900">{r.name}</p>
                            <p className="text-[10px] text-slate-500">
                              {r.code} · {r.designation}
                              {r.updatedOn ? ` · updated ${r.updatedOn}` : ''}
                            </p>
                          </td>
                          <td className="px-2 py-2">
                            <input type="number" min={0} step={100} inputMode="decimal" placeholder="0" value={d.monthlyGross} onChange={(e) => setDraft(r.id, 'monthlyGross', e.target.value)} className={inputCls} aria-label={`Monthly gross for ${r.name}`} />
                          </td>
                          <td className="px-2 py-2">
                            <input type="number" min={0} step={100} inputMode="decimal" placeholder="0" value={d.fixedAllowance} onChange={(e) => setDraft(r.id, 'fixedAllowance', e.target.value)} className={inputCls} aria-label={`Fixed allowance for ${r.name}`} />
                          </td>
                          <td className="px-2 py-2">
                            <input type="number" min={0} step={100} inputMode="decimal" placeholder="0" value={d.fixedDeduction} onChange={(e) => setDraft(r.id, 'fixedDeduction', e.target.value)} className={inputCls} aria-label={`Fixed deduction for ${r.name}`} />
                          </td>
                          <td className="px-2 py-2">
                            <input
                              type="date"
                              value={d.joiningDate}
                              onChange={(e) => setDraft(r.id, 'joiningDate', e.target.value)}
                              className="w-full px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-xs focus:outline-none focus:ring-2 focus:ring-teal-500/20"
                              aria-label={`Joining date for ${r.name}`}
                            />
                          </td>
                          <td className="px-2 py-2">
                            <input value={d.notes} maxLength={255} onChange={(e) => setDraft(r.id, 'notes', e.target.value)} placeholder="e.g. PF ₹1,800" className="w-full px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-xs focus:outline-none focus:ring-2 focus:ring-teal-500/20" />
                          </td>
                          <td className="px-3 py-2 text-right whitespace-nowrap">
                            {dirty ? (
                              <button
                                type="button"
                                onClick={() => saveRow(r)}
                                disabled={savingId === r.id}
                                className="px-3 py-1.5 rounded-lg bg-[#0D9488] hover:bg-teal-700 text-white text-[11px] font-bold cursor-pointer disabled:opacity-60"
                              >
                                {savingId === r.id ? 'Saving…' : 'Save'}
                              </button>
                            ) : msg?.text === 'Saved' ? (
                              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
                                <Check className="w-3.5 h-3.5" /> Saved
                              </span>
                            ) : null}
                            {msg && !msg.ok && <p className="text-[10px] text-rose-700 mt-1 whitespace-normal">{msg.text}</p>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </div>

        <div className="px-4 sm:px-5 py-3 border-t border-slate-100 flex justify-end">
          <button type="button" onClick={close} className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer">
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
