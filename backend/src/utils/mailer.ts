import nodemailer from 'nodemailer';

const SMTP_USER = process.env.SMTP_USER || '';
const SMTP_PASS = process.env.SMTP_PASS || '';
const SMTP_FROM = process.env.SMTP_FROM || SMTP_USER;

/**
 * Reusable Gmail SMTP transporter.
 * Uses an App Password (not your main Gmail password).
 * Generate one at: https://myaccount.google.com/apppasswords
 */
const transporter = nodemailer.createTransport({
  service: 'gmail',
  auth: {
    user: SMTP_USER,
    pass: SMTP_PASS,
  },
});

export async function sendPasswordResetEmail(
  toEmail: string,
  employeeName: string,
  resetLink: string
): Promise<void> {
  if (!SMTP_USER || !SMTP_PASS) {
    console.warn('⚠️ [Mailer] SMTP_USER or SMTP_PASS is missing in environment variables. Email cannot be sent.');
    throw new Error('Email service is not configured. Please set SMTP_USER and SMTP_PASS in the backend environment.');
  }

  const mailOptions = {
    from: `"THRM HRMS" <${SMTP_FROM}>`,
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

