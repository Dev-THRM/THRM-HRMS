import React, { useCallback, useEffect, useState } from 'react';
import { X, Plus, Trash2, Send } from 'lucide-react';
import { API_BASE } from '../../config/api';
import { getTodayISTString } from '../../utils/timeUtils';
import { PUNCH_TYPE_OPTIONS } from './TimelineEditorModal';

type PunchType = 'IN' | 'OUT' | 'BREAK_START' | 'BREAK_END' | 'SHOOT_START' | 'SHOOT_END';

interface Row {
  key: string;
  type: PunchType;
  time: string;
  workMode: 'OFFICE' | 'WFH' | 'SHOOT';
}

const PRESETS: { type: PunchType; label: string }[] = [
  { type: 'IN', label: 'Forgot to punch in' },
  { type: 'OUT', label: 'Forgot to punch out' },
  { type: 'BREAK_END', label: 'Forgot to resume after break' },
  { type: 'SHOOT_START', label: 'Forgot to mark “Out to shoot / field”' },
  { type: 'SHOOT_END', label: 'Forgot to mark “Back to office”' },
];

const STATUS_STYLE: Record<string, string> = {
  PENDING: 'bg-amber-50 text-amber-800 border-amber-200',
  APPROVED: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  REJECTED: 'bg-rose-50 text-rose-800 border-rose-200',
  CANCELLED: 'bg-slate-50 text-slate-500 border-slate-200',
};

const isShootType = (type?: string) => type === 'SHOOT_START' || type === 'SHOOT_END';

let seq = 0;
const key = () => `c-${++seq}`;

function daysAgo(n: number): string {
  const today = getTodayISTString();
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
}

/**
 * Employee: ask the directors to correct a day — e.g. a missed punch-out or a forgotten "resume after break".
 */
export const CorrectionRequestModal: React.FC<{
  employeeId: string;
  initialDate?: string;
  /** Company setting: when off, Shoot / Field is only offered for days that already have a shoot recorded */
  shootAllowed?: boolean;
  onClose: () => void;
}> = ({
  employeeId,
  initialDate,
  shootAllowed = true,
  onClose,
}) => {
  const today = getTodayISTString();
  const [date, setDate] = useState(initialDate || today);
  const [current, setCurrent] = useState<{ type?: string; workMode?: string; label: string; time12: string }[]>([]);
  const [rows, setRows] = useState<Row[]>([]);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [mine, setMine] = useState<any[]>([]);
  const [preview, setPreview] = useState<{ error: string | null; changes: string[] } | null>(null);

  // A day with a shoot on record can still be corrected (e.g. a forgotten "Back to office")
  const offerShoot = shootAllowed || current.some((p) => isShootType(p.type) || p.workMode === 'SHOOT');

  const loadDay = useCallback(async () => {
    try {
      const res = await fetch(`${API_BASE}/attendance/day/${encodeURIComponent(employeeId)}/${date}`);
      const json = await res.json();
      setCurrent(json.success ? json.punches : []);
    } catch {
      setCurrent([]);
    }
  }, [employeeId, date]);

  const loadMine = useCallback(async () => {
    try {
      const res = await fetch(`${API_BASE}/attendance/corrections?status=ALL`);
      const json = await res.json();
      if (json.success) setMine(json.corrections.slice(0, 10));
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void loadDay();
  }, [loadDay]);
  useEffect(() => {
    void loadMine();
  }, [loadMine]);

  // Live preview of what the request will do to the recorded day
  useEffect(() => {
    setPreview(null);
    if (rows.length === 0 || rows.some((r) => !r.time)) return;
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`${API_BASE}/attendance/corrections/preview`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            date,
            punches: rows.map((r) => ({ type: r.type, time: r.time, workMode: r.type === 'IN' ? r.workMode : undefined })),
          }),
        });
        const json = await res.json();
        if (json.success) setPreview({ error: json.error, changes: json.changes || [] });
        else setPreview({ error: json.message || null, changes: [] });
      } catch {
        // ignore — the server validates again on submit
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [rows, date]);

  const addRow = (type: PunchType) => {
    setRows((rs) => [...rs, { key: key(), type, time: '', workMode: 'OFFICE' }]);
    setError(null);
    setDone(null);
  };

  const submit = async () => {
    setError(null);
    setDone(null);
    if (rows.length === 0) {
      setError('Choose what you forgot (e.g. “Forgot to punch out”) and enter the time.');
      return;
    }
    if (rows.some((r) => !r.time)) {
      setError('Enter the time for every item.');
      return;
    }
    if (reason.trim().length < 5) {
      setError('Please explain what happened.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch(`${API_BASE}/attendance/corrections`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          date,
          reason: reason.trim(),
          punches: rows.map((r) => ({ type: r.type, time: r.time, workMode: r.type === 'IN' ? r.workMode : undefined })),
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || 'Could not send the request.');
      setDone(json.message);
      setRows([]);
      setReason('');
      await loadMine();
    } catch (e: any) {
      setError(e?.message || 'Could not send the request.');
    } finally {
      setSubmitting(false);
    }
  };

  const cancel = async (id: string) => {
    try {
      const res = await fetch(`${API_BASE}/attendance/corrections/${encodeURIComponent(id)}`, { method: 'DELETE' });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message);
      await loadMine();
    } catch (e: any) {
      setError(e?.message || 'Could not cancel.');
    }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-900/60 backdrop-blur-xs text-slate-900" role="dialog" aria-modal="true">
      <div className="bg-white text-slate-900 rounded-t-3xl sm:rounded-2xl w-full max-w-lg max-h-[92vh] flex flex-col shadow-2xl border border-slate-200">
        <div className="flex items-start justify-between gap-3 px-4 sm:px-5 py-3 border-b border-slate-100">
          <div>
            <h3 className="text-base font-extrabold text-slate-900">Request attendance correction</h3>
            <p className="text-xs text-slate-500">Your directors will review it and update your timeline.</p>
          </div>
          <button type="button" onClick={onClose} className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 flex items-center justify-center cursor-pointer" aria-label="Close">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="overflow-y-auto px-4 sm:px-5 py-4 space-y-4">
          <label className="block">
            <span className="text-[11px] font-semibold text-slate-700">Which day?</span>
            <input
              type="date"
              value={date}
              min={daysAgo(45)}
              max={today}
              onChange={(e) => {
                setDate(e.target.value);
                setRows([]);
                setDone(null);
              }}
              className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-sm"
            />
          </label>

          <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">Recorded on this day</p>
            {current.length === 0 ? (
              <p className="text-slate-500">No punches recorded.</p>
            ) : (
              current.map((p, i) => (
                <p key={i} className="text-slate-700">
                  {p.label} — {p.time12}
                </p>
              ))
            )}
          </div>

          <div>
            <p className="text-[11px] font-semibold text-slate-700 mb-1.5">What did you forget?</p>
            <p className="text-[10px] text-slate-500 mb-1.5">
              Punched in late but arrived earlier? Choose “Forgot to punch in” with your real arrival time — your punch-in will be moved.
            </p>
            <div className="flex flex-wrap gap-1.5">
              {PRESETS.filter((p) => offerShoot || !isShootType(p.type)).map((p) => (
                <button
                  key={p.type}
                  type="button"
                  onClick={() => addRow(p.type)}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-[11px] font-semibold text-slate-700 hover:border-teal-400 hover:bg-teal-50 cursor-pointer"
                >
                  + {p.label}
                </button>
              ))}
            </div>
          </div>

          {rows.length > 0 && (
            <div className="space-y-2">
              {rows.map((r) => (
                <div key={r.key} className="flex flex-wrap items-center gap-2 p-2 rounded-xl border border-teal-200 bg-teal-50/40">
                  <select
                    value={r.type}
                    onChange={(e) => setRows((rs) => rs.map((x) => (x.key === r.key ? { ...x, type: e.target.value as PunchType } : x)))}
                    className="flex-1 min-w-[150px] px-2 py-2 rounded-lg border border-slate-200 bg-white text-slate-900 text-xs font-medium"
                    aria-label="Punch type"
                  >
                    {PUNCH_TYPE_OPTIONS.filter((o) => offerShoot || !isShootType(o.value)).map((o) => (
                      <option key={o.value} value={o.value} className="bg-white text-slate-900">
                        {o.label}
                      </option>
                    ))}
                  </select>
                  <input
                    type="time"
                    value={r.time}
                    onChange={(e) => setRows((rs) => rs.map((x) => (x.key === r.key ? { ...x, time: e.target.value } : x)))}
                    className="w-28 px-2 py-2 rounded-lg border border-slate-200 bg-white text-slate-900 text-xs font-medium tabular-nums [color-scheme:light]"
                    aria-label="Actual time"
                  />
                  {r.type === 'IN' && (
                    <select
                      value={r.workMode}
                      onChange={(e) => setRows((rs) => rs.map((x) => (x.key === r.key ? { ...x, workMode: e.target.value as Row['workMode'] } : x)))}
                      className="w-32 px-2 py-2 rounded-lg border border-slate-200 bg-white text-slate-900 text-xs font-medium"
                      aria-label="Work mode"
                    >
                      <option value="OFFICE" className="bg-white text-slate-900">In office</option>
                      <option value="WFH" className="bg-white text-slate-900">Work from home</option>
                      {offerShoot && <option value="SHOOT" className="bg-white text-slate-900">Shoot / field</option>}
                    </select>
                  )}
                  <button
                    type="button"
                    onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}
                    className="p-2 rounded-lg text-rose-600 hover:bg-rose-50 cursor-pointer"
                    aria-label="Remove"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
              <button type="button" onClick={() => addRow('OUT')} className="flex items-center gap-1 text-[11px] font-semibold text-teal-700 cursor-pointer">
                <Plus className="w-3 h-3" /> Add another
              </button>
            </div>
          )}

          {preview && (
            <div
              className={`p-2.5 rounded-xl border text-xs ${
                preview.error ? 'bg-rose-50 border-rose-200 text-rose-800' : 'bg-emerald-50 border-emerald-200 text-emerald-900'
              }`}
            >
              {preview.error ? (
                <p className="font-semibold">{preview.error}</p>
              ) : (
                <>
                  <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 mb-0.5">If approved, this will</p>
                  {preview.changes.map((c, i) => (
                    <p key={i} className="font-semibold">• {c}</p>
                  ))}
                </>
              )}
            </div>
          )}

          <label className="block">
            <span className="text-[11px] font-semibold text-slate-700">What happened? *</span>
            <textarea
              rows={2}
              value={reason}
              maxLength={500}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Left at 7:05 PM but my phone battery died before I could punch out"
              className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-slate-900 placeholder:text-slate-400 text-xs focus:outline-none focus:ring-2 focus:ring-teal-500/20"
            />
          </label>

          {error && <p className="text-xs font-semibold text-rose-700">{error}</p>}
          {done && <p className="text-xs font-semibold text-emerald-700">{done}</p>}

          {mine.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">My recent requests</p>
              {mine.map((c) => (
                <div key={c.id} className="flex items-start justify-between gap-2 p-2 rounded-lg border border-slate-200 text-[11px]">
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-800">
                      {new Date(`${c.date}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })} ·{' '}
                      {c.punches.map((p: any) => `${p.label} ${p.time12}`).join(', ')}
                    </p>
                    {c.decisionNote && <p className="text-slate-500">“{c.decisionNote}”</p>}
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className={`px-2 py-0.5 rounded-full border text-[10px] font-bold ${STATUS_STYLE[c.status] || ''}`}>{c.status}</span>
                    {c.status === 'PENDING' && (
                      <button type="button" onClick={() => cancel(c.id)} className="text-[10px] font-semibold text-slate-500 hover:text-rose-700 cursor-pointer">
                        Cancel
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="px-4 sm:px-5 py-3 border-t border-slate-100 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer">
            Close
          </button>
          <button
            type="button"
            onClick={submit}
            disabled={submitting}
            className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0D9488] hover:bg-teal-700 text-white text-xs font-bold cursor-pointer disabled:opacity-60"
          >
            <Send className="w-3.5 h-3.5" />
            {submitting ? 'Sending…' : 'Send to directors'}
          </button>
        </div>
      </div>
    </div>
  );
};
