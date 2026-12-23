import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import multer from 'multer';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { pool, getDbStatus } from '../config/db';
import { requireAdmin, authCompanyId, requireEmployeeAccess, canAccessEmployee, resolveEffectiveRole } from '../middleware/auth';
import { notifyDirectorsOnboarding } from '../utils/directors';
import { frontendBaseUrl } from '../utils/resetLinks';
import { isValidPersonName, isValidPhone } from '../utils/validation';
import { embedUploadedImage } from '../utils/pdfImages';

export const onboardingRouter = Router();

export const DOC_DEFINITIONS = [
  { type: 'PHOTO', label: 'Passport-Size Photograph', description: 'Recent clear headshot (JPG / PNG)', required: true, acceptImagesOnly: true },
  { type: 'AADHAAR', label: 'Aadhaar Card', description: 'Front & back copy as PDF or image', required: true },
  { type: 'PAN', label: 'PAN Card', description: 'Clear copy of Permanent Account Number card', required: true },
  { type: 'BANK_PROOF', label: 'Cancelled Cheque / Passbook', description: 'Bank account proof with IFSC & account number', required: true },
  { type: 'OFFER_LETTER', label: 'Signed Offer / Appointment Letter', description: 'Signed copy of your offer or internship letter', required: true },
  { type: 'EDUCATION_CERT', label: 'Educational Certificate', description: 'Latest degree, marksheet, or college ID', required: true },
  { type: 'EXPERIENCE_LETTER', label: 'Previous Experience / Relieving Letter', description: 'Required unless marked as Fresher / First Job', requiredWhenNotFresher: true },
  { type: 'SIGNED_NDA', label: 'Signed NDA / Policy Document (Optional)', description: 'Optional if you prefer uploading a wet-signed NDA', required: false },
] as const;

const VALID_DOC_TYPES = new Set<string>(DOC_DEFINITIONS.map((d) => d.type));
const ALLOWED_MIME_TYPES = new Set(['application/pdf', 'image/jpeg', 'image/jpg', 'image/png', 'image/webp']);
const MAX_FILE_BYTES = 5 * 1024 * 1024; // 5 MB

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_FILE_BYTES },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED_MIME_TYPES.has(file.mimetype.toLowerCase())) cb(null, true);
    else cb(new Error('Only PDF, JPG, PNG, or WEBP files (max 5 MB) are allowed.'));
  },
});

const safeAscii = (val: unknown): string =>
  String(val ?? '')
    .replace(/₹/g, 'Rs.')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

function computeGateState(onboardingStatus: string | null | undefined, requireApproval: boolean, isDirector: boolean) {
  const status = String(onboardingStatus || 'COMPLETED').toUpperCase();
  if (isDirector) return { status: 'COMPLETED', isLocked: false };
  const isLocked =
    status === 'PENDING_DOCS' ||
    status === 'CHANGES_REQUESTED' ||
    (status === 'SUBMITTED' && requireApproval);
  return { status, isLocked };
}

function validateCompleteness(profile: any, docs: any[]) {
  const missingFields: string[] = [];
  if (!profile?.full_name?.trim()) missingFields.push('Full Legal Name');
  if (!profile?.date_of_birth) missingFields.push('Date of Birth');
  if (!profile?.current_address?.trim()) missingFields.push('Current Address');
  if (!profile?.aadhaar_number?.trim()) missingFields.push('Aadhaar Number');
  if (!profile?.pan_number?.trim()) missingFields.push('PAN Number');
  if (!profile?.bank_account_holder?.trim()) missingFields.push('Account Holder Name');
  if (!profile?.bank_name?.trim()) missingFields.push('Bank Name');
  if (!profile?.bank_account_number?.trim()) missingFields.push('Bank Account Number');
  if (!profile?.bank_ifsc?.trim()) missingFields.push('Bank IFSC Code');
  if (!profile?.emergency_contact_name?.trim() || !profile?.emergency_contact_phone?.trim()) missingFields.push('Emergency Contact Name & Phone');
  if (!profile?.highest_qualification?.trim()) missingFields.push('Highest Qualification');
  if (!profile?.nda_accepted) missingFields.push('NDA & Confidentiality Acceptance');
  if (!profile?.policy_accepted) missingFields.push('Company Policy Acknowledgement');

  const isFresher = Boolean(profile?.is_fresher);
  const uploadedByType = new Map(docs.map((d) => [d.doc_type, d]));
  const missingDocs: string[] = [];

  for (const def of DOC_DEFINITIONS) {
    const reqNow = ('required' in def && def.required) || ('requiredWhenNotFresher' in def && def.requiredWhenNotFresher && !isFresher);
    if (!reqNow) continue;
    const doc = uploadedByType.get(def.type);
    if (!doc || doc.status === 'REJECTED') {
      missingDocs.push(def.label);
    }
  }

  return { missingFields, missingDocs, readyToSubmit: missingFields.length === 0 && missingDocs.length === 0 };
}

/**
 * 1. Get Onboarding Status, Profile & Uploaded Document Metadata for an Employee
 * GET /api/onboarding/status/:employeeId
 */
onboardingRouter.get('/status/:employeeId', requireEmployeeAccess, async (req: Request, res: Response): Promise<void> => {
  try {
    if (!getDbStatus()) {
      res.status(503).json({ success: false, message: 'Database unavailable.' });
      return;
    }

    const { employeeId } = req.params;
    const [empRows]: any = await pool.query(
      `SELECT id, company_id, employee_code, name, email, phone, department, designation, role, policy_tier_code,
              onboarding_status, onboarding_submitted_at, onboarding_verified_at, onboarding_verified_by, onboarding_notes
       FROM employees WHERE id = ? LIMIT 1`,
      [employeeId]
    );
    const emp = empRows?.[0];
    if (!emp) {
      res.status(404).json({ success: false, message: 'Employee not found.' });
      return;
    }

    const isDirector = resolveEffectiveRole(emp) === 'ADMIN';
    const [csRows]: any = await pool
      .query('SELECT require_doc_approval_before_punch FROM company_settings WHERE company_id = ? LIMIT 1', [emp.company_id])
      .catch(() => [[]]);
    const requireDocApproval = Boolean(csRows?.[0]?.require_doc_approval_before_punch);
    const gate = computeGateState(emp.onboarding_status, requireDocApproval, isDirector);

    const [profRows]: any = await pool.query(
      `SELECT *, DATE_FORMAT(date_of_birth, '%Y-%m-%d') AS dob_str
       FROM employee_onboarding_profiles WHERE employee_id = ? LIMIT 1`,
      [employeeId]
    );
    const prof = profRows?.[0] || null;

    const [docRows]: any = await pool.query(
      `SELECT id, doc_type, doc_label, file_name, mime_type, file_size, status, review_note, reviewed_by,
              DATE_FORMAT(reviewed_at, '%d %b %Y, %h:%i %p') AS reviewed_at_fmt,
              DATE_FORMAT(uploaded_at, '%d %b %Y, %h:%i %p') AS uploaded_at_fmt
       FROM employee_documents
       WHERE employee_id = ?
       ORDER BY uploaded_at DESC`,
      [employeeId]
    );

    const completeness = validateCompleteness(
      prof || { full_name: emp.name },
      docRows || []
    );

    res.json({
      success: true,
      employee: {
        id: emp.id,
        companyId: emp.company_id,
        employeeCode: emp.employee_code,
        name: emp.name,
        email: emp.email,
        phone: emp.phone,
        department: emp.department,
        designation: emp.designation,
        policyTierCode: emp.policy_tier_code,
        isDirector,
      },
      onboardingStatus: gate.status,
      isLocked: gate.isLocked,
      requireDocApproval,
      onboardingNotes: emp.onboarding_notes || null,
      submittedAt: emp.onboarding_submitted_at,
      verifiedAt: emp.onboarding_verified_at,
      verifiedBy: emp.onboarding_verified_by,
      profile: prof
        ? {
            fullName: prof.full_name || emp.name,
            dateOfBirth: prof.dob_str || '',
            gender: prof.gender || '',
            bloodGroup: prof.blood_group || '',
            currentAddress: prof.current_address || '',
            permanentAddress: prof.permanent_address || '',
            aadhaarNumber: prof.aadhaar_number || '',
            panNumber: prof.pan_number || '',
            bankAccountHolder: prof.bank_account_holder || emp.name,
            bankName: prof.bank_name || '',
            bankAccountNumber: prof.bank_account_number || '',
            bankIfsc: prof.bank_ifsc || '',
            upiId: prof.upi_id || '',
            emergencyContactName: prof.emergency_contact_name || '',
            emergencyContactRelation: prof.emergency_contact_relation || '',
            emergencyContactPhone: prof.emergency_contact_phone || '',
            highestQualification: prof.highest_qualification || '',
            isFresher: Boolean(prof.is_fresher),
            previousEmployer: prof.previous_employer || '',
            ndaAccepted: Boolean(prof.nda_accepted),
            policyAccepted: Boolean(prof.policy_accepted),
            ndaSignedAt: prof.nda_signed_at || null,
          }
        : {
            fullName: emp.name,
            dateOfBirth: '',
            gender: '',
            bloodGroup: '',
            currentAddress: '',
            permanentAddress: '',
            aadhaarNumber: '',
            panNumber: '',
            bankAccountHolder: emp.name,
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
          },
      docDefinitions: DOC_DEFINITIONS,
      documents: (docRows || []).map((d: any) => ({
        id: d.id,
        docType: d.doc_type,
        docLabel: d.doc_label,
        fileName: d.file_name,
        mimeType: d.mime_type,
        fileSize: Number(d.file_size),
        status: d.status,
        reviewNote: d.review_note || null,
        reviewedBy: d.reviewed_by || null,
        reviewedAt: d.reviewed_at_fmt || null,
        uploadedAt: d.uploaded_at_fmt || null,
      })),
      completeness,
    });
  } catch (err: any) {
    console.error('Get onboarding status error:', err);
    res.status(500).json({ success: false, message: 'Server error loading onboarding details.' });
  }
});

/**
 * 2. Save / Update Employee Onboarding Profile (KYC, Bank, Emergency, Education, NDA)
 * PUT /api/onboarding/profile/:employeeId
 */
onboardingRouter.put('/profile/:employeeId', requireEmployeeAccess, async (req: Request, res: Response): Promise<void> => {
  try {
    if (!getDbStatus()) {
      res.status(503).json({ success: false, message: 'Database unavailable.' });
      return;
    }

    const { employeeId } = req.params;
    const b = req.body || {};

    const [empRows]: any = await pool.query('SELECT id, company_id, name FROM employees WHERE id = ? LIMIT 1', [employeeId]);
    const emp = empRows?.[0];
    if (!emp) {
      res.status(404).json({ success: false, message: 'Employee not found.' });
      return;
    }

    if (b.fullName && String(b.fullName).trim() && !isValidPersonName(b.fullName)) {
      res.status(400).json({ success: false, message: 'Full name may contain only letters, spaces, dots, apostrophes and hyphens.' });
      return;
    }
    if (b.bankAccountHolder && String(b.bankAccountHolder).trim() && !isValidPersonName(b.bankAccountHolder)) {
      res.status(400).json({ success: false, message: 'Account holder name may contain only letters, spaces, dots, apostrophes and hyphens.' });
      return;
    }
    if (b.emergencyContactName && String(b.emergencyContactName).trim() && !isValidPersonName(b.emergencyContactName)) {
      res.status(400).json({ success: false, message: 'Emergency contact name may contain only letters, spaces, dots, apostrophes and hyphens.' });
      return;
    }
    if (b.emergencyContactPhone && String(b.emergencyContactPhone).trim() && !isValidPhone(b.emergencyContactPhone)) {
      res.status(400).json({ success: false, message: 'Emergency contact phone must be a valid number (10–15 digits).' });
      return;
    }

    const pan = String(b.panNumber || '').trim().toUpperCase();
    if (pan && !/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(pan)) {
      res.status(400).json({ success: false, message: 'PAN number format looks invalid (expected e.g. ABCDE1234F).' });
      return;
    }

    const aadhaarDigits = String(b.aadhaarNumber || '').replace(/\s+/g, '');
    if (aadhaarDigits && !/^\d{12}$/.test(aadhaarDigits)) {
      res.status(400).json({ success: false, message: 'Aadhaar number must be 12 digits.' });
      return;
    }

    const ifsc = String(b.bankIfsc || '').trim().toUpperCase();
    if (ifsc && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)) {
      res.status(400).json({ success: false, message: 'Bank IFSC code must be 11 characters (e.g. HDFC0001234).' });
      return;
    }

    const dob = b.dateOfBirth && /^\d{4}-\d{2}-\d{2}$/.test(String(b.dateOfBirth)) ? String(b.dateOfBirth) : null;
    const ndaAccepted = b.ndaAccepted ? 1 : 0;
    const policyAccepted = b.policyAccepted ? 1 : 0;

    await pool.query(
      `INSERT INTO employee_onboarding_profiles (
         employee_id, company_id, full_name, date_of_birth, gender, blood_group,
         current_address, permanent_address, aadhaar_number, pan_number,
         bank_account_holder, bank_name, bank_account_number, bank_ifsc, upi_id,
         emergency_contact_name, emergency_contact_relation, emergency_contact_phone,
         highest_qualification, is_fresher, previous_employer,
         nda_accepted, policy_accepted, nda_signed_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         full_name = VALUES(full_name),
         date_of_birth = VALUES(date_of_birth),
         gender = VALUES(gender),
         blood_group = VALUES(blood_group),
         current_address = VALUES(current_address),
         permanent_address = VALUES(permanent_address),
         aadhaar_number = VALUES(aadhaar_number),
         pan_number = VALUES(pan_number),
         bank_account_holder = VALUES(bank_account_holder),
         bank_name = VALUES(bank_name),
         bank_account_number = VALUES(bank_account_number),
         bank_ifsc = VALUES(bank_ifsc),
         upi_id = VALUES(upi_id),
         emergency_contact_name = VALUES(emergency_contact_name),
         emergency_contact_relation = VALUES(emergency_contact_relation),
         emergency_contact_phone = VALUES(emergency_contact_phone),
         highest_qualification = VALUES(highest_qualification),
         is_fresher = VALUES(is_fresher),
         previous_employer = VALUES(previous_employer),
         nda_accepted = VALUES(nda_accepted),
         policy_accepted = VALUES(policy_accepted),
         nda_signed_at = COALESCE(employee_onboarding_profiles.nda_signed_at, VALUES(nda_signed_at))`,
      [
        employeeId,
        emp.company_id,
        String(b.fullName || emp.name).trim().slice(0, 150),
        dob,
        String(b.gender || '').trim().slice(0, 20) || null,
        String(b.bloodGroup || '').trim().slice(0, 15) || null,
        String(b.currentAddress || '').trim().slice(0, 1000) || null,
        String(b.permanentAddress || '').trim().slice(0, 1000) || null,
        aadhaarDigits || null,
        pan || null,
        String(b.bankAccountHolder || emp.name).trim().slice(0, 150) || null,
        String(b.bankName || '').trim().slice(0, 120) || null,
        String(b.bankAccountNumber || '').trim().slice(0, 40) || null,
        ifsc || null,
        String(b.upiId || '').trim().slice(0, 100) || null,
        String(b.emergencyContactName || '').trim().slice(0, 150) || null,
        String(b.emergencyContactRelation || '').trim().slice(0, 60) || null,
        String(b.emergencyContactPhone || '').trim().slice(0, 30) || null,
        String(b.highestQualification || '').trim().slice(0, 150) || null,
        b.isFresher ? 1 : 0,
        String(b.previousEmployer || '').trim().slice(0, 150) || null,
        ndaAccepted,
        policyAccepted,
        ndaAccepted && policyAccepted ? new Date() : null,
      ]
    );

    res.json({ success: true, message: 'Onboarding profile saved.' });
  } catch (err: any) {
    console.error('Save onboarding profile error:', err);
    res.status(500).json({ success: false, message: 'Server error saving onboarding profile.' });
  }
});

/**
 * 3. Upload / Replace an Onboarding Document
 * POST /api/onboarding/documents/:employeeId  (multipart/form-data: docType, file)
 */
onboardingRouter.post('/documents/:employeeId', requireEmployeeAccess, (req: Request, res: Response) => {
  upload.single('file')(req, res, async (uploadErr: any) => {
    if (uploadErr) {
      const message =
        uploadErr.code === 'LIMIT_FILE_SIZE' ? 'File must be 5 MB or smaller.' : uploadErr.message || 'Invalid file upload.';
      res.status(uploadErr.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ success: false, message });
      return;
    }

    try {
      if (!getDbStatus()) {
        res.status(503).json({ success: false, message: 'Database unavailable.' });
        return;
      }

      const { employeeId } = req.params;
      const docType = String(req.body?.docType || '').trim().toUpperCase();
      const file = req.file;

      if (!VALID_DOC_TYPES.has(docType)) {
        res.status(400).json({ success: false, message: 'Invalid document type.' });
        return;
      }
      if (!file || !file.buffer || file.buffer.length === 0) {
        res.status(400).json({ success: false, message: 'Please attach a valid PDF or image file.' });
        return;
      }

      const def = DOC_DEFINITIONS.find((d) => d.type === docType)!;
      if ('acceptImagesOnly' in def && def.acceptImagesOnly && !file.mimetype.startsWith('image/')) {
        res.status(400).json({ success: false, message: 'Passport-size photo must be a JPG, PNG, or WEBP image.' });
        return;
      }

      const [empRows]: any = await pool.query('SELECT id, company_id FROM employees WHERE id = ? LIMIT 1', [employeeId]);
      const emp = empRows?.[0];
      if (!emp) {
        res.status(404).json({ success: false, message: 'Employee not found.' });
        return;
      }

      const docId = `doc-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
      const mimeType = file.mimetype === 'image/jpg' ? 'image/jpeg' : file.mimetype.toLowerCase();

      await pool.query(
        `INSERT INTO employee_documents (
           id, employee_id, company_id, doc_type, doc_label, file_name, mime_type, file_size, file_data, status, review_note, reviewed_by, reviewed_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', NULL, NULL, NULL)
         ON DUPLICATE KEY UPDATE
           file_name = VALUES(file_name),
           mime_type = VALUES(mime_type),
           file_size = VALUES(file_size),
           file_data = VALUES(file_data),
           status = 'PENDING',
           review_note = NULL,
           reviewed_by = NULL,
           reviewed_at = NULL`,
        [docId, employeeId, emp.company_id, docType, def.label, file.originalname.slice(0, 250), mimeType, file.size, file.buffer]
      );

      res.status(201).json({
        success: true,
        message: `${def.label} uploaded successfully.`,
      });
    } catch (err: any) {
      console.error('Upload document error:', err?.code, err?.message);
      if (err?.code === 'ER_NET_PACKET_TOO_LARGE') {
        // MySQL's max_allowed_packet is smaller than this file
        res.status(413).json({ success: false, message: 'This file is too large for the database. Please upload a smaller or compressed PDF/JPG.' });
        return;
      }
      res.status(500).json({ success: false, message: 'Server error uploading document. Please try again.' });
    }
  });
});

/**
 * 4. Delete an uploaded document (own unverified doc or Director)
 * DELETE /api/onboarding/documents/:docId
 */
onboardingRouter.delete('/documents/:docId', async (req: Request, res: Response): Promise<void> => {
  try {
    const [rows]: any = await pool.query('SELECT id, employee_id, status FROM employee_documents WHERE id = ? LIMIT 1', [req.params.docId]);
    const doc = rows?.[0];
    if (!doc) {
      res.status(404).json({ success: false, message: 'Document not found.' });
      return;
    }
    if (!(await canAccessEmployee(req.authUser, doc.employee_id))) {
      res.status(403).json({ success: false, message: 'Access denied.' });
      return;
    }
    if (doc.status === 'APPROVED' && req.authUser?.role !== 'ADMIN') {
      res.status(403).json({ success: false, message: 'Approved documents can only be removed by a Director.' });
      return;
    }
    await pool.query('DELETE FROM employee_documents WHERE id = ?', [doc.id]);
    res.json({ success: true, message: 'Document removed.' });
  } catch (err: any) {
    console.error('Delete doc error:', err);
    res.status(500).json({ success: false, message: 'Server error removing document.' });
  }
});

/**
 * 5. Stream single uploaded document binary
 * GET /api/onboarding/documents/:docId/file
 */
onboardingRouter.get('/documents/:docId/file', async (req: Request, res: Response): Promise<void> => {
  try {
    const [rows]: any = await pool.query(
      'SELECT id, employee_id, file_name, mime_type, file_data FROM employee_documents WHERE id = ? LIMIT 1',
      [req.params.docId]
    );
    const doc = rows?.[0];
    if (!doc) {
      res.status(404).json({ success: false, message: 'Document not found.' });
      return;
    }
    if (!(await canAccessEmployee(req.authUser, doc.employee_id))) {
      res.status(403).json({ success: false, message: 'Access denied.' });
      return;
    }

    const buf = Buffer.isBuffer(doc.file_data) ? doc.file_data : Buffer.from(doc.file_data);
    res.setHeader('Content-Type', doc.mime_type || 'application/octet-stream');
    res.setHeader('Content-Disposition', `inline; filename="${safeAscii(doc.file_name || 'document')}"`);
    res.send(buf);
  } catch (err: any) {
    console.error('Stream document error:', err);
    res.status(500).json({ success: false, message: 'Server error fetching document file.' });
  }
});

/**
 * 6. Final Submit Onboarding Dossier (Unlocks attendance immediately OR awaits Director Approval depending on company setting)
 * POST /api/onboarding/submit/:employeeId
 */
onboardingRouter.post('/submit/:employeeId', requireEmployeeAccess, async (req: Request, res: Response): Promise<void> => {
  try {
    if (!getDbStatus()) {
      res.status(503).json({ success: false, message: 'Database unavailable.' });
      return;
    }
    const { employeeId } = req.params;

    const [empRows]: any = await pool.query(
      'SELECT id, company_id, name, employee_code, department, designation FROM employees WHERE id = ? LIMIT 1',
      [employeeId]
    );
    const emp = empRows?.[0];
    if (!emp) {
      res.status(404).json({ success: false, message: 'Employee not found.' });
      return;
    }

    const [profRows]: any = await pool.query('SELECT * FROM employee_onboarding_profiles WHERE employee_id = ? LIMIT 1', [employeeId]);
    const prof = profRows?.[0] || null;
    const [docRows]: any = await pool.query('SELECT id, doc_type, doc_label, status FROM employee_documents WHERE employee_id = ?', [employeeId]);

    const { missingFields, missingDocs, readyToSubmit } = validateCompleteness(prof, docRows || []);
    if (!readyToSubmit) {
      const parts = [];
      if (missingFields.length) parts.push(`Missing details: ${missingFields.join(', ')}`);
      if (missingDocs.length) parts.push(`Missing documents: ${missingDocs.join(', ')}`);
      res.status(400).json({ success: false, message: parts.join(' | '), missingFields, missingDocs });
      return;
    }

    const [csRows]: any = await pool
      .query('SELECT require_doc_approval_before_punch FROM company_settings WHERE company_id = ? LIMIT 1', [emp.company_id])
      .catch(() => [[]]);
    const requiresApproval = Boolean(csRows?.[0]?.require_doc_approval_before_punch);
    const nextStatus = requiresApproval ? 'SUBMITTED' : 'VERIFIED';

    await pool.query(
      `UPDATE employees
       SET onboarding_status = ?, onboarding_submitted_at = NOW(), onboarding_notes = NULL,
           onboarding_verified_at = IF(? = 'VERIFIED', NOW(), onboarding_verified_at),
           onboarding_verified_by = IF(? = 'VERIFIED', 'Auto-Verified on Submission', onboarding_verified_by)
       WHERE id = ?`,
      [nextStatus, nextStatus, nextStatus, employeeId]
    );

    if (!requiresApproval) {
      await pool.query("UPDATE employee_documents SET status = 'APPROVED', reviewed_at = NOW(), reviewed_by = 'Auto-Approved' WHERE employee_id = ? AND status = 'PENDING'", [employeeId]);
    }

    void notifyDirectorsOnboarding(emp.company_id, {
      employeeName: emp.name || 'Employee',
      employeeCode: emp.employee_code || emp.id,
      department: emp.department || 'Operations',
      designation: emp.designation || 'Staff',
      docCount: (docRows || []).length,
      requiresApproval,
      dashboardUrl: frontendBaseUrl(req),
    });

    res.json({
      success: true,
      onboardingStatus: nextStatus,
      isLocked: requiresApproval,
      message: requiresApproval
        ? 'Documentation submitted! Waiting for Director verification before your attendance portal unlocks.'
        : 'Documentation complete! Your attendance & employee portal is now unlocked.',
    });
  } catch (err: any) {
    console.error('Submit onboarding error:', err);
    res.status(500).json({ success: false, message: 'Server error submitting onboarding dossier.' });
  }
});

/**
 * 7. Director Queue: All Company Employees with Onboarding Status & Documents
 * GET /api/onboarding/company/queue
 */
onboardingRouter.get('/company/queue', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  try {
    if (!getDbStatus()) {
      res.status(503).json({ success: false, message: 'Database unavailable.' });
      return;
    }

    const companyId = authCompanyId(req);
    const [employees]: any = await pool.query(
      `SELECT id, employee_code, name, email, phone, department, designation, policy_tier_code,
              onboarding_status, onboarding_submitted_at, onboarding_verified_at, onboarding_verified_by, onboarding_notes,
              DATE_FORMAT(created_at, '%d %b %Y') AS created_fmt
       FROM employees
       WHERE company_id = ? AND IFNULL(status, 'ACTIVE') = 'ACTIVE'
       ORDER BY FIELD(IFNULL(onboarding_status, 'COMPLETED'), 'SUBMITTED', 'CHANGES_REQUESTED', 'PENDING_DOCS', 'VERIFIED', 'COMPLETED'), name ASC`,
      [companyId]
    );

    const empIds = (employees || []).map((e: any) => e.id);
    const docsByEmp = new Map<string, any[]>();
    const profByEmp = new Map<string, any>();

    if (empIds.length > 0) {
      const [docs]: any = await pool.query(
        `SELECT id, employee_id, doc_type, doc_label, file_name, mime_type, file_size, status, review_note,
                DATE_FORMAT(uploaded_at, '%d %b %Y') AS uploaded_fmt
         FROM employee_documents WHERE employee_id IN (?) ORDER BY uploaded_at DESC`,
        [empIds]
      );
      for (const d of docs || []) {
        if (!docsByEmp.has(d.employee_id)) docsByEmp.set(d.employee_id, []);
        docsByEmp.get(d.employee_id)!.push({
          id: d.id,
          docType: d.doc_type,
          docLabel: d.doc_label,
          fileName: d.file_name,
          mimeType: d.mime_type,
          fileSize: Number(d.file_size),
          status: d.status,
          reviewNote: d.review_note || null,
          uploadedAt: d.uploaded_fmt,
        });
      }

      const [profs]: any = await pool.query(
        `SELECT employee_id, aadhaar_number, pan_number, bank_name, bank_account_number, bank_ifsc,
                emergency_contact_name, emergency_contact_phone, nda_accepted, policy_accepted
         FROM employee_onboarding_profiles WHERE employee_id IN (?)`,
        [empIds]
      );
      for (const p of profs || []) profByEmp.set(p.employee_id, p);
    }

    res.json({
      success: true,
      employees: (employees || []).map((e: any) => {
        const docs = docsByEmp.get(e.id) || [];
        const prof = profByEmp.get(e.id) || null;
        return {
          id: e.id,
          employeeCode: e.employee_code,
          name: e.name,
          email: e.email,
          phone: e.phone,
          department: e.department,
          designation: e.designation,
          tier: e.policy_tier_code,
          onboardingStatus: e.onboarding_status || 'COMPLETED',
          onboardingNotes: e.onboarding_notes || null,
          joinedOn: e.created_fmt,
          verifiedBy: e.onboarding_verified_by || null,
          docCount: docs.length,
          approvedCount: docs.filter((d) => d.status === 'APPROVED').length,
          rejectedCount: docs.filter((d) => d.status === 'REJECTED').length,
          hasProfile: Boolean(prof),
          profileSummary: prof
            ? {
                aadhaarNumber: prof.aadhaar_number || null,
                panNumber: prof.pan_number || null,
                bankName: prof.bank_name || null,
                bankAccountNumber: prof.bank_account_number || null,
                bankIfsc: prof.bank_ifsc || null,
                emergencyContactName: prof.emergency_contact_name || null,
                emergencyContactPhone: prof.emergency_contact_phone || null,
                ndaAccepted: Boolean(prof.nda_accepted && prof.policy_accepted),
              }
            : null,
          documents: docs,
        };
      }),
    });
  } catch (err: any) {
    console.error('Company onboarding queue error:', err);
    res.status(500).json({ success: false, message: 'Server error loading onboarding queue.' });
  }
});

/**
 * 8. Director reviews one document (Approve or Reject with re-upload note)
 * POST /api/onboarding/documents/:docId/review  { action: 'approve' | 'reject', note? }
 */
onboardingRouter.post('/documents/:docId/review', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  try {
    const action = String(req.body?.action || '').toLowerCase();
    const note = String(req.body?.note || '').trim().slice(0, 500) || null;
    if (action !== 'approve' && action !== 'reject') {
      res.status(400).json({ success: false, message: 'Action must be approve or reject.' });
      return;
    }

    const [rows]: any = await pool.query('SELECT id, employee_id, doc_label FROM employee_documents WHERE id = ? LIMIT 1', [req.params.docId]);
    const doc = rows?.[0];
    if (!doc) {
      res.status(404).json({ success: false, message: 'Document not found.' });
      return;
    }
    if (!(await canAccessEmployee(req.authUser, doc.employee_id))) {
      res.status(403).json({ success: false, message: 'Access denied.' });
      return;
    }

    const nextStatus = action === 'approve' ? 'APPROVED' : 'REJECTED';
    await pool.query(
      'UPDATE employee_documents SET status = ?, review_note = ?, reviewed_by = ?, reviewed_at = NOW() WHERE id = ?',
      [nextStatus, note, req.authUser!.name || 'Director', doc.id]
    );

    if (action === 'reject') {
      await pool.query(
        "UPDATE employees SET onboarding_status = 'CHANGES_REQUESTED', onboarding_notes = ? WHERE id = ?",
        [note || `${doc.doc_label} was rejected — please re-upload a clearer copy.`, doc.employee_id]
      );
    }

    res.json({ success: true, message: `${doc.doc_label} marked ${nextStatus.toLowerCase()}.` });
  } catch (err: any) {
    console.error('Document review error:', err);
    res.status(500).json({ success: false, message: 'Server error reviewing document.' });
  }
});

/**
 * 9. Director final verification / change request / bypass for an employee's onboarding
 * POST /api/onboarding/verify/:employeeId  { action: 'APPROVE' | 'REQUEST_CHANGES' | 'BYPASS', note? }
 */
onboardingRouter.post('/verify/:employeeId', requireAdmin, requireEmployeeAccess, async (req: Request, res: Response): Promise<void> => {
  try {
    const { employeeId } = req.params;
    const action = String(req.body?.action || '').toUpperCase();
    const note = String(req.body?.note || '').trim().slice(0, 500) || null;
    const actor = req.authUser!.name || 'Director';

    if (action === 'APPROVE') {
      await pool.query(
        `UPDATE employees
         SET onboarding_status = 'VERIFIED', onboarding_verified_at = NOW(), onboarding_verified_by = ?, onboarding_notes = ?
         WHERE id = ?`,
        [actor, note, employeeId]
      );
      await pool.query(
        "UPDATE employee_documents SET status = 'APPROVED', reviewed_by = IFNULL(reviewed_by, ?), reviewed_at = IFNULL(reviewed_at, NOW()) WHERE employee_id = ? AND status = 'PENDING'",
        [actor, employeeId]
      );
      res.json({ success: true, message: 'Onboarding verified and employee unlocked for attendance!' });
    } else if (action === 'REQUEST_CHANGES') {
      await pool.query(
        `UPDATE employees
         SET onboarding_status = 'CHANGES_REQUESTED', onboarding_notes = ?
         WHERE id = ?`,
        [note || 'Director requested document updates. Please review and resubmit.', employeeId]
      );
      res.json({ success: true, message: 'Change request sent to employee.' });
    } else if (action === 'BYPASS') {
      await pool.query(
        `UPDATE employees
         SET onboarding_status = 'COMPLETED', onboarding_verified_at = NOW(), onboarding_verified_by = ?, onboarding_notes = ?
         WHERE id = ?`,
        [actor, note || 'Unlocked directly by Director', employeeId]
      );
      res.json({ success: true, message: 'Employee attendance portal unlocked directly.' });
    } else {
      res.status(400).json({ success: false, message: 'Invalid verification action.' });
    }
  } catch (err: any) {
    console.error('Verify onboarding error:', err);
    res.status(500).json({ success: false, message: 'Server error verifying onboarding.' });
  }
});

/**
 * 10. Download Combined Onboarding Dossier PDF (Employee Profile + KYC + Bank + Embedded/Merged Uploaded Documents)
 * GET /api/onboarding/dossier/:employeeId/pdf
 */
onboardingRouter.get('/dossier/:employeeId/pdf', requireEmployeeAccess, async (req: Request, res: Response): Promise<void> => {
  try {
    if (!getDbStatus()) {
      res.status(503).json({ success: false, message: 'Database unavailable.' });
      return;
    }
    const { employeeId } = req.params;

    const [empRows]: any = await pool.query(
      `SELECT e.id, e.company_id, e.employee_code, e.name, e.email, e.phone, e.department, e.designation, e.policy_tier_code,
              e.onboarding_status, e.onboarding_verified_by,
              DATE_FORMAT(e.onboarding_submitted_at, '%d %b %Y, %h:%i %p') AS submitted_fmt,
              DATE_FORMAT(e.onboarding_verified_at, '%d %b %Y, %h:%i %p') AS verified_fmt,
              c.company_name
       FROM employees e
       LEFT JOIN companies c ON c.id = e.company_id
       WHERE e.id = ? LIMIT 1`,
      [employeeId]
    );
    const emp = empRows?.[0];
    if (!emp) {
      res.status(404).json({ success: false, message: 'Employee not found.' });
      return;
    }

    const [profRows]: any = await pool.query(
      `SELECT *, DATE_FORMAT(date_of_birth, '%d %b %Y') AS dob_fmt,
              DATE_FORMAT(nda_signed_at, '%d %b %Y, %h:%i %p') AS nda_fmt
       FROM employee_onboarding_profiles WHERE employee_id = ? LIMIT 1`,
      [employeeId]
    );
    const prof = profRows?.[0] || {};

    const [docs]: any = await pool.query(
      `SELECT id, doc_type, doc_label, file_name, mime_type, file_size, file_data, status, reviewed_by,
              DATE_FORMAT(uploaded_at, '%d %b %Y') AS uploaded_fmt
       FROM employee_documents WHERE employee_id = ? ORDER BY FIELD(doc_type, 'PHOTO','AADHAAR','PAN','BANK_PROOF','OFFER_LETTER','EDUCATION_CERT','EXPERIENCE_LETTER','SIGNED_NDA'), uploaded_at ASC`,
      [employeeId]
    );

    const pdfDoc = await PDFDocument.create();
    const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);

    const PAGE_W = 595.28; // A4 portrait
    const PAGE_H = 841.89;
    const MARGIN = 44;

    const teal = rgb(0.051, 0.58, 0.533); // #0D9488
    const dark = rgb(0.059, 0.09, 0.165); // #0f172a
    const muted = rgb(0.39, 0.45, 0.55); // #64748b
    const borderCol = rgb(0.88, 0.91, 0.94);

    // ─── PAGE 1: EMPLOYEE ONBOARDING DOSSIER SUMMARY ───
    const page1 = pdfDoc.addPage([PAGE_W, PAGE_H]);

    // Header bar
    page1.drawRectangle({ x: 0, y: PAGE_H - 92, width: PAGE_W, height: 92, color: teal });
    page1.drawText(safeAscii(emp.company_name || 'THRM ENTERPRISE HRMS'), {
      x: MARGIN,
      y: PAGE_H - 36,
      size: 16,
      font: fontBold,
      color: rgb(1, 1, 1),
    });
    page1.drawText('EMPLOYEE ONBOARDING & KYC DOSSIER', {
      x: MARGIN,
      y: PAGE_H - 56,
      size: 10,
      font: fontRegular,
      color: rgb(0.85, 0.98, 0.96),
    });
    page1.drawText(`ID: ${safeAscii(emp.employee_code)}  |  Status: ${safeAscii(emp.onboarding_status || 'COMPLETED')}`, {
      x: MARGIN,
      y: PAGE_H - 74,
      size: 9,
      font: fontBold,
      color: rgb(1, 1, 1),
    });

    // Passport Photo thumbnail in top-right if uploaded
    const photoDoc = (docs || []).find((d: any) => d.doc_type === 'PHOTO');
    if (photoDoc?.file_data) {
      try {
        const photoBuf = Buffer.isBuffer(photoDoc.file_data) ? photoDoc.file_data : Buffer.from(photoDoc.file_data);
        const embeddedImg = await embedUploadedImage(pdfDoc, photoBuf);
        const box = 72;
        const dims = embeddedImg.scaleToFit(box, box);
        page1.drawRectangle({ x: PAGE_W - MARGIN - box - 4, y: PAGE_H - 84, width: box + 4, height: box + 4, color: rgb(1, 1, 1) });
        page1.drawImage(embeddedImg, {
          x: PAGE_W - MARGIN - box - 2 + (box - dims.width) / 2,
          y: PAGE_H - 82 + (box - dims.height) / 2,
          width: dims.width,
          height: dims.height,
        });
      } catch (err: any) {
        // Unreadable image: leave the thumbnail out
        console.warn(`Onboarding PDF: photo ${photoDoc.id} could not be embedded:`, err?.message);
      }
    }

    let cursorY = PAGE_H - 118;
    const drawSection = (title: string, pairs: [string, string][]) => {
      if (cursorY < 120) return;
      page1.drawText(safeAscii(title), { x: MARGIN, y: cursorY, size: 11, font: fontBold, color: teal });
      cursorY -= 6;
      page1.drawLine({ start: { x: MARGIN, y: cursorY }, end: { x: PAGE_W - MARGIN, y: cursorY }, thickness: 1, color: borderCol });
      cursorY -= 16;

      for (const [k, v] of pairs) {
        page1.drawText(safeAscii(k) + ':', { x: MARGIN, y: cursorY, size: 9, font: fontBold, color: muted });
        const valLines = safeAscii(v || '-').match(/.{1,62}(?:\s|$)|.{1,62}/g) || [safeAscii(v || '-')];
        for (let i = 0; i < Math.min(valLines.length, 3); i++) {
          page1.drawText(valLines[i].trim(), { x: MARGIN + 150, y: cursorY - i * 12, size: 9.5, font: fontRegular, color: dark });
        }
        cursorY -= Math.max(1, Math.min(valLines.length, 3)) * 13 + 3;
      }
      cursorY -= 10;
    };

    drawSection('1. EMPLOYMENT & PERSONAL DETAILS', [
      ['Full Legal Name', prof.full_name || emp.name],
      ['Employee Code / Email', `${emp.employee_code || '-'} | ${emp.email || '-'}`],
      ['Department & Designation', `${emp.designation || '-'} - ${emp.department || '-'} (${emp.policy_tier_code || 'FULL_TIME'})`],
      ['Phone Number', emp.phone || '-'],
      ['Date of Birth / Gender', `${prof.dob_fmt || '-'} | ${prof.gender || '-'} | Blood Group: ${prof.blood_group || '-'}`],
      ['Current Address', prof.current_address || '-'],
      ['Permanent Address', prof.permanent_address || prof.current_address || '-'],
    ]);

    drawSection('2. KYC & PAYROLL BANK DETAILS', [
      ['Aadhaar Number', prof.aadhaar_number || '-'],
      ['PAN Number', prof.pan_number || '-'],
      ['Bank & Account Holder', `${prof.bank_name || '-'} (${prof.bank_account_holder || emp.name})`],
      ['Account No. & IFSC', `${prof.bank_account_number || '-'} | IFSC: ${prof.bank_ifsc || '-'}`],
      ['UPI ID', prof.upi_id || '-'],
    ]);

    drawSection('3. EDUCATION, EMERGENCY & COMPLIANCE', [
      ['Highest Qualification', prof.highest_qualification || '-'],
      ['Prior Experience', prof.is_fresher ? 'Fresher / First Role' : prof.previous_employer || '-'],
      ['Emergency Contact', `${prof.emergency_contact_name || '-'} (${prof.emergency_contact_relation || 'Relative'}) - ${prof.emergency_contact_phone || '-'}`],
      ['NDA & Policy Signed', prof.nda_accepted && prof.policy_accepted ? `Yes (${prof.nda_fmt || 'Digitally Signed'})` : 'Pending'],
      ['Submitted / Verified', `Submitted: ${emp.submitted_fmt || '-'} | Verified: ${emp.verified_fmt || '-'} ${emp.onboarding_verified_by ? 'by ' + emp.onboarding_verified_by : ''}`],
    ]);

    // Checklist Summary at bottom of Page 1 (or Page 2 if space tight)
    let checklistPage = page1;
    if (cursorY < 190) {
      checklistPage = pdfDoc.addPage([PAGE_W, PAGE_H]);
      cursorY = PAGE_H - 54;
    }
    checklistPage.drawText('4. ATTACHED DOCUMENTS CHECKLIST', { x: MARGIN, y: cursorY, size: 11, font: fontBold, color: teal });
    cursorY -= 8;
    checklistPage.drawLine({ start: { x: MARGIN, y: cursorY }, end: { x: PAGE_W - MARGIN, y: cursorY }, thickness: 1, color: borderCol });
    cursorY -= 16;

    if (!docs || docs.length === 0) {
      checklistPage.drawText('No documents uploaded yet.', { x: MARGIN, y: cursorY, size: 9.5, font: fontRegular, color: muted });
    } else {
      for (const d of docs) {
        checklistPage.drawText(safeAscii(`${d.doc_label}`), { x: MARGIN, y: cursorY, size: 9, font: fontBold, color: dark });
        checklistPage.drawText(safeAscii(`${d.file_name} (${Math.round(Number(d.file_size || 0) / 1024)} KB) - ${d.status} - ${d.uploaded_fmt || ''}`), {
          x: MARGIN + 195,
          y: cursorY,
          size: 8.5,
          font: fontRegular,
          color: muted,
        });
        cursorY -= 15;
      }
    }

    // ─── APPEND UPLOADED DOCUMENTS AS PAGES ───
    for (let i = 0; i < (docs || []).length; i++) {
      const d = docs[i];
      const buf = Buffer.isBuffer(d.file_data) ? d.file_data : Buffer.from(d.file_data);
      const docTitle = safeAscii(`Document ${i + 1}: ${d.doc_label} (${d.file_name}) - Status: ${d.status}`);

      if (d.mime_type === 'application/pdf') {
        try {
          const srcPdf = await PDFDocument.load(buf, { ignoreEncryption: true });
          const pageIndices = srcPdf.getPageIndices();
          const copied = await pdfDoc.copyPages(srcPdf, pageIndices);
          for (const cp of copied) {
            pdfDoc.addPage(cp);
          }
        } catch {
          const fallback = pdfDoc.addPage([PAGE_W, PAGE_H]);
          fallback.drawText(docTitle, { x: MARGIN, y: PAGE_H - 70, size: 12, font: fontBold, color: dark });
          fallback.drawText('This PDF could not be merged directly (encrypted or unsupported PDF structure). Download it individually from the HRMS portal.', {
            x: MARGIN,
            y: PAGE_H - 100,
            size: 9.5,
            font: fontRegular,
            color: muted,
          });
        }
      } else if (String(d.mime_type).startsWith('image/')) {
        try {
          const img = await embedUploadedImage(pdfDoc, buf);
          const imgPage = pdfDoc.addPage([PAGE_W, PAGE_H]);
          imgPage.drawRectangle({ x: 0, y: PAGE_H - 48, width: PAGE_W, height: 48, color: rgb(0.95, 0.97, 0.98) });
          imgPage.drawText(docTitle, { x: MARGIN, y: PAGE_H - 29, size: 10.5, font: fontBold, color: dark });
          const maxW = PAGE_W - MARGIN * 2;
          const maxH = PAGE_H - 110;
          const dims = img.scaleToFit(maxW, maxH);
          imgPage.drawImage(img, {
            x: (PAGE_W - dims.width) / 2,
            y: PAGE_H - 64 - dims.height,
            width: dims.width,
            height: dims.height,
          });
        } catch (err: any) {
          console.warn(`Onboarding PDF: document ${d.id} (${d.mime_type}) could not be embedded:`, err?.message);
          const fallback = pdfDoc.addPage([PAGE_W, PAGE_H]);
          fallback.drawText(docTitle, { x: MARGIN, y: PAGE_H - 70, size: 12, font: fontBold, color: dark });
          fallback.drawText('Image format could not be embedded. Download this document individually from the HRMS portal.', {
            x: MARGIN,
            y: PAGE_H - 100,
            size: 9.5,
            font: fontRegular,
            color: muted,
          });
        }
      } else {
        const notePage = pdfDoc.addPage([PAGE_W, PAGE_H]);
        notePage.drawText(docTitle, { x: MARGIN, y: PAGE_H - 70, size: 12, font: fontBold, color: dark });
        notePage.drawText(`Attached file format (${safeAscii(d.mime_type)}) — open individually in HRMS to view.`, {
          x: MARGIN,
          y: PAGE_H - 100,
          size: 9.5,
          font: fontRegular,
          color: muted,
        });
      }
    }

    const finalBytes = await pdfDoc.save();
    const cleanCode = safeAscii(emp.employee_code || emp.name || employeeId).replace(/[^a-zA-Z0-9_-]/g, '_');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${cleanCode}-Onboarding-Dossier.pdf"`);
    res.send(Buffer.from(finalBytes));
  } catch (err: any) {
    console.error('Generate onboarding dossier PDF error:', err);
    res.status(500).json({ success: false, message: 'Server error generating combined onboarding PDF.' });
  }
});
