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

export function buildEnvelopeImageUrl(): string {
  const base = (Deno.env.get("PUBLIC_INVITATION_BASE_URL") || "").trim().replace(/\/+$/, "");
  return base ? `${base}/assets/email-envelope.jpg` : "";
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
  const envelopeImgUrl = escapeHtml(buildEnvelopeImageUrl());
  const readableDate = formatEventDateReadable(params.eventDate);

  // Strip any CR/LF defensively from subject
  const cleanName = params.recipientName.replace(/[\r\n]/g, " ").trim();
  const subject = `${cleanName}, You're Specially Invited`;

  // Ultra-clean, envelope-first luxury HTML email (no "invite to view an invitation" fluff).
  // The sealed envelope artwork IS the invitation email; clicking it opens the interactive seal-breaking page.
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#f3efe6;font-family:Georgia,'Times New Roman',serif;color:#1f242c;-webkit-text-size-adjust:100%;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f3efe6;padding:32px 14px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:580px;background-color:#f3efe6;border:1px solid #e3d8c3;border-radius:14px;overflow:hidden;box-shadow:0 16px 40px rgba(24,20,14,0.08);">
          <!-- Top champagne accent hairline -->
          <tr>
            <td style="height:4px;background-color:#c4a15d;font-size:0;line-height:0;">&nbsp;</td>
          </tr>

          <!-- Minimal Personalised Header -->
          <tr>
            <td align="center" style="padding:36px 28px 12px 28px;background-color:#f3efe6;">
              <p style="margin:0 0 10px 0;font-family:Arial,Helvetica,sans-serif;font-size:11px;letter-spacing:2.4px;text-transform:uppercase;color:#93743c;font-weight:700;line-height:1.5;">
                A Special Invitation to Join Us at December Dump 2026
              </p>
              <p style="margin:0 0 4px 0;font-family:Georgia,'Times New Roman',serif;font-size:15px;font-style:italic;color:#786c57;">
                Exclusively for
              </p>
              <h1 style="margin:0;font-family:Georgia,'Times New Roman',serif;font-size:30px;line-height:1.2;font-weight:400;color:#1b2028;">
                ${safeName}
              </h1>
            </td>
          </tr>

          <!-- Full-Width Clickable Luxury Sealed Envelope Artwork -->
          <tr>
            <td align="center" style="padding:8px 0 4px 0;background-color:#f3efe6;">
              <a href="${safeUrl}" target="_blank" rel="noopener noreferrer" style="text-decoration:none;display:block;" aria-label="Open your invitation to December Dump 2026">
                ${envelopeImgUrl
                  ? `<img src="${envelopeImgUrl}" alt="Sealed ivory invitation envelope with crimson wax seal for ${safeName} — open invitation" width="580" style="display:block;width:100%;max-width:580px;height:auto;border:0;outline:none;text-decoration:none;font-family:Georgia,serif;font-size:16px;color:#6c5c41;" />`
                  : `<div style="margin:12px 28px;padding:36px 20px;background-color:#f7f1e5;border:1px solid #d9c8a9;border-radius:10px;text-align:center;color:#1e232b;font-size:18px;">Open Invitation</div>`
                }
              </a>
            </td>
          </tr>

          <!-- Quiet Tap-to-Open CTA (also serves as fallback when external images are blocked) -->
          <tr>
            <td align="center" style="padding:12px 28px 30px 28px;background-color:#f3efe6;">
              <table role="presentation" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td align="center" style="border-radius:999px;background-color:#1c2330;">
                    <a href="${safeUrl}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:13px 32px;font-family:Arial,Helvetica,sans-serif;font-size:11.5px;font-weight:700;letter-spacing:1.6px;text-transform:uppercase;color:#f7efe0;text-decoration:none;border-radius:999px;border:1px solid #b99754;">
                      Open Invitation
                    </a>
                  </td>
                </tr>
              </table>
              <p style="margin:18px 0 0 0;font-family:Arial,Helvetica,sans-serif;font-size:11px;letter-spacing:1.4px;text-transform:uppercase;color:#8e7953;font-weight:700;">
                ${safeEvent}
              </p>
            </td>
          </tr>

          <!-- Minimal Footer + Fallback Link -->
          <tr>
            <td align="center" style="padding:20px 28px 28px 28px;background-color:#efe9dc;border-top:1px solid #e4d9c4;">
              <p style="margin:0 0 10px 0;font-family:Arial,Helvetica,sans-serif;font-size:11.5px;font-weight:700;letter-spacing:0.8px;color:#3d4450;">
                ${safeOrganiser}
              </p>
              <p style="margin:0;font-family:Arial,Helvetica,sans-serif;font-size:10.5px;line-height:1.55;color:#8a8275;">
                Direct link: <a href="${safeUrl}" target="_blank" rel="noopener noreferrer" style="color:#8f6f35;word-break:break-all;">${safeUrl}</a>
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
    "A Special Invitation to Join Us at December Dump 2026",
    `Exclusively for ${params.recipientName}`,
    "",
    params.eventName,
    readableDate ? readableDate : "",
    params.venue ? params.venue : "",
    "",
    "Open Invitation:",
    params.invitationUrl,
    "",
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
