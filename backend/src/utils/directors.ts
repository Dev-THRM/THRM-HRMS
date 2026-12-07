import { pool, getDbStatus } from '../config/db';
import { sendDirectorApprovalEmail, sendOnboardingSubmittedEmail, DirectorApprovalEmailParams } from './mailer';

/**
 * Email addresses of everyone who can approve requests for a company:
 * the company owner plus every active director / founder / partner employee.
 * Falls back to DIRECTOR_EMAIL when nobody is found.
 */
export async function getDirectorEmails(companyId: string | null | undefined): Promise<string[]> {
  const emails = new Set<string>();
  if (getDbStatus() && companyId) {
    const [compRows]: any = await pool.query('SELECT admin_email FROM companies WHERE id = ? LIMIT 1', [companyId]).catch(() => [[]]);
    for (const r of compRows || []) if (r.admin_email) emails.add(String(r.admin_email).trim().toLowerCase());

    const [empRows]: any = await pool
      .query(
        `SELECT email FROM employees
         WHERE company_id = ? AND status = 'ACTIVE' AND email IS NOT NULL
           AND (policy_tier_code = 'DIRECTOR'
                OR LOWER(IFNULL(designation, '')) LIKE '%director%'
                OR LOWER(IFNULL(designation, '')) LIKE '%founder%'
                OR LOWER(IFNULL(designation, '')) LIKE '%partner%')`,
        [companyId]
      )
      .catch(() => [[]]);
    for (const r of empRows || []) if (r.email) emails.add(String(r.email).trim().toLowerCase());
  }
  if (emails.size === 0 && process.env.DIRECTOR_EMAIL) emails.add(process.env.DIRECTOR_EMAIL.trim().toLowerCase());
  return Array.from(emails);
}

/** Sends the approve/reject email to every director of the company. Never throws. */
export async function notifyDirectors(companyId: string | null | undefined, params: Omit<DirectorApprovalEmailParams, 'toEmail'>): Promise<void> {
  try {
    const recipients = await getDirectorEmails(companyId);
    await Promise.all(
      recipients.map((toEmail) =>
        sendDirectorApprovalEmail({ ...params, toEmail }).catch((err) =>
          console.error(`Failed to send director approval email to ${toEmail}:`, err?.message || err)
        )
      )
    );
  } catch (err: any) {
    console.error('notifyDirectors error:', err?.message || err);
  }
}

/** Sends onboarding documentation submission alerts to every director of the company. Never throws. */
export async function notifyDirectorsOnboarding(
  companyId: string | null | undefined,
  params: {
    employeeName: string;
    employeeCode: string;
    department: string;
    designation: string;
    docCount: number;
    requiresApproval: boolean;
    dashboardUrl: string;
  }
): Promise<void> {
  try {
    const recipients = await getDirectorEmails(companyId);
    await Promise.all(
      recipients.map((toEmail) =>
        sendOnboardingSubmittedEmail({ ...params, toEmail }).catch((err) =>
          console.warn(`Onboarding notification email failed for ${toEmail}:`, err?.message || err)
        )
      )
    );
  } catch (err: any) {
    console.warn('notifyDirectorsOnboarding error:', err?.message || err);
  }
}
