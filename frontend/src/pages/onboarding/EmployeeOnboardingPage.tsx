import React, { useCallback, useEffect, useState } from 'react';
import {
  FileText,
  Upload,
  CheckCircle2,
  AlertTriangle,
  ShieldCheck,
  Download,
  LogOut,
  RefreshCw,
  Trash2,
  Eye,
  Building2,
  UserCheck,
  CreditCard,
  PhoneCall,
  FileCheck2,
  Clock,
  ArrowLeft,
} from 'lucide-react';
import type { AuthenticatedEmployee } from '../../services/authService';
import {
  onboardingService,
  type OnboardingProfile,
  type OnboardingStatusResponse,
} from '../../services/onboardingService';
import { sanitizePhoneInput } from '../../utils/validation';

interface EmployeeOnboardingPageProps {
  employee: AuthenticatedEmployee;
  onLogout: () => void;
  onUnlocked: () => void;
  /** True when opened optionally by an already-unlocked employee from their Dashboard */
  optionalMode?: boolean;
  onCloseOptional?: () => void;
}

const EMPTY_PROFILE: OnboardingProfile = {
  fullName: '',
  dateOfBirth: '',
  gender: '',
  bloodGroup: '',
  currentAddress: '',
  permanentAddress: '',
  aadhaarNumber: '',
  panNumber: '',
  bankAccountHolder: '',
  bankName: '',
  bankAccountNumber: '',
  bankIfsc: '',
  upiId: '',
  emergencyContactName: '',
  emergencyContactRelation: '',
  emergencyContactPhone: '',
  highestQualification: '',
  isFresher: false,
  previousEmployer: '',
  ndaAccepted: false,
  policyAccepted: false,
  ndaSignedAt: null,
};

export const EmployeeOnboardingPage: React.FC<EmployeeOnboardingPageProps> = ({
  employee,
  onLogout,
  onUnlocked,
  optionalMode = false,
  onCloseOptional,
}) => {
  const [data, setData] = useState<OnboardingStatusResponse | null>(null);
  const [profile, setProfile] = useState<OnboardingProfile>({ ...EMPTY_PROFILE, fullName: employee.name, bankAccountHolder: employee.name });
  const [sameAddress, setSameAddress] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploadingType, setUploadingType] = useState<string | null>(null);
  // Result of the last upload per document, shown on that document's card (where the employee is looking)
  const [docResult, setDocResult] = useState<Record<string, { type: 'ok' | 'err'; text: string }>>({});
  const [submitting, setSubmitting] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  /**
   * keepProfile: refresh documents/status only and leave the form as the employee has it, so a document
   * upload or delete does not wipe details they typed but have not saved yet.
   */
  const load = useCallback(async (opts?: { keepProfile?: boolean }) => {
    setLoading(true);
    try {
      const res = await onboardingService.getStatus(employee.id);
      if (res.success) {
        setData(res);
        if (!opts?.keepProfile) setProfile(res.profile);
        if (!res.isLocked && !optionalMode) {
          onUnlocked();
        }
      }
    } catch {
      setFeedback({ type: 'err', text: 'Could not load onboarding checklist.' });
    } finally {
      setLoading(false);
    }
  }, [employee.id, optionalMode, onUnlocked]);

  useEffect(() => {
    void load();
  }, [load]);

  const showMsg = (type: 'ok' | 'err', text: string) => {
    setFeedback({ type, text });
    setTimeout(() => setFeedback(null), 5000);
  };

  const handleSaveDraft = async (): Promise<boolean> => {
    setSaving(true);
    setFeedback(null);
    try {
      const payload: OnboardingProfile = {
        ...profile,
        permanentAddress: sameAddress ? profile.currentAddress : profile.permanentAddress,
      };
      const res = await onboardingService.saveProfile(employee.id, payload);
      if (!res.success) {
        showMsg('err', res.message || 'Could not save details.');
        return false;
      }
      showMsg('ok', 'Profile details saved.');
      await load();
      return true;
    } catch {
      showMsg('err', 'Network error saving profile.');
      return false;
    } finally {
      setSaving(false);
    }
  };

  const handleFileUpload = async (docType: string, file: File | undefined) => {
    if (!file) return;
    const report = (type: 'ok' | 'err', text: string) => {
      setDocResult((prev) => ({ ...prev, [docType]: { type, text } }));
      showMsg(type, text);
    };
    if (file.size > 5 * 1024 * 1024) {
      report('err', `"${file.name}" is ${(file.size / (1024 * 1024)).toFixed(1)} MB. Files must be 5 MB or smaller.`);
      return;
    }
    setUploadingType(docType);
    setFeedback(null);
    setDocResult((prev) => {
      const next = { ...prev };
      delete next[docType];
      return next;
    });
    try {
      const res = await onboardingService.uploadDocument(employee.id, docType, file);
      if (!res.success) {
        report('err', res.message || 'Upload failed.');
        return;
      }
      report('ok', res.message || 'Uploaded.');
      await load({ keepProfile: true });
    } catch {
      report('err', 'Could not reach the server. Check your internet connection and try again.');
    } finally {
      setUploadingType(null);
    }
  };

  const handleDeleteDoc = async (docId: string) => {
    try {
      const res = await onboardingService.deleteDocument(docId);
      if (!res.success) {
        showMsg('err', res.message || 'Could not delete document.');
        return;
      }
      await load({ keepProfile: true });
    } catch {
      showMsg('err', 'Could not delete document.');
    }
  };

  const handleSubmitDossier = async () => {
    setSubmitting(true);
    setFeedback(null);
    try {
      const payload: OnboardingProfile = {
        ...profile,
        permanentAddress: sameAddress ? profile.currentAddress : profile.permanentAddress,
      };
      const saveRes = await onboardingService.saveProfile(employee.id, payload);
      if (!saveRes.success) {
        showMsg('err', saveRes.message || 'Please check your profile details.');
        return;
      }

      const subRes = await onboardingService.submitDossier(employee.id);
      if (!subRes.success) {
        showMsg('err', subRes.message || 'Please complete all required fields & documents.');
        await load();
        return;
      }

      showMsg('ok', subRes.message);
      await load();
      if (!subRes.isLocked && !optionalMode) {
        onUnlocked();
      }
    } catch {
      showMsg('err', 'Network error submitting onboarding documentation.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDownloadPdf = async () => {
    setDownloadingPdf(true);
    try {
      await onboardingService.downloadCombinedDossierPdf(employee.id, `${employee.employeeCode}-${employee.name}`);
      showMsg('ok', 'Combined Onboarding Dossier PDF downloaded!');
    } catch (e: any) {
      showMsg('err', e?.message || 'Could not generate PDF.');
    } finally {
      setDownloadingPdf(false);
    }
  };

  const docsByType = new Map((data?.documents || []).map((d) => [d.docType, d]));
  const defs = data?.docDefinitions || [];
  const requiredDefs = defs.filter((d) => d.required || (d.requiredWhenNotFresher && !profile.isFresher));
  const uploadedReqCount = requiredDefs.filter((d) => {
    const doc = docsByType.get(d.type);
    return doc && doc.status !== 'REJECTED';
  }).length;
  const status = data?.onboardingStatus || 'PENDING_DOCS';
  const inputCls =
    'w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-slate-900 placeholder:text-slate-400 text-xs focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500';

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 pb-20">
      {/* Top Header */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-30">
        <div className="max-w-5xl mx-auto px-4 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            {optionalMode && onCloseOptional ? (
              <button
                type="button"
                onClick={onCloseOptional}
                className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
                title="Back to Dashboard"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            ) : (
              <div className="w-9 h-9 rounded-xl bg-[#0D9488] text-white flex items-center justify-center font-black text-xs shadow-xs">
                TH
              </div>
            )}
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-sm sm:text-base font-extrabold text-slate-900">Employee Onboarding & Documentation</h1>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                    status === 'VERIFIED' || status === 'COMPLETED'
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : status === 'SUBMITTED'
                      ? 'bg-sky-50 text-sky-700 border-sky-200'
                      : status === 'CHANGES_REQUESTED'
                      ? 'bg-rose-50 text-rose-700 border-rose-200'
                      : 'bg-amber-50 text-amber-800 border-amber-200'
                  }`}
                >
                  {status === 'SUBMITTED'
                    ? 'Awaiting Verification'
                    : status === 'CHANGES_REQUESTED'
                    ? 'Changes Requested'
                    : status === 'VERIFIED' || status === 'COMPLETED'
                    ? 'Verified & Active'
                    : 'Docs Required'}
                </span>
              </div>
              <p className="text-[11px] text-slate-500">
                {employee.name} ({employee.employeeCode}) · {employee.designation} · {employee.department}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleDownloadPdf}
              disabled={downloadingPdf}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{downloadingPdf ? 'Generating PDF…' : 'Download Combined PDF'}</span>
            </button>
            {!optionalMode && (
              <button
                type="button"
                onClick={onLogout}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-600 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Sign Out</span>
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 py-6 space-y-5">
        {feedback && (
          <div
            role="status"
            className={`fixed top-4 left-1/2 -translate-x-1/2 z-50 w-[calc(100%-2rem)] max-w-md shadow-lg p-3.5 rounded-xl border text-xs font-semibold flex items-center gap-2 ${
              feedback.type === 'ok'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-rose-50 border-rose-200 text-rose-800'
            }`}
          >
            {feedback.type === 'ok' ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertTriangle className="w-4 h-4 shrink-0" />}
            <span>{feedback.text}</span>
          </div>
        )}

        {/* Gate / Director Note Banner */}
        {!optionalMode && (
          <div className="bg-gradient-to-r from-teal-900 to-slate-900 text-white rounded-2xl p-4 sm:p-5 shadow-md flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-teal-300 text-[11px] font-bold uppercase tracking-wider">
                <ShieldCheck className="w-4 h-4" />
                <span>Mandatory Pre-Attendance Verification</span>
              </div>
              <h2 className="text-base sm:text-lg font-extrabold">
                {status === 'SUBMITTED' && data?.isLocked
                  ? 'Documentation Submitted — Waiting for Director Approval'
                  : 'Complete your KYC & Onboarding Documents to unlock Punch Clock'}
              </h2>
              <p className="text-xs text-slate-300 max-w-2xl">
                {status === 'SUBMITTED' && data?.isLocked
                  ? 'All required files and details have been received. Once a Director verifies your documents, your attendance & dashboard will unlock automatically.'
                  : 'Just like standard corporate onboarding, fill your KYC/Bank/Emergency details, accept policies, and upload clear PDF/image copies of each required document.'}
              </p>
            </div>
            <div className="flex flex-col items-end shrink-0 gap-2">
              <div className="text-right">
                <span className="text-[10px] uppercase tracking-wider text-teal-300 font-bold block">Required Docs</span>
                <span className="text-xl font-black">
                  {uploadedReqCount} / {requiredDefs.length || 6}
                </span>
              </div>
              {status === 'SUBMITTED' && (
                <button
                  type="button"
                  onClick={() => void load()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-teal-500 hover:bg-teal-400 text-slate-950 text-xs font-bold cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                  <span>Check Approval Status</span>
                </button>
              )}
            </div>
          </div>
        )}

        {data?.onboardingNotes && (
          <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-950 flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-bold">Director Note / Action Required:</p>
              <p className="mt-0.5">{data.onboardingNotes}</p>
            </div>
          </div>
        )}

        {loading && !data ? (
          <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center text-xs text-slate-400">
            Loading your onboarding dossier…
          </div>
        ) : (
          <>
            {/* SECTION 1: PERSONAL, KYC & EDUCATION */}
            <section className="bg-white rounded-2xl border border-slate-200/90 p-5 shadow-2xs space-y-4">
              <div className="flex items-center gap-2 pb-2 border-b border-slate-100">
                <UserCheck className="w-4 h-4 text-teal-600" />
                <h3 className="text-sm font-bold text-slate-900">1. Personal, KYC & Education Details</h3>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5 text-xs">
                <label className="block">
                  <span className="font-semibold text-slate-700 block mb-1">Full Legal Name (as on Aadhaar/PAN) *</span>
                  <input
                    value={profile.fullName}
                    onChange={(e) => setProfile({ ...profile, fullName: e.target.value.replace(/[^A-Za-z .'-]/g, '') })}
                    className={inputCls}
                    placeholder="Full Name"
                  />
                </label>

                <label className="block">
                  <span className="font-semibold text-slate-700 block mb-1">Date of Birth *</span>
                  <input
                    type="date"
                    value={profile.dateOfBirth}
                    onChange={(e) => setProfile({ ...profile, dateOfBirth: e.target.value })}
                    className={inputCls}
                  />
                </label>

                <div className="grid grid-cols-2 gap-2">
                  <label className="block">
                    <span className="font-semibold text-slate-700 block mb-1">Gender</span>
                    <select
                      value={profile.gender}
                      onChange={(e) => setProfile({ ...profile, gender: e.target.value })}
                      className={inputCls}
                    >
                      <option value="">Select</option>
                      <option value="Female">Female</option>
                      <option value="Male">Male</option>
                      <option value="Non-Binary">Other</option>
                    </select>
                  </label>
                  <label className="block">
                    <span className="font-semibold text-slate-700 block mb-1">Blood Group</span>
                    <select
                      value={profile.bloodGroup}
                      onChange={(e) => setProfile({ ...profile, bloodGroup: e.target.value })}
                      className={inputCls}
                    >
                      <option value="">Select</option>
                      {['A+', 'A-', 'B+', 'B-', 'O+', 'O-', 'AB+', 'AB-'].map((bg) => (
                        <option key={bg} value={bg}>
                          {bg}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <label className="block">
                  <span className="font-semibold text-slate-700 block mb-1">Aadhaar Number (12 digits) *</span>
                  <input
                    value={profile.aadhaarNumber}
                    onChange={(e) => setProfile({ ...profile, aadhaarNumber: e.target.value.replace(/[^\d\s]/g, '').slice(0, 14) })}
                    className={`${inputCls} font-mono`}
                    placeholder="XXXX XXXX XXXX"
                  />
                </label>

                <label className="block">
                  <span className="font-semibold text-slate-700 block mb-1">PAN Number *</span>
                  <input
                    value={profile.panNumber}
                    onChange={(e) => setProfile({ ...profile, panNumber: e.target.value.toUpperCase().slice(0, 10) })}
                    className={`${inputCls} font-mono uppercase`}
                    placeholder="ABCDE1234F"
                  />
                </label>

                <label className="block">
                  <span className="font-semibold text-slate-700 block mb-1">Highest Qualification *</span>
                  <input
                    value={profile.highestQualification}
                    onChange={(e) => setProfile({ ...profile, highestQualification: e.target.value })}
                    className={inputCls}
                    placeholder="e.g. B.Tech CSE / B.M.M. / MBA"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-xs">
                <label className="block">
                  <span className="font-semibold text-slate-700 block mb-1">Current Residential Address *</span>
                  <textarea
                    rows={2}
                    value={profile.currentAddress}
                    onChange={(e) => setProfile({ ...profile, currentAddress: e.target.value })}
                    className={inputCls}
                    placeholder="Flat, building, street, city, PIN"
                  />
                </label>

                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-700">Permanent Address</span>
                    <label className="inline-flex items-center gap-1.5 text-[11px] text-teal-700 font-semibold cursor-pointer">
                      <input
                        type="checkbox"
                        checked={sameAddress}
                        onChange={(e) => setSameAddress(e.target.checked)}
                        className="rounded border-slate-300"
                      />
                      <span>Same as current</span>
                    </label>
                  </div>
                  <textarea
                    rows={2}
                    disabled={sameAddress}
                    value={sameAddress ? profile.currentAddress : profile.permanentAddress}
                    onChange={(e) => setProfile({ ...profile, permanentAddress: e.target.value })}
                    className={`${inputCls} disabled:bg-slate-100 disabled:text-slate-500`}
                    placeholder="Permanent address"
                  />
                </div>
              </div>

              <div className="pt-2 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                <label className="inline-flex items-center gap-2 font-semibold text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={profile.isFresher}
                    onChange={(e) => setProfile({ ...profile, isFresher: e.target.checked })}
                    className="rounded border-slate-300 text-teal-600"
                  />
                  <span>I am a Fresher / Student (No prior full-time experience letter required)</span>
                </label>
                {!profile.isFresher && (
                  <input
                    value={profile.previousEmployer}
                    onChange={(e) => setProfile({ ...profile, previousEmployer: e.target.value })}
                    className={`${inputCls} sm:max-w-xs`}
                    placeholder="Previous Employer / Company Name"
                  />
                )}
              </div>
            </section>

            {/* SECTION 2: PAYROLL BANK & EMERGENCY CONTACT */}
            <section className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              <div className="bg-white rounded-2xl border border-slate-200/90 p-5 shadow-2xs space-y-3.5 text-xs">
                <div className="flex items-center gap-2 pb-2 border-b border-slate-100">
                  <CreditCard className="w-4 h-4 text-teal-600" />
                  <h3 className="text-sm font-bold text-slate-900">2. Payroll Bank Details</h3>
                </div>
                <label className="block">
                  <span className="font-semibold text-slate-700 block mb-1">Account Holder Name *</span>
                  <input
                    value={profile.bankAccountHolder}
                    onChange={(e) => setProfile({ ...profile, bankAccountHolder: e.target.value })}
                    className={inputCls}
                  />
                </label>
                <div className="grid grid-cols-2 gap-3">
                  <label className="block">
                    <span className="font-semibold text-slate-700 block mb-1">Bank Name *</span>
                    <input
                      value={profile.bankName}
                      onChange={(e) => setProfile({ ...profile, bankName: e.target.value })}
                      className={inputCls}
                      placeholder="e.g. HDFC Bank"
                    />
                  </label>
                  <label className="block">
                    <span className="font-semibold text-slate-700 block mb-1">IFSC Code *</span>
                    <input
                      value={profile.bankIfsc}
                      onChange={(e) => setProfile({ ...profile, bankIfsc: e.target.value.toUpperCase().slice(0, 11) })}
                      className={`${inputCls} font-mono uppercase`}
                      placeholder="HDFC0001234"
                    />
                  </label>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <label className="block">
                    <span className="font-semibold text-slate-700 block mb-1">Account Number *</span>
                    <input
                      value={profile.bankAccountNumber}
                      onChange={(e) => setProfile({ ...profile, bankAccountNumber: e.target.value.replace(/\s+/g, '') })}
                      className={`${inputCls} font-mono`}
                      placeholder="Account No."
                    />
                  </label>
                  <label className="block">
                    <span className="font-semibold text-slate-700 block mb-1">UPI ID (Optional)</span>
                    <input
                      value={profile.upiId}
                      onChange={(e) => setProfile({ ...profile, upiId: e.target.value })}
                      className={inputCls}
                      placeholder="name@upi"
                    />
                  </label>
                </div>
              </div>

              <div className="bg-white rounded-2xl border border-slate-200/90 p-5 shadow-2xs space-y-3.5 text-xs">
                <div className="flex items-center gap-2 pb-2 border-b border-slate-100">
                  <PhoneCall className="w-4 h-4 text-rose-600" />
                  <h3 className="text-sm font-bold text-slate-900">3. Emergency Contact</h3>
                </div>
                <label className="block">
                  <span className="font-semibold text-slate-700 block mb-1">Contact Person Full Name *</span>
                  <input
                    value={profile.emergencyContactName}
                    onChange={(e) => setProfile({ ...profile, emergencyContactName: e.target.value })}
                    className={inputCls}
                    placeholder="Parent / Spouse / Guardian"
                  />
                </label>
                <div className="grid grid-cols-2 gap-3">
                  <label className="block">
                    <span className="font-semibold text-slate-700 block mb-1">Relationship</span>
                    <input
                      value={profile.emergencyContactRelation}
                      onChange={(e) => setProfile({ ...profile, emergencyContactRelation: e.target.value })}
                      className={inputCls}
                      placeholder="Mother / Father / Spouse"
                    />
                  </label>
                  <label className="block">
                    <span className="font-semibold text-slate-700 block mb-1">Emergency Phone *</span>
                    <input
                      value={profile.emergencyContactPhone}
                      inputMode="tel"
                      maxLength={16}
                      onChange={(e) => setProfile({ ...profile, emergencyContactPhone: sanitizePhoneInput(e.target.value) })}
                      className={`${inputCls} font-mono`}
                      placeholder="+91 98..."
                    />
                  </label>
                </div>

                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/70 text-[11px] text-slate-600 flex items-center gap-2">
                  <Building2 className="w-4 h-4 text-teal-600 shrink-0" />
                  <span>All details are encrypted at rest and included in your official HR onboarding dossier PDF.</span>
                </div>
              </div>
            </section>

            {/* SECTION 3: DOCUMENT UPLOADS CHECKLIST */}
            <section className="bg-white rounded-2xl border border-slate-200/90 p-5 shadow-2xs space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
                <div className="flex items-center gap-2">
                  <FileText className="w-4 h-4 text-teal-600" />
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">4. Upload Required Documents</h3>
                    <p className="text-[11px] text-slate-500">Accepted: PDF, JPG, PNG (max 5 MB per file). All uploads are merged into your combined PDF dossier.</p>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {defs.map((def) => {
                  const uploaded = docsByType.get(def.type);
                  const isReq = def.required || (def.requiredWhenNotFresher && !profile.isFresher);
                  const isBusy = uploadingType === def.type;
                  const accept = def.acceptImagesOnly ? 'image/jpeg,image/png,image/webp' : 'application/pdf,image/jpeg,image/png,image/webp';

                  return (
                    <div
                      key={def.type}
                      className={`p-3.5 rounded-xl border transition-all flex flex-col justify-between gap-3 ${
                        uploaded?.status === 'REJECTED'
                          ? 'bg-rose-50/60 border-rose-300'
                          : uploaded?.status === 'APPROVED'
                          ? 'bg-emerald-50/40 border-emerald-200'
                          : uploaded
                          ? 'bg-teal-50/30 border-teal-200'
                          : 'bg-slate-50/60 border-slate-200'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-xs font-bold text-slate-900">{def.label}</span>
                            {isReq ? (
                              <span className="px-1.5 py-0.2 rounded text-[9px] font-bold uppercase bg-rose-50 text-rose-700 border border-rose-200">
                                Required
                              </span>
                            ) : (
                              <span className="px-1.5 py-0.2 rounded text-[9px] font-bold uppercase bg-slate-100 text-slate-500 border border-slate-200">
                                {def.requiredWhenNotFresher && profile.isFresher ? 'Optional (Fresher)' : 'Optional'}
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-slate-500 mt-0.5">{def.description}</p>
                        </div>

                        {uploaded && (
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
                              uploaded.status === 'APPROVED'
                                ? 'bg-emerald-100 text-emerald-800'
                                : uploaded.status === 'REJECTED'
                                ? 'bg-rose-100 text-rose-800'
                                : 'bg-sky-100 text-sky-800'
                            }`}
                          >
                            {uploaded.status}
                          </span>
                        )}
                      </div>

                      {uploaded && (
                        <div className="text-[11px] bg-white border border-slate-200/80 rounded-lg px-2.5 py-2 space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-slate-800 truncate">
                              {uploaded.fileName} ({Math.max(1, Math.round(uploaded.fileSize / 1024))} KB)
                            </span>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => void onboardingService.openDocumentInNewTab(uploaded.id, uploaded.fileName)}
                                className="p-1 text-teal-700 hover:bg-teal-50 rounded cursor-pointer"
                                title="Preview / Download"
                              >
                                <Eye className="w-3.5 h-3.5" />
                              </button>
                              {uploaded.status !== 'APPROVED' && (
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteDoc(uploaded.id)}
                                  className="p-1 text-rose-600 hover:bg-rose-50 rounded cursor-pointer"
                                  title="Remove"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </div>
                          {uploaded.reviewNote && (
                            <p className="text-[10px] font-semibold text-rose-700">Note: {uploaded.reviewNote}</p>
                          )}
                        </div>
                      )}

                      {docResult[def.type] && (
                        <p
                          className={`text-[11px] font-semibold rounded-lg px-2.5 py-1.5 border ${
                            docResult[def.type].type === 'ok'
                              ? 'text-emerald-800 bg-emerald-50 border-emerald-200'
                              : 'text-rose-800 bg-rose-50 border-rose-200'
                          }`}
                        >
                          {docResult[def.type].text}
                        </p>
                      )}

                      {uploaded?.status !== 'APPROVED' && (
                        <label className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-dashed border-teal-400 bg-white hover:bg-teal-50 text-teal-800 text-xs font-bold cursor-pointer transition-colors">
                          <Upload className="w-3.5 h-3.5" />
                          <span>{isBusy ? 'Uploading…' : uploaded ? 'Replace File' : 'Upload File'}</span>
                          <input
                            type="file"
                            accept={accept}
                            disabled={isBusy}
                            className="hidden"
                            onChange={(e) => {
                              const file = e.target.files?.[0];
                              e.target.value = '';
                              void handleFileUpload(def.type, file);
                            }}
                          />
                        </label>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>

            {/* SECTION 4: DIGITAL NDA & POLICY ACKNOWLEDGEMENT */}
            <section className="bg-white rounded-2xl border border-slate-200/90 p-5 shadow-2xs space-y-3 text-xs">
              <div className="flex items-center gap-2 pb-2 border-b border-slate-100">
                <FileCheck2 className="w-4 h-4 text-teal-600" />
                <h3 className="text-sm font-bold text-slate-900">5. NDA & Company Policy Acknowledgement</h3>
              </div>

              <label className="flex items-start gap-2.5 p-3 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={profile.ndaAccepted}
                  onChange={(e) => setProfile({ ...profile, ndaAccepted: e.target.checked })}
                  className="mt-0.5 rounded border-slate-300 text-teal-600"
                />
                <span className="text-slate-700 leading-relaxed">
                  <strong>Confidentiality & Non-Disclosure Agreement (NDA):</strong> I confirm that all client projects, creative shoots, source code, media assets, and proprietary company information shared during my engagement with THRM remain strictly confidential during and after employment.
                </span>
              </label>

              <label className="flex items-start gap-2.5 p-3 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={profile.policyAccepted}
                  onChange={(e) => setProfile({ ...profile, policyAccepted: e.target.checked })}
                  className="mt-0.5 rounded border-slate-300 text-teal-600"
                />
                <span className="text-slate-700 leading-relaxed">
                  <strong>HR & Workplace Code of Conduct:</strong> I certify that all uploaded KYC, educational, and banking information is genuine and accurate, and I agree to abide by the company&apos;s attendance, geofence, break, and anti-proxy device policies.
                </span>
              </label>
            </section>

            {/* STICKY ACTION BAR */}
            <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="text-xs text-slate-600">
                {data?.completeness.readyToSubmit ? (
                  <span className="font-bold text-emerald-700 flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4" />
                    All required details & documents are ready!
                  </span>
                ) : (
                  <span className="text-slate-500 flex items-center gap-1.5">
                    <Clock className="w-4 h-4 text-amber-500 shrink-0" />
                    <span>
                      Remaining:{' '}
                      {[...(data?.completeness.missingFields || []), ...(data?.completeness.missingDocs || [])].slice(0, 3).join(', ')}
                      {[...(data?.completeness.missingFields || []), ...(data?.completeness.missingDocs || [])].length > 3 ? '…' : ''}
                    </span>
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => void handleSaveDraft()}
                  disabled={saving}
                  className="px-4 py-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 cursor-pointer disabled:opacity-50"
                >
                  {saving ? 'Saving…' : 'Save Draft'}
                </button>
                <button
                  type="button"
                  onClick={() => void handleSubmitDossier()}
                  disabled={submitting}
                  className="px-5 py-2.5 rounded-xl bg-[#0D9488] hover:bg-teal-700 text-white text-xs font-bold shadow-sm cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
                >
                  <ShieldCheck className="w-4 h-4" />
                  <span>{submitting ? 'Submitting…' : 'Submit Documentation & Continue'}</span>
                </button>
              </div>
            </div>
          </>
        )}
      </main>
    </div>
  );
};
