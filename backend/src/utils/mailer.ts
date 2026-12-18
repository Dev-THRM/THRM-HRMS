import nodemailer from 'nodemailer';
import { pool, getDbStatus } from '../config/db';

/**
 * Sends an email and records the outcome in email_log (sent / failed + mail-server response),
 * so directors can check whether a reset or approval email actually left the server.
 */
async function deliver(kind: string, transporter: ReturnType<typeof getTransporter>, mailOptions: Parameters<ReturnType<typeof getTransporter>['sendMail']>[0]): Promise<void> {
  const to = String(mailOptions.to || '');
  const subject = String(mailOptions.subject || '').slice(0, 200);
  const log = async (status: string, detail: string | null, messageId: string | null) => {
    if (!getDbStatus()) return;
    await pool
      .query(
        'INSERT INTO email_log (id, kind, recipient, subject, status, detail, message_id) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [
          `mail-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          kind,
          to.toLowerCase().slice(0, 190),
          subject,
          status,
          detail ? detail.slice(0, 500) : null,
          messageId ? messageId.slice(0, 190) : null,
        ]
      )
      .catch((e) => console.warn('email_log write failed:', e?.message));
  };
  try {
    const info: any = await transporter.sendMail(mailOptions);
    const accepted = Array.isArray(info?.accepted) ? info.accepted.length : 0;
    const rejected = Array.isArray(info?.rejected) ? info.rejected.length : 0;
    const detail = `${info?.response || 'accepted'}${rejected ? ` · rejected: ${info.rejected.join(', ')}` : ''}`;
    console.log(`✉️ [Mailer] ${kind} → ${to}: ${accepted ? 'accepted' : 'not accepted'} (${info?.messageId || 'no id'})`);
    await log(accepted && !rejected ? 'SENT' : 'REJECTED', detail, info?.messageId || null);
  } catch (err: any) {
    console.error(`❌ [Mailer] ${kind} → ${to} failed:`, err?.message || err);
    await log('FAILED', String(err?.response || err?.message || err), null);
    throw err;
  }
}

/**
 * Returns a nodemailer transporter using current environment variables.
 */
function getTransporter() {
  const user = process.env.SMTP_USER || '';
  const pass = process.env.SMTP_PASS || '';
  return nodemailer.createTransport({
    service: 'gmail',
    auth: {
      user,
      pass,
    },
  });
}

function isSmtpConfigured(): boolean {
  const user = process.env.SMTP_USER || '';
  const pass = process.env.SMTP_PASS || '';
  return Boolean(
    user &&
    pass &&
    user !== 'your-gmail@gmail.com' &&
    pass !== 'your-app-password-here'
  );
}

/**
 * Sends a password reset email with a 1-hour expiration link.
 */
export async function sendPasswordResetEmail(
  toEmail: string,
  employeeName: string,
  resetLink: string
): Promise<void> {
  const user = process.env.SMTP_USER || '';
  const from = process.env.SMTP_FROM || user;

  if (!isSmtpConfigured()) {
    console.warn('⚠️ [Mailer] SMTP_USER or SMTP_PASS is missing or using placeholder in environment variables. Email cannot be sent.');
    throw new Error('Email service is not configured. Please set SMTP_USER and SMTP_PASS in the backend environment.');
  }

  const transporter = getTransporter();

  const mailOptions = {
    from: `"THRM HRMS" <${from}>`,
    to: toEmail,
    subject: 'Reset Your THRM HRMS Password',
    // Plain-text alternative: HTML-only emails are more likely to be filtered as spam
    text: `Hi ${employeeName},\n\nWe received a request to reset your THRM HRMS password. Open this link to choose a new password (valid for 1 hour):\n\n${resetLink}\n\nIf you did not request this, you can ignore this email.\n\nTHRM HRMS`,
    html: `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
</head>
<body style="margin:0;padding:0;background:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#f1f5f9;padding:40px 16px;">
    <tr><td align="center">
      <table width="100%" style="max-width:480px;background:#ffffff;border-radius:16px;overflow:hidden;box-shadow:0 4px 24px rgba(0,0,0,0.08);">
        <!-- Header -->
        <tr>
          <td style="background:linear-gradient(135deg,#0D9488,#14b8a6);padding:32px 36px;text-align:center;">
            <div style="display:inline-flex;align-items:center;gap:10px;">
              <div style="width:40px;height:40px;background:rgba(255,255,255,0.2);border-radius:12px;display:inline-block;line-height:40px;text-align:center;font-weight:900;font-size:16px;color:#fff;">TH</div>
              <span style="color:#fff;font-size:20px;font-weight:800;letter-spacing:-0.5px;">THRM HRMS</span>
            </div>
          </td>
        </tr>
        <!-- Body -->
        <tr>
          <td style="padding:36px;">
            <h2 style="margin:0 0 8px;font-size:22px;font-weight:700;color:#0f172a;">Reset Your Password</h2>
            <p style="margin:0 0 24px;font-size:14px;color:#64748b;line-height:1.6;">
              Hi <strong style="color:#0f172a;">${employeeName}</strong>,<br/>
              We received a request to reset the password for your THRM HRMS account. Click the button below to choose a new password.
            </p>

            <div style="text-align:center;margin:32px 0;">
              <a href="${resetLink}"
                 style="display:inline-block;padding:14px 32px;background:linear-gradient(135deg,#0D9488,#14b8a6);color:#ffffff;font-size:14px;font-weight:700;text-decoration:none;border-radius:12px;letter-spacing:0.2px;">
                Reset Password →
              </a>
            </div>

            <p style="margin:0 0 8px;font-size:12px;color:#94a3b8;text-align:center;">
              This link expires in <strong>1 hour</strong>. If you didn't request this, you can safely ignore this email.
            </p>

            <hr style="border:none;border-top:1px solid #e2e8f0;margin:28px 0;" />

            <p style="margin:0;font-size:11px;color:#cbd5e1;text-align:center;">
              If the button above doesn't work, copy and paste this link:<br/>
              <a href="${resetLink}" style="color:#0D9488;word-break:break-all;">${resetLink}</a>
            </p>
          </td>
        </tr>
        <!-- Footer -->
        <tr>
          <td style="background:#f8fafc;padding:20px 36px;text-align:center;">
            <p style="margin:0;font-size:11px;color:#94a3b8;">
              THRM Workplace Attendance • Sent automatically, do not reply.
            </p>
          </td>
        </tr>
      </table>
    </td></tr>
  </table>
</body>
</html>
    `.trim(),
  };

  await deliver('PASSWORD_RESET', transporter, mailOptions);
}

export interface EmployeeOnboardingEmailParams {
  toEmail: string;
  employeeName: string;
  employeeCode: string;
  initialPassword: string;
  department: string;
  designation: string;
  shiftTiming: string;
  policyTier?: string;
  loginUrl: string;
  changePasswordUrl: string;
}

export interface DirectorApprovalEmailParams {
  toEmail?: string;
  approvalType: 'WFH' | 'SHOOT' | 'LEAVE' | 'OUTSIDE_GEOFENCE' | 'CORRECTION';
  employeeName: string;
  employeeCode: string;
  department: string;
  designation: string;
  requestDate: string;
  requestTime?: string;
  locationInfo?: string;
  leaveDetails?: {
    leaveType: string;
    startDate: string;
    endDate: string;
    daysCount: number;
    isHalfDay?: boolean;
    halfDaySession?: string;
  };
  reason?: string;
  approvalToken: string;
  apiBaseUrl?: string;
}

/**
 * Sends a notification email to a company director for WFH, Shoot or Leave requests
 * with direct 1-click Approve and Reject buttons.
 */
export async function sendDirectorApprovalEmail(
  params: DirectorApprovalEmailParams
): Promise<boolean> {
  const directorEmail = params.toEmail;
  if (!directorEmail) return false;
  const user = process.env.SMTP_USER || '';
  const from = process.env.SMTP_FROM || user;
  const baseUrl = params.apiBaseUrl || process.env.API_BASE_URL || 'https://hrmsapi.thrmuniverse.in';
  const approveUrl = `${baseUrl}/api/attendance/approval/${params.approvalToken}?action=approve`;
  const rejectUrl = `${baseUrl}/api/attendance/approval/${params.approvalToken}?action=reject`;

  const typeTitle =
    params.approvalType === 'WFH'
      ? 'Work From Home (WFH) Punch'
      : params.approvalType === 'SHOOT'
      ? 'On Shoot / Field Work Punch'
      : params.approvalType === 'OUTSIDE_GEOFENCE'
      ? 'Punch Outside Office Geofence'
      : params.approvalType === 'CORRECTION'
      ? 'Attendance Correction Request'
      : 'Employee Leave Application';

  const typeIcon =
    params.approvalType === 'WFH' ? '🏠' : params.approvalType === 'SHOOT' ? '🎬' : params.approvalType === 'OUTSIDE_GEOFENCE' ? '📍' : params.approvalType === 'CORRECTION' ? '🛠️' : '📅';

  if (!isSmtpConfigured()) {
    console.warn(`⚠️ [Mailer] SMTP not configured. Director approval notification logged:`);
    console.warn(`   To: ${directorEmail}`);
    console.warn(`   Employee: ${params.employeeName} (${params.employeeCode})`);
    console.warn(`   Type: ${typeTitle}`);
    console.warn(`   Approve URL: ${approveUrl}`);
    console.warn(`   Reject URL:  ${rejectUrl}`);
    return false;
  }

  try {
    const transporter = getTransporter();

    const mailOptions = {
      from: `"THRM Attendance Monitor" <${from}>`,
      to: directorEmail,
      subject: `[Director Approval Required] ${typeIcon} ${params.employeeName} - ${typeTitle}`,
      html: `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
</head>
<body style="margin:0;padding:0;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#1e293b;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#f8fafc;padding:32px 16px;">
    <tr><td align="center">
      <table width="100%" style="max-width:540px;background:#ffffff;border-radius:20px;overflow:hidden;box-shadow:0 8px 32px rgba(15,23,42,0.08);border:1px solid #e2e8f0;">
        
        <!-- Header Banner -->
        <tr>
          <td style="background:linear-gradient(135deg,#0D9488 0%,#0f766e 100%);padding:28px 32px;text-align:center;">
            <div style="display:inline-block;padding:4px 12px;background:rgba(255,255,255,0.2);border-radius:20px;color:#ffffff;font-size:11px;font-weight:700;letter-spacing:0.5px;text-transform:uppercase;margin-bottom:8px;">
              Action Required
            </div>
            <h1 style="margin:0;color:#ffffff;font-size:20px;font-weight:800;letter-spacing:-0.4px;">
              ${typeIcon} Attendance & Leave Approval
            </h1>
            <p style="margin:6px 0 0;color:rgba(255,255,255,0.85);font-size:12px;">
              THRM HRMS Workplace Verification System
            </p>
          </td>
        </tr>

        <!-- Main Body -->
        <tr>
          <td style="padding:28px 32px;">
            <p style="margin:0 0 16px;font-size:14px;color:#475569;line-height:1.5;">
              Dear <strong>Director</strong>,<br/>
              An employee has logged an out-of-office attendance activity or submitted a leave request that requires your director authorization:
            </p>

            <!-- Employee & Request Summary Box -->
            <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:14px;padding:16px 20px;margin-bottom:20px;">
              <table width="100%" cellpadding="5" cellspacing="0" style="font-size:13px;">
                <tr>
                  <td style="color:#64748b;font-weight:600;width:38%;">Employee</td>
                  <td style="font-weight:700;color:#0f172a;">${params.employeeName}</td>
                </tr>
                <tr>
                  <td style="color:#64748b;font-weight:600;">Employee ID</td>
                  <td style="font-family:monospace;font-weight:700;color:#0D9488;">${params.employeeCode}</td>
                </tr>
                <tr>
                  <td style="color:#64748b;font-weight:600;">Department & Role</td>
                  <td style="color:#334155;">${params.designation} • ${params.department}</td>
                </tr>
                <tr>
                  <td style="color:#64748b;font-weight:600;">Activity Type</td>
                  <td style="font-weight:700;color:#0f172a;">${typeIcon} ${typeTitle}</td>
                </tr>
                <tr>
                  <td style="color:#64748b;font-weight:600;">Date & Time</td>
                  <td style="color:#334155;font-family:monospace;">${params.requestDate}${params.requestTime ? ' at ' + params.requestTime : ''} (IST)</td>
                </tr>
                ${
                  params.locationInfo
                    ? `<tr>
                        <td style="color:#64748b;font-weight:600;">GPS Location</td>
                        <td style="color:#334155;font-size:12px;">📍 ${params.locationInfo}</td>
                      </tr>`
                    : ''
                }
                ${
                  params.leaveDetails
                    ? `<tr>
                        <td style="color:#64748b;font-weight:600;">Leave Duration</td>
                        <td style="color:#0f172a;font-weight:700;">
                          ${params.leaveDetails.daysCount} Day(s) (${params.leaveDetails.startDate} to ${params.leaveDetails.endDate})
                          ${params.leaveDetails.isHalfDay ? ' • Half-Day' : ''}
                        </td>
                      </tr>`
                    : ''
                }
                ${
                  params.reason
                    ? `<tr>
                        <td style="color:#64748b;font-weight:600;">Note / Reason</td>
                        <td style="color:#334155;font-style:italic;">"${params.reason}"</td>
                      </tr>`
                    : ''
                }
              </table>
            </div>

            <!-- Policy Rule Reminder -->
            <div style="background:#eff6ff;border:1px solid #bfdbfe;border-radius:10px;padding:12px 16px;margin-bottom:24px;">
              <p style="margin:0;font-size:12px;color:#1e40af;line-height:1.5;">
                ⚖️ <strong>Company Policy Enforcement:</strong> The employee has already punched in to prevent work delays. If you <strong>Approve</strong>, their attendance and work hours are counted normally. If you <strong>Reject</strong>, the hours are discarded and marked as <strong>Absent / Half Day</strong>.
              </p>
            </div>

            <!-- Action Buttons: Approve / Reject -->
            <div style="text-align:center;margin:28px 0 20px;">
              <table width="100%" cellpadding="0" cellspacing="0">
                <tr>
                  <td align="center" style="padding-right:8px;">
                    <a href="${approveUrl}"
                       style="display:inline-block;width:180px;padding:14px 0;background:linear-gradient(135deg,#059669 0%,#10b981 100%);color:#ffffff;font-size:14px;font-weight:700;text-decoration:none;border-radius:12px;text-align:center;box-shadow:0 4px 14px rgba(16,185,129,0.3);">
                      ✅ Approve
                    </a>
                  </td>
                  <td align="center" style="padding-left:8px;">
                    <a href="${rejectUrl}"
                       style="display:inline-block;width:180px;padding:14px 0;background:linear-gradient(135deg,#e11d48 0%,#f43f5e 100%);color:#ffffff;font-size:14px;font-weight:700;text-decoration:none;border-radius:12px;text-align:center;box-shadow:0 4px 14px rgba(244,63,94,0.3);">
                      ❌ Reject
                    </a>
                  </td>
                </tr>
              </table>
            </div>

            <p style="margin:0;font-size:11px;color:#94a3b8;text-align:center;line-height:1.4;">
              Clicking either button will instantly update the employee's attendance ledger.
            </p>

            <hr style="border:none;border-top:1px solid #e2e8f0;margin:24px 0 16px;" />

            <!-- Direct Link Fallbacks -->
            <p style="margin:0;font-size:10px;color:#94a3b8;line-height:1.5;">
              If buttons do not open, use these direct links:<br/>
              <strong>Approve:</strong> <a href="${approveUrl}" style="color:#059669;word-break:break-all;">${approveUrl}</a><br/>
              <strong>Reject:</strong> <a href="${rejectUrl}" style="color:#e11d48;word-break:break-all;">${rejectUrl}</a>
            </p>
          </td>
        </tr>

        <!-- Footer -->
        <tr>
          <td style="background:#f8fafc;padding:20px 32px;text-align:center;border-top:1px solid #f1f5f9;">
            <p style="margin:0;font-size:11px;color:#94a3b8;">
              THRM HRMS Workplace Governance • Confidential Director Notice • Do not forward
            </p>
          </td>
        </tr>

      </table>
    </td></tr>
  </table>
</body>
</html>
      `.trim(),
    };

    await deliver('DIRECTOR_APPROVAL', transporter, mailOptions);
    console.log(`✅ [Mailer] Director approval email sent to ${directorEmail} for ${params.employeeName}`);
    return true;
  } catch (emailErr: any) {
    console.error(`⚠️ [Mailer] Failed to send director approval email:`, emailErr?.message || emailErr);
    return false;
  }
}

/**
 * Sends a welcome onboarding email to a newly created employee with their login credentials
 * and a direct link to set / change their password.
 */
export async function sendEmployeeOnboardingEmail(
  params: EmployeeOnboardingEmailParams
): Promise<void> {
  const user = process.env.SMTP_USER || '';
  const from = process.env.SMTP_FROM || user;

  if (!isSmtpConfigured()) {
    console.warn('⚠️ [Mailer] SMTP_USER or SMTP_PASS is missing or using placeholder in environment variables. Onboarding email cannot be sent.');
    throw new Error('Email service is not configured. Please set SMTP_USER and SMTP_PASS in the backend environment.');
  }

  const transporter = getTransporter();

  const mailOptions = {
    from: `"THRM HRMS" <${from}>`,
    to: params.toEmail,
    subject: `Welcome to the Team, ${params.employeeName}! — Your THRM HRMS Credentials`,
    html: `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
</head>
<body style="margin:0;padding:0;background:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#f1f5f9;padding:40px 16px;">
    <tr><td align="center">
      <table width="100%" style="max-width:520px;background:#ffffff;border-radius:20px;overflow:hidden;box-shadow:0 8px 30px rgba(0,0,0,0.07);">
        
        <!-- Header Banner -->
        <tr>
          <td style="background:linear-gradient(135deg,#0D9488 0%,#0f766e 100%);padding:36px 36px 30px;text-align:center;">
            <div style="display:inline-block;width:44px;height:44px;background:rgba(255,255,255,0.22);border-radius:14px;line-height:44px;text-align:center;font-weight:900;font-size:18px;color:#fff;margin-bottom:12px;">TH</div>
            <div style="color:#ffffff;font-size:22px;font-weight:800;letter-spacing:-0.5px;">THRM HRMS</div>
            <p style="margin:4px 0 0;color:rgba(255,255,255,0.85);font-size:12px;font-weight:500;">
              Workplace Attendance & Employee Portal
            </p>
          </td>
        </tr>

        <!-- Main Body -->
        <tr>
          <td style="padding:36px 36px 28px;">
            <h2 style="margin:0 0 10px;font-size:22px;font-weight:800;color:#0f172a;">
              Welcome to the Team, ${params.employeeName}! 👋
            </h2>
            <p style="margin:0 0 20px;font-size:14px;color:#64748b;line-height:1.6;">
              Your employee profile has been created in the THRM HRMS portal. You can use the credentials below to sign in, or click the button to set your own permanent password right away.
            </p>

            <!-- Credentials Box -->
            <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:16px;padding:20px 24px;margin:24px 0;">
              <table width="100%" cellpadding="6" cellspacing="0" style="font-size:13px;color:#334155;">
                <tr>
                  <td style="color:#64748b;font-weight:600;width:42%;">Employee Code</td>
                  <td style="font-family:monospace;font-weight:800;color:#0D9488;font-size:14px;">${params.employeeCode}</td>
                </tr>
                <tr>
                  <td style="color:#64748b;font-weight:600;">Work Email</td>
                  <td style="font-family:monospace;font-weight:600;color:#0f172a;">${params.toEmail}</td>
                </tr>
                <tr>
                  <td style="color:#64748b;font-weight:600;">Temporary Password</td>
                  <td>
                    <span style="font-family:monospace;font-weight:800;color:#0f172a;background:#ffffff;border:1px solid #cbd5e1;padding:3px 10px;border-radius:8px;display:inline-block;">
                      ${params.initialPassword}
                    </span>
                  </td>
                </tr>
                <tr>
                  <td style="color:#64748b;font-weight:600;">Role & Department</td>
                  <td style="font-weight:600;color:#0f172a;">${params.designation} (${params.department})</td>
                </tr>
                <tr>
                  <td style="color:#64748b;font-weight:600;">Shift Timings</td>
                  <td style="font-family:monospace;font-weight:600;color:#0f172a;">${params.shiftTiming}</td>
                </tr>
              </table>
            </div>

            <!-- Primary Action: Set / Change Password -->
            <div style="text-align:center;margin:32px 0 16px;">
              <a href="${params.changePasswordUrl}"
                 style="display:inline-block;padding:15px 36px;background:linear-gradient(135deg,#0D9488 0%,#0f766e 100%);color:#ffffff;font-size:14px;font-weight:700;text-decoration:none;border-radius:14px;box-shadow:0 4px 16px rgba(13,148,136,0.35);letter-spacing:0.2px;">
                Set Your Password & Sign In →
              </a>
            </div>

            <!-- Secondary Link: Login Portal -->
            <div style="text-align:center;margin-bottom:28px;">
              <span style="font-size:12px;color:#64748b;">Or log in directly at: </span>
              <a href="${params.loginUrl}" style="color:#0D9488;font-weight:700;font-size:12px;text-decoration:underline;">
                ${params.loginUrl}
              </a>
            </div>

            <!-- Anti-Proxy Device Notice -->
            <div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:12px;padding:14px 18px;margin:24px 0 12px;">
              <p style="margin:0;font-size:12px;color:#166534;line-height:1.5;">
                🔒 <strong>Anti-Proxy Security:</strong> When you punch in for the first time, your mobile or computer device will be permanently bound to your account to prevent proxy clock-ins.
              </p>
            </div>

            <p style="margin:0 0 16px;font-size:11px;color:#94a3b8;text-align:center;">
              This password link is valid for <strong>7 days</strong>. You can change your password anytime.
            </p>

            <hr style="border:none;border-top:1px solid #e2e8f0;margin:24px 0 16px;" />

            <!-- Fallback URL -->
            <p style="margin:0;font-size:11px;color:#94a3b8;line-height:1.5;">
              If the button above does not work, copy and paste this link into your browser:<br/>
              <a href="${params.changePasswordUrl}" style="color:#0D9488;word-break:break-all;">${params.changePasswordUrl}</a>
            </p>
          </td>
        </tr>

        <!-- Footer -->
        <tr>
          <td style="background:#f8fafc;padding:24px 36px;text-align:center;border-top:1px solid #f1f5f9;">
            <p style="margin:0;font-size:11px;color:#94a3b8;">
              THRM Enterprise HRMS • Automated System Notification • Do not reply to this email.
            </p>
          </td>
        </tr>

      </table>
    </td></tr>
  </table>
</body>
</html>
    `.trim(),
  };

  await deliver('ONBOARDING', transporter, mailOptions);
}



/**
 * Sends a notification email to company directors when a new employee completes their onboarding dossier.
 */
export async function sendOnboardingSubmittedEmail(params: {
  toEmail: string;
  employeeName: string;
  employeeCode: string;
  department: string;
  designation: string;
  docCount: number;
  requiresApproval: boolean;
  dashboardUrl: string;
}): Promise<void> {
  if (!isSmtpConfigured()) return;
  const user = process.env.SMTP_USER || '';
  const from = process.env.SMTP_FROM || user;
  const transporter = getTransporter();

  const mailOptions = {
    from: `"THRM Onboarding Monitor" <${from}>`,
    to: params.toEmail,
    subject: `[Onboarding Docs Submitted] ${params.employeeName} (${params.employeeCode})`,
    html: `
<!DOCTYPE html>
<html>
<body style="margin:0;padding:24px;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#1e293b;">
  <div style="max-width:540px;margin:0 auto;background:#ffffff;border-radius:16px;border:1px solid #e2e8f0;overflow:hidden;">
    <div style="background:linear-gradient(135deg,#0D9488 0%,#0f766e 100%);padding:24px 28px;color:#ffffff;">
      <h2 style="margin:0;font-size:18px;font-weight:800;">Onboarding Documentation Submitted</h2>
      <p style="margin:4px 0 0;font-size:12px;opacity:0.9;">THRM HRMS Employee Documentation Gate</p>
    </div>
    <div style="padding:24px 28px;font-size:13px;line-height:1.6;">
      <p style="margin:0 0 14px;"><strong>${params.employeeName}</strong> (${params.employeeCode} · ${params.designation}, ${params.department}) has submitted their profile and <strong>${params.docCount} document(s)</strong>.</p>
      <p style="margin:0 0 20px;color:#475569;">
        ${params.requiresApproval
          ? 'Their attendance clock-in is paused until you review and approve their documentation on the Director Dashboard.'
          : 'Auto-unlock is enabled, so their attendance portal is now active. You can verify or download their combined PDF dossier anytime.'}
      </p>
      <a href="${params.dashboardUrl}" style="display:inline-block;padding:12px 24px;background:#0D9488;color:#ffffff;text-decoration:none;border-radius:10px;font-weight:700;">Review & Download PDF Dossier →</a>
    </div>
  </div>
</body>
</html>`.trim(),
  };

  await deliver('ONBOARDING_DOCS', transporter, mailOptions);
}

/** Explains a mail-server error in plain words (e.g. wrong app password). */
export function describeMailError(err: any): string {
  const msg = String(err?.message || err || '');
  const code = String(err?.code || '');
  if (/not configured/i.test(msg)) return 'email is not set up on the server';
  if (code === 'EAUTH' || /535|Invalid login|Username and Password not accepted/i.test(msg)) {
    return 'the mail server rejected the login (check SMTP_USER / SMTP_PASS)';
  }
  if (/ETIMEDOUT|ECONNECTION|ESOCKET|ECONNREFUSED|ENOTFOUND|timeout/i.test(`${code} ${msg}`)) {
    return 'could not connect to the mail server';
  }
  return msg || 'unknown email error';
}

/**
 * Sends a 6-digit email verification code (company registration, or changing an account's email).
 * `purpose` completes "If you did not try to …".
 * Without SMTP the code is only logged outside production so local setups can still register.
 */
export async function sendVerificationCodeEmail(
  toEmail: string,
  name: string,
  code: string,
  purpose = 'register a company'
): Promise<void> {
  if (!isSmtpConfigured()) {
    if (process.env.NODE_ENV !== 'production') {
      console.warn(`⚠️ [Mailer] SMTP not configured. Verification code for ${toEmail}: ${code}`);
      return;
    }
    throw new Error('Email service is not configured. Please set SMTP_USER and SMTP_PASS in the backend environment.');
  }
  const user = process.env.SMTP_USER || '';
  const from = process.env.SMTP_FROM || user;
  const safeName = String(name || 'there').replace(/[<>&"]/g, '');
  await deliver('EMAIL_VERIFICATION', getTransporter(), {
    from: `"THRM HRMS" <${from}>`,
    to: toEmail,
    subject: `${code} is your THRM HRMS verification code`,
    text: `Hi ${safeName},\n\nYour verification code is ${code}. It expires in 10 minutes.\n\nIf you did not try to ${purpose}, you can ignore this email.\n\nTHRM HRMS`,
    html: `<div style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#0f172a">
  <p>Hi ${safeName},</p>
  <p>Use this code to verify your email address:</p>
  <p style="font-size:28px;font-weight:800;letter-spacing:6px;background:#f0fdfa;border:1px solid #99f6e4;border-radius:12px;padding:12px 0;text-align:center">${code}</p>
  <p style="color:#64748b;font-size:13px">The code expires in 10 minutes. If you did not try to ${purpose}, you can ignore this email.</p>
</div>`,
  });
}

/**
 * Tells the OLD address that the account's email was changed, so a change nobody asked for is noticed.
 * changedBy: the director who did it, or null when the person changed their own. Never throws.
 */
export async function sendEmailChangedAlert(oldEmail: string, name: string, maskedNewEmail: string, changedBy: string | null): Promise<void> {
  if (!isSmtpConfigured()) {
    console.warn('⚠️ [Mailer] SMTP not configured. Email-changed alert not sent.');
    return;
  }
  const clean = (v: string) => String(v || '').replace(/[<>&"]/g, '');
  const from = process.env.SMTP_FROM || process.env.SMTP_USER || '';
  const what = `The email of your THRM HRMS account was changed to ${clean(maskedNewEmail)}${changedBy ? ` by ${clean(changedBy)}` : ''}.`;
  const next = 'This address can no longer be used to sign in or reset the password. If you did not expect this change, contact your company director right away.';
  await deliver('EMAIL_CHANGED', getTransporter(), {
    from: `"THRM HRMS" <${from}>`,
    to: oldEmail,
    subject: 'Your THRM HRMS email was changed',
    text: `Hi ${clean(name)},\n\n${what}\n\n${next}\n\nTHRM HRMS`,
    html: `<div style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#0f172a">
  <p>Hi ${clean(name)},</p>
  <p>${what}</p>
  <p>${next}</p>
</div>`,
  }).catch(() => {}); // deliver() already logged it
}
