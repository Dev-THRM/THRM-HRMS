import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  FileText,
  Download,
  CheckCircle2,
  XCircle,
  Search,
  RefreshCw,
  Eye,
  ShieldCheck,
  Unlock,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { onboardingService, type CompanyOnboardingEmployee } from '../../services/onboardingService';

const STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  SUBMITTED: { label: 'Awaiting Review', cls: 'bg-sky-50 text-sky-800 border-sky-200' },
  CHANGES_REQUESTED: { label: 'Changes Requested', cls: 'bg-rose-50 text-rose-800 border-rose-200' },
  PENDING_DOCS: { label: 'Docs Pending', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  VERIFIED: { label: 'Verified', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  COMPLETED: { label: 'Completed', cls: 'bg-slate-100 text-slate-700 border-slate-200' },
};

export const DirectorOnboardingTab: React.FC<{ onChanged?: () => void }> = ({ onChanged }) => {
  const [employees, setEmployees] = useState<CompanyOnboardingEmployee[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await onboardingService.getCompanyQueue();
      if (res.success) {
        setEmployees(res.employees || []);
      }
    } catch {
      setMsg({ type: 'err', text: 'Failed to load onboarding queue.' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const notify = (type: 'ok' | 'err', text: string) => {
    setMsg({ type, text });
    setTimeout(() => setMsg(null), 4500);
  };

  const handleReviewDoc = async (docId: string, action: 'approve' | 'reject') => {
    let note: string | undefined;
    if (action === 'reject') {
      const entered = window.prompt('Enter reason for rejection / re-upload instruction:');
      if (entered === null) return;
      note = entered.trim() || 'Document unclear — please re-upload a clearer copy.';
    }
    setBusyId(docId);
    try {
      const res = await onboardingService.reviewDocument(docId, action, note);
      if (res.success) {
        notify('ok', res.message);
        await load();
        onChanged?.();
      } else {
        notify('err', res.message || 'Review action failed.');
      }
    } catch {
      notify('err', 'Network error reviewing document.');
    } finally {
      setBusyId(null);
    }
  };

  const handleVerifyEmployee = async (employeeId: string, action: 'APPROVE' | 'REQUEST_CHANGES' | 'BYPASS') => {
    let note: string | undefined;
    if (action === 'REQUEST_CHANGES') {
      const entered = window.prompt('What should the employee update or re-upload?');
      if (!entered || !entered.trim()) return;
      note = entered.trim();
    } else if (action === 'BYPASS') {
      if (!window.confirm('Unlock attendance portal immediately without waiting for document uploads?')) return;
    }

    setBusyId(employeeId);
    try {
      const res = await onboardingService.verifyEmployee(employeeId, action, note);
      if (res.success) {
        notify('ok', res.message);
        await load();
        onChanged?.();
      } else {
        notify('err', res.message || 'Action failed.');
      }
    } catch {
      notify('err', 'Network error updating onboarding status.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDownloadPdf = async (emp: CompanyOnboardingEmployee) => {
    setDownloadingId(emp.id);
    try {
      await onboardingService.downloadCombinedDossierPdf(emp.id, `${emp.employeeCode}-${emp.name}`);
      notify('ok', `Combined PDF downloaded for ${emp.name}.`);
    } catch (e: any) {
      notify('err', e?.message || 'Could not generate dossier PDF.');
    } finally {
      setDownloadingId(null);
    }
  };

  const counts = useMemo(() => {
    return {
      submitted: employees.filter((e) => e.onboardingStatus === 'SUBMITTED').length,
      pending: employees.filter((e) => e.onboardingStatus === 'PENDING_DOCS').length,
      changes: employees.filter((e) => e.onboardingStatus === 'CHANGES_REQUESTED').length,
      verified: employees.filter((e) => e.onboardingStatus === 'VERIFIED' || e.onboardingStatus === 'COMPLETED').length,
    };
  }, [employees]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return employees.filter((e) => {
      const matchQ =
        !q ||
        e.name.toLowerCase().includes(q) ||
        e.employeeCode.toLowerCase().includes(q) ||
        e.department.toLowerCase().includes(q) ||
        e.email.toLowerCase().includes(q);
      const matchS =
        statusFilter === 'ALL' ||
        (statusFilter === 'VERIFIED'
          ? e.onboardingStatus === 'VERIFIED' || e.onboardingStatus === 'COMPLETED'
          : e.onboardingStatus === statusFilter);
      return matchQ && matchS;
    });
  }, [employees, query, statusFilter]);

  return (
    <div className="p-4 sm:p-5 space-y-4">
      {/* Header + Stats */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <FileText className="w-4 h-4 text-teal-600" />
            <span>Employee Onboarding & Document Dossiers</span>
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Verify KYC, bank details, and uploaded documents, or download each employee&apos;s combined PDF dossier.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 cursor-pointer self-start"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <button
          type="button"
          onClick={() => setStatusFilter(statusFilter === 'SUBMITTED' ? 'ALL' : 'SUBMITTED')}
          className={`p-3 rounded-xl border text-left cursor-pointer transition-all ${
            statusFilter === 'SUBMITTED' ? 'bg-sky-50 border-sky-400 ring-1 ring-sky-400' : 'bg-white border-slate-200'
          }`}
        >
          <span className="text-[10px] font-bold uppercase tracking-wider text-sky-700 block">Awaiting Review</span>
          <span className="text-lg font-black text-slate-900">{counts.submitted}</span>
        </button>
        <button
          type="button"
          onClick={() => setStatusFilter(statusFilter === 'PENDING_DOCS' ? 'ALL' : 'PENDING_DOCS')}
          className={`p-3 rounded-xl border text-left cursor-pointer transition-all ${
            statusFilter === 'PENDING_DOCS' ? 'bg-amber-50 border-amber-400 ring-1 ring-amber-400' : 'bg-white border-slate-200'
          }`}
        >
          <span className="text-[10px] font-bold uppercase tracking-wider text-amber-700 block">Docs Pending</span>
          <span className="text-lg font-black text-slate-900">{counts.pending}</span>
        </button>
        <button
          type="button"
          onClick={() => setStatusFilter(statusFilter === 'CHANGES_REQUESTED' ? 'ALL' : 'CHANGES_REQUESTED')}
          className={`p-3 rounded-xl border text-left cursor-pointer transition-all ${
            statusFilter === 'CHANGES_REQUESTED' ? 'bg-rose-50 border-rose-400 ring-1 ring-rose-400' : 'bg-white border-slate-200'
          }`}
        >
          <span className="text-[10px] font-bold uppercase tracking-wider text-rose-700 block">Changes Requested</span>
          <span className="text-lg font-black text-slate-900">{counts.changes}</span>
        </button>
        <button
          type="button"
          onClick={() => setStatusFilter(statusFilter === 'VERIFIED' ? 'ALL' : 'VERIFIED')}
          className={`p-3 rounded-xl border text-left cursor-pointer transition-all ${
            statusFilter === 'VERIFIED' ? 'bg-emerald-50 border-emerald-400 ring-1 ring-emerald-400' : 'bg-white border-slate-200'
          }`}
        >
          <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 block">Verified / Active</span>
          <span className="text-lg font-black text-slate-900">{counts.verified}</span>
        </button>
      </div>

      {msg && (
        <div
          className={`p-3 rounded-xl border text-xs font-semibold flex items-center gap-2 ${
            msg.type === 'ok' ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          {msg.type === 'ok' ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertTriangle className="w-4 h-4 shrink-0" />}
          <span>{msg.text}</span>
        </div>
      )}

      {/* Search */}
      <div className="relative max-w-sm">
        <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search employee name, code or department..."
          className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 bg-white text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-500/20"
        />
      </div>

      {/* Employee List */}
      <div className="space-y-3">
        {loading && employees.length === 0 ? (
          <p className="text-xs text-slate-400 py-8 text-center">Loading onboarding queue…</p>
        ) : filtered.length === 0 ? (
          <p className="text-xs text-slate-400 py-8 text-center">No employees match your filter.</p>
        ) : (
          filtered.map((emp) => {
            const badge = STATUS_BADGE[emp.onboardingStatus] || STATUS_BADGE.COMPLETED;
            const isOpen = expandedId === emp.id;
            return (
              <div key={emp.id} className="bg-white rounded-2xl border border-slate-200/90 overflow-hidden shadow-2xs">
                <div
                  onClick={() => setExpandedId(isOpen ? null : emp.id)}
                  className="p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 cursor-pointer hover:bg-slate-50/70 transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    {isOpen ? (
                      <ChevronUp className="w-4 h-4 text-teal-600 shrink-0" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                    )}
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs sm:text-sm font-bold text-slate-900">{emp.name}</span>
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${badge.cls}`}>
                          {badge.label}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 truncate mt-0.5">
                        {emp.employeeCode} · {emp.designation} ({emp.department}) · {emp.docCount} doc(s) uploaded
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      onClick={() => void handleDownloadPdf(emp)}
                      disabled={downloadingId === emp.id}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>{downloadingId === emp.id ? 'Generating…' : 'Combined PDF'}</span>
                    </button>

                    {(emp.onboardingStatus === 'SUBMITTED' || emp.onboardingStatus === 'CHANGES_REQUESTED' || emp.onboardingStatus === 'PENDING_DOCS') && (
                      <button
                        type="button"
                        disabled={busyId === emp.id}
                        onClick={() => void handleVerifyEmployee(emp.id, emp.onboardingStatus === 'PENDING_DOCS' ? 'BYPASS' : 'APPROVE')}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-[#0D9488] hover:bg-teal-700 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                      >
                        {emp.onboardingStatus === 'PENDING_DOCS' ? <Unlock className="w-3.5 h-3.5" /> : <ShieldCheck className="w-3.5 h-3.5" />}
                        <span>{emp.onboardingStatus === 'PENDING_DOCS' ? 'Unlock Directly' : 'Approve & Unlock'}</span>
                      </button>
                    )}
                  </div>
                </div>

                {isOpen && (
                  <div className="border-t border-slate-100 bg-slate-50/70 p-4 space-y-4">
                    {/* Profile KYC Summary */}
                    {emp.profileSummary ? (
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs bg-white p-3 rounded-xl border border-slate-200">
                        <div>
                          <span className="text-[10px] font-bold uppercase text-slate-400 block">Aadhaar / PAN</span>
                          <span className="font-mono font-semibold text-slate-800">
                            {emp.profileSummary.aadhaarNumber || '—'} · {emp.profileSummary.panNumber || '—'}
                          </span>
                        </div>
                        <div>
                          <span className="text-[10px] font-bold uppercase text-slate-400 block">Bank & IFSC</span>
                          <span className="font-mono font-semibold text-slate-800">
                            {emp.profileSummary.bankName || '—'} ({emp.profileSummary.bankAccountNumber || '—'} / {emp.profileSummary.bankIfsc || '—'})
                          </span>
                        </div>
                        <div>
                          <span className="text-[10px] font-bold uppercase text-slate-400 block">Emergency Contact</span>
                          <span className="font-semibold text-slate-800">
                            {emp.profileSummary.emergencyContactName || '—'} ({emp.profileSummary.emergencyContactPhone || '—'})
                          </span>
                        </div>
                        <div>
                          <span className="text-[10px] font-bold uppercase text-slate-400 block">NDA & Policies</span>
                          <span className={`font-bold ${emp.profileSummary.ndaAccepted ? 'text-emerald-700' : 'text-amber-700'}`}>
                            {emp.profileSummary.ndaAccepted ? '✅ Digitally Accepted' : '⏳ Pending Signature'}
                          </span>
                        </div>
                      </div>
                    ) : (
                      <p className="text-xs text-slate-500 italic">Employee has not saved their KYC / Bank profile yet.</p>
                    )}

                    {/* Uploaded Documents Table */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                          Uploaded Documents ({emp.documents.length})
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={busyId === emp.id}
                            onClick={() => void handleVerifyEmployee(emp.id, 'REQUEST_CHANGES')}
                            className="px-2.5 py-1 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-[11px] font-bold cursor-pointer"
                          >
                            Request Re-Upload
                          </button>
                        </div>
                      </div>

                      {emp.documents.length === 0 ? (
                        <p className="text-xs text-slate-400 bg-white border border-slate-200 rounded-xl p-4 text-center">
                          No documents uploaded yet.
                        </p>
                      ) : (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                          {emp.documents.map((doc) => (
                            <div
                              key={doc.id}
                              className="bg-white rounded-xl border border-slate-200 p-3 flex items-center justify-between gap-2 text-xs"
                            >
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <span className="font-bold text-slate-900 truncate">{doc.docLabel}</span>
                                  <span
                                    className={`px-1.5 py-0.2 rounded text-[9px] font-bold ${
                                      doc.status === 'APPROVED'
                                        ? 'bg-emerald-100 text-emerald-800'
                                        : doc.status === 'REJECTED'
                                        ? 'bg-rose-100 text-rose-800'
                                        : 'bg-sky-100 text-sky-800'
                                    }`}
                                  >
                                    {doc.status}
                                  </span>
                                </div>
                                <p className="text-[10px] text-slate-500 truncate mt-0.5">
                                  {doc.fileName} · {Math.max(1, Math.round(doc.fileSize / 1024))} KB
                                </p>
                                {doc.reviewNote && (
                                  <p className="text-[10px] text-rose-700 font-semibold mt-0.5">{doc.reviewNote}</p>
                                )}
                              </div>

                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => void onboardingService.openDocumentInNewTab(doc.id, doc.fileName)}
                                  className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
                                  title="View Document"
                                >
                                  <Eye className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={busyId === doc.id}
                                  onClick={() => void handleReviewDoc(doc.id, 'approve')}
                                  className="p-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 cursor-pointer"
                                  title="Approve Document"
                                >
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={busyId === doc.id}
                                  onClick={() => void handleReviewDoc(doc.id, 'reject')}
                                  className="p-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 cursor-pointer"
                                  title="Reject & Request Re-upload"
                                >
                                  <XCircle className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
