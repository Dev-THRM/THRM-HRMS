import nodemailer from 'nodemailer';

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

  await transporter.sendMail(mailOptions);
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

  await transporter.sendMail(mailOptions);
}


