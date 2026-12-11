import React, { useState, useEffect } from 'react';
import { 
  Lock, 
  Mail, 
  User,
  Building2,
  ArrowRight, 
  Eye, 
  EyeOff, 
  Delete,
  AlertCircle,
  Smartphone,
  MapPin,
  Crosshair,
  CheckCircle2,
  Phone,
  ShieldCheck,
  KeyRound
} from 'lucide-react';
import { authService, type AuthenticatedEmployee } from '../../services/authService';
import { companyService } from '../../services/companyService';
import { getCurrentGpsPosition } from '../../services/geoService';
import { API_BASE } from '../../config/api';
import { rememberBrandName } from '../../hooks/useCompanyBrand';
import {
  isValidEmail,
  isValidPersonName,
  isValidPhone,
  isValidCompanyName,
  isStrongPassword,
  sanitizePhoneInput,
  suggestEmailCorrection,
} from '../../utils/validation';
import { StatusIcon } from '../../components/common/StatusIcon';

interface EmployeeAuthPageProps {
  onAuthenticated: (employee: AuthenticatedEmployee, initialView?: 'dashboard' | 'punch' | 'config') => void;
}

export const EmployeeAuthPage: React.FC<EmployeeAuthPageProps> = ({ onAuthenticated }) => {
  const [rememberedEmployee, setRememberedEmployee] = useState<AuthenticatedEmployee | null>(() => {
    // After an explicit Sign Out nobody's quick-unlock profile is shown
    return authService.isSignedOut() ? null : authService.getRememberedEmployee();
  });

  // Portal Mode: 'employee' or 'company'
  const [portalType, setPortalType] = useState<'employee' | 'company'>('employee');

  // Company Tabs: 'register' | 'signin'
  const [companyTab, setCompanyTab] = useState<'register' | 'signin'>('register');

  // Employee Sign In mode: defaults to PIN if a user is remembered on this device
  // PIN pad only when this device remembers an employee who has a PIN set on the server
  const [authMode, setAuthMode] = useState<'password' | 'pin'>(() => {
    return !authService.isSignedOut() && authService.getRememberedEmployee() && authService.hasPinConfigured() ? 'pin' : 'password';
  });

  // "Remember me": keep the session after the browser closes and prefill the email next time
  const [rememberMe, setRememberMe] = useState<boolean>(() => authService.getRememberMe());
  // "Forgot PIN?": sign in with the password, then choose a new PIN even if one exists
  const [forcePinReset, setForcePinReset] = useState<boolean>(false);

  // Employee Sign In State
  const [identifier, setIdentifier] = useState(() => authService.getLastLoginEmail());
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // Company Register State
  const [compName, setCompName] = useState('');
  const [compCode, setCompCode] = useState('');
  const [compAdminName, setCompAdminName] = useState('');
  const [compAdminEmail, setCompAdminEmail] = useState('');
  const [compAdminPassword, setCompAdminPassword] = useState('');
  const [compPhone, setCompPhone] = useState('');
  const [compAddress, setCompAddress] = useState('');
  const [compLat, setCompLat] = useState('');
  const [compLng, setCompLng] = useState('');
  const [isDetectingGps, setIsDetectingGps] = useState(false);
  const [showCompPassword, setShowCompPassword] = useState(false);
  const [compConfirmPassword, setCompConfirmPassword] = useState('');
  // Email verification (6-digit code) before the company can be registered
  const [compEmailCode, setCompEmailCode] = useState('');
  const [compCodeSentTo, setCompCodeSentTo] = useState<string | null>(null);
  const [compVerifiedEmail, setCompVerifiedEmail] = useState<string | null>(null);
  const [isSendingCode, setIsSendingCode] = useState(false);
  // A suspicious email domain (e.g. "g50mail.com") must be confirmed once before use
  const [acceptedEmailAsIs, setAcceptedEmailAsIs] = useState<string | null>(null);

  // Company Sign In State
  const [compLoginEmail, setCompLoginEmail] = useState(() => authService.getLastLoginEmail());
  const [compLoginPassword, setCompLoginPassword] = useState('');
  const [showCompLoginPassword, setShowCompLoginPassword] = useState(false);

  // Quick PIN Pad state
  const [pinDigits, setPinDigits] = useState<string[]>([]);
  // PIN setup is shown right after a successful password sign-in when the account has no PIN yet
  const [isSettingPin, setIsSettingPinState] = useState<boolean>(
    () => authService.isPinSetupPending() && Boolean(authService.getToken() && authService.getStoredEmployee())
  );
  const setIsSettingPin = (value: boolean) => {
    authService.setPinSetupPending(value);
    setIsSettingPinState(value);
  };
  const [newPinDigits, setNewPinDigits] = useState<string[]>([]);

  // Feedback & Status
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  // Auto-discover remembered employee on this device (survives app switcher kills & cache drops)
  useEffect(() => {
    if (authService.isSignedOut()) return;
    authService.checkRememberedDevice().then((res) => {
      if (res.success && res.found && res.employee) {
        setRememberedEmployee(res.employee);
        // With a PIN: quick unlock. Without one: sign in with password once, then set the PIN.
        setAuthMode(res.hasPin ? 'pin' : 'password');
        if (!res.hasPin && res.employee.email) setIdentifier((prev) => prev || res.employee!.email);
      }
    }).catch(() => {});
  }, []);

  // Forgot Password
  const [showForgotPassword, setShowForgotPassword] = useState(false);
  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotSent, setForgotSent] = useState(false);

  // 1. Handle Employee Login
  const handlePasswordLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!identifier.trim() || !password) {
      setErrorMessage('Please enter both email and password.');
      return;
    }

    setIsLoading(true);
    setErrorMessage(null);

    authService.setRememberMe(rememberMe, identifier.trim());
    const result = await authService.login(identifier.trim(), password, 'employee');
    setIsLoading(false);

    if (!result.success && result.adminAccount) {
      // Admin / director credentials belong on the Company / Admin tab
      setPortalType('company');
      setCompanyTab('signin');
      setCompLoginEmail(identifier.includes('@') ? identifier.trim() : '');
      setCompLoginPassword('');
      setPassword('');
      setErrorMessage(result.message);
      return;
    }

    if (result.success && result.data) {
      setRememberedEmployee(result.data);
      // Account already has a PIN on the server: go straight in (PIN is asked next time)
      if (result.hasPin && !forcePinReset) {
        const isMobile = typeof window !== 'undefined' && window.innerWidth < 768;
        onAuthenticated(result.data, isMobile ? 'punch' : (result.data.role === 'ADMIN' ? 'dashboard' : 'punch'));
      } else {
        // First-time setup: prompt once to configure 4-digit quick PIN
        setIsSettingPin(true);
      }
    } else {
      const msg = result.message || '';
      if (msg.toLowerCase().includes('not found') || msg.toLowerCase().includes('inactive')) {
        setErrorMessage('Account not found. Please contact your company HR/Admin to register your employee account first.');
      } else {
        setErrorMessage(msg);
      }
    }
  };

  // 2. Handle Company Registration
  const handleCompanyRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    const email = compAdminEmail.trim();
    const problems: string[] = [];
    if (!isValidCompanyName(compName)) problems.push('a valid company name (letters, 2–100 characters)');
    if (compCode && !/^[a-z0-9]{3,20}$/.test(compCode)) problems.push('a company code of 3–20 lowercase letters or digits');
    if (!isValidPhone(compPhone)) problems.push('a valid mobile number (10–15 digits)');
    if (!isValidPersonName(compAdminName)) problems.push('the admin full name (letters only)');
    if (!isValidEmail(email)) problems.push('a valid work email');
    if (!isStrongPassword(compAdminPassword)) problems.push('a password of 8+ characters with letters and numbers');
    if (compAdminPassword !== compConfirmPassword) problems.push('matching passwords');
    if (Boolean(compLat.trim()) !== Boolean(compLng.trim())) problems.push('both latitude and longitude (or neither)');
    if (compLat.trim() && (!Number.isFinite(Number(compLat)) || Math.abs(Number(compLat)) > 90)) problems.push('a latitude between −90 and 90');
    if (compLng.trim() && (!Number.isFinite(Number(compLng)) || Math.abs(Number(compLng)) > 180)) problems.push('a longitude between −180 and 180');
    if (problems.length > 0) {
      setErrorMessage(`Please enter ${problems.join(', ')}.`);
      return;
    }
    const suggestion = suggestEmailCorrection(email);
    if (suggestion && acceptedEmailAsIs !== email.toLowerCase()) {
      setErrorMessage(`"${email}" looks like a typo. Did you mean ${suggestion}? Fix it, or use "Keep as typed" below the email field.`);
      return;
    }
    if (compVerifiedEmail !== email.toLowerCase()) {
      setErrorMessage('Please verify your work email: tap "Send code" and enter the 6-digit code we email you.');
      return;
    }

    setIsLoading(true);
    setErrorMessage(null);

    const result = await companyService.registerCompany({
      companyName: compName.trim(),
      companyCode: compCode.trim() || undefined,
      adminName: compAdminName.trim(),
      adminEmail: compAdminEmail.trim(),
      adminPassword: compAdminPassword,
      phone: compPhone.trim(),
      address: compAddress.trim(),
      latitude: compLat ? Number(compLat) : undefined,
      longitude: compLng ? Number(compLng) : undefined,
      radiusMeters: 150,
    });

    setIsLoading(false);

    if (result.success && result.admin && result.company) {
      // Registration does not sign in: the owner signs in on the Admin Sign In tab (and sets a PIN there)
      rememberBrandName(result.company.name);
      setCompanyTab('signin');
      setCompLoginEmail(result.admin.email);
      setCompLoginPassword('');
      setCompName('');
      setCompCode('');
      setCompAdminName('');
      setCompAdminEmail('');
      setCompAdminPassword('');
      setCompConfirmPassword('');
      setCompPhone('');
      setCompAddress('');
      setCompLat('');
      setCompLng('');
      setCompEmailCode('');
      setCompCodeSentTo(null);
      setCompVerifiedEmail(null);
      setSuccessMessage(`Company "${result.company.name}" registered! Sign in with your admin email and password to continue.`);
    } else {
      setErrorMessage(result.message);
    }
  };

  // 4. Handle Company Login
  const handleCompanyLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!compLoginEmail.trim() || !compLoginPassword) {
      setErrorMessage('Please enter both admin email and password.');
      return;
    }

    setIsLoading(true);
    setErrorMessage(null);

    authService.setRememberMe(rememberMe, compLoginEmail.trim());
    const result = await companyService.loginCompany(compLoginEmail.trim(), compLoginPassword);
    setIsLoading(false);

    if (result.success && result.admin && result.company) {
      rememberBrandName(result.company.name);
      const adminEmployee: AuthenticatedEmployee = {
        id: result.admin.id,
        employeeCode: 'ADMIN',
        name: result.admin.name,
        email: result.admin.email,
        phone: '',
        department: 'Direction & Management',
        designation: 'Company Director & Owner',
        avatarText: result.admin.name.split(' ').map((n) => n[0]).join('').substring(0, 2).toUpperCase(),
        companyId: result.company.id,
        role: 'ADMIN',
      };
      const token = companyService.getToken() || '';
      const hasPin = Boolean(result.hasPin);
      authService.saveSession(token, adminEmployee, hasPin);
      setRememberedEmployee(adminEmployee);
      setSuccessMessage(null);
      if (hasPin && !forcePinReset) {
        const isMobile = typeof window !== 'undefined' && window.innerWidth < 768;
        onAuthenticated(adminEmployee, isMobile ? 'punch' : 'dashboard');
      } else {
        setIsSettingPin(true);
      }
    } else {
      setErrorMessage(result.message);
    }
  };

  // Handle PIN Pad Entry
  const handlePinPress = async (digit: string) => {
    if (pinDigits.length >= 4) return;
    const updated = [...pinDigits, digit];
    setPinDigits(updated);

    if (updated.length === 4) {
      const enteredPin = updated.join('');
      setIsLoading(true);
      setErrorMessage(null);

      const emp = rememberedEmployee || authService.getRememberedEmployee();
      const empId = emp?.id || emp?.email || '';
      const result = await authService.pinLogin(empId, enteredPin);
      setIsLoading(false);

      if (result.success && result.data) {
        const isMobile = typeof window !== 'undefined' && window.innerWidth < 768;
        onAuthenticated(result.data, isMobile ? 'punch' : (result.data.role === 'ADMIN' ? 'dashboard' : 'punch'));
      } else {
        setErrorMessage(result.message || 'Incorrect PIN');
        setTimeout(() => setPinDigits([]), 500);
        if (result.pinNotSet) {
          // Account has no PIN on the server — sign in with password to set one
          setAuthMode('password');
          if (emp?.email) setIdentifier(emp.email);
        }
      }
    }
  };

  // Handle New PIN Setup
  const handleNewPinPress = async (digit: string) => {
    if (newPinDigits.length >= 4) return;
    const updated = [...newPinDigits, digit];
    setNewPinDigits(updated);

    if (updated.length === 4) {
      const pinStr = updated.join('');
      const emp = authService.getStoredEmployee() || rememberedEmployee || authService.getRememberedEmployee();
      if (emp) {
        setIsLoading(true);
        setErrorMessage(null);
        const saved = await authService.setPin(pinStr);
        setIsLoading(false);
        if (!saved.success) {
          setErrorMessage(saved.message);
          setTimeout(() => setNewPinDigits([]), 500);
          return;
        }
        const token = authService.getToken();
        if (token) authService.saveSession(token, emp, true);
        setIsSettingPin(false);
        setForcePinReset(false);
        setRememberedEmployee(emp);
        setAuthMode('pin');
        setSuccessMessage('Quick 4-Digit PIN configured! Entering portal...');
        const isMobile = typeof window !== 'undefined' && window.innerWidth < 768;
        setTimeout(() => {
          onAuthenticated(emp, isMobile ? 'punch' : (emp.role === 'ADMIN' ? 'dashboard' : 'punch'));
        }, 400);
      }
    }
  };

  const handleDeletePinDigit = () => {
    if (isSettingPin) {
      setNewPinDigits((prev) => prev.slice(0, -1));
    } else {
      setPinDigits((prev) => prev.slice(0, -1));
    }
  };

  const handleForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!forgotEmail.trim()) {
      setErrorMessage('Please enter your work email address.');
      return;
    }
    setIsLoading(true);
    setErrorMessage(null);
    try {
      const res = await fetch(`${API_BASE}/auth/forgot-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: forgotEmail.trim() }),
      });
      const data = await res.json();
      if (data.success) {
        setForgotSent(true);
      } else {
        setErrorMessage(data.message || 'Failed to send reset email.');
      }
    } catch {
      setErrorMessage('Could not connect to server. Please try again.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleSendRegistrationCode = async () => {
    const email = compAdminEmail.trim();
    if (!isValidEmail(email)) {
      setErrorMessage('Enter a valid work email address first.');
      return;
    }
    const suggestion = suggestEmailCorrection(email);
    if (suggestion && acceptedEmailAsIs !== email.toLowerCase()) {
      setErrorMessage(`"${email}" looks like a typo. Did you mean ${suggestion}?`);
      return;
    }
    setIsSendingCode(true);
    setErrorMessage(null);
    const res = await companyService.sendRegistrationCode(email, compAdminName.trim());
    setIsSendingCode(false);
    if (res.success) {
      setCompCodeSentTo(email.toLowerCase());
      setCompEmailCode('');
      setSuccessMessage(res.message);
    } else {
      setErrorMessage(res.message);
    }
  };

  const handleVerifyRegistrationCode = async () => {
    const email = compAdminEmail.trim().toLowerCase();
    if (!/^\d{6}$/.test(compEmailCode)) {
      setErrorMessage('Enter the 6-digit code from the email.');
      return;
    }
    setIsSendingCode(true);
    setErrorMessage(null);
    const res = await companyService.verifyRegistrationCode(email, compEmailCode);
    setIsSendingCode(false);
    if (res.success) {
      setCompVerifiedEmail(email);
      setSuccessMessage('Email verified. You can now register your company.');
    } else {
      setErrorMessage(res.message);
    }
  };

  const emailSuggestion = compAdminEmail.trim() ? suggestEmailCorrection(compAdminEmail) : null;
  const isCompEmailVerified = Boolean(compVerifiedEmail && compVerifiedEmail === compAdminEmail.trim().toLowerCase());

  const handleDetectRegisterGps = async () => {
    setIsDetectingGps(true);
    setErrorMessage(null);
    try {
      const pos = await getCurrentGpsPosition();
      setCompLat(pos.latitude.toFixed(8));
      setCompLng(pos.longitude.toFixed(8));
    } catch (err: any) {
      setErrorMessage(err?.message || 'Unable to detect GPS coordinates. You can enter them manually.');
    } finally {
      setIsDetectingGps(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-between selection:bg-teal-500 selection:text-white font-sans text-slate-900">

      {/* IFRAME DOMAIN MASKING DETECTED BANNER */}
      {typeof window !== 'undefined' && window.self !== window.top && (
        <div className="bg-gradient-to-r from-amber-600 via-orange-600 to-amber-700 text-white text-xs px-4 py-2.5 flex items-center justify-between shadow-md z-50">
          <div className="flex items-center gap-2">
            <span className="text-base"><StatusIcon name="pin" /></span>
            <span>
              <strong>GPS Blocked by Frame:</strong> You are opening from <code>thrmuniverse.in</code> inside an iframe. Open directly at <strong>hrms.thrmuniverse.in</strong> for full GPS.
            </span>
          </div>
          <a
            href={window.location.href}
            target="_top"
            className="bg-white text-amber-950 font-bold px-3 py-1.5 rounded-md text-xs hover:bg-amber-50 shrink-0 ml-3 shadow-sm transition-transform active:scale-95"
          >
            Open Direct Portal ↗
          </a>
        </div>
      )}

      {/* Main Container */}
      <div className="flex-1 flex items-center justify-center p-4 sm:p-6 lg:p-8">
        <div className="w-full max-w-sm md:max-w-3xl md:grid md:grid-cols-2 bg-white rounded-3xl border border-slate-200/80 shadow-xl overflow-hidden transition-all duration-300">
          {/* DESKTOP BRAND SIDEBAR */}
          <div className="hidden md:flex flex-col justify-between p-8 lg:p-10 bg-gradient-to-br from-teal-50/70 via-slate-50 to-white border-r border-slate-100">
            <div>
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-2xl bg-gradient-to-tr from-[#0D9488] to-teal-500 text-white font-black text-base flex items-center justify-center shadow-md shadow-teal-700/20">
                  TH
                </div>
                <div>
                  <span className="font-extrabold text-slate-900 tracking-tight text-lg">THRM</span>
                  <span className="text-xs text-teal-600 font-semibold block">
                    {rememberedEmployee && (authMode === 'pin' || isSettingPin)
                      ? 'Fast Device Access'
                      : portalType === 'company'
                      ? 'Company Administration'
                      : 'Employee Attendance'}
                  </span>
                </div>
              </div>

              <div className="mt-12 space-y-2">
                <h2 className="text-2xl font-bold text-slate-900 leading-snug">
                  {rememberedEmployee && authMode === 'pin'
                    ? 'Quick Device Unlock'
                    : isSettingPin
                    ? 'Setup 4-Digit PIN'
                    : portalType === 'company'
                    ? companyTab === 'register'
                      ? 'Register Your Company'
                      : 'Company Admin Sign In'
                    : 'Workplace Portal'}
                </h2>
                <p className="text-xs text-slate-500">
                  {rememberedEmployee && authMode === 'pin'
                    ? `This device is configured for ${rememberedEmployee.name}. Enter your 4-digit code to immediately access your dashboard.`
                    : isSettingPin
                    ? 'Set a 4-digit numeric code on this device so you never need to enter your email and password again.'
                    : portalType === 'company'
                    ? companyTab === 'register'
                      ? 'Register your organization, set your office coordinates, and enable self-service attendance for employees.'
                      : 'Sign in as the company owner or a director to manage employees, approvals, attendance and settings.'
                    : 'Sign in with your employee account to record attendance.'}
                </p>
              </div>

              <div className="mt-8 space-y-2.5">
                <div className="flex items-center gap-2.5 text-xs text-slate-700 bg-white/80 p-3 rounded-2xl border border-slate-200/60 shadow-xs">
                  <Building2 className="w-4 h-4 text-teal-600 shrink-0" />
                  <span className="font-semibold">
                    {portalType === 'company' ? 'Company Code & Workspace' : 'Configured Office Workspace'}
                  </span>
                </div>
                <div className="flex items-center gap-2.5 text-xs text-slate-700 bg-white/80 p-3 rounded-2xl border border-slate-200/60 shadow-xs">
                  <MapPin className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span className="font-semibold">Configurable GPS Geofence</span>
                </div>
                <div className="flex items-center gap-2.5 text-xs text-slate-700 bg-white/80 p-3 rounded-2xl border border-slate-200/60 shadow-xs">
                  <Smartphone className="w-4 h-4 text-teal-600 shrink-0" />
                  <span className="font-semibold">Quick 4-Digit Device Unlock</span>
                </div>
              </div>
            </div>

            <div className="pt-6 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-400">
              <span className="flex items-center gap-1">
                <Building2 className="w-3.5 h-3.5" />
                Multi-Policy HRMS
              </span>
            </div>
          </div>

          {/* FORM PANEL */}
          <div className="p-7 sm:p-9 flex flex-col justify-center space-y-5">
            
            {/* Mobile Brand Badge */}
            <div className="block md:hidden text-center space-y-2">
              <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-[#0D9488] via-teal-600 to-teal-400 text-white font-extrabold text-lg flex items-center justify-center mx-auto shadow-md shadow-teal-700/20">
                TH
              </div>
            </div>

            {/* PORTAL TYPE TOGGLE: Employee vs Company (only shown when signing in fresh with password) */}
            {(!rememberedEmployee || authMode === 'password') && !isSettingPin && (
              <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                <button
                  type="button"
                  onClick={() => {
                    setPortalType('employee');
                    setErrorMessage(null);
                    setSuccessMessage(null);
                  }}
                  className={`text-xs font-bold pb-1 transition-all cursor-pointer border-b-2 ${
                    portalType === 'employee'
                      ? 'border-teal-600 text-teal-700'
                      : 'border-transparent text-slate-400 hover:text-slate-700'
                  }`}
                >
                  Employee Portal
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setPortalType('company');
                    setErrorMessage(null);
                    setSuccessMessage(null);
                  }}
                  className={`text-xs font-bold pb-1 transition-all cursor-pointer border-b-2 ${
                    portalType === 'company'
                      ? 'border-teal-600 text-teal-700'
                      : 'border-transparent text-slate-400 hover:text-slate-700'
                  }`}
                >
                  Company / Admin
                </button>
              </div>
            )}

            {/* Error & Success Alerts */}
            {errorMessage && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{errorMessage}</span>
              </div>
            )}

            {successMessage && (
              <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-medium flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
                <span>{successMessage}</span>
              </div>
            )}

            {/* ======================================================== */}
            {/* VIEW A: COMPANY AUTH (Register Company or Sign In)     */}
            {/* ======================================================== */}
            {(!rememberedEmployee || authMode === 'password') && portalType === 'company' && !isSettingPin ? (
              <div className="space-y-4">
                
                {/* Company Tab Toggle: Register / Admin Sign In */}
                <div className="grid grid-cols-2 p-1 bg-slate-100 rounded-2xl text-xs font-semibold">
                  <button
                    type="button"
                    onClick={() => {
                      setCompanyTab('register');
                      setErrorMessage(null);
                      setSuccessMessage(null);
                    }}
                    className={`py-2 rounded-xl transition-all cursor-pointer ${
                      companyTab === 'register'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-500 hover:text-slate-900'
                    }`}
                  >
                    Register Company
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCompanyTab('signin');
                      setErrorMessage(null);
                      setSuccessMessage(null);
                    }}
                    className={`py-2 rounded-xl transition-all cursor-pointer ${
                      companyTab === 'signin'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-500 hover:text-slate-900'
                    }`}
                  >
                    Admin Sign In
                  </button>
                </div>

                {/* Subtitle */}
                <div>
                  <h1 className="text-xl font-bold text-slate-900 tracking-tight">
                    {companyTab === 'register' ? 'Register New Organization' : 'Company Admin Login'}
                  </h1>
                  <p className="text-xs text-slate-400 mt-0.5">
                    {companyTab === 'register'
                      ? 'Create company workspace & configure office GPS geofence'
                      : 'Sign in to manage company attendance and settings'}
                  </p>
                </div>

                {/* COMPANY REGISTER FORM */}
                {companyTab === 'register' ? (
                  <form onSubmit={handleCompanyRegister} className="space-y-3">
                    <div>
                      <div className="relative">
                        <Building2 className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          required
                          value={compName}
                          onChange={(e) => {
                            setCompName(e.target.value);
                            if (!compCode) {
                              setCompCode(e.target.value.replace(/[^a-zA-Z0-9]/g, '').toLowerCase().substring(0, 10));
                            }
                          }}
                          placeholder="Company / Organization Name"
                          className="w-full pl-10 pr-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-teal-500 outline-none font-medium transition-all"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div className="relative">
                        <input
                          type="text"
                          value={compCode}
                          onChange={(e) => setCompCode(e.target.value.toLowerCase().replace(/[^a-z0-9]/g, ''))}
                          placeholder="Company Code (e.g. acme)"
                          className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-teal-500 outline-none font-medium transition-all font-mono"
                        />
                      </div>
                      <div className="relative">
                        <Phone className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="tel"
                          inputMode="tel"
                          required
                          maxLength={16}
                          value={compPhone}
                          onChange={(e) => setCompPhone(sanitizePhoneInput(e.target.value))}
                          placeholder="Mobile Number"
                          className="w-full pl-8 pr-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-teal-500 outline-none font-medium transition-all"
                        />
                      </div>
                    </div>

                    <div>
                      <div className="relative">
                        <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          required
                          value={compAdminName}
                          onChange={(e) => setCompAdminName(e.target.value)}
                          placeholder="Admin Full Name (e.g. Founder / HR Head)"
                          className="w-full pl-10 pr-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-teal-500 outline-none font-medium transition-all"
                        />
                      </div>
                    </div>

                    <div>
                      <div className="relative">
                        <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                        <input
                          type="email"
                          required
                          value={compAdminEmail}
                          onChange={(e) => setCompAdminEmail(e.target.value)}
                          placeholder="Admin Work Email"
                          className="w-full pl-10 pr-24 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-teal-500 outline-none font-medium transition-all"
                        />
                        {isCompEmailVerified ? (
                          <span className="absolute right-2.5 top-1/2 -translate-y-1/2 inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700">
                            <CheckCircle2 className="w-3.5 h-3.5" /> Verified
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={handleSendRegistrationCode}
                            disabled={isSendingCode}
                            className="absolute right-1.5 top-1/2 -translate-y-1/2 px-2.5 py-1 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-[11px] font-bold cursor-pointer disabled:opacity-60"
                          >
                            {isSendingCode && !compCodeSentTo ? 'Sending…' : compCodeSentTo === compAdminEmail.trim().toLowerCase() ? 'Resend' : 'Send code'}
                          </button>
                        )}
                      </div>
                      {emailSuggestion && acceptedEmailAsIs !== compAdminEmail.trim().toLowerCase() && (
                        <div className="mt-1.5 px-2.5 py-1.5 rounded-lg bg-amber-50 border border-amber-200 text-[11px] text-amber-900 flex flex-wrap items-center gap-x-2 gap-y-1">
                          <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                          <span>Did you mean <strong>{emailSuggestion}</strong>?</span>
                          <button type="button" onClick={() => setCompAdminEmail(emailSuggestion)} className="font-bold text-teal-700 hover:underline cursor-pointer">
                            Use it
                          </button>
                          <button
                            type="button"
                            onClick={() => setAcceptedEmailAsIs(compAdminEmail.trim().toLowerCase())}
                            className="text-slate-500 hover:underline cursor-pointer"
                          >
                            Keep as typed
                          </button>
                        </div>
                      )}
                      {compCodeSentTo === compAdminEmail.trim().toLowerCase() && !isCompEmailVerified && (
                        <div className="mt-2 flex gap-2">
                          <input
                            type="text"
                            inputMode="numeric"
                            maxLength={6}
                            value={compEmailCode}
                            onChange={(e) => setCompEmailCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                            placeholder="6-digit code from email"
                            className="flex-1 px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-teal-500 outline-none font-mono tracking-widest"
                          />
                          <button
                            type="button"
                            onClick={handleVerifyRegistrationCode}
                            disabled={isSendingCode || compEmailCode.length !== 6}
                            className="px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                          >
                            Verify
                          </button>
                        </div>
                      )}
                    </div>

                    <div>
                      <div className="relative">
                        <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                        <input
                          type={showCompPassword ? 'text' : 'password'}
                          required
                          value={compAdminPassword}
                          onChange={(e) => setCompAdminPassword(e.target.value)}
                          placeholder="Admin Password"
                          className="w-full pl-10 pr-10 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-teal-500 outline-none font-medium transition-all"
                        />
                        <button
                          type="button"
                          onClick={() => setShowCompPassword(!showCompPassword)}
                          className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                        >
                          {showCompPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                      <p className="text-[10px] text-slate-400 mt-1 px-0.5">At least 8 characters, with letters and numbers.</p>
                    </div>

                    <div>
                      <div className="relative">
                        <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                        <input
                          type={showCompPassword ? 'text' : 'password'}
                          required
                          value={compConfirmPassword}
                          onChange={(e) => setCompConfirmPassword(e.target.value)}
                          placeholder="Confirm Admin Password"
                          className={`w-full pl-10 pr-4 py-2.5 bg-slate-50 border rounded-xl text-xs text-slate-900 placeholder:text-slate-400 focus:bg-white outline-none font-medium transition-all ${
                            compConfirmPassword && compConfirmPassword !== compAdminPassword ? 'border-rose-300 focus:border-rose-500' : 'border-slate-200 focus:border-teal-500'
                          }`}
                        />
                      </div>
                      {compConfirmPassword && compConfirmPassword !== compAdminPassword && (
                        <p className="text-[10px] text-rose-600 font-semibold mt-1 px-0.5">Passwords do not match.</p>
                      )}
                    </div>

                    {/* Office Location & Coordinates */}
                    <div className="space-y-1.5 pt-1">
                      <div className="flex items-center justify-between px-0.5">
                        <span className="text-[11px] font-semibold text-slate-600">Office Location & GPS</span>
                        <button
                          type="button"
                          onClick={handleDetectRegisterGps}
                          disabled={isDetectingGps}
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-teal-600 hover:text-teal-700 cursor-pointer disabled:opacity-50"
                        >
                          <Crosshair className="w-3 h-3" />
                          <span>{isDetectingGps ? 'Detecting...' : 'Detect Current GPS'}</span>
                        </button>
                      </div>

                      <div className="relative">
                        <MapPin className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={compAddress}
                          onChange={(e) => setCompAddress(e.target.value)}
                          placeholder="Office Address (e.g. Floor, Building, City)"
                          className="w-full pl-10 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-[11px] text-slate-800 placeholder:text-slate-400 focus:bg-white focus:border-teal-500 outline-none font-medium"
                        />
                      </div>

                      <div className="grid grid-cols-2 gap-2 text-[11px]">
                        <input
                          type="text"
                          inputMode="decimal"
                          value={compLat}
                          onChange={(e) => setCompLat(e.target.value.replace(/[^\d.-]/g, ''))}
                          placeholder="Latitude (e.g. 19.0760)"
                          className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl font-mono text-slate-800 placeholder:text-slate-400 outline-none focus:border-teal-500"
                        />
                        <input
                          type="text"
                          inputMode="decimal"
                          value={compLng}
                          onChange={(e) => setCompLng(e.target.value.replace(/[^\d.-]/g, ''))}
                          placeholder="Longitude (e.g. 72.8777)"
                          className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl font-mono text-slate-800 placeholder:text-slate-400 outline-none focus:border-teal-500"
                        />
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={isLoading}
                      className="w-full py-3 rounded-xl bg-gradient-to-r from-[#0D9488] to-teal-600 hover:from-teal-600 hover:to-teal-700 text-white font-bold text-xs shadow-md shadow-teal-700/20 active:scale-98 transition-all flex items-center justify-center gap-2 cursor-pointer mt-2"
                    >
                      <span>{isLoading ? 'Registering Company...' : 'Register Company & Set Geofence'}</span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  </form>
                ) : (
                  /* COMPANY ADMIN SIGN IN FORM */
                  <form onSubmit={handleCompanyLogin} className="space-y-4">
                    <div>
                      <div className="relative">
                        <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                        <input
                          type="email"
                          required
                          value={compLoginEmail}
                          onChange={(e) => setCompLoginEmail(e.target.value)}
                          placeholder="Company Admin Email"
                          className="w-full pl-10 pr-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-teal-500 outline-none font-medium transition-all"
                        />
                      </div>
                    </div>

                    <div>
                      <div className="relative">
                        <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                        <input
                          type={showCompLoginPassword ? 'text' : 'password'}
                          required
                          value={compLoginPassword}
                          onChange={(e) => setCompLoginPassword(e.target.value)}
                          placeholder="Admin Password"
                          className="w-full pl-10 pr-10 py-3 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-teal-500 outline-none font-medium transition-all"
                        />
                        <button
                          type="button"
                          onClick={() => setShowCompLoginPassword(!showCompLoginPassword)}
                          className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                        >
                          {showCompLoginPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>

                    <label className="flex items-center gap-2 text-[11px] text-slate-600 font-medium cursor-pointer select-none -mt-1">
                      <input
                        type="checkbox"
                        checked={rememberMe}
                        onChange={(e) => setRememberMe(e.target.checked)}
                        className="w-3.5 h-3.5 accent-teal-600 cursor-pointer"
                      />
                      Remember me on this device
                    </label>

                    <button
                      type="submit"
                      disabled={isLoading}
                      className="w-full py-3.5 rounded-xl bg-gradient-to-r from-[#0D9488] to-teal-600 hover:from-teal-600 hover:to-teal-700 text-white font-bold text-xs shadow-md shadow-teal-700/20 active:scale-98 transition-all flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <span>{isLoading ? 'Signing In...' : 'Sign In as Company Admin'}</span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  </form>
                )}

              </div>
            ) : (
              /* ======================================================== */
              /* VIEW B: EMPLOYEE AUTH (Sign In, Register, PIN Pad)       */
              /* ======================================================== */
              <div className="space-y-4">
                
                {/* Employee Provisioning Notice (shown only when signing in fresh with email/password) */}
                {(!rememberedEmployee || authMode === 'password') && !isSettingPin && (
                  <div className="p-3 bg-teal-50/80 border border-teal-100 rounded-2xl flex items-start gap-2.5 text-xs text-teal-950">
                    <ShieldCheck className="w-4 h-4 text-teal-600 shrink-0 mt-0.5" />
                    <div>
                      <span className="font-bold block text-teal-900">Company-Provisioned Accounts</span>
                      <span className="text-teal-800/90 text-[11px] leading-relaxed block mt-0.5">
                        Employee accounts are registered by your company HR/Admin according to your position and workplace policy tier. Please sign in below.
                      </span>
                    </div>
                  </div>
                )}

                {/* Subtitle */}
                <div>
                  <h1 className="text-xl font-bold text-slate-900 tracking-tight">
                    {isSettingPin
                      ? 'Create 4-Digit Quick PIN'
                      : authMode === 'pin' && rememberedEmployee
                      ? `Welcome, ${rememberedEmployee.name.split(' ')[0]}!`
                      : 'Employee Sign In'}
                  </h1>
                  <p className="text-xs text-slate-400 mt-0.5">
                    {isSettingPin
                      ? 'Set a 4-digit code once for instant unlock on this device'
                      : authMode === 'pin' && rememberedEmployee
                      ? 'Enter your 4-digit code to sign in'
                      : 'Enter credentials to mark attendance'}
                  </p>
                </div>

                {/* FLOW 1: SET PIN */}
                {isSettingPin ? (
                  <div className="space-y-6 text-center">
                    {rememberedEmployee && (
                      <div className="flex flex-col items-center gap-1 -mt-1">
                        <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-[#0D9488] via-teal-600 to-teal-500 text-white font-extrabold text-sm flex items-center justify-center shadow-md shadow-teal-700/20">
                          {rememberedEmployee.avatarText || rememberedEmployee.name.substring(0, 2).toUpperCase()}
                        </div>
                        <div>
                          <h3 className="font-bold text-slate-900 text-sm">{rememberedEmployee.name}</h3>
                          <p className="text-[11px] text-teal-600 font-semibold">
                            {rememberedEmployee.role === 'ADMIN' ? 'Company Administrator' : rememberedEmployee.employeeCode}
                          </p>
                        </div>
                      </div>
                    )}

                    <div className="flex justify-center gap-3">
                      {[0, 1, 2, 3].map((idx) => (
                        <div
                          key={idx}
                          className={`w-4 h-4 rounded-full border-2 transition-all ${
                            newPinDigits[idx]
                              ? 'border-teal-600 bg-teal-600 scale-110'
                              : 'border-slate-300 bg-slate-100'
                          }`}
                        />
                      ))}
                    </div>

                    <div className="grid grid-cols-3 gap-3 max-w-[240px] mx-auto">
                      {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
                        <button
                          key={digit}
                          type="button"
                          onClick={() => handleNewPinPress(digit)}
                          className="py-3 rounded-2xl bg-slate-50 hover:bg-teal-50 active:bg-teal-100 text-slate-800 font-bold text-lg border border-slate-200/80 transition-all cursor-pointer"
                        >
                          {digit}
                        </button>
                      ))}
                      <div />
                      <button
                        type="button"
                        onClick={() => handleNewPinPress('0')}
                        className="py-3 rounded-2xl bg-slate-50 hover:bg-teal-50 active:bg-teal-100 text-slate-800 font-bold text-lg border border-slate-200/80 transition-all cursor-pointer"
                      >
                        0
                      </button>
                      <button
                        type="button"
                        onClick={handleDeletePinDigit}
                        className="py-3 rounded-2xl bg-slate-50 hover:bg-rose-50 text-slate-500 hover:text-rose-600 flex items-center justify-center border border-slate-200/80 transition-all cursor-pointer"
                      >
                        <Delete className="w-5 h-5" />
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        authService.clearRememberedEmployee();
                        setRememberedEmployee(null);
                        setAuthMode('password');
                        setIsSettingPin(false);
                        setForcePinReset(false);
                        setPinDigits([]);
                        setNewPinDigits([]);
                        setIdentifier('');
                        setPassword('');
                        setErrorMessage(null);
                        setSuccessMessage(null);
                      }}
                      className="text-xs text-slate-400 hover:text-slate-600 underline cursor-pointer"
                    >
                      Use a different account
                    </button>
                  </div>
                ) : authMode === 'pin' && rememberedEmployee ? (
                  /* FLOW 2: PIN UNLOCK */
                  <div className="space-y-5 text-center">
                    {/* User Profile Badge */}
                    <div className="flex flex-col items-center gap-1.5 -mt-1">
                      <div className="w-13 h-13 rounded-2xl bg-gradient-to-tr from-[#0D9488] via-teal-600 to-teal-500 text-white font-extrabold text-base flex items-center justify-center shadow-md shadow-teal-700/20">
                        {rememberedEmployee.avatarText || rememberedEmployee.name.substring(0, 2).toUpperCase()}
                      </div>
                      <div>
                        <h3 className="font-bold text-slate-900 text-sm leading-snug">{rememberedEmployee.name}</h3>
                        <p className="text-[11px] text-slate-400 font-medium">
                          {rememberedEmployee.role === 'ADMIN' ? 'Company Administrator' : (rememberedEmployee.employeeCode + (rememberedEmployee.designation ? ` • ${rememberedEmployee.designation}` : ''))}
                        </p>
                      </div>
                    </div>

                    <div className="flex justify-center gap-3">
                      {[0, 1, 2, 3].map((idx) => (
                        <div
                          key={idx}
                          className={`w-4 h-4 rounded-full border-2 transition-all ${
                            pinDigits[idx]
                              ? 'border-teal-600 bg-teal-600 scale-110'
                              : 'border-slate-300 bg-slate-100'
                          }`}
                        />
                      ))}
                    </div>

                    <div className="grid grid-cols-3 gap-3 max-w-[240px] mx-auto">
                      {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
                        <button
                          key={digit}
                          type="button"
                          disabled={isLoading}
                          onClick={() => handlePinPress(digit)}
                          className="py-3 rounded-2xl bg-slate-50 hover:bg-teal-50 active:bg-teal-100 text-slate-800 font-bold text-lg border border-slate-200/80 transition-all cursor-pointer"
                        >
                          {digit}
                        </button>
                      ))}
                      <div />
                      <button
                        type="button"
                        disabled={isLoading}
                        onClick={() => handlePinPress('0')}
                        className="py-3 rounded-2xl bg-slate-50 hover:bg-teal-50 active:bg-teal-100 text-slate-800 font-bold text-lg border border-slate-200/80 transition-all cursor-pointer"
                      >
                        0
                      </button>
                      <button
                        type="button"
                        disabled={isLoading}
                        onClick={handleDeletePinDigit}
                        className="py-3 rounded-2xl bg-slate-50 hover:bg-rose-50 text-slate-500 hover:text-rose-600 flex items-center justify-center border border-slate-200/80 transition-all cursor-pointer"
                      >
                        <Delete className="w-5 h-5" />
                      </button>
                    </div>

                    <div className="flex items-center justify-center gap-4 text-xs pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          setAuthMode('password');
                          if (rememberedEmployee.email) {
                            setIdentifier(rememberedEmployee.email);
                          }
                          setErrorMessage(null);
                        }}
                        className="text-teal-600 font-semibold hover:underline cursor-pointer"
                      >
                        Use Password
                      </button>
                      <span className="text-slate-300">•</span>
                      <button
                        type="button"
                        onClick={() => {
                          setForcePinReset(true);
                          setAuthMode('password');
                          if (rememberedEmployee.role === 'ADMIN') {
                            setPortalType('company');
                            setCompanyTab('signin');
                            setCompLoginEmail(rememberedEmployee.email || '');
                          } else {
                            setPortalType('employee');
                            if (rememberedEmployee.email) setIdentifier(rememberedEmployee.email);
                          }
                          setPinDigits([]);
                          setErrorMessage(null);
                          setSuccessMessage('Forgot your PIN? Sign in with your password and you can set a new 4-digit PIN.');
                        }}
                        className="text-teal-600 font-semibold hover:underline cursor-pointer"
                      >
                        Forgot PIN?
                      </button>
                      <span className="text-slate-300">•</span>
                      <button
                        type="button"
                        onClick={() => {
                          authService.clearRememberedEmployee();
                          setRememberedEmployee(null);
                          setAuthMode('password');
                          setIsSettingPin(false);
                          setPinDigits([]);
                          setNewPinDigits([]);
                          setIdentifier('');
                          setPassword('');
                          setErrorMessage(null);
                          setSuccessMessage(null);
                        }}
                        className="text-slate-400 hover:text-slate-600 cursor-pointer"
                      >
                        Switch Account
                      </button>
                    </div>
                  </div>
                ) : (
                  /* FLOW 3: EMPLOYEE SIGN IN WITH PASSWORD */
                  <>
                    <form onSubmit={handlePasswordLogin} className="space-y-4">
                    <div>
                      <div className="relative">
                        <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          required
                          value={identifier}
                          onChange={(e) => setIdentifier(e.target.value)}
                          placeholder="Work Email or Employee ID (e.g. THRM-0001)"
                          className="w-full pl-10 pr-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-teal-500 outline-none font-medium transition-all"
                        />
                      </div>
                    </div>

                    <div>
                      <div className="relative">
                        <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                        <input
                          type={showPassword ? 'text' : 'password'}
                          required
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder="Password"
                          className="w-full pl-10 pr-10 py-3 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-teal-500 outline-none font-medium transition-all"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword(!showPassword)}
                          className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                        >
                          {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>

                    {/* Remember me + Forgot Password */}
                    <div className="flex items-center justify-between -mt-2">
                      <label className="flex items-center gap-2 text-[11px] text-slate-600 font-medium cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={rememberMe}
                          onChange={(e) => setRememberMe(e.target.checked)}
                          className="w-3.5 h-3.5 accent-teal-600 cursor-pointer"
                        />
                        Remember me
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          setShowForgotPassword(true);
                          setForgotEmail(identifier.includes('@') ? identifier : '');
                          setForgotSent(false);
                          setErrorMessage(null);
                        }}
                        className="text-[11px] text-teal-600 font-semibold hover:underline cursor-pointer"
                      >
                        Forgot Password?
                      </button>
                    </div>

                    <button
                      type="submit"
                      disabled={isLoading}
                      className="w-full py-3.5 rounded-xl bg-gradient-to-r from-[#0D9488] to-teal-600 hover:from-teal-600 hover:to-teal-700 text-white font-bold text-xs shadow-md shadow-teal-700/20 active:scale-98 transition-all flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <span>{isLoading ? 'Signing In...' : 'Sign In'}</span>
                      <ArrowRight className="w-4 h-4" />
                    </button>

                    <div className="text-center pt-2 space-y-2">
                      {rememberedEmployee && authService.hasPinConfigured() && (
                        <button
                          type="button"
                          onClick={() => {
                            setAuthMode('pin');
                            setForcePinReset(false);
                            setErrorMessage(null);
                            setSuccessMessage(null);
                          }}
                          className="text-xs text-teal-700 font-semibold hover:underline block mx-auto cursor-pointer"
                        >
                          Unlock with 4-Digit PIN instead →
                        </button>
                      )}
                      <p className="text-[11px] text-slate-400">
                        Don't have login credentials?{' '}
                        <span className="text-slate-600 font-medium">
                          Contact your HR / Admin to onboard your employee profile.
                        </span>
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          setPortalType('company');
                          setCompanyTab('signin');
                          setErrorMessage(null);
                        }}
                        className="text-[11px] text-teal-600 font-semibold hover:underline block mx-auto cursor-pointer"
                      >
                        Company Admin Login / Organization Portal →
                      </button>
                    </div>
                  </form>

                  {/* ── FORGOT PASSWORD MODAL ── */}
                  {showForgotPassword && (
                    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-sm">
                      <div className="w-full max-w-sm bg-white rounded-3xl border border-slate-200 shadow-2xl p-7 space-y-5">
                        <div className="flex items-center gap-3">
                          <div className="w-9 h-9 rounded-xl bg-teal-50 flex items-center justify-center">
                            <KeyRound className="w-4 h-4 text-teal-600" />
                          </div>
                          <div>
                            <h3 className="font-bold text-slate-900 text-sm">Reset Password</h3>
                            <p className="text-[11px] text-slate-400">We'll email you a secure reset link</p>
                          </div>
                        </div>

                        {forgotSent ? (
                          <div className="space-y-4 text-center py-2">
                            <div className="w-12 h-12 rounded-full bg-emerald-50 flex items-center justify-center mx-auto">
                              <CheckCircle2 className="w-6 h-6 text-emerald-500" />
                            </div>
                            <div>
                              <p className="text-sm font-bold text-slate-900">Check your inbox</p>
                              <p className="text-xs text-slate-500 mt-1">
                                If <strong>{forgotEmail}</strong> is registered, a reset link has been sent. It expires in 1 hour.
                              </p>
                            </div>
                            <button
                              onClick={() => { setShowForgotPassword(false); setForgotSent(false); setErrorMessage(null); }}
                              className="w-full py-2.5 rounded-xl bg-slate-100 text-slate-700 font-semibold text-xs cursor-pointer hover:bg-slate-200 transition-all"
                            >
                              Back to Sign In
                            </button>
                          </div>
                        ) : (
                          <form onSubmit={handleForgotPassword} className="space-y-4">
                            {errorMessage && (
                              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium flex items-center gap-2">
                                <AlertCircle className="w-4 h-4 shrink-0" /><span>{errorMessage}</span>
                              </div>
                            )}
                            <div className="relative">
                              <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                              <input
                                type="email"
                                required
                                value={forgotEmail}
                                onChange={(e) => setForgotEmail(e.target.value)}
                                placeholder="Your work email address"
                                className="w-full pl-10 pr-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-teal-500 outline-none font-medium transition-all"
                              />
                            </div>
                            <button
                              type="submit"
                              disabled={isLoading}
                              className="w-full py-3 rounded-xl bg-gradient-to-r from-[#0D9488] to-teal-600 text-white font-bold text-xs flex items-center justify-center gap-2 cursor-pointer transition-all"
                            >
                              <span>{isLoading ? 'Sending...' : 'Send Reset Link'}</span>
                              <ArrowRight className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => { setShowForgotPassword(false); setErrorMessage(null); }}
                              className="w-full py-2 text-xs text-slate-400 hover:text-slate-600 cursor-pointer"
                            >
                              Cancel
                            </button>
                          </form>
                        )}
                      </div>
                    </div>
                  )}
                  </>
                )}

              </div>
            )}

          </div>
        </div>
      </div>

      {/* Subtle Footer */}
      <div className="text-center text-[11px] text-slate-400 py-2">
        THRM Workplace Attendance • Configurable Multi-Company HRMS
      </div>
    </div>
  );
};