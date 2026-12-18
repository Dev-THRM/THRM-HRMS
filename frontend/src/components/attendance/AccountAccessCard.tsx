import React, { useState } from 'react';
import { KeyRound, Copy, Check, Mail } from 'lucide-react';
import { API_BASE } from '../../config/api';
import { ChangeEmailForm } from '../common/ChangeEmailForm';
import { ChangeNameForm } from '../common/ChangeNameForm';

interface EmailLogRow {
  kind: string;
  subject: string | null;
  status: 'SENT' | 'FAILED' | 'REJECTED' | string;
  detail: string | null;
  at: string;
}

const KIND_LABELS: Record<string, string> = {
  PASSWORD_RESET: 'Password reset',
  EMAIL_VERIFICATION: 'Email verification code',
  EMAIL_CHANGED: 'Email changed alert',
  DIRECTOR_APPROVAL: 'Approval request',
  ONBOARDING: 'Welcome / onboarding',
};

/**
 * Directors: help an employee get back into their account — send (and show) a password-reset link,
 * and see whether recent emails to them were actually sent.
 */
export const AccountAccessCard: React.FC<{
  employeeId: string;
  employeeName: string;
  email?: string | null;
  onEmailChanged: (email: string) => void;
  onNameChanged: (name: string) => void;
}> = ({
  employeeId,
  employeeName,
  email,
  onEmailChanged,
  onNameChanged,
}) => {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string; link?: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [emails, setEmails] = useState<EmailLogRow[] | null>(null);
  const [loadingEmails, setLoadingEmails] = useState(false);

  const sendLink = async () => {
    if (!window.confirm(`Send ${employeeName} a password-reset link?\nAny earlier unused reset link stops working.`)) return;
    setBusy(true);
    setResult(null);
    setCopied(false);
    try {
      const res = await fetch(`${API_BASE}/company/employees/${encodeURIComponent(employeeId)}/send-reset-link`, { method: 'POST' });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || 'Could not create a reset link.');
      setResult({ ok: json.emailSent, message: json.message, link: json.link });
      if (emails) void loadEmails();
    } catch (e: any) {
      setResult({ ok: false, message: e?.message || 'Could not create a reset link.' });
    } finally {
      setBusy(false);
    }
  };

  const loadEmails = async () => {
    setLoadingEmails(true);
    try {
      const res = await fetch(`${API_BASE}/company/employees/${encodeURIComponent(employeeId)}/emails`);
      const json = await res.json();
      setEmails(json.success ? json.emails : []);
    } catch {
      setEmails([]);
    } finally {
      setLoadingEmails(false);
    }
  };

  const copy = async () => {
    if (!result?.link) return;
    try {
      await navigator.clipboard.writeText(result.link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt('Copy this reset link:', result.link);
    }
  };

  return (
    <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h4 className="font-bold text-slate-800 text-xs flex items-center gap-1.5">
            <KeyRound className="w-4 h-4 text-teal-600" />
            <span>Account access</span>
          </h4>
          <p className="text-xs text-slate-600 mt-0.5">
            Can't sign in? Send a password-reset link{email ? ` to ${email}` : ''} — you also get the link to share directly.
          </p>
        </div>
        <button
          type="button"
          onClick={sendLink}
          disabled={busy}
          className="px-3 py-1.5 text-xs font-bold rounded-lg bg-teal-50 text-teal-800 border border-teal-200 hover:bg-teal-100 transition-colors cursor-pointer disabled:opacity-60 shrink-0"
        >
          {busy ? 'Sending…' : 'Send reset link'}
        </button>
      </div>

      {result && (
        <div className={`p-2.5 rounded-lg border text-[11px] space-y-2 ${result.ok ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-amber-50 border-amber-200 text-amber-900'}`}>
          <p className="font-semibold">{result.message}</p>
          {result.link && (
            <div className="flex items-center gap-2">
              <input readOnly value={result.link} onFocus={(e) => e.target.select()} className="flex-1 min-w-0 px-2 py-1.5 rounded-md border border-slate-200 bg-white text-[10px] text-slate-700" />
              <button type="button" onClick={copy} className="flex items-center gap-1 px-2 py-1.5 rounded-md border border-slate-200 bg-white text-[10px] font-bold text-slate-700 cursor-pointer">
                {copied ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                {copied ? 'Copied' : 'Copy'}
              </button>
            </div>
          )}
        </div>
      )}

      <ChangeNameForm employeeId={employeeId} currentName={employeeName} onChanged={onNameChanged} />
      <ChangeEmailForm
        employeeId={employeeId}
        employeeName={employeeName}
        onChanged={(newEmail) => {
          setResult(null);
          setEmails(null);
          onEmailChanged(newEmail);
        }}
      />

      <div>
        {emails === null ? (
          <button type="button" onClick={loadEmails} disabled={loadingEmails} className="flex items-center gap-1 text-[11px] font-semibold text-slate-600 hover:text-teal-700 cursor-pointer">
            <Mail className="w-3.5 h-3.5" /> {loadingEmails ? 'Loading…' : 'Show recent emails sent to this employee'}
          </button>
        ) : emails.length === 0 ? (
          <p className="text-[11px] text-slate-500">No emails recorded for this employee yet.</p>
        ) : (
          <div className="space-y-1">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Recent emails</p>
            {emails.map((e, i) => (
              <div key={i} className="flex items-start justify-between gap-2 text-[11px]">
                <div className="min-w-0">
                  <span className="font-semibold text-slate-800">{KIND_LABELS[e.kind] || e.kind}</span>
                  <span className="text-slate-500"> · {e.at}</span>
                  {e.status !== 'SENT' && e.detail && <p className="text-rose-700 truncate" title={e.detail}>{e.detail}</p>}
                </div>
                <span
                  className={`shrink-0 px-1.5 py-0.5 rounded-full border text-[9px] font-bold ${
                    e.status === 'SENT' ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : 'bg-rose-50 text-rose-800 border-rose-200'
                  }`}
                >
                  {e.status === 'SENT' ? 'Sent' : e.status === 'FAILED' ? 'Failed' : 'Rejected'}
                </span>
              </div>
            ))}
            <p className="text-[10px] text-slate-400">“Sent” means the mail server accepted it. If it isn't in the inbox, check Spam / Promotions.</p>
          </div>
        )}
      </div>
    </div>
  );
};
