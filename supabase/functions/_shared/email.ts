// Personalised sealed-envelope invitation email builder & Resend provider client.
import { escapeHtml, formatEventDateReadable } from "./crypto.ts";

export interface InvitationEmailParams {
  recipientName: string;
  recipientEmail: string;
  eventName: string;
  eventDate?: string | null;
  venue?: string | null;
  invitationUrl: string;
  organiserName: string;
  idempotencyKey: string;
}

export interface EmailSendResult {
  ok: boolean;
  providerMessageId?: string;
  sanitisedError?: string;
}

export function buildInvitationUrl(rawToken: string): string {
  const base = (Deno.env.get("PUBLIC_INVITATION_BASE_URL") || "").trim().replace(/\/+$/, "");
  if (!base) {
    throw new Error("PUBLIC_INVITATION_BASE_URL is not configured.");
  }
  // Keep token in URL fragment (#token=...) to prevent referrer and server-log leakage.
  return `${base}/#token=${encodeURIComponent(rawToken)}`;
}

export function buildEmailContent(params: InvitationEmailParams): {
  subject: string;
  html: string;
  text: string;
} {
  const safeName = escapeHtml(params.recipientName);
  const safeEvent = escapeHtml(params.eventName);
  const safeOrganiser = escapeHtml(params.organiserName);
  const safeUrl = escapeHtml(params.invitationUrl);
  const readableDate = formatEventDateReadable(params.eventDate);
  const safeDate = readableDate ? escapeHtml(readableDate) : "";
  const safeVenue = params.venue ? escapeHtml(params.venue) : "";

  // Strip any CR/LF defensively from subject
  const cleanName = params.recipientName.replace(/[\r\n]/g, " ").trim();
  const subject = `${cleanName}, You're Specially Invited`;

  const metaLine = [safeDate, safeVenue].filter(Boolean).join("  &middot;  ");

  // Email-compatible HTML using table layout & inline CSS.
  // Renders an elegant sealed invitation envelope purely with styled HTML/CSS (works even when external images are blocked).
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#f4efe6;font-family:Georgia,'Times New Roman',serif;color:#1f242c;-webkit-text-size-adjust:100%;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f4efe6;padding:36px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:580px;background-color:#fcfaf5;border:1px solid #e5dac6;border-radius:14px;overflow:hidden;box-shadow:0 16px 40px rgba(24,20,14,0.08);">
          <!-- Top champagne accent bar -->
          <tr>
            <td style="height:5px;background:linear-gradient(90deg,#b89552,#dfc286,#b89552);background-color:#c6a464;font-size:0;line-height:0;">&nbsp;</td>
          </tr>

          <!-- Header Copy -->
          <tr>
            <td align="center" style="padding:40px 36px 24px 36px;">
              <p style="margin:0 0 12px 0;font-family:Arial,Helvetica,sans-serif;font-size:11px;letter-spacing:3px;text-transform:uppercase;color:#9e7d43;font-weight:700;">
                AN INVITATION ESPECIALLY FOR YOU
              </p>
              <h1 style="margin:0 0 18px 0;font-family:Georgia,'Times New Roman',serif;font-size:28px;line-height:1.25;font-weight:400;color:#1b2028;">
                Dear ${safeName},
              </h1>
              <p style="margin:0;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.7;color:#4f5662;max-width:440px;">
                We are delighted to extend a special invitation to you to join us at <strong style="color:#1b2028;font-weight:700;">${safeEvent}</strong>.
              </p>
              <p style="margin:10px 0 0 0;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.6;color:#6c727c;">
                Your personalised invitation awaits.
              </p>
            </td>
          </tr>

          <!-- Interactive Sealed Envelope Card (clickable, works with images blocked) -->
          <tr>
            <td align="center" style="padding:12px 28px 28px 28px;">
              <a href="${safeUrl}" target="_blank" rel="noopener noreferrer" style="text-decoration:none;display:block;max-width:440px;margin:0 auto;" aria-label="Open your sealed invitation for ${safeName}">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f6f0e4;border:1px solid #d9c8a9;border-radius:10px;overflow:hidden;box-shadow:0 12px 28px rgba(31,26,18,0.12);">
                  <!-- Envelope top flap -->
                  <tr>
                    <td align="center" style="background-color:#efe6d5;border-bottom:1px solid #dfd0b4;padding:24px 20px 28px 20px;">
                      <p style="margin:0;font-family:Arial,Helvetica,sans-serif;font-size:10px;letter-spacing:2.6px;text-transform:uppercase;color:#8e7240;font-weight:700;">
                        PRIVATE INVITATION
                      </p>
                      <p style="margin:6px 0 0 0;font-family:Georgia,'Times New Roman',serif;font-size:13px;font-style:italic;color:#6a5d47;">
                        Exclusively for ${safeName}
                      </p>
                    </td>
                  </tr>
                  <!-- Wax Seal Medallion -->
                  <tr>
                    <td align="center" style="background-color:#f6f0e4;padding:0;">
                      <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:-24px auto 0 auto;">
                        <tr>
                          <td align="center" valign="middle" width="54" height="54" style="width:54px;height:54px;border-radius:50%;background-color:#8c2329;border:3px solid #b58d4b;color:#f8ebd2;font-family:Georgia,'Times New Roman',serif;font-size:16px;font-weight:700;letter-spacing:1px;text-align:center;box-shadow:0 6px 14px rgba(100,20,25,0.32);">
                            VIP
                          </td>
                        </tr>
                      </table>
                    </td>
                  </tr>
                  <!-- Envelope body -->
                  <tr>
                    <td align="center" style="padding:18px 24px 26px 24px;">
                      <p style="margin:0 0 6px 0;font-family:Georgia,'Times New Roman',serif;font-size:21px;line-height:1.3;color:#1e232b;">
                        ${safeEvent}
                      </p>
                      ${metaLine ? `<p style="margin:0;font-family:Arial,Helvetica,sans-serif;font-size:12px;color:#7a6f5d;line-height:1.5;">${metaLine}</p>` : ""}
                      <p style="margin:14px 0 0 0;font-family:Arial,Helvetica,sans-serif;font-size:11px;letter-spacing:1.4px;text-transform:uppercase;color:#9a7a3e;font-weight:700;">
                        Tap to break the seal &rarr;
                      </p>
                    </td>
                  </tr>
                </table>
              </a>
            </td>
          </tr>

          <!-- Primary CTA Button -->
          <tr>
            <td align="center" style="padding:0 36px 32px 36px;">
              <table role="presentation" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td align="center" style="border-radius:8px;background-color:#1c2330;">
                    <a href="${safeUrl}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:15px 34px;font-family:Arial,Helvetica,sans-serif;font-size:13px;font-weight:700;letter-spacing:1.2px;text-transform:uppercase;color:#f7efe0;text-decoration:none;border-radius:8px;border:1px solid #b99754;">
                      Open Your Invitation
                    </a>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Closing & Fallback Link -->
          <tr>
            <td align="center" style="padding:0 36px 36px 36px;border-top:1px solid #eee5d4;">
              <p style="margin:24px 0 6px 0;font-family:Georgia,'Times New Roman',serif;font-size:15px;font-style:italic;color:#4a515d;">
                We look forward to welcoming you.
              </p>
              <p style="margin:0 0 22px 0;font-family:Arial,Helvetica,sans-serif;font-size:13px;font-weight:700;letter-spacing:0.8px;color:#1e232b;">
                ${safeOrganiser}
              </p>
              <p style="margin:0;font-family:Arial,Helvetica,sans-serif;font-size:11px;line-height:1.6;color:#8c877d;">
                If the button above does not open, copy and paste this private link into your browser:<br />
                <a href="${safeUrl}" target="_blank" rel="noopener noreferrer" style="color:#8f6f35;word-break:break-all;">${safeUrl}</a>
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  const textLines = [
    "AN INVITATION ESPECIALLY FOR YOU",
    "",
    `Dear ${params.recipientName},`,
    "",
    `We are delighted to extend a special invitation to you to join us at ${params.eventName}.`,
    readableDate ? `Date: ${readableDate}` : "",
    params.venue ? `Venue: ${params.venue}` : "",
    "",
    "Your personalised invitation awaits. Open your invitation using the private link below:",
    params.invitationUrl,
    "",
    "We look forward to welcoming you.",
    params.organiserName,
  ].filter((line, idx, arr) => !(line === "" && arr[idx - 1] === ""));

  return {
    subject,
    html,
    text: textLines.join("\n"),
  };
}

export async function sendInvitationEmail(
  params: InvitationEmailParams,
): Promise<EmailSendResult> {
  const apiKey = (Deno.env.get("BREVO_API_KEY") || "").trim();
  const fromEmail = (Deno.env.get("SPECIAL_INVITES_FROM_EMAIL") || "").trim();
  const fromName = (Deno.env.get("SPECIAL_INVITES_FROM_NAME") || params.organiserName || "MGE Events").trim();
  const replyTo = (Deno.env.get("SPECIAL_INVITES_REPLY_TO") || "").trim();

  if (!apiKey || !fromEmail) {
    return {
      ok: false,
      sanitisedError: "Email service is not configured on the server (missing BREVO_API_KEY or SPECIAL_INVITES_FROM_EMAIL).",
    };
  }

  const { subject, html, text } = buildEmailContent(params);

  const payload: Record<string, unknown> = {
    sender: {
      name: fromName,
      email: fromEmail,
    },
    to: [
      {
        email: params.recipientEmail,
        name: params.recipientName,
      },
    ],
    subject,
    htmlContent: html,
    textContent: text,
    headers: {
      "X-Entity-Ref-ID": params.idempotencyKey,
    },
  };

  if (replyTo) {
    payload.replyTo = { email: replyTo };
  }

  try {
    const response = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: {
        "api-key": apiKey,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(payload),
    });

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      const msg = typeof data?.message === "string"
        ? data.message.slice(0, 240)
        : `Email provider returned HTTP ${response.status}.`;
      return { ok: false, sanitisedError: msg };
    }

    return {
      ok: true,
      providerMessageId: typeof data?.messageId === "string" ? data.messageId : undefined,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message.slice(0, 200) : "Network error while contacting email provider.";
    return { ok: false, sanitisedError: message };
  }
}
