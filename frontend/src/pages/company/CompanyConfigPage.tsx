import React, { useState, useEffect } from 'react';
import { 
  Building2, 
  MapPin, 
  Smartphone, 
  Clock, 
  Coffee, 
  Hourglass, 
  Laptop, 
  Calendar, 
  Save, 
  RotateCcw, 
  Check, 
  AlertCircle, 
  Crosshair, 
  CalendarDays, 
  LogOut, 
  Sliders,
  ShieldCheck,
  CheckCircle2
} from 'lucide-react';
import { companyService, type CompanyConfig } from '../../services/companyService';
import { getCurrentGpsPosition } from '../../services/geoService';
import type { AuthenticatedEmployee } from '../../services/authService';

interface CompanyConfigPageProps {
  authenticatedEmployee: AuthenticatedEmployee;
  onLogout: () => void;
  currentView: 'punch' | 'dashboard' | 'config';
  onNavigate: (view: 'punch' | 'dashboard' | 'config') => void;
}

const DEFAULT_KALYAN_CONFIG: CompanyConfig = {
  companyId: 'default',
  officeName: 'Seasons Harmony Office',
  officeAddress: '1st FLR OFFICE NO-02, SEASONS HARMONY, NR AYUSH NX, KALYAN WEST, Kalyan West, Maharashtra 421301',
  latitude: 19.25467392,
  longitude: 73.12683299,
  geofenceRadiusMeters: 150,
  maxDevicesPerEmployee: 1,
  allowDeviceResetByEmployee: false,
  shiftStartTime: '09:30',
  shiftEndTime: '18:30',
  gracePeriodMinutes: 15,
  maxBreaksPerDay: 2,
  maxBreakMinutesTotal: 60,
  minHalfDayHours: 4.0,
  minFullDayHours: 8.0,
  allowWfh: true,
  maxWfhDaysMonthly: 4,
  requireWfhApproval: true,
  casualLeaveQuota: 8,
  sickLeaveQuota: 6,
  paidLeaveQuota: 12,
};

export const CompanyConfigPage: React.FC<CompanyConfigPageProps> = ({
  authenticatedEmployee,
  onLogout,
  currentView,
  onNavigate,
}) => {
  const [config, setConfig] = useState<CompanyConfig>(DEFAULT_KALYAN_CONFIG);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [isDetectingGps, setIsDetectingGps] = useState<boolean>(false);
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null);
  const [activeTab, setActiveTab] = useState<'all' | 'location' | 'timings' | 'devices' | 'leaves'>('all');

  const showToast = (message: string, type: 'success' | 'error' = 'success') => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 3000);
  };

  // Load configuration from backend on mount
  useEffect(() => {
    const fetchConfig = async () => {
      setIsLoading(true);
      try {
        const companyId = authenticatedEmployee.companyId || 'default';
        const res = await companyService.getCompanyConfig(companyId);
        if (res.success && res.config) {
          setConfig(res.config);
        }
      } catch {
        showToast('Using local workplace policy settings', 'error');
      } finally {
        setIsLoading(false);
      }
    };

    fetchConfig();
  }, [authenticatedEmployee.companyId]);

  const handleSave = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setIsSaving(true);
    try {
      const companyId = authenticatedEmployee.companyId || 'default';
      const res = await companyService.updateCompanyConfig(companyId, config);
      if (res.success) {
        if (res.config) setConfig(res.config);
        showToast(res.message || 'Workplace configuration saved successfully!');
      } else {
        showToast(res.message || 'Failed to save configuration.', 'error');
      }
    } catch {
      showToast('Could not reach backend server to save.', 'error');
    } finally {
      setIsSaving(false);
    }
  };

  const handleDetectGps = async () => {
    setIsDetectingGps(true);
    try {
      const pos = await getCurrentGpsPosition();
      setConfig((prev) => ({
        ...prev,
        latitude: parseFloat(pos.latitude.toFixed(8)),
        longitude: parseFloat(pos.longitude.toFixed(8)),
      }));
      showToast(`Detected GPS: ${pos.latitude.toFixed(6)}, ${pos.longitude.toFixed(6)} (Acc: ±${Math.round(pos.accuracy)}m)`);
    } catch (err: any) {
      showToast(err.message || 'Could not fetch device GPS. Check permissions.', 'error');
    } finally {
      setIsDetectingGps(false);
    }
  };

  const handleResetKalyanHq = () => {
    setConfig((prev) => ({
      ...prev,
      officeName: 'Seasons Harmony Office',
      officeAddress: '1st FLR OFFICE NO-02, SEASONS HARMONY, NR AYUSH NX, KALYAN WEST, Kalyan West, Maharashtra 421301',
      latitude: 19.25467392,
      longitude: 73.12683299,
      geofenceRadiusMeters: 150,
    }));
    showToast('Reset coordinates to Seasons Harmony, Kalyan West');
  };

  // Calculate shift duration
  const getShiftDurationHours = () => {
    const [startH, startM] = (config.shiftStartTime || '09:30').split(':').map(Number);
    const [endH, endM] = (config.shiftEndTime || '18:30').split(':').map(Number);
    let diffMinutes = (endH * 60 + endM) - (startH * 60 + startM);
    if (diffMinutes < 0) diffMinutes += 24 * 60;
    const hours = Math.floor(diffMinutes / 60);
    const mins = diffMinutes % 60;
    return `${hours} hrs ${mins > 0 ? `${mins} mins` : ''}`;
  };

  const totalLeaves = (config.casualLeaveQuota || 0) + (config.sickLeaveQuota || 0) + (config.paidLeaveQuota || 0);

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-between selection:bg-teal-500 selection:text-white font-sans text-slate-900 pb-16 sm:pb-0">
      
      {/* TOP NAVIGATION BAR */}
      <header className="bg-white border-b border-slate-200/80 sticky top-0 z-30 shadow-xs">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-3 flex items-center justify-between gap-4">
          
          {/* Logo & Portal Identity */}
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-[#0D9488] via-teal-600 to-teal-400 flex items-center justify-center text-white font-black text-sm shadow-sm">
              TH
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-extrabold text-slate-900 text-sm tracking-tight">THRM</span>
                <span className="hidden sm:inline-block text-[11px] font-semibold text-teal-700 bg-teal-50 px-2 py-0.5 rounded-md border border-teal-200/60">
                  Settings & Policy
                </span>
              </div>
              <p className="text-[10px] text-slate-400 font-medium">Workplace Configuration</p>
            </div>
          </div>

          {/* Navigation Tabs */}
          <div className="hidden sm:inline-flex items-center gap-1 bg-slate-100 p-1 rounded-full text-xs font-semibold">
            <button
              type="button"
              onClick={() => onNavigate('dashboard')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full transition-all cursor-pointer ${
                currentView === 'dashboard'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-500 hover:text-slate-900'
              }`}
            >
              <CalendarDays className="w-3.5 h-3.5 text-teal-600" />
              <span>Dashboard</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('punch')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full transition-all cursor-pointer ${
                currentView === 'punch'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-500 hover:text-slate-900'
              }`}
            >
              <Clock className="w-3.5 h-3.5 text-teal-600" />
              <span>Punch Clock</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('config')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full transition-all cursor-pointer ${
                currentView === 'config'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-500 hover:text-slate-900'
              }`}
            >
              <Sliders className="w-3.5 h-3.5 text-teal-600" />
              <span>Company Config</span>
            </button>
          </div>

          {/* Header Actions */}
          <div className="flex items-center gap-2 sm:gap-3">
            <button
              type="button"
              onClick={() => handleSave()}
              disabled={isSaving}
              className="inline-flex items-center gap-1.5 bg-[#0D9488] hover:bg-teal-700 text-white px-3.5 py-1.5 rounded-xl font-medium text-xs shadow-xs transition-colors cursor-pointer disabled:opacity-50"
            >
              {isSaving ? (
                <>
                  <div className="w-3 h-3 border-2 border-white border-t-transparent rounded-full animate-spin" />
                  <span>Saving...</span>
                </>
              ) : (
                <>
                  <Save className="w-3.5 h-3.5" />
                  <span>Save Changes</span>
                </>
              )}
            </button>

            {/* Admin User Badge */}
            <div className="hidden md:flex items-center gap-2 pl-2 border-l border-slate-200">
              <div className="w-7 h-7 rounded-lg bg-teal-100 text-teal-800 font-bold text-xs flex items-center justify-center">
                {authenticatedEmployee.avatarText || 'AD'}
              </div>
              <div className="text-left">
                <p className="text-xs font-bold text-slate-800 leading-none">{authenticatedEmployee.name}</p>
                <span className="text-[10px] font-semibold text-teal-700">Company Administrator</span>
              </div>
            </div>

            {/* Logout */}
            <button
              type="button"
              onClick={onLogout}
              title="Sign Out"
              className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      {/* TOAST ALERT */}
      {toast && (
        <div className="fixed top-16 left-1/2 -translate-x-1/2 z-50 animate-bounce">
          <div
            className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold shadow-md border ${
              toast.type === 'success'
                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                : 'bg-rose-50 text-rose-800 border-rose-200'
            }`}
          >
            {toast.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
            ) : (
              <AlertCircle className="w-4 h-4 text-rose-600" />
            )}
            <span>{toast.message}</span>
          </div>
        </div>
      )}

      {/* MAIN CONTAINER */}
      <main className="max-w-6xl mx-auto px-4 sm:px-6 py-6 flex-1 w-full space-y-6">
        
        {/* Page Title & Subhead */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-5 rounded-2xl border border-slate-200/80 shadow-xs">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-bold text-slate-900 tracking-tight">Workplace & Policy Configuration</h1>
              <span className="text-[11px] font-semibold text-teal-700 bg-teal-50 px-2.5 py-0.5 rounded-full border border-teal-200/70">
                Live Dynamic Sync
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-1">
              Configure office geofence boundary, shift schedules, device restrictions, break policies, and leaves.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setConfig(DEFAULT_KALYAN_CONFIG)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-medium text-slate-600 hover:bg-slate-50 transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5 text-slate-500" />
              <span>Reset Defaults</span>
            </button>
            <button
              type="button"
              onClick={() => handleSave()}
              disabled={isSaving}
              className="inline-flex items-center gap-1.5 bg-[#0D9488] hover:bg-teal-700 text-white px-4 py-1.5 rounded-xl text-xs font-medium shadow-xs transition-colors cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              <span>Save Configuration</span>
            </button>
          </div>
        </div>

        {/* Category Filter Tabs */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 text-xs">
          {[
            { id: 'all', label: 'All Settings' },
            { id: 'location', label: 'Office & Geofence' },
            { id: 'timings', label: 'Timings & Breaks' },
            { id: 'devices', label: 'Device Policy' },
            { id: 'leaves', label: 'Leaves & WFH' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id as any)}
              className={`px-3 py-1.5 rounded-xl font-medium transition-colors cursor-pointer whitespace-nowrap ${
                activeTab === tab.id
                  ? 'bg-slate-900 text-white shadow-xs'
                  : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-100'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {isLoading ? (
          <div className="bg-white border border-slate-200/80 rounded-2xl p-12 text-center text-slate-500 flex flex-col items-center justify-center gap-3">
            <div className="w-8 h-8 border-3 border-teal-600 border-t-transparent rounded-full animate-spin" />
            <p className="text-xs font-medium">Loading workplace configuration...</p>
          </div>
        ) : (
          <form onSubmit={handleSave} className="space-y-6">
            
            {/* SECTION 1: OFFICE LOCATION & GEOFENCE */}
            {(activeTab === 'all' || activeTab === 'location') && (
              <section className="bg-white border border-slate-200/80 rounded-2xl p-5 shadow-xs space-y-5">
                <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-lg bg-teal-50 border border-teal-200/60 flex items-center justify-center text-teal-700">
                      <MapPin className="w-4 h-4" />
                    </div>
                    <div>
                      <h2 className="text-sm font-bold text-slate-900">Office Location & GPS Boundary</h2>
                      <p className="text-[11px] text-slate-500">Define office GPS coordinates and punch boundary radius</p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleDetectGps}
                      disabled={isDetectingGps}
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-teal-700 bg-teal-50 hover:bg-teal-100 border border-teal-200/60 px-2.5 py-1 rounded-lg transition-colors cursor-pointer"
                    >
                      <Crosshair className={`w-3.5 h-3.5 ${isDetectingGps ? 'animate-spin' : ''}`} />
                      <span>{isDetectingGps ? 'Detecting...' : 'Detect Live GPS'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleResetKalyanHq}
                      className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 bg-slate-50 hover:bg-slate-100 border border-slate-200 px-2.5 py-1 rounded-lg transition-colors cursor-pointer"
                    >
                      <Building2 className="w-3.5 h-3.5 text-slate-500" />
                      <span>Kalyan HQ Preset</span>
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Office Name</label>
                    <input
                      type="text"
                      value={config.officeName}
                      onChange={(e) => setConfig({ ...config, officeName: e.target.value })}
                      className="w-full text-xs bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900 focus:bg-white focus:outline-none focus:ring-1 focus:ring-teal-500"
                      placeholder="e.g. Seasons Harmony Office"
                      required
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Office Address</label>
                    <input
                      type="text"
                      value={config.officeAddress}
                      onChange={(e) => setConfig({ ...config, officeAddress: e.target.value })}
                      className="w-full text-xs bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900 focus:bg-white focus:outline-none focus:ring-1 focus:ring-teal-500"
                      placeholder="e.g. 1st FLR OFFICE NO-02, SEASONS HARMONY, NR AYUSH NX, KALYAN WEST"
                      required
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Latitude</label>
                    <input
                      type="number"
                      step="any"
                      value={config.latitude}
                      onChange={(e) => setConfig({ ...config, latitude: parseFloat(e.target.value) || 0 })}
                      className="w-full text-xs bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-mono text-slate-900 focus:bg-white focus:outline-none focus:ring-1 focus:ring-teal-500"
                      placeholder="19.25467392"
                      required
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Longitude</label>
                    <input
                      type="number"
                      step="any"
                      value={config.longitude}
                      onChange={(e) => setConfig({ ...config, longitude: parseFloat(e.target.value) || 0 })}
                      className="w-full text-xs bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-mono text-slate-900 focus:bg-white focus:outline-none focus:ring-1 focus:ring-teal-500"
                      placeholder="73.12683299"
                      required
                    />
                  </div>
                </div>

                {/* Geofence Radius Slider & Presets */}
                <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <span className="text-xs font-semibold text-slate-900">Allowed Geofence Radius</span>
                      <p className="text-[11px] text-slate-500">Punches outside this distance from office coordinates are blocked</p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="text-base font-bold text-teal-700 font-mono">{config.geofenceRadiusMeters}</span>
                      <span className="text-xs font-medium text-slate-500">meters</span>
                    </div>
                  </div>

                  <input
                    type="range"
                    min="25"
                    max="1000"
                    step="25"
                    value={config.geofenceRadiusMeters}
                    onChange={(e) => setConfig({ ...config, geofenceRadiusMeters: parseInt(e.target.value) || 150 })}
                    className="w-full accent-teal-600 cursor-pointer h-1.5 bg-slate-200 rounded-lg"
                  />

                  <div className="flex items-center justify-between gap-1.5 pt-1">
                    {[
                      { val: 50, label: '50m (Strict)' },
                      { val: 100, label: '100m' },
                      { val: 150, label: '150m (Recommended)' },
                      { val: 250, label: '250m' },
                      { val: 500, label: '500m (Large)' },
                    ].map((preset) => (
                      <button
                        key={preset.val}
                        type="button"
                        onClick={() => setConfig({ ...config, geofenceRadiusMeters: preset.val })}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition-colors cursor-pointer ${
                          config.geofenceRadiusMeters === preset.val
                            ? 'bg-teal-600 text-white shadow-xs'
                            : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-100'
                        }`}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>
              </section>
            )}

            {/* SECTION 2: DEVICE SECURITY POLICY */}
            {(activeTab === 'all' || activeTab === 'devices') && (
              <section className="bg-white border border-slate-200/80 rounded-2xl p-5 shadow-xs space-y-5">
                <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-lg bg-indigo-50 border border-indigo-200/60 flex items-center justify-center text-indigo-700">
                      <Smartphone className="w-4 h-4" />
                    </div>
                    <div>
                      <h2 className="text-sm font-bold text-slate-900">Device Binding & Security Policy</h2>
                      <p className="text-[11px] text-slate-500">Prevent proxy punching by locking employee accounts to specific hardware</p>
                    </div>
                  </div>

                  <span className="text-[11px] font-semibold text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded-md border border-indigo-200/60">
                    Hardware Fingerprint Guard
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                  <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-4 space-y-2">
                    <label className="block text-xs font-semibold text-slate-900">Max Registered Devices Allowed</label>
                    <p className="text-[11px] text-slate-500">Number of devices an employee can bind to punch in</p>
                    
                    <div className="grid grid-cols-3 gap-2 pt-1">
                      {[1, 2, 3].map((num) => (
                        <button
                          key={num}
                          type="button"
                          onClick={() => setConfig({ ...config, maxDevicesPerEmployee: num })}
                          className={`py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                            config.maxDevicesPerEmployee === num
                              ? 'bg-indigo-600 text-white shadow-xs'
                              : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          {num} {num === 1 ? 'Device (Strict)' : 'Devices'}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-4 flex flex-col justify-between">
                    <div>
                      <span className="text-xs font-semibold text-slate-900">Allow Employee Self-Reset</span>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        If disabled, employee must contact company admin or HR to unbind or change devices.
                      </p>
                    </div>

                    <div className="flex items-center gap-3 pt-3">
                      <button
                        type="button"
                        onClick={() => setConfig({ ...config, allowDeviceResetByEmployee: !config.allowDeviceResetByEmployee })}
                        className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors cursor-pointer ${
                          config.allowDeviceResetByEmployee ? 'bg-indigo-600' : 'bg-slate-300'
                        }`}
                      >
                        <span
                          className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                            config.allowDeviceResetByEmployee ? 'translate-x-6' : 'translate-x-1'
                          }`}
                        />
                      </button>
                      <span className="text-xs font-medium text-slate-700">
                        {config.allowDeviceResetByEmployee ? 'Allowed by Employee' : 'Requires Admin Approval (Recommended)'}
                      </span>
                    </div>
                  </div>
                </div>
              </section>
            )}

            {/* SECTION 3: SHIFT TIMINGS & PUNCTUALITY */}
            {(activeTab === 'all' || activeTab === 'timings') && (
              <section className="bg-white border border-slate-200/80 rounded-2xl p-5 shadow-xs space-y-5">
                <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-lg bg-amber-50 border border-amber-200/60 flex items-center justify-center text-amber-700">
                      <Clock className="w-4 h-4" />
                    </div>
                    <div>
                      <h2 className="text-sm font-bold text-slate-900">Shift Timings & Punctuality Rules</h2>
                      <p className="text-[11px] text-slate-500">Official work hours, grace periods, and late arrival limits</p>
                    </div>
                  </div>

                  <span className="text-xs font-semibold text-amber-800 bg-amber-50 px-2.5 py-0.5 rounded-full border border-amber-200/60">
                    Duration: {getShiftDurationHours()}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Shift Start Time</label>
                    <input
                      type="time"
                      value={config.shiftStartTime}
                      onChange={(e) => setConfig({ ...config, shiftStartTime: e.target.value })}
                      className="w-full text-xs bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900 font-mono focus:bg-white focus:outline-none focus:ring-1 focus:ring-teal-500"
                      required
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Shift End Time</label>
                    <input
                      type="time"
                      value={config.shiftEndTime}
                      onChange={(e) => setConfig({ ...config, shiftEndTime: e.target.value })}
                      className="w-full text-xs bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900 font-mono focus:bg-white focus:outline-none focus:ring-1 focus:ring-teal-500"
                      required
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Late Mark Grace Period (Minutes)</label>
                    <input
                      type="number"
                      min="0"
                      max="60"
                      value={config.gracePeriodMinutes}
                      onChange={(e) => setConfig({ ...config, gracePeriodMinutes: parseInt(e.target.value) || 0 })}
                      className="w-full text-xs bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900 font-mono focus:bg-white focus:outline-none focus:ring-1 focus:ring-teal-500"
                      required
                    />
                    <p className="text-[10px] text-slate-400 mt-1">Clock-in within this period is considered On Time</p>
                  </div>
                </div>
              </section>
            )}

            {/* SECTION 4: BREAKS POLICY */}
            {(activeTab === 'all' || activeTab === 'timings') && (
              <section className="bg-white border border-slate-200/80 rounded-2xl p-5 shadow-xs space-y-5">
                <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-lg bg-orange-50 border border-orange-200/60 flex items-center justify-center text-orange-700">
                      <Coffee className="w-4 h-4" />
                    </div>
                    <div>
                      <h2 className="text-sm font-bold text-slate-900">Breaks Policy</h2>
                      <p className="text-[11px] text-slate-500">Allowed tea, lunch, and personal breaks during work shifts</p>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-4 space-y-2">
                    <label className="block text-xs font-semibold text-slate-900">Max Breaks Per Day</label>
                    <p className="text-[11px] text-slate-500">Maximum times an employee can start a break</p>
                    <div className="flex items-center gap-2 pt-1">
                      {[1, 2, 3, 4].map((count) => (
                        <button
                          key={count}
                          type="button"
                          onClick={() => setConfig({ ...config, maxBreaksPerDay: count })}
                          className={`flex-1 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                            config.maxBreaksPerDay === count
                              ? 'bg-orange-600 text-white shadow-xs'
                              : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          {count} {count === 1 ? 'Break' : 'Breaks'}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-4 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-slate-900">Total Allowed Break Time</span>
                      <span className="text-xs font-bold text-orange-700 font-mono">{config.maxBreakMinutesTotal} mins</span>
                    </div>
                    <p className="text-[11px] text-slate-500">Combined duration of all daily breaks</p>
                    <div className="flex items-center gap-1.5 pt-1">
                      {[30, 45, 60, 90].map((mins) => (
                        <button
                          key={mins}
                          type="button"
                          onClick={() => setConfig({ ...config, maxBreakMinutesTotal: mins })}
                          className={`flex-1 py-1.5 rounded-lg text-xs font-medium transition-all cursor-pointer ${
                            config.maxBreakMinutesTotal === mins
                              ? 'bg-orange-600 text-white shadow-xs'
                              : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          {mins}m
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </section>
            )}

            {/* SECTION 5: HALF-DAY & FULL-DAY CRITERIA */}
            {(activeTab === 'all' || activeTab === 'timings') && (
              <section className="bg-white border border-slate-200/80 rounded-2xl p-5 shadow-xs space-y-5">
                <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-lg bg-emerald-50 border border-emerald-200/60 flex items-center justify-center text-emerald-700">
                      <Hourglass className="w-4 h-4" />
                    </div>
                    <div>
                      <h2 className="text-sm font-bold text-slate-900">Half-Day & Full-Day Hours Criteria</h2>
                      <p className="text-[11px] text-slate-500">Minimum net working hours required to qualify for attendance marks</p>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-4 space-y-2">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-semibold text-slate-900">Minimum Hours for Half-Day</label>
                      <span className="text-xs font-bold text-emerald-700 font-mono">{config.minHalfDayHours} hrs</span>
                    </div>
                    <input
                      type="number"
                      step="0.5"
                      min="1"
                      max="6"
                      value={config.minHalfDayHours}
                      onChange={(e) => setConfig({ ...config, minHalfDayHours: parseFloat(e.target.value) || 4.0 })}
                      className="w-full text-xs bg-white border border-slate-200 rounded-xl px-3 py-2 text-slate-900 focus:outline-none focus:ring-1 focus:ring-teal-500"
                    />
                    <p className="text-[10px] text-slate-400">Working less than this is marked Absent</p>
                  </div>

                  <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-4 space-y-2">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-semibold text-slate-900">Minimum Hours for Full-Day</label>
                      <span className="text-xs font-bold text-emerald-700 font-mono">{config.minFullDayHours} hrs</span>
                    </div>
                    <input
                      type="number"
                      step="0.5"
                      min="6"
                      max="12"
                      value={config.minFullDayHours}
                      onChange={(e) => setConfig({ ...config, minFullDayHours: parseFloat(e.target.value) || 8.0 })}
                      className="w-full text-xs bg-white border border-slate-200 rounded-xl px-3 py-2 text-slate-900 focus:outline-none focus:ring-1 focus:ring-teal-500"
                    />
                    <p className="text-[10px] text-slate-400">Working at or above this threshold awards 1.0 Day Present</p>
                  </div>
                </div>
              </section>
            )}

            {/* SECTION 6: WORK FROM HOME (WFH) POLICY */}
            {(activeTab === 'all' || activeTab === 'leaves') && (
              <section className="bg-white border border-slate-200/80 rounded-2xl p-5 shadow-xs space-y-5">
                <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-lg bg-sky-50 border border-sky-200/60 flex items-center justify-center text-sky-700">
                      <Laptop className="w-4 h-4" />
                    </div>
                    <div>
                      <h2 className="text-sm font-bold text-slate-900">Work From Home (WFH) Policy</h2>
                      <p className="text-[11px] text-slate-500">Allow remote punches with GPS coordinates tracking outside office geofence</p>
                    </div>
                  </div>

                  <span className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full border ${
                    config.allowWfh 
                      ? 'bg-sky-50 text-sky-700 border-sky-200/70' 
                      : 'bg-slate-100 text-slate-500 border-slate-200'
                  }`}>
                    {config.allowWfh ? 'Remote Punching Enabled' : 'Disabled'}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-4 flex flex-col justify-between">
                    <div>
                      <span className="text-xs font-semibold text-slate-900">Enable WFH Punch Option</span>
                      <p className="text-[11px] text-slate-500 mt-0.5">Allows employees to select 'Work From Home' mode</p>
                    </div>

                    <div className="flex items-center gap-3 pt-3">
                      <button
                        type="button"
                        onClick={() => setConfig({ ...config, allowWfh: !config.allowWfh })}
                        className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors cursor-pointer ${
                          config.allowWfh ? 'bg-sky-600' : 'bg-slate-300'
                        }`}
                      >
                        <span
                          className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                            config.allowWfh ? 'translate-x-6' : 'translate-x-1'
                          }`}
                        />
                      </button>
                      <span className="text-xs font-medium text-slate-700">
                        {config.allowWfh ? 'Enabled' : 'Disabled'}
                      </span>
                    </div>
                  </div>

                  <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-4 space-y-2">
                    <label className="block text-xs font-semibold text-slate-900">Max WFH Days / Month</label>
                    <p className="text-[11px] text-slate-500">Quota of remote days allowed per employee</p>
                    <input
                      type="number"
                      min="0"
                      max="31"
                      disabled={!config.allowWfh}
                      value={config.maxWfhDaysMonthly}
                      onChange={(e) => setConfig({ ...config, maxWfhDaysMonthly: parseInt(e.target.value) || 0 })}
                      className="w-full text-xs bg-white border border-slate-200 rounded-xl px-3 py-2 text-slate-900 focus:outline-none focus:ring-1 focus:ring-teal-500 disabled:opacity-50"
                    />
                  </div>

                  <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-4 flex flex-col justify-between">
                    <div>
                      <span className="text-xs font-semibold text-slate-900">Manager Pre-Approval</span>
                      <p className="text-[11px] text-slate-500 mt-0.5">Require supervisor approval before employee can punch remotely</p>
                    </div>

                    <div className="flex items-center gap-3 pt-3">
                      <button
                        type="button"
                        disabled={!config.allowWfh}
                        onClick={() => setConfig({ ...config, requireWfhApproval: !config.requireWfhApproval })}
                        className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors cursor-pointer ${
                          config.requireWfhApproval ? 'bg-sky-600' : 'bg-slate-300'
                        } disabled:opacity-50`}
                      >
                        <span
                          className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                            config.requireWfhApproval ? 'translate-x-6' : 'translate-x-1'
                          }`}
                        />
                      </button>
                      <span className="text-xs font-medium text-slate-700">
                        {config.requireWfhApproval ? 'Approval Required' : 'Self-Service'}
                      </span>
                    </div>
                  </div>
                </div>
              </section>
            )}

            {/* SECTION 7: ANNUAL LEAVE QUOTAS */}
            {(activeTab === 'all' || activeTab === 'leaves') && (
              <section className="bg-white border border-slate-200/80 rounded-2xl p-5 shadow-xs space-y-5">
                <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-lg bg-teal-50 border border-teal-200/60 flex items-center justify-center text-teal-700">
                      <Calendar className="w-4 h-4" />
                    </div>
                    <div>
                      <h2 className="text-sm font-bold text-slate-900">Annual Leave Quotas & Entitlements</h2>
                      <p className="text-[11px] text-slate-500">Paid leave balances credited to each employee annually</p>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 bg-teal-50 border border-teal-200/70 text-teal-800 px-3 py-1 rounded-full text-xs font-bold">
                    <Check className="w-3.5 h-3.5 text-teal-600" />
                    <span>Total: {totalLeaves} Days / Year</span>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-4 space-y-2">
                    <label className="block text-xs font-semibold text-slate-900">Casual Leave (CL)</label>
                    <p className="text-[11px] text-slate-500">For urgent personal commitments</p>
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        min="0"
                        max="50"
                        value={config.casualLeaveQuota}
                        onChange={(e) => setConfig({ ...config, casualLeaveQuota: parseInt(e.target.value) || 0 })}
                        className="w-full text-xs bg-white border border-slate-200 rounded-xl px-3 py-2 text-slate-900 font-mono focus:outline-none focus:ring-1 focus:ring-teal-500"
                      />
                      <span className="text-xs text-slate-500 font-medium">Days</span>
                    </div>
                  </div>

                  <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-4 space-y-2">
                    <label className="block text-xs font-semibold text-slate-900">Sick Leave (SL)</label>
                    <p className="text-[11px] text-slate-500">For medical illness & recovery</p>
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        min="0"
                        max="50"
                        value={config.sickLeaveQuota}
                        onChange={(e) => setConfig({ ...config, sickLeaveQuota: parseInt(e.target.value) || 0 })}
                        className="w-full text-xs bg-white border border-slate-200 rounded-xl px-3 py-2 text-slate-900 font-mono focus:outline-none focus:ring-1 focus:ring-teal-500"
                      />
                      <span className="text-xs text-slate-500 font-medium">Days</span>
                    </div>
                  </div>

                  <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-4 space-y-2">
                    <label className="block text-xs font-semibold text-slate-900">Paid / Privilege Leave (PL)</label>
                    <p className="text-[11px] text-slate-500">Earned annual vacation leave</p>
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        min="0"
                        max="60"
                        value={config.paidLeaveQuota}
                        onChange={(e) => setConfig({ ...config, paidLeaveQuota: parseInt(e.target.value) || 0 })}
                        className="w-full text-xs bg-white border border-slate-200 rounded-xl px-3 py-2 text-slate-900 font-mono focus:outline-none focus:ring-1 focus:ring-teal-500"
                      />
                      <span className="text-xs text-slate-500 font-medium">Days</span>
                    </div>
                  </div>
                </div>
              </section>
            )}

            {/* Bottom Save Bar */}
            <div className="flex items-center justify-between bg-white border border-slate-200/80 rounded-2xl p-4 shadow-xs">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-teal-600" />
                <span className="text-xs text-slate-500">
                  Settings are immediately persisted to MySQL and enforced on employee punches
                </span>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setConfig(DEFAULT_KALYAN_CONFIG)}
                  className="px-3.5 py-1.5 rounded-xl border border-slate-200 text-xs font-medium text-slate-600 hover:bg-slate-50 transition-colors cursor-pointer"
                >
                  Reset Defaults
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="inline-flex items-center gap-1.5 bg-[#0D9488] hover:bg-teal-700 text-white px-5 py-2 rounded-xl text-xs font-medium shadow-xs transition-colors cursor-pointer disabled:opacity-50"
                >
                  {isSaving ? (
                    <>
                      <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                      <span>Saving to Database...</span>
                    </>
                  ) : (
                    <>
                      <Save className="w-4 h-4" />
                      <span>Save All Configurations</span>
                    </>
                  )}
                </button>
              </div>
            </div>

          </form>
        )}

      </main>

      {/* FOOTER */}
      <footer className="bg-white border-t border-slate-200/80 py-4 mt-6">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 flex flex-col sm:flex-row items-center justify-between gap-2 text-[11px] text-slate-400">
          <div className="flex items-center gap-2">
            <span className="font-semibold text-slate-600">THRM HRMS</span>
            <span>•</span>
            <span>Workplace Administration & Attendance Policy</span>
          </div>
          <div>
            <span>Active Headquarters: </span>
            <span className="font-semibold text-slate-700">{config.officeName}</span>
          </div>
        </div>
      </footer>

      {/* MOBILE BOTTOM NAVIGATION BAR */}
      <nav className="sm:hidden fixed bottom-0 left-0 right-0 bg-white border-t border-slate-200/80 py-2 px-6 flex items-center justify-around z-40 shadow-lg">
        <button
          type="button"
          onClick={() => onNavigate('dashboard')}
          className={`flex flex-col items-center gap-0.5 text-[10px] font-semibold cursor-pointer ${
            currentView === 'dashboard' ? 'text-teal-700' : 'text-slate-400 hover:text-slate-600'
          }`}
        >
          <CalendarDays className="w-4 h-4" />
          <span>Dashboard</span>
        </button>
        <button
          type="button"
          onClick={() => onNavigate('punch')}
          className={`flex flex-col items-center gap-0.5 text-[10px] font-semibold cursor-pointer ${
            currentView === 'punch' ? 'text-teal-700' : 'text-slate-400 hover:text-slate-600'
          }`}
        >
          <Clock className="w-4 h-4" />
          <span>Punch</span>
        </button>
        <button
          type="button"
          onClick={() => onNavigate('config')}
          className={`flex flex-col items-center gap-0.5 text-[10px] font-semibold cursor-pointer ${
            currentView === 'config' ? 'text-teal-700' : 'text-slate-400 hover:text-slate-600'
          }`}
        >
          <Sliders className="w-4 h-4" />
          <span>Config</span>
        </button>
      </nav>

    </div>
  );
};

