import { API_BASE } from '../config/api';

export interface OnboardingProfile {
  fullName: string;
  dateOfBirth: string;
  gender: string;
  bloodGroup: string;
  currentAddress: string;
  permanentAddress: string;
  aadhaarNumber: string;
  panNumber: string;
  bankAccountHolder: string;
  bankName: string;
  bankAccountNumber: string;
  bankIfsc: string;
  upiId: string;
  emergencyContactName: string;
  emergencyContactRelation: string;
  emergencyContactPhone: string;
  highestQualification: string;
  isFresher: boolean;
  previousEmployer: string;
  ndaAccepted: boolean;
  policyAccepted: boolean;
  ndaSignedAt?: string | null;
}

export interface OnboardingDocDefinition {
  type: string;
  label: string;
  description: string;
  required?: boolean;
  requiredWhenNotFresher?: boolean;
  acceptImagesOnly?: boolean;
}

export interface OnboardingDocumentMeta {
  id: string;
  docType: string;
  docLabel: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  reviewNote: string | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  uploadedAt: string | null;
}

export interface OnboardingStatusResponse {
  success: boolean;
  message?: string;
  employee: {
    id: string;
    companyId: string;
    employeeCode: string;
    name: string;
    email: string;
    phone: string | null;
    department: string;
    designation: string;
    policyTierCode: string;
    isDirector: boolean;
  };
  onboardingStatus: 'PENDING_DOCS' | 'SUBMITTED' | 'VERIFIED' | 'CHANGES_REQUESTED' | 'COMPLETED';
  isLocked: boolean;
  requireDocApproval: boolean;
  onboardingNotes: string | null;
  submittedAt: string | null;
  verifiedAt: string | null;
  verifiedBy: string | null;
  profile: OnboardingProfile;
  docDefinitions: OnboardingDocDefinition[];
  documents: OnboardingDocumentMeta[];
  completeness: {
    missingFields: string[];
    missingDocs: string[];
    readyToSubmit: boolean;
  };
}

export interface CompanyOnboardingEmployee {
  id: string;
  employeeCode: string;
  name: string;
  email: string;
  phone: string | null;
  department: string;
  designation: string;
  tier: string;
  onboardingStatus: 'PENDING_DOCS' | 'SUBMITTED' | 'VERIFIED' | 'CHANGES_REQUESTED' | 'COMPLETED';
  onboardingNotes: string | null;
  joinedOn: string | null;
  verifiedBy: string | null;
  docCount: number;
  approvedCount: number;
  rejectedCount: number;
  hasProfile: boolean;
  profileSummary: {
    aadhaarNumber: string | null;
    panNumber: string | null;
    bankName: string | null;
    bankAccountNumber: string | null;
    bankIfsc: string | null;
    emergencyContactName: string | null;
    emergencyContactPhone: string | null;
    ndaAccepted: boolean;
  } | null;
  documents: OnboardingDocumentMeta[];
}

export const onboardingService = {
  async getStatus(employeeId: string): Promise<OnboardingStatusResponse> {
    const res = await fetch(`${API_BASE}/onboarding/status/${encodeURIComponent(employeeId)}`);
    return await res.json();
  },

  async saveProfile(employeeId: string, profile: OnboardingProfile): Promise<{ success: boolean; message: string }> {
    const res = await fetch(`${API_BASE}/onboarding/profile/${encodeURIComponent(employeeId)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(profile),
    });
    return await res.json();
  },

  async uploadDocument(employeeId: string, docType: string, file: File): Promise<{ success: boolean; message: string }> {
    const form = new FormData();
    form.append('docType', docType);
    form.append('file', file);
    const res = await fetch(`${API_BASE}/onboarding/documents/${encodeURIComponent(employeeId)}`, {
      method: 'POST',
      body: form,
    });
    // A proxy in front of the API can answer with an HTML error page (e.g. 413 Request Entity Too Large)
    const body = await res.json().catch(() => null);
    if (body && typeof body.success === 'boolean') return body;
    if (res.status === 413) {
      return { success: false, message: 'This file is too large for the server. Please upload a smaller or compressed PDF/JPG.' };
    }
    if (res.status === 401) {
      return { success: false, message: 'Your session has expired. Please sign in again and retry the upload.' };
    }
    return { success: false, message: `Upload failed (server error ${res.status}). Please try again.` };
  },

  async deleteDocument(docId: string): Promise<{ success: boolean; message: string }> {
    const res = await fetch(`${API_BASE}/onboarding/documents/${encodeURIComponent(docId)}`, {
      method: 'DELETE',
    });
    return await res.json();
  },

  async submitDossier(employeeId: string): Promise<{
    success: boolean;
    message: string;
    onboardingStatus?: string;
    isLocked?: boolean;
    missingFields?: string[];
    missingDocs?: string[];
  }> {
    const res = await fetch(`${API_BASE}/onboarding/submit/${encodeURIComponent(employeeId)}`, {
      method: 'POST',
    });
    return await res.json();
  },

  async getCompanyQueue(): Promise<{ success: boolean; employees: CompanyOnboardingEmployee[]; message?: string }> {
    const res = await fetch(`${API_BASE}/onboarding/company/queue`);
    return await res.json();
  },

  async reviewDocument(docId: string, action: 'approve' | 'reject', note?: string): Promise<{ success: boolean; message: string }> {
    const res = await fetch(`${API_BASE}/onboarding/documents/${encodeURIComponent(docId)}/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, note }),
    });
    return await res.json();
  },

  async verifyEmployee(
    employeeId: string,
    action: 'APPROVE' | 'REQUEST_CHANGES' | 'BYPASS',
    note?: string
  ): Promise<{ success: boolean; message: string }> {
    const res = await fetch(`${API_BASE}/onboarding/verify/${encodeURIComponent(employeeId)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, note }),
    });
    return await res.json();
  },

  async openDocumentInNewTab(docId: string, fileName?: string): Promise<void> {
    const res = await fetch(`${API_BASE}/onboarding/documents/${encodeURIComponent(docId)}/file`);
    if (!res.ok) throw new Error('Could not open document');
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const win = window.open(url, '_blank');
    if (!win) {
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName || 'document';
      a.click();
    }
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  },

  async downloadCombinedDossierPdf(employeeId: string, fileNameHint?: string): Promise<void> {
    const res = await fetch(`${API_BASE}/onboarding/dossier/${encodeURIComponent(employeeId)}/pdf`);
    if (!res.ok) {
      const err = await res.json().catch(() => null);
      throw new Error(err?.message || 'Could not generate combined PDF.');
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const clean = (fileNameHint || employeeId).replace(/[^a-zA-Z0-9_-]/g, '_');
    a.download = `${clean}-Onboarding-Dossier.pdf`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  },
};
