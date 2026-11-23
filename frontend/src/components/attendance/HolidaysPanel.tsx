import React, { useCallback, useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Plus, Trash2, Save, CalendarHeart } from 'lucide-react';
import { API_BASE } from '../../config/api';

interface Holiday {
  id: string;
  date: string;
  name: string;
  created_by?: string | null;
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// Fixed-date national holidays. Festival dates (Diwali, Holi, Eid…) change every year, so add them yourself.
const NATIONAL = [
  { md: '01-26', name: 'Republic Day' },
  { md: '08-15', name: 'Independence Day' },
  { md: '10-02', name: 'Gandhi Jayanti' },
];

const fmt = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });

/**
 * Directors: company holiday calendar (festivals, company events) and weekly offs.
 * Holidays and weekly offs are paid days off in attendance, leave and salary calculations.
 */
export const HolidaysPanel: React.FC = () => {
  const [year, setYear] = useState(new Date().getFullYear());
  const [holidays, setHolidays] = useState<Holiday[]>([]);
  const [weeklyOff, setWeeklyOff] = useState<number[]>([0]);
  const [secondFourth, setSecondFourth] = useState(false);
  const [date, setDate] = useState('');
  const [name, setName] = useState('');
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [offMsg, setOffMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`${API_BASE}/company/holidays?year=${year}`);
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || 'Could not load holidays.');
      setHolidays(json.holidays);
      setWeeklyOff(json.weeklyOffDays);
      setSecondFourth(json.secondFourthSaturdayOff);
    } catch (e: any) {
      setMsg({ ok: false, text: e?.message || 'Could not load holidays.' });
    } finally {
      setLoading(false);
    }
  }, [year]);

  useEffect(() => {
    void load();
  }, [load]);

  const addHoliday = async (d: string, n: string): Promise<boolean> => {
    const res = await fetch(`${API_BASE}/company/holidays`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ date: d, name: n }),
    });
    const json = await res.json();
    if (!res.ok || !json.success) throw new Error(json.message || 'Could not add the holiday.');
    return true;
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    if (!date || name.trim().length < 2) {
      setMsg({ ok: false, text: 'Pick a date and enter the holiday name.' });
      return;
    }
    setBusy(true);
    try {
      await addHoliday(date, name.trim());
      setMsg({ ok: true, text: `${name.trim()} added for ${fmt(date)}.` });
      setDate('');
      setName('');
      if (date.startsWith(String(year))) await load();
      else setYear(Number(date.slice(0, 4)));
    } catch (err: any) {
      setMsg({ ok: false, text: err?.message || 'Could not add the holiday.' });
    } finally {
      setBusy(false);
    }
  };

  const addNational = async () => {
    setBusy(true);
    setMsg(null);
    let added = 0;
    for (const h of NATIONAL) {
      const d = `${year}-${h.md}`;
      if (holidays.some((x) => x.date === d)) continue;
      try {
        await addHoliday(d, h.name);
        added++;
      } catch {
        // already exists or invalid: skip
      }
    }
    setMsg({ ok: true, text: added ? `Added ${added} national holiday(s) for ${year}.` : 'National holidays are already in the list.' });
    await load();
    setBusy(false);
  };

  const remove = async (h: Holiday) => {
    if (!window.confirm(`Remove "${h.name}" on ${fmt(h.date)}? That day will become a normal working day.`)) return;
    setMsg(null);
    try {
      const res = await fetch(`${API_BASE}/company/holidays/${encodeURIComponent(h.id)}`, { method: 'DELETE' });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || 'Could not remove.');
      await load();
    } catch (e: any) {
      setMsg({ ok: false, text: e?.message || 'Could not remove.' });
    }
  };

  const saveWeeklyOff = async () => {
    setOffMsg(null);
    try {
      const res = await fetch(`${API_BASE}/company/holidays/weekly-offs`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ weeklyOffDays: weeklyOff, secondFourthSaturdayOff: secondFourth }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || 'Could not save.');
      setWeeklyOff(json.weeklyOffDays);
      setSecondFourth(json.secondFourthSaturdayOff);
      setOffMsg({ ok: true, text: 'Weekly offs saved.' });
    } catch (e: any) {
      setOffMsg({ ok: false, text: e?.message || 'Could not save.' });
    }
  };

  const toggleDay = (d: number) => setWeeklyOff((w) => (w.includes(d) ? w.filter((x) => x !== d) : [...w, d].sort()));

  const today = new Date().toLocaleDateString('en-CA');

  return (
    <div className="p-3 sm:p-5 space-y-6">
      <div>
        <h2 className="text-base font-extrabold text-slate-900">Holidays & week offs</h2>
        <p className="text-xs text-slate-500">
          Paid days off for everyone. They are never counted as absent, leave does not use them up, and anyone who works on them gets all those hours as extra.
        </p>
      </div>

      {/* Weekly offs */}
      <section className="p-3 sm:p-4 rounded-2xl border border-slate-200 bg-white space-y-3">
        <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">Weekly off days</h3>
        <div className="flex flex-wrap gap-2">
          {WEEKDAYS.map((w, i) => (
            <label
              key={w}
              className={`flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-semibold cursor-pointer ${
                weeklyOff.includes(i) ? 'border-teal-500 bg-teal-50 text-teal-800' : 'border-slate-200 text-slate-600'
              }`}
            >
              <input type="checkbox" checked={weeklyOff.includes(i)} onChange={() => toggleDay(i)} className="accent-teal-600" />
              {w}
            </label>
          ))}
        </div>
        <label className={`flex items-center gap-2 text-xs ${weeklyOff.includes(6) ? 'text-slate-400' : 'text-slate-700'}`}>
          <input
            type="checkbox"
            checked={secondFourth && !weeklyOff.includes(6)}
            disabled={weeklyOff.includes(6)}
            onChange={(e) => setSecondFourth(e.target.checked)}
            className="accent-teal-600"
          />
          2nd and 4th Saturdays are off (other Saturdays are working days)
        </label>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={saveWeeklyOff}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#0D9488] hover:bg-teal-700 text-white text-xs font-bold cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" /> Save weekly offs
          </button>
          {offMsg && <span className={`text-xs font-semibold ${offMsg.ok ? 'text-emerald-700' : 'text-rose-700'}`}>{offMsg.text}</span>}
        </div>
      </section>

      {/* Holidays */}
      <section className="p-3 sm:p-4 rounded-2xl border border-slate-200 bg-white space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">Holidays</h3>
          <div className="flex items-center gap-2">
            <div className="flex items-center rounded-xl border border-slate-200 bg-white">
              <button type="button" onClick={() => setYear((y) => y - 1)} className="p-2 text-slate-500 hover:text-slate-900 cursor-pointer" aria-label="Previous year">
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="px-2 text-xs font-bold text-slate-800">{year}</span>
              <button type="button" onClick={() => setYear((y) => y + 1)} className="p-2 text-slate-500 hover:text-slate-900 cursor-pointer" aria-label="Next year">
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
            <button
              type="button"
              onClick={addNational}
              disabled={busy}
              className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer disabled:opacity-60"
            >
              + National holidays ({year})
            </button>
          </div>
        </div>

        <form onSubmit={submit} className="flex flex-col sm:flex-row gap-2">
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="sm:w-44 px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs"
            aria-label="Holiday date"
          />
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={120}
            placeholder="Holiday name, e.g. Diwali (Lakshmi Puja)"
            className="flex-1 px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs focus:outline-none focus:ring-2 focus:ring-teal-500/20"
          />
          <button
            type="submit"
            disabled={busy}
            className="flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-[#0D9488] hover:bg-teal-700 text-white text-xs font-bold cursor-pointer disabled:opacity-60"
          >
            <Plus className="w-3.5 h-3.5" /> Add holiday
          </button>
        </form>
        {msg && <p className={`text-xs font-semibold ${msg.ok ? 'text-emerald-700' : 'text-rose-700'}`}>{msg.text}</p>}

        {loading ? (
          <p className="text-xs text-slate-400">Loading…</p>
        ) : holidays.length === 0 ? (
          <p className="p-6 text-center text-xs text-slate-400 border border-dashed border-slate-200 rounded-xl">
            No holidays added for {year} yet. Add festival and company holidays above.
          </p>
        ) : (
          <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl">
            {holidays.map((h) => (
              <div key={h.id} className={`flex items-center justify-between gap-2 px-3 py-2.5 ${h.date < today ? 'opacity-60' : ''}`}>
                <div className="flex items-center gap-3 min-w-0">
                  <CalendarHeart className="w-4 h-4 text-rose-500 shrink-0" />
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-slate-900 truncate">{h.name}</p>
                    <p className="text-[11px] text-slate-500">
                      {fmt(h.date)} {h.date.slice(0, 4)}
                      {h.created_by ? ` · added by ${h.created_by}` : ''}
                    </p>
                  </div>
                </div>
                <button type="button" onClick={() => remove(h)} className="p-2 rounded-lg text-rose-600 hover:bg-rose-50 cursor-pointer" aria-label={`Remove ${h.name}`}>
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
