import React, { useState } from 'react';
import { 
  Lock, 
  Mail, 
  User,
  Briefcase,
  Building2,
  ArrowRight, 
  Eye, 
  EyeOff, 
  Delete,
  AlertCircle,
  Smartphone,
  MapPin,
  KeyRound,
  Monitor,
  CheckCircle2,
  Phone
} from 'lucide-react';
import { authService, type AuthenticatedEmployee } from '../../services/authService';
import { companyService } from '../../services/companyService';

interface EmployeeAuthPageProps {
  onAuthenticated: (employee: AuthenticatedEmployee, initialView?: 'dashboard' | 'punch' | 'config') => void;
}

export const EmployeeAuthPage: React.FC<EmployeeAuthPageProps> = ({ onAuthenticated }) => {
  const [rememberedEmployee, setRememberedEmployee] = useState<AuthenticatedEmployee | null>(() => {
    const stored = authService.getStoredEmployee();
    const token = authService.getToken();
    return stored && token ? stored : null;
  });

  // Portal Mode: 'employee' or 'company'
  const [portalType, setPortalType] = useState<'employee' | 'company'>('employee');

  // Employee Tabs: 'signin' | 'register'
  const [activeTab, setActiveTab] = useState<'signin' | 'register'>('signin');

  // Company Tabs: 'register' | 'signin'
  const [companyTab, setCompanyTab] = useState<'register' | 'signin'>('register');

  // Employee Sign In mode: password or PIN
  const [authMode, setAuthMode] = useState<'password' | 'pin'>(() => {
    const stored = authService.getStoredEmployee();
    const token = authService.getToken();
    return stored && token ? 'pin' : 'password';
  });

  // Device view preview (Desktop / Mobile switcher)
  const [previewMode, setPreviewMode] = useState<'auto' | 'mobile' | 'desktop'>('auto');

  // Employee Sign In State
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // Employee Register State
  const [regName, setRegName] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regDepartment, setRegDepartment] = useState('');
  const [regDesignation, setRegDesignation] = useState('');
  const [regPin, setRegPin] = useState('');
  const [showRegPassword, setShowRegPassword] = useState(false);

  // Company Register State
  const [compName, setCompName] = useState('');
  const [compCode, setCompCode] = useState('');
  const [compAdminName, setCompAdminName] = useState('');
  const [compAdminEmail, setCompAdminEmail] = useState('');
  const [compAdminPassword, setCompAdminPassword] = useState('');
  const [compPhone, setCompPhone] = useState('');
  const [compAddress, setCompAddress] = useState('1st FLR OFFICE NO-02, SEASONS HARMONY, NR AYUSH NX, KALYAN WEST, Kalyan West, Maharashtra 421301');
  const [compLat, setCompLat] = useState('19.25467392');
  const [compLng, setCompLng] = useState('73.12683299');
  const [showCompPassword, setShowCompPassword] = useState(false);

  // Company Sign In State
  const [compLoginEmail, setCompLoginEmail] = useState('');
  const [compLoginPassword, setCompLoginPassword] = useState('');
  const [showCompLoginPassword, setShowCompLoginPassword] = useState(false);

  // Quick PIN Pad state
  const [pinDigits, setPinDigits] = useState<string[]>([]);
  const [isSettingPin, setIsSettingPin] = useState(false);
  const [newPinDigits, setNewPinDigits] = useState<string[]>([]);

  // Feedback & Status
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  // 1. Handle Employee Login
  const handlePasswordLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!identifier.trim() || !password) {
      setErrorMessage('Please enter both email and password.');
      return;
    }

    setIsLoading(true);
    setErrorMessage(null);

    const result = await authService.login(identifier.trim(), password);
    setIsLoading(false);

    if (result.success && result.data) {
      if (!authService.hasPinConfigured()) {
        setRememberedEmployee(result.data);
        setIsSettingPin(true);
      } else {
        onAuthenticated(result.data);
      }
    } else {
      setErrorMessage(result.message);
    }
  };

  // 2. Handle Employee Register
  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!regName.trim() || !regEmail.trim() || !regPassword) {
      setErrorMessage('Name, work email, and password are required.');
      return;
    }

    if (regPin && regPin.length !== 4) {
      setErrorMessage('Quick PIN must be exactly 4 digits.');
      return;
    }

    setIsLoading(true);
    setErrorMessage(null);

    const result = await authService.register({
      name: regName.trim(),
      email: regEmail.trim(),
      password: regPassword,
      department: regDepartment.trim() || 'General',
      designation: regDesignation.trim() || 'Employee',
      pin: regPin.trim() || undefined,
    });

    setIsLoading(false);

    if (result.success && result.data) {
      onAuthenticated(result.data);
    } else {
      setErrorMessage(result.message);
    }
  };

  // 3. Handle Company Registration
  const handleCompanyRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!compName.trim() || !compAdminEmail.trim() || !compAdminPassword || !compAdminName.trim()) {
      setErrorMessage('Company name, admin name, admin work email, and password are required.');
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
      phone: compPhone.trim() || undefined,
      address: compAddress.trim(),
      latitude: compLat ? Number(compLat) : undefined,
      longitude: compLng ? Number(compLng) : undefined,
      radiusMeters: 150,
    });

    setIsLoading(false);

    if (result.success && result.admin && result.company) {
      setSuccessMessage(`Company "${result.company.name}" registered! Opening workplace configuration...`);
      const adminEmployee: AuthenticatedEmployee = {
        id: result.admin.id,
        employeeCode: 'ADMIN',
        name: result.admin.name,
        email: result.admin.email,
        phone: compPhone || '',
        department: 'Management',
        designation: 'Company Owner & Admin',
        avatarText: result.admin.name.split(' ').map((n) => n[0]).join('').substring(0, 2).toUpperCase(),
        companyId: result.company.id,
        role: 'ADMIN',
      };
      const token = companyService.getToken() || '';
      authService.saveSession(token, adminEmployee);
      setTimeout(() => {
        onAuthenticated(adminEmployee, 'config');
      }, 600);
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

    const result = await companyService.loginCompany(compLoginEmail.trim(), compLoginPassword);
    setIsLoading(false);

    if (result.success && result.admin && result.company) {
      const adminEmployee: AuthenticatedEmployee = {
        id: result.admin.id,
        employeeCode: 'ADMIN',
        name: result.admin.name,
        email: result.admin.email,
        phone: '',
        department: 'Management',
        designation: 'Company Owner & Admin',
        avatarText: result.admin.name.split(' ').map((n) => n[0]).join('').substring(0, 2).toUpperCase(),
        companyId: result.company.id,
        role: 'ADMIN',
      };
      const token = companyService.getToken() || '';
      authService.saveSession(token, adminEmployee);
      onAuthenticated(adminEmployee, 'config');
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

      const empId = rememberedEmployee?.id || '';
      const result = await authService.pinLogin(empId, enteredPin);
      setIsLoading(false);

      if (result.success && result.data) {
        onAuthenticated(result.data);
      } else {
        setErrorMessage(result.message || 'Incorrect PIN');
        setTimeout(() => setPinDigits([]), 500);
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
      if (rememberedEmployee) {
        await authService.setPin(rememberedEmployee.id, pinStr);
        onAuthenticated(rememberedEmployee);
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

  const isForcedMobile = previewMode === 'mobile';
  const isForcedDesktop = previewMode === 'desktop';

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-between p-4 sm:p-6 lg:p-8 selection:bg-teal-500 selection:text-white font-sans text-slate-900">
      
      {/* Top Device View Switcher */}
      <div className="flex justify-end max-w-4xl mx-auto w-full pb-2">
        <div className="inline-flex items-center gap-1 bg-white border border-slate-200/80 rounded-full p-1 shadow-xs text-xs">
          <button
            type="button"
            onClick={() => setPreviewMode('auto')}
            className={`px-3 py-1 rounded-full font-medium transition-all cursor-pointer ${
              previewMode === 'auto'
                ? 'bg-teal-600 text-white shadow-xs'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            Auto View
          </button>
          <button
            type="button"
            onClick={() => setPreviewMode('desktop')}
            className={`flex items-center gap-1.5 px-3 py-1 rounded-full font-medium transition-all cursor-pointer ${
              isForcedDesktop
                ? 'bg-teal-600 text-white shadow-xs'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <Monitor className="w-3.5 h-3.5" />
            <span>Desktop</span>
          </button>
          <button
            type="button"
            onClick={() => setPreviewMode('mobile')}
            className={`flex items-center gap-1.5 px-3 py-1 rounded-full font-medium transition-all cursor-pointer ${
              isForcedMobile
                ? 'bg-teal-600 text-white shadow-xs'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <Smartphone className="w-3.5 h-3.5" />
            <span>Mobile</span>
          </button>
        </div>
      </div>

      {/* Main Container */}
      <div className="flex-1 flex items-center justify-center">
        <div
          className={`w-full bg-white rounded-3xl border border-slate-200/80 shadow-xl overflow-hidden transition-all duration-300 ${
            isForcedMobile
              ? 'max-w-sm'
              : isForcedDesktop
              ? 'max-w-3xl grid grid-cols-2'
              : 'max-w-sm md:max-w-3xl md:grid md:grid-cols-2'
          }`}
        >
          {/* DESKTOP BRAND SIDEBAR */}
          <div
            className={`flex-col justify-between p-8 lg:p-10 bg-gradient-to-br from-teal-50/70 via-slate-50 to-white border-r border-slate-100 ${
              isForcedMobile
                ? 'hidden'
                : isForcedDesktop
                ? 'flex'
                : 'hidden md:flex'
            }`}
          >
            <div>
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-2xl bg-gradient-to-tr from-[#0D9488] to-teal-500 text-white font-black text-base flex items-center justify-center shadow-md shadow-teal-700/20">
                  TH
                </div>
                <div>
                  <span className="font-extrabold text-slate-900 tracking-tight text-lg">THRM</span>
                  <span className="text-xs text-teal-600 font-semibold block">
                    {portalType === 'company' ? 'Company Administration' : 'Employee Attendance'}
                  </span>
                </div>
              </div>

              <div className="mt-12 space-y-2">
                <h2 className="text-2xl font-bold text-slate-900 leading-snug">
                  {portalType === 'company' ? 'Register Your Company' : 'Workplace Portal'}
                </h2>
                <p className="text-xs text-slate-500">
                  {portalType === 'company'
                    ? 'Register your organization, set your office coordinates, and enable self-service attendance for employees.'
                    : 'Register or sign in with your employee account to record attendance.'}
                </p>
              </div>

              <div className="mt-8 space-y-2.5">
                <div className="flex items-center gap-2.5 text-xs text-slate-700 bg-white/80 p-3 rounded-2xl border border-slate-200/60 shadow-xs">
                  <Building2 className="w-4 h-4 text-teal-600 shrink-0" />
                  <span className="font-semibold">
                    {portalType === 'company' ? 'Company Code & Workspace' : 'Indiranagar & Kalyan Hubs'}
                  </span>
                </div>
                <div className="flex items-center gap-2.5 text-xs text-slate-700 bg-white/80 p-3 rounded-2xl border border-slate-200/60 shadow-xs">
                  <MapPin className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span className="font-semibold">150m Office GPS Geofence</span>
                </div>
                <div className="flex items-center gap-2.5 text-xs text-slate-700 bg-white/80 p-3 rounded-2xl border border-slate-200/60 shadow-xs">
                  <Smartphone className="w-4 h-4 text-teal-600 shrink-0" />
                  <span className="font-semibold">Anti-Proxy 1-Device Rule</span>
                </div>
              </div>
            </div>

            <div className="pt-6 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-400">
              <span className="flex items-center gap-1">
                <Building2 className="w-3.5 h-3.5" />
                Seasons Harmony, Kalyan
              </span>
              <span className="text-emerald-600 font-medium">● MySQL Connected</span>
            </div>
          </div>

          {/* FORM PANEL */}
          <div className="p-7 sm:p-9 flex flex-col justify-center space-y-5">
            
            {/* Mobile Brand Badge */}
            <div
              className={`text-center space-y-2 ${
                isForcedMobile
                  ? 'block'
                  : isForcedDesktop
                  ? 'hidden'
                  : 'block md:hidden'
              }`}
            >
              <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-[#0D9488] via-teal-600 to-teal-400 text-white font-extrabold text-lg flex items-center justify-center mx-auto shadow-md shadow-teal-700/20">
                TH
              </div>
            </div>

            {/* PORTAL TYPE TOGGLE: Employee vs Company */}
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
                Company Auth
              </button>
            </div>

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
            {portalType === 'company' ? (
              <div className="space-y-4">
                
                {/* Company Tab Toggle: Register / Admin Sign In */}
                <div className="grid grid-cols-2 p-1 bg-slate-100 rounded-2xl text-xs font-semibold">
                  <button
                    type="button"
                    onClick={() => {
                      setCompanyTab('register');
                      setErrorMessage(null);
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
                          value={compPhone}
                          onChange={(e) => setCompPhone(e.target.value)}
                          placeholder="Phone (Optional)"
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
                          className="w-full pl-10 pr-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-teal-500 outline-none font-medium transition-all"
                        />
                      </div>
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
                    </div>

                    {/* Office Location & Coordinates */}
                    <div className="space-y-1.5 pt-1">
                      <div className="relative">
                        <MapPin className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={compAddress}
                          onChange={(e) => setCompAddress(e.target.value)}
                          placeholder="Office Address"
                          className="w-full pl-10 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-[11px] text-slate-800 focus:bg-white focus:border-teal-500 outline-none font-medium"
                        />
                      </div>

                      <div className="grid grid-cols-2 gap-2 text-[11px]">
                        <input
                          type="text"
                          value={compLat}
                          onChange={(e) => setCompLat(e.target.value)}
                          placeholder="Latitude"
                          className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl font-mono text-slate-800 outline-none focus:border-teal-500"
                        />
                        <input
                          type="text"
                          value={compLng}
                          onChange={(e) => setCompLng(e.target.value)}
                          placeholder="Longitude"
                          className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl font-mono text-slate-800 outline-none focus:border-teal-500"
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
                
                {/* Employee Tab Toggle: Sign In / Register (When not in PIN mode) */}
                {authMode !== 'pin' && !isSettingPin && (
                  <div className="grid grid-cols-2 p-1 bg-slate-100 rounded-2xl text-xs font-semibold">
                    <button
                      type="button"
                      onClick={() => {
                        setActiveTab('signin');
                        setErrorMessage(null);
                      }}
                      className={`py-2 rounded-xl transition-all cursor-pointer ${
                        activeTab === 'signin'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-500 hover:text-slate-900'
                      }`}
                    >
                      Sign In
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveTab('register');
                        setErrorMessage(null);
                      }}
                      className={`py-2 rounded-xl transition-all cursor-pointer ${
                        activeTab === 'register'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-500 hover:text-slate-900'
                      }`}
                    >
                      Register
                    </button>
                  </div>
                )}

                {/* Subtitle */}
                <div>
                  <h1 className="text-xl font-bold text-slate-900 tracking-tight">
                    {isSettingPin
                      ? 'Create 4-Digit PIN'
                      : authMode === 'pin'
                      ? 'Enter PIN'
                      : activeTab === 'register'
                      ? 'Register Account'
                      : 'Sign In'}
                  </h1>
                  <p className="text-xs text-slate-400 mt-0.5">
                    {isSettingPin
                      ? 'Set 4 digits for instant unlock next time'
                      : authMode === 'pin'
                      ? 'Enter your 4-digit PIN'
                      : activeTab === 'register'
                      ? 'Create credentials to bind your personal device'
                      : 'Enter credentials to record attendance'}
                  </p>
                </div>

                {/* FLOW 1: SET PIN */}
                {isSettingPin ? (
                  <div className="space-y-6 text-center">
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
                      onClick={() => rememberedEmployee && onAuthenticated(rememberedEmployee)}
                      className="text-xs text-slate-400 hover:text-slate-600 underline cursor-pointer"
                    >
                      Skip PIN Setup
                    </button>
                  </div>
                ) : authMode === 'pin' && rememberedEmployee ? (
                  /* FLOW 2: PIN UNLOCK */
                  <div className="space-y-6 text-center">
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
                          setActiveTab('signin');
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
                          authService.logout();
                          setRememberedEmployee(null);
                          setAuthMode('password');
                          setActiveTab('signin');
                        }}
                        className="text-slate-400 hover:text-slate-600 cursor-pointer"
                      >
                        Switch Account
                      </button>
                    </div>
                  </div>
                ) : activeTab === 'register' ? (
                  /* FLOW 3: REGISTER NEW EMPLOYEE */
                  <form onSubmit={handleRegister} className="space-y-3">
                    <div>
                      <div className="relative">
                        <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          required
                          value={regName}
                          onChange={(e) => setRegName(e.target.value)}
                          placeholder="Full Name (e.g. Rahul Verma)"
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
                          value={regEmail}
                          onChange={(e) => setRegEmail(e.target.value)}
                          placeholder="Work Email"
                          className="w-full pl-10 pr-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-teal-500 outline-none font-medium transition-all"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div className="relative">
                        <Building2 className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={regDepartment}
                          onChange={(e) => setRegDepartment(e.target.value)}
                          placeholder="Department"
                          className="w-full pl-9 pr-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-teal-500 outline-none font-medium transition-all"
                        />
                      </div>
                      <div className="relative">
                        <Briefcase className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={regDesignation}
                          onChange={(e) => setRegDesignation(e.target.value)}
                          placeholder="Designation"
                          className="w-full pl-9 pr-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-teal-500 outline-none font-medium transition-all"
                        />
                      </div>
                    </div>

                    <div>
                      <div className="relative">
                        <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                        <input
                          type={showRegPassword ? 'text' : 'password'}
                          required
                          value={regPassword}
                          onChange={(e) => setRegPassword(e.target.value)}
                          placeholder="Password"
                          className="w-full pl-10 pr-10 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-teal-500 outline-none font-medium transition-all"
                        />
                        <button
                          type="button"
                          onClick={() => setShowRegPassword(!showRegPassword)}
                          className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                        >
                          {showRegPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>

                    <div>
                      <div className="relative">
                        <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                        <input
                          type="password"
                          maxLength={4}
                          value={regPin}
                          onChange={(e) => setRegPin(e.target.value.replace(/\D/g, ''))}
                          placeholder="Optional 4-Digit Quick PIN"
                          className="w-full pl-10 pr-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-teal-500 outline-none font-medium transition-all"
                        />
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={isLoading}
                      className="w-full py-3 rounded-xl bg-gradient-to-r from-[#0D9488] to-teal-600 hover:from-teal-600 hover:to-teal-700 text-white font-bold text-xs shadow-md shadow-teal-700/20 active:scale-98 transition-all flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <span>{isLoading ? 'Creating Account...' : 'Register & Bind Device'}</span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  </form>
                ) : (
                  /* FLOW 4: SIGN IN WITH PASSWORD */
                  <form onSubmit={handlePasswordLogin} className="space-y-4">
                    <div>
                      <div className="relative">
                        <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          required
                          value={identifier}
                          onChange={(e) => setIdentifier(e.target.value)}
                          placeholder="Work Email or Employee ID"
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

                    <button
                      type="submit"
                      disabled={isLoading}
                      className="w-full py-3.5 rounded-xl bg-gradient-to-r from-[#0D9488] to-teal-600 hover:from-teal-600 hover:to-teal-700 text-white font-bold text-xs shadow-md shadow-teal-700/20 active:scale-98 transition-all flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <span>{isLoading ? 'Signing In...' : 'Sign In'}</span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  </form>
                )}

              </div>
            )}

          </div>
        </div>
      </div>

      {/* Subtle Footer */}
      <div className="text-center text-[11px] text-slate-400 py-2">
        THRM Workplace Attendance • Seasons Harmony, Kalyan West
      </div>
    </div>
  );
};