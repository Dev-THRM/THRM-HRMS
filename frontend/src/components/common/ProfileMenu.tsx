import React, { useEffect, useRef, useState } from 'react';
import { Settings, LogOut, X, Phone, KeyRound, Mail, CheckCircle2, AlertCircle } from 'lucide-react';
import { authService, type AuthenticatedEmployee } from '../../services/authService';
import { API_BASE } from '../../config/api';
import { ChangeEmailForm } from './ChangeEmailForm';
import { ChangeNameForm } from './ChangeNameForm';
import { CompanyLogoForm } from './CompanyLogoForm';
import { isValidPhone, sanitizePhoneInput } from '../../utils/validation';

interface ProfileMenuProps {
  employee: AuthenticatedEmployee;
  onLogout: () => void;
  /** Tailwind classes for the avatar square (each header keeps its own look). */
  avatarClassName?: string;
}

/** Avatar button with a menu: Profile settings and Sign out. */
export const ProfileMenu: React.FC<ProfileMenuProps> = ({ employee: employeeProp, onLogout, avatarClassName }) => {
  // The stored profile has the latest email when it was changed since this page loaded
  const [email, setEmail] = useState(() => authService.getStoredEmployee()?.email || employeeProp.email);
  const employee = { ...employeeProp, email };
  const [open, setOpen] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const initials = employee.avatarText || employee.name.split(' ').map((n) => n[0]).join('').substring(0, 2).toUpperCase();

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title="Profile & settings"
        aria-haspopup="menu"
        aria-expanded={open}
        className={`${avatarClassName || 'w-8 h-8 rounded-xl bg-gradient-to-tr from-[#0D9488] to-teal-500 text-white font-bold text-xs shadow-xs'} flex items-center justify-center cursor-pointer ring-offset-2 hover:ring-2 hover:ring-teal-300 transition-shadow`}
      >
        {initials}
      </button>

      {open && (
        <div role="menu" className="absolute right-0 mt-2 w-56 bg-white rounded-2xl border border-slate-200 shadow-xl z-50 py-1.5 text-left">
          <div className="px-3.5 py-2 border-b border-slate-100">
            <p className="text-xs font-bold text-slate-900 truncate">{employee.name}</p>
            <p className="text-[11px] text-slate-500 truncate">{employee.email}</p>
          </div>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              setShowSettings(true);
            }}
            className="w-full flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            <Settings className="w-3.5 h-3.5 text-slate-500" /> Profile settings
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onLogout();
            }}
            className="w-full flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-rose-600 hover:bg-rose-50 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" /> Sign out
          </button>
        </div>
      )}

      {showSettings && <ProfileSettingsModal employee={employee} onEmailChanged={setEmail} onClose={() => setShowSettings(false)} />}
    </div>
  );
};

const ProfileSettingsModal: React.FC<{
  employee: AuthenticatedEmployee;
  onEmailChanged: (email: string) => void;
  onClose: () => void;
}> = ({ employee, onEmailChanged, onClose }) => {
  const [phone, setPhone] = useState(sanitizePhoneInput(employee.phone || ''));
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState<null | 'phone' | 'pin' | 'password'>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const savePhone = async () => {
    if (phone && !isValidPhone(phone)) {
      setMessage({ ok: false, text: 'Enter a valid mobile number (10–15 digits).' });
      return;
    }
    setBusy('phone');
    const res = await authService.updateProfile({ phone: phone || null });
    setBusy(null);
    setMessage({ ok: res.success, text: res.success ? 'Phone number updated.' : res.message || 'Could not update phone.' });
  };

  const savePin = async () => {
    if (!/^\d{4}$/.test(pin)) {
      setMessage({ ok: false, text: 'The PIN must be exactly 4 digits.' });
      return;
    }
    setBusy('pin');
    const res = await authService.setPin(pin);
    setBusy(null);
    if (res.success) setPin('');
    setMessage({ ok: res.success, text: res.success ? 'Your 4-digit PIN was changed.' : res.message });
  };

  const sendPasswordLink = async () => {
    setBusy('password');
    try {
      const r = await fetch(`${API_BASE}/auth/forgot-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: employee.email }),
      });
      const data = await r.json().catch(() => ({}));
      setMessage({
        ok: Boolean(data.success),
        text: data.success ? `A password reset link was sent to ${employee.email}.` : data.message || 'Could not send the reset link.',
      });
    } catch {
      setMessage({ ok: false, text: 'Could not connect to the server.' });
    } finally {
      setBusy(null);
    }
  };

  const row = (label: string, value?: string | null) => (
    <div className="flex items-center justify-between gap-3 text-xs py-1.5">
      <span className="text-slate-500">{label}</span>
      <span className="font-semibold text-slate-800 text-right truncate">{value || '—'}</span>
    </div>
  );

  return (
    <div className="fixed inset-0 z-[65] flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs text-slate-900" role="dialog" aria-modal="true">
      <div className="w-full max-w-md bg-white rounded-3xl border border-slate-200 shadow-2xl p-6 space-y-4 max-h-[92vh] overflow-y-auto">
        <div className="flex items-start justify-between">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-gradient-to-tr from-[#0D9488] to-teal-500 text-white font-bold flex items-center justify-center">
              {employee.avatarText}
            </div>
            <div>
              <h3 className="text-sm font-extrabold text-slate-900">Profile settings</h3>
              <p className="text-[11px] text-slate-500">{employee.designation || employee.department}</p>
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 flex items-center justify-center cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        {message && (
          <div
            className={`p-2.5 rounded-xl text-xs font-medium flex items-center gap-2 border ${
              message.ok ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-rose-50 border-rose-200 text-rose-700'
            }`}
          >
            {message.ok ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
            <span>{message.text}</span>
          </div>
        )}

        <div className="rounded-2xl border border-slate-200 px-3.5 py-1.5 divide-y divide-slate-100">
          {row('Name', employee.name)}
          {row('Email', employee.email)}
          {row('Employee ID', employee.employeeCode)}
          {row('Department', employee.department)}
        </div>

        {employee.role === 'ADMIN' ? (
          <>
            <ChangeNameForm employeeId={employee.id} currentName={employee.name} />
            <ChangeEmailForm employeeId={employee.id} onChanged={onEmailChanged} />
            <CompanyLogoForm companyId={employee.companyId} />
          </>
        ) : (
          <p className="text-[11px] text-slate-500">To change your name or email, ask your company director.</p>
        )}

        <div className="space-y-1.5">
          <label className="text-[11px] font-bold text-slate-700 flex items-center gap-1.5">
            <Phone className="w-3.5 h-3.5 text-teal-600" /> Mobile number
          </label>
          <div className="flex gap-2">
            <input
              type="tel"
              inputMode="tel"
              value={phone}
              onChange={(e) => setPhone(sanitizePhoneInput(e.target.value))}
              placeholder="e.g. 9876543210"
              className="flex-1 px-3 py-2 rounded-xl border border-slate-200 bg-white text-slate-900 placeholder:text-slate-400 text-xs outline-none focus:border-teal-500"
            />
            <button
              type="button"
              onClick={savePhone}
              disabled={busy !== null}
              className="px-3 py-2 rounded-xl bg-[#0D9488] hover:bg-teal-700 text-white text-xs font-bold cursor-pointer disabled:opacity-60"
            >
              {busy === 'phone' ? 'Saving…' : 'Save'}
            </button>
          </div>
        </div>

        <div className="space-y-1.5">
          <label className="text-[11px] font-bold text-slate-700 flex items-center gap-1.5">
            <KeyRound className="w-3.5 h-3.5 text-teal-600" /> Change 4-digit quick PIN
          </label>
          <div className="flex gap-2">
            <input
              type="password"
              inputMode="numeric"
              maxLength={4}
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
              placeholder="New PIN"
              className="flex-1 px-3 py-2 rounded-xl border border-slate-200 bg-white text-slate-900 placeholder:text-slate-400 text-xs outline-none focus:border-teal-500 tracking-[0.4em] font-mono"
            />
            <button
              type="button"
              onClick={savePin}
              disabled={busy !== null || pin.length !== 4}
              className="px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
            >
              {busy === 'pin' ? 'Saving…' : 'Update PIN'}
            </button>
          </div>
        </div>

        <button
          type="button"
          onClick={sendPasswordLink}
          disabled={busy !== null}
          className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer disabled:opacity-60"
        >
          <Mail className="w-3.5 h-3.5" /> {busy === 'password' ? 'Sending…' : 'Email me a password reset link'}
        </button>
      </div>
    </div>
  );
};
