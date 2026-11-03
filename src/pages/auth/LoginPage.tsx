import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CheckCircle2, Lock, Mail, ArrowRight, Smartphone, Shield } from 'lucide-react';
import { HRMS_THEME } from '../../config/theme';

export const LoginPage: React.FC = () => {
  const navigate = useNavigate();
  const [role, setRole] = useState<'admin' | 'employee'>('employee');
  const [email, setEmail] = useState('aarav.sharma@thrmuniverse.in');
  const [password, setPassword] = useState('••••••••');

  const handleRoleChange = (selectedRole: 'admin' | 'employee') => {
    setRole(selectedRole);
    if (selectedRole === 'admin') {
      setEmail('admin@thrmuniverse.in');
    } else {
      setEmail('aarav.sharma@thrmuniverse.in');
    }
  };

  const handleLogin = (e: React.FormEvent) => {
    e.preventDefault();
    if (role === 'employee') {
      navigate('/portal');
    } else {
      navigate('/');
    }
  };

  return (
    <div className="min-h-screen flex bg-slate-50 font-sans">
      {/* Left Pitch Banner (THRM HRMS Branding) */}
      <div className="hidden lg:flex lg:w-1/2 relative bg-gradient-to-br from-[#0D9488] via-[#0f766e] to-[#115e59] p-12 flex-col justify-between overflow-hidden text-white">
        <div className="relative z-10">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/10 backdrop-blur-md border border-white/20 text-xs font-semibold text-teal-100">
            <span className="w-2 h-2 rounded-full bg-teal-300"></span>
            {HRMS_THEME.badgeText}
          </div>

          <div className="mt-8">
            <h1 className="text-4xl font-extrabold tracking-tight font-display text-white">
              {HRMS_THEME.heroPitch}
            </h1>
            <p className="mt-3 text-base text-teal-100/90 font-light max-w-md">
              {HRMS_THEME.heroSub}
            </p>
          </div>

          <div className="mt-10 space-y-4 max-w-md">
            {HRMS_THEME.highlights.map((h, i) => (
              <div key={i} className="flex items-center gap-3 p-3.5 rounded-xl bg-white/10 backdrop-blur-xs border border-white/15">
                <CheckCircle2 className="w-5 h-5 text-teal-200 shrink-0" />
                <span className="text-xs font-medium text-white">{h}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="relative z-10 pt-8 border-t border-teal-400/20 flex items-center justify-between text-xs text-teal-200/80">
          <span>THRM Universe Ecosystem</span>
          <span>© 2026 THRM Business Solutions</span>
        </div>

        {/* Decorative blur rings */}
        <div className="absolute right-0 bottom-0 translate-x-20 translate-y-20 w-96 h-96 rounded-full bg-teal-300/20 blur-3xl"></div>
      </div>

      {/* Right Login Form (Crisp Light Theme) */}
      <div className="w-full lg:w-1/2 flex items-center justify-center p-8 bg-white border-l border-slate-100">
        <div className="max-w-md w-full space-y-8">
          <div>
            <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-[#0D9488] to-teal-400 flex items-center justify-center text-white font-extrabold text-xl shadow-lg shadow-teal-700/20">
              TH
            </div>
            <h2 className="mt-6 text-2xl font-bold tracking-tight text-slate-900 font-display">
              Sign in to THRM HRMS
            </h2>
            <p className="mt-2 text-xs text-slate-500 font-medium">
              Select your role to access mobile attendance or administrative controls
            </p>

            {/* Quick Role Switcher (Light) */}
            <div className="mt-5 grid grid-cols-2 gap-2 p-1.5 bg-slate-100 border border-slate-200/80 rounded-xl">
              <button
                type="button"
                onClick={() => handleRoleChange('employee')}
                className={`flex items-center justify-center gap-2 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  role === 'employee'
                    ? 'bg-white text-teal-800 shadow-xs border border-slate-200/60'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                <Smartphone className="w-3.5 h-3.5 text-teal-600" />
                <span>Employee (Phone)</span>
              </button>
              <button
                type="button"
                onClick={() => handleRoleChange('admin')}
                className={`flex items-center justify-center gap-2 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  role === 'admin'
                    ? 'bg-white text-teal-800 shadow-xs border border-slate-200/60'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                <Shield className="w-3.5 h-3.5 text-teal-600" />
                <span>HR / People Admin</span>
              </button>
            </div>
          </div>

          <form onSubmit={handleLogin} className="mt-8 space-y-5">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">
                Work Email Address
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  placeholder="name@company.com"
                  className="w-full pl-10 pr-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-teal-500 focus:ring-2 focus:ring-teal-500/10 transition-all font-medium"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-bold text-slate-700">Password</label>
                <a href="#reset" className="text-[11px] font-semibold text-teal-600 hover:text-teal-700">
                  Forgot password?
                </a>
              </div>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  placeholder="Enter your security token"
                  className="w-full pl-10 pr-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-teal-500 focus:ring-2 focus:ring-teal-500/10 transition-all font-medium"
                />
              </div>
            </div>

            <button
              type="submit"
              className="w-full flex items-center justify-center gap-2 py-3 bg-gradient-to-r from-[#0D9488] via-[#0f766e] to-[#115e59] hover:opacity-95 text-white font-bold text-xs rounded-xl shadow-md shadow-teal-900/20 transition-all cursor-pointer"
            >
              <span>Sign In to HRMS</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>

          <div className="pt-4 border-t border-slate-100 text-center">
            <p className="text-xs text-slate-500 font-medium">
              Need a new HRMS workspace for your company?{' '}
              <a href="#register" className="font-bold text-teal-600 hover:text-teal-700">
                Create HRMS Workspace
              </a>
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
