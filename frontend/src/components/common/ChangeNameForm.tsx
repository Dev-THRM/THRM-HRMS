import React, { useState } from 'react';
import { Pencil } from 'lucide-react';
import { API_BASE } from '../../config/api';
import { authService } from '../../services/authService';
import { isValidPersonName } from '../../utils/validation';

interface ChangeNameFormProps {
  employeeId: string;
  currentName: string;
  onChanged?: (newName: string) => void;
}

/** Directors: change their own name or an employee's. */
export const ChangeNameForm: React.FC<ChangeNameFormProps> = ({ employeeId, currentName, onChanged }) => {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isValidPersonName(name)) {
      setMessage({ ok: false, text: 'Enter a valid full name (2–60 letters; spaces, dots, hyphens and apostrophes are allowed).' });
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      const r = await fetch(`${API_BASE}/company/employees/${encodeURIComponent(employeeId)}/name`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
      });
      const data = await r.json().catch(() => ({}));
      const ok = r.ok && Boolean(data.success);
      setMessage({ ok, text: data.message || 'Something went wrong. Please try again.' });
      if (!ok) return;
      setOpen(false);
      if (data.isSelf) authService.applyNameChange(data.name);
      onChanged?.(data.name);
    } catch {
      setMessage({ ok: false, text: 'Could not connect to the server.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2">
      {message && (
        <p
          role="status"
          className={`p-2.5 rounded-xl text-xs font-medium border ${
            message.ok ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-rose-50 border-rose-200 text-rose-700'
          }`}
        >
          {message.text}
        </p>
      )}

      {open ? (
        <form onSubmit={save} className="flex gap-2">
          <input
            type="text"
            required
            autoFocus
            autoComplete="off"
            maxLength={60}
            aria-label="Full name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Full name"
            className="flex-1 min-w-0 px-3 py-2 rounded-xl border border-slate-200 bg-white text-slate-900 placeholder:text-slate-400 text-xs outline-none focus:border-teal-500"
          />
          <button type="submit" disabled={busy || !name.trim() || name.trim() === currentName} className="px-3 py-2 rounded-xl bg-[#0D9488] hover:bg-teal-700 text-white text-xs font-bold cursor-pointer disabled:opacity-60">
            {busy ? 'Saving…' : 'Save'}
          </button>
          <button
            type="button"
            onClick={() => {
              setMessage(null);
              setOpen(false);
            }}
            className="px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
          >
            Cancel
          </button>
        </form>
      ) : (
        <button
          type="button"
          onClick={() => {
            setMessage(null);
            setName(currentName);
            setOpen(true);
          }}
          className="flex items-center gap-1.5 text-[11px] font-bold text-teal-700 hover:text-teal-900 cursor-pointer"
        >
          <Pencil className="w-3.5 h-3.5" /> Change name
        </button>
      )}
    </div>
  );
};
