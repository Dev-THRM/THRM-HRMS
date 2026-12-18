import React, { useState } from 'react';
import { Mail } from 'lucide-react';
import { API_BASE } from '../../config/api';
import { authService } from '../../services/authService';
import { isValidEmail, suggestEmailCorrection } from '../../utils/validation';

interface ChangeEmailFormProps {
  employeeId: string;
  /** Set when a director changes an employee's email; omitted when changing their own. */
  employeeName?: string;
  onChanged: (newEmail: string) => void;
}

const inputClass =
  'w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-slate-900 placeholder:text-slate-400 text-xs outline-none focus:border-teal-500';

/** Directors: change a sign-in email. Needs their own password, then the code sent to the new address. */
export const ChangeEmailForm: React.FC<ChangeEmailFormProps> = ({ employeeId, employeeName, onChanged }) => {
  const [step, setStep] = useState<'closed' | 'details' | 'code'>('closed');
  const [newEmail, setNewEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const close = () => {
    setStep('closed');
    setNewEmail('');
    setPassword('');
    setCode('');
  };

  const post = async (path: string, body: object) => {
    setBusy(true);
    setMessage(null);
    try {
      const r = await fetch(`${API_BASE}/company/employees/${encodeURIComponent(employeeId)}/email-change${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await r.json().catch(() => ({}));
      const ok = r.ok && Boolean(data.success);
      setMessage({ ok, text: data.message || 'Something went wrong. Please try again.' });
      return ok ? data : null;
    } catch {
      setMessage({ ok: false, text: 'Could not connect to the server.' });
      return null;
    } finally {
      setBusy(false);
    }
  };

  const sendCode = async (e: React.FormEvent) => {
    e.preventDefault();
    const email = newEmail.trim().toLowerCase();
    if (!isValidEmail(email)) {
      setMessage({ ok: false, text: 'Enter a valid email address.' });
      return;
    }
    const fix = suggestEmailCorrection(email);
    if (fix && !window.confirm(`"${email}" looks like a typo. Did you mean ${fix}?\n\nOK = keep as typed, Cancel = go back and fix it`)) return;
    if (await post('', { newEmail: email, password })) {
      setPassword('');
      setCode('');
      setStep('code');
    }
  };

  const confirm = async (e: React.FormEvent) => {
    e.preventDefault();
    const data = await post('/confirm', { code });
    if (!data) return;
    // The server ended every earlier session, including this one
    if (data.token) authService.applyEmailChange(data.token, data.email);
    close();
    onChanged(data.email);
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

      {step === 'closed' && (
        <button
          type="button"
          onClick={() => {
            setMessage(null);
            setStep('details');
          }}
          className="flex items-center gap-1.5 text-[11px] font-bold text-teal-700 hover:text-teal-900 cursor-pointer"
        >
          <Mail className="w-3.5 h-3.5" /> Change email
        </button>
      )}

      {step === 'details' && (
        <form onSubmit={sendCode} className="space-y-2">
          <input
            type="email"
            required
            autoComplete="off"
            aria-label="New email"
            value={newEmail}
            onChange={(e) => setNewEmail(e.target.value)}
            placeholder={employeeName ? `New email for ${employeeName}` : 'New email'}
            className={inputClass}
          />
          <input
            type="password"
            required
            autoComplete="current-password"
            aria-label="Your current password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Your own password"
            className={inputClass}
          />
          <p className="text-[11px] text-slate-500">
            We'll send a 6-digit code to the new address.
            {employeeName ? ` Ask ${employeeName} to read it to you.` : ''} Nothing changes until the code is entered.
          </p>
          <div className="flex gap-2">
            <button type="submit" disabled={busy} className="px-3 py-2 rounded-xl bg-[#0D9488] hover:bg-teal-700 text-white text-xs font-bold cursor-pointer disabled:opacity-60">
              {busy ? 'Sending…' : 'Send code'}
            </button>
            <button
              type="button"
              onClick={() => {
                setMessage(null);
                close();
              }}
              className="px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {step === 'code' && (
        <form onSubmit={confirm} className="space-y-2">
          <input
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            autoFocus
            maxLength={6}
            aria-label="6-digit code"
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
            placeholder="6-digit code"
            className={`${inputClass} tracking-[0.4em] font-mono`}
          />
          <div className="flex gap-2">
            <button type="submit" disabled={busy || code.length !== 6} className="px-3 py-2 rounded-xl bg-[#0D9488] hover:bg-teal-700 text-white text-xs font-bold cursor-pointer disabled:opacity-60">
              {busy ? 'Checking…' : 'Change email'}
            </button>
            <button
              type="button"
              onClick={() => {
                setMessage(null);
                setStep('details');
              }}
              className="px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
            >
              Back
            </button>
          </div>
        </form>
      )}
    </div>
  );
};
