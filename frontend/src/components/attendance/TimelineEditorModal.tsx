import React, { useCallback, useEffect, useState } from 'react';
import { X, Plus, Trash2, Save, History } from 'lucide-react';
import { API_BASE } from '../../config/api';

type PunchType = 'IN' | 'OUT' | 'BREAK_START' | 'BREAK_END' | 'SHOOT_START' | 'SHOOT_END';

export const PUNCH_TYPE_OPTIONS: { value: PunchType; label: string }[] = [
  { value: 'IN', label: 'Punch in' },
  { value: 'BREAK_START', label: 'Break start' },
  { value: 'BREAK_END', label: 'Resume after break' },
  { value: 'SHOOT_START', label: 'Out to shoot / field' },
  { value: 'SHOOT_END', label: 'Back to office' },
  { value: 'OUT', label: 'Punch out' },
];

interface Row {
  key: string;
  id?: string;
  type: PunchType;
  time: string; // HH:mm
  workMode: 'OFFICE' | 'WFH' | 'SHOOT';
  source?: string;
  device?: string | null;
}

interface HistoryItem {
  action: string;
  actor: string | null;
  note: string | null;
  at: string;
  before: { type: PunchType; time: string }[] | null;
  after: { type: PunchType; time: string }[] | null;
}

const ACTION_LABELS: Record<string, string> = {
  TIMELINE_EDITED: 'Timeline edited',
  CORRECTION_APPROVED: 'Correction approved',
  CORRECTION_REJECTED: 'Correction rejected',
};

const t12 = (t: string) => {
  const [h, m] = t.split(':').map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
};
const shortList = (ps: { type: PunchType; time: string }[] | null) =>
  ps && ps.length ? ps.map((p) => `${PUNCH_TYPE_OPTIONS.find((o) => o.value === p.type)?.label || p.type} ${t12(p.time)}`).join(' → ') : 'no punches';

let keySeq = 0;
const newKey = () => `row-${++keySeq}`;

/**
 * Directors: view and edit one employee's punches for a day. Saving recalculates hours/status
 * on the server and records the change (with the note) in the audit log.
 */
export const TimelineEditorModal: React.FC<{
  employeeId: string;
  employeeName: string;
  date: string;
  onClose: () => void;
  onSaved?: () => void;
}> = ({ employeeId, employeeName, date, onClose, onSaved }) => {
  const [rows, setRows] = useState<Row[]>([]);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [note, setNote] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [record, setRecord] = useState<any>(null);
  const [statusOverride, setStatusOverride] = useState<'AUTO' | 'PRESENT' | 'HALF_DAY' | 'WFH' | 'ABSENT'>('AUTO');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${API_BASE}/attendance/day/${encodeURIComponent(employeeId)}/${date}`);
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || 'Could not load this day.');
      setRows(
        json.punches.map((p: any) => ({
          key: newKey(),
          id: p.id,
          type: p.type,
          time: String(p.time).slice(0, 5),
          workMode: p.workMode || 'OFFICE',
          source: p.source,
          device: p.device,
        }))
      );
      setHistory(json.history || []);
      setRecord(json.record);
      // Keep a status that was set by hand selected, so editing punches does not silently undo it
      setStatusOverride(json.record?.status_override || 'AUTO');
    } catch (e: any) {
      setError(e?.message || 'Could not load this day.');
    } finally {
      setLoading(false);
    }
  }, [employeeId, date]);

  useEffect(() => {
    void load();
  }, [load]);

  const update = (key: string, patch: Partial<Row>) => {
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
    setMessage(null);
    setError(null);
  };

  const addRow = () => {
    const last = [...rows].sort((a, b) => a.time.localeCompare(b.time)).pop();
    const nextType: PunchType = !last ? 'IN' : last.type === 'BREAK_START' ? 'BREAK_END' : last.type === 'OUT' ? 'IN' : 'OUT';
    setRows((rs) => [...rs, { key: newKey(), type: nextType, time: '', workMode: 'OFFICE' }]);
  };

  const save = async () => {
    if (rows.some((r) => !r.time)) {
      setError('Every punch needs a time.');
      return;
    }
    if (note.trim().length < 3) {
      setError('Add a short note explaining the change (kept in the audit log).');
      return;
    }
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch(`${API_BASE}/attendance/timeline/${encodeURIComponent(employeeId)}/${date}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          note: note.trim(),
          statusOverride,
          punches: rows.map((r) => ({ id: r.id, type: r.type, time: r.time, workMode: r.type === 'IN' ? r.workMode : undefined })),
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || 'Could not save.');
      setMessage(json.message);
      setNote('');
      await load();
      onSaved?.();
    } catch (e: any) {
      setError(e?.message || 'Could not save.');
    } finally {
      setSaving(false);
    }
  };

  const sorted = [...rows].sort((a, b) => (a.time || '99').localeCompare(b.time || '99'));
  const dateLabel = new Date(`${date}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });

  return (
    <div className="fixed inset-0 z-[60] flex items-start sm:items-center justify-center p-2 sm:p-4 bg-slate-900/60 backdrop-blur-xs text-slate-900" role="dialog" aria-modal="true">
      <div className="bg-white text-slate-900 rounded-2xl w-full max-w-2xl max-h-[94vh] flex flex-col shadow-2xl border border-slate-200">
        <div className="flex items-start justify-between gap-3 px-4 sm:px-5 py-3 border-b border-slate-100">
          <div>
            <h3 className="text-base font-extrabold text-slate-900">Edit timeline</h3>
            <p className="text-xs text-slate-500">
              {employeeName} · {dateLabel}
              {record?.status ? ` · currently ${String(record.status).replace('_', ' ').toLowerCase()}` : ''}
            </p>
          </div>
          <button type="button" onClick={onClose} className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 flex items-center justify-center cursor-pointer" aria-label="Close">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="overflow-y-auto px-4 sm:px-5 py-4 space-y-4">
          {loading ? (
            <p className="text-xs text-slate-400">Loading…</p>
          ) : (
            <>
              <div className="space-y-2">
                {sorted.length === 0 && <p className="text-xs text-slate-500">No punches on this day. Add the correct ones below.</p>}
                {sorted.map((r) => (
                  <div key={r.key} className="flex flex-wrap sm:flex-nowrap items-center gap-2 p-2 rounded-xl border border-slate-200 bg-slate-50/60">
                    <select
                      value={r.type}
                      onChange={(e) => update(r.key, { type: e.target.value as PunchType })}
                      className="flex-1 min-w-[150px] px-2 py-2 rounded-lg border border-slate-200 bg-white text-slate-900 text-xs font-medium"
                      aria-label="Punch type"
                    >
                      {PUNCH_TYPE_OPTIONS.map((o) => (
                        <option key={o.value} value={o.value} className="bg-white text-slate-900">
                          {o.label}
                        </option>
                      ))}
                    </select>
                    <input
                      type="time"
                      value={r.time}
                      onChange={(e) => update(r.key, { time: e.target.value })}
                      className="w-28 px-2 py-2 rounded-lg border border-slate-200 bg-white text-slate-900 text-xs font-medium tabular-nums [color-scheme:light]"
                      aria-label="Time"
                    />
                    {r.type === 'IN' && (
                      <select
                        value={r.workMode}
                        onChange={(e) => update(r.key, { workMode: e.target.value as Row['workMode'] })}
                        className="w-32 px-2 py-2 rounded-lg border border-slate-200 bg-white text-slate-900 text-xs font-medium"
                        aria-label="Work mode"
                      >
                        <option value="OFFICE" className="bg-white text-slate-900">In office</option>
                        <option value="WFH" className="bg-white text-slate-900">Work from home</option>
                        <option value="SHOOT" className="bg-white text-slate-900">Shoot / field</option>
                      </select>
                    )}
                    <span className="text-[10px] text-slate-400 min-w-[70px]">
                      {!r.id ? 'new' : r.source === 'CORRECTION' ? 'correction' : r.source === 'ADMIN_EDIT' ? 'director edit' : r.source === 'DEVICE_EDITED' ? 'device, edited' : 'device'}
                    </span>
                    <button
                      type="button"
                      onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}
                      className="p-2 rounded-lg text-rose-600 hover:bg-rose-50 cursor-pointer"
                      aria-label="Remove punch"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  onClick={addRow}
                  className="flex items-center gap-1.5 px-3 py-2 rounded-xl border border-dashed border-slate-300 text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" /> Add punch
                </button>
              </div>

              {/* Quick Day Status Override (Half-Day / Present / WFH / Absent) */}
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/90 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold text-slate-700">Day Status</span>
                  <span className="text-[10px] text-slate-400">Keep Auto to calculate from punches, or force a status</span>
                </div>
                <div className="grid grid-cols-3 sm:grid-cols-5 gap-1.5">
                  {(
                    [
                      { value: 'AUTO', label: 'Auto' },
                      { value: 'PRESENT', label: 'Present' },
                      { value: 'HALF_DAY', label: 'Half-Day' },
                      { value: 'WFH', label: 'WFH' },
                      { value: 'ABSENT', label: 'Absent' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => {
                        setStatusOverride(opt.value);
                        setError(null);
                        setMessage(null);
                      }}
                      className={`px-2 py-1.5 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer ${
                        statusOverride === opt.value
                          ? opt.value === 'HALF_DAY'
                            ? 'bg-purple-600 text-white border-purple-600'
                            : opt.value === 'ABSENT'
                            ? 'bg-rose-600 text-white border-rose-600'
                            : opt.value === 'WFH'
                            ? 'bg-sky-600 text-white border-sky-600'
                            : 'bg-[#0D9488] text-white border-[#0D9488]'
                          : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <label className="block space-y-1.5">
                <span className="text-[11px] font-semibold text-slate-700 block">Reason for the change *</span>
                <div className="flex flex-wrap gap-1.5">
                  {[
                    'Forgot to punch in / out',
                    'Marked Half-Day by director',
                    'Converted Half-Day to Present',
                    'Approved WFH / field adjustment',
                    'Marked Absent by director',
                  ].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setNote(preset)}
                      className="px-2 py-0.5 rounded-full bg-slate-100 hover:bg-teal-50 hover:text-teal-800 text-[10px] font-medium text-slate-600 border border-slate-200 cursor-pointer transition-colors"
                    >
                      {preset}
                    </button>
                  ))}
                </div>
                <input
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  maxLength={300}
                  placeholder="e.g. Forgot to punch out, left at 7:10 PM (confirmed with team lead)"
                  className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-slate-900 placeholder:text-slate-400 text-xs focus:outline-none focus:ring-2 focus:ring-teal-500/20"
                />
              </label>

              {error && <p className="text-xs font-semibold text-rose-700">{error}</p>}
              {message && <p className="text-xs font-semibold text-emerald-700">{message}</p>}

              {history.length > 0 && (
                <div className="space-y-1.5">
                  <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    <History className="w-3.5 h-3.5" /> Change history
                  </p>
                  {history.map((h, i) => (
                    <div key={i} className="p-2 rounded-lg bg-slate-50 border border-slate-200 text-[11px] text-slate-600 leading-relaxed">
                      <strong className="text-slate-800">{ACTION_LABELS[h.action] || h.action}</strong> by {h.actor || 'unknown'} · {h.at}
                      {h.note ? <> · “{h.note}”</> : null}
                      {h.before && <div>Before: {shortList(h.before)}</div>}
                      {h.after && <div>After: {shortList(h.after)}</div>}
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>

        <div className="px-4 sm:px-5 py-3 border-t border-slate-100 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer">
            Close
          </button>
          <button
            type="button"
            onClick={save}
            disabled={saving || loading}
            className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0D9488] hover:bg-teal-700 text-white text-xs font-bold cursor-pointer disabled:opacity-60"
          >
            <Save className="w-3.5 h-3.5" />
            {saving ? 'Saving…' : 'Save & recalculate'}
          </button>
        </div>
      </div>
    </div>
  );
};
