import React, { useCallback, useEffect, useState } from 'react';
import { Check, X, Pencil, RefreshCw, AlertTriangle } from 'lucide-react';
import { API_BASE } from '../../config/api';
import { TimelineEditorModal } from './TimelineEditorModal';

interface PunchView {
  type: string;
  time: string;
  label: string;
  time12: string;
}

interface Correction {
  id: string;
  employeeId: string;
  employeeName: string;
  employeeCode: string;
  designation: string;
  date: string;
  punches: PunchView[];
  currentPunches?: PunchView[];
  conflict?: string | null;
  changes?: string[];
  reason: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
  decidedBy: string | null;
  decisionNote: string | null;
  created: string;
}

const STATUS_STYLE: Record<Correction['status'], string> = {
  PENDING: 'bg-amber-50 text-amber-800 border-amber-200',
  APPROVED: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  REJECTED: 'bg-rose-50 text-rose-800 border-rose-200',
  CANCELLED: 'bg-slate-50 text-slate-500 border-slate-200',
};

const dateLabel = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });

/**
 * Directors: review employees' attendance correction requests (approve / reject) and open any
 * employee-day in the timeline editor.
 */
export const CorrectionsPanel: React.FC<{ onChanged?: () => void }> = ({ onChanged }) => {
  const [filter, setFilter] = useState<'PENDING' | 'ALL'>('PENDING');
  const [items, setItems] = useState<Correction[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState<Record<string, { ok: boolean; text: string }>>({});
  const [editing, setEditing] = useState<{ employeeId: string; employeeName: string; date: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${API_BASE}/attendance/corrections?status=${filter}`);
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || 'Could not load corrections.');
      setItems(json.corrections);
    } catch (e: any) {
      setError(e?.message || 'Could not load corrections.');
    } finally {
      setLoading(false);
    }
  }, [filter]);

  useEffect(() => {
    void load();
  }, [load]);

  const decide = async (c: Correction, action: 'approve' | 'reject') => {
    setBusy(c.id);
    setFeedback((f) => ({ ...f, [c.id]: { ok: true, text: '' } }));
    try {
      const res = await fetch(`${API_BASE}/attendance/corrections/${encodeURIComponent(c.id)}/decision`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, note: notes[c.id] || '' }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || 'Could not update the request.');
      setFeedback((f) => ({ ...f, [c.id]: { ok: true, text: json.message } }));
      await load();
      onChanged?.();
    } catch (e: any) {
      setFeedback((f) => ({ ...f, [c.id]: { ok: false, text: e?.message || 'Could not update the request.' } }));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="p-3 sm:p-5 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-extrabold text-slate-900">Attendance corrections</h2>
          <p className="text-xs text-slate-500">Requests from employees who forgot a punch. Approving adds the punches and recalculates the day.</p>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex rounded-xl border border-slate-200 bg-white p-0.5">
            {(['PENDING', 'ALL'] as const).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setFilter(f)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${filter === f ? 'bg-[#0D9488] text-white' : 'text-slate-600 hover:text-slate-900'}`}
              >
                {f === 'PENDING' ? 'Pending' : 'All'}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => void load()}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
          </button>
        </div>
      </div>

      {error && <p className="text-xs font-semibold text-rose-700">{error}</p>}
      {!loading && items.length === 0 && !error && (
        <p className="p-6 text-center text-xs text-slate-400 border border-dashed border-slate-200 rounded-2xl">
          {filter === 'PENDING' ? 'No pending correction requests.' : 'No correction requests yet.'}
        </p>
      )}

      <div className="space-y-3">
        {items.map((c) => (
          <div key={c.id} className="border border-slate-200 rounded-2xl bg-white p-3 sm:p-4 space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="text-sm font-bold text-slate-900">
                  {c.employeeName} <span className="text-[11px] font-medium text-slate-500">· {c.employeeCode} · {c.designation}</span>
                </p>
                <p className="text-xs text-slate-600">
                  For <strong>{dateLabel(c.date)}</strong> · requested {c.created}
                </p>
              </div>
              <span className={`px-2.5 py-1 rounded-full border text-[10px] font-bold ${STATUS_STYLE[c.status]}`}>{c.status}</span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs">
              <div className="p-2.5 rounded-xl bg-amber-50/60 border border-amber-200">
                <p className="text-[10px] font-bold uppercase tracking-wider text-amber-800 mb-1">
                  {c.changes && c.changes.length > 0 ? 'Approving will' : 'Requested'}
                </p>
                {c.changes && c.changes.length > 0
                  ? c.changes.map((ch, i) => (
                      <p key={i} className="text-slate-800 font-semibold">
                        • {ch}
                      </p>
                    ))
                  : c.punches.map((p, i) => (
                      <p key={i} className="text-slate-800">
                        {p.label} — <strong>{p.time12}</strong>
                      </p>
                    ))}
              </div>
              {c.currentPunches && (
                <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">Currently recorded</p>
                  {c.currentPunches.length === 0 ? (
                    <p className="text-slate-500">No punches</p>
                  ) : (
                    c.currentPunches.map((p, i) => (
                      <p key={i} className="text-slate-700">
                        {p.label} — {p.time12}
                      </p>
                    ))
                  )}
                </div>
              )}
            </div>

            <p className="text-xs text-slate-700">
              <span className="font-semibold">Reason:</span> {c.reason}
            </p>

            {c.conflict && (
              <p className="flex items-start gap-1.5 text-[11px] font-semibold text-rose-700">
                <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                Conflicts with the current timeline: {c.conflict} Use “Edit timeline” instead.
              </p>
            )}

            {c.status !== 'PENDING' && (c.decidedBy || c.decisionNote) && (
              <p className="text-[11px] text-slate-500">
                {c.decidedBy ? `Decided by ${c.decidedBy}` : ''}
                {c.decisionNote ? ` · “${c.decisionNote}”` : ''}
              </p>
            )}

            <div className="flex flex-col sm:flex-row sm:items-center gap-2">
              {c.status === 'PENDING' && (
                <>
                  <input
                    value={notes[c.id] || ''}
                    onChange={(e) => setNotes((n) => ({ ...n, [c.id]: e.target.value }))}
                    placeholder="Note for the employee (optional)"
                    maxLength={300}
                    className="flex-1 px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs focus:outline-none focus:ring-2 focus:ring-teal-500/20"
                  />
                  <button
                    type="button"
                    disabled={busy === c.id || Boolean(c.conflict)}
                    onClick={() => decide(c, 'approve')}
                    className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                  >
                    <Check className="w-3.5 h-3.5" /> Approve
                  </button>
                  <button
                    type="button"
                    disabled={busy === c.id}
                    onClick={() => decide(c, 'reject')}
                    className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                  >
                    <X className="w-3.5 h-3.5" /> Reject
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => setEditing({ employeeId: c.employeeId, employeeName: c.employeeName, date: c.date })}
                className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                <Pencil className="w-3.5 h-3.5" /> Edit timeline
              </button>
            </div>
            {feedback[c.id]?.text && (
              <p className={`text-[11px] font-semibold ${feedback[c.id].ok ? 'text-emerald-700' : 'text-rose-700'}`}>{feedback[c.id].text}</p>
            )}
          </div>
        ))}
      </div>

      {editing && (
        <TimelineEditorModal
          employeeId={editing.employeeId}
          employeeName={editing.employeeName}
          date={editing.date}
          onClose={() => setEditing(null)}
          onSaved={() => {
            void load();
            onChanged?.();
          }}
        />
      )}
    </div>
  );
};
