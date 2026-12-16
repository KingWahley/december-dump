// Personalised editorial invitation email builder & Brevo provider client.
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
  const safeVenue = params.venue ? escapeHtml(params.venue.trim()) : "";

  // Strip any CR/LF defensively from subject
  const cleanName = params.recipientName.replace(/[\r\n]/g, " ").trim();
  const cleanEvent = params.eventName.replace(/[\r\n]/g, " ").trim();
  const subject = `${cleanName}, you're invited to ${cleanEvent}`;
  const preheader = `You've been personally invited to ${cleanEvent}. Open your invitation to view your VIP pass and confirm attendance.`;

  const detailRows: string[] = [
    `<tr>
      <td width="92" valign="top" style="padding:10px 12px 10px 0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;font-size:11px;letter-spacing:0.12em;text-transform:uppercase;color:#857d73;font-weight:600;border-bottom:1px solid #ece7df;">Event</td>
      <td valign="top" style="padding:10px 0;font-family:Georgia,'Times New Roman',serif;font-size:15px;line-height:1.45;color:#141414;border-bottom:1px solid #ece7df;">${safeEvent}</td>
    </tr>`,
  ];

  if (safeDate) {
    detailRows.push(`<tr>
      <td width="92" valign="top" style="padding:10px 12px 10px 0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;font-size:11px;letter-spacing:0.12em;text-transform:uppercase;color:#857d73;font-weight:600;border-bottom:1px solid #ece7df;">Date</td>
      <td valign="top" style="padding:10px 0;font-family:Georgia,'Times New Roman',serif;font-size:15px;line-height:1.45;color:#141414;border-bottom:1px solid #ece7df;">${safeDate}</td>
    </tr>`);
  }

  if (safeVenue) {
    detailRows.push(`<tr>
      <td width="92" valign="top" style="padding:10px 12px 10px 0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;font-size:11px;letter-spacing:0.12em;text-transform:uppercase;color:#857d73;font-weight:600;border-bottom:1px solid #ece7df;">Venue</td>
      <td valign="top" style="padding:10px 0;font-family:Georgia,'Times New Roman',serif;font-size:15px;line-height:1.45;color:#141414;border-bottom:1px solid #ece7df;">${safeVenue}</td>
    </tr>`);
  }

  detailRows.push(`<tr>
    <td width="92" valign="top" style="padding:10px 12px 10px 0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;font-size:11px;letter-spacing:0.12em;text-transform:uppercase;color:#857d73;font-weight:600;">Access</td>
    <td valign="top" style="padding:10px 0;font-family:Georgia,'Times New Roman',serif;font-size:15px;line-height:1.45;color:#141414;">VIP Entry &middot; Complimentary Drink &middot; 3-Ticket Giveaway</td>
  </tr>`);

  // Editorial print-stationery HTML email: crisp typography, hairline rules, zero stock/AI artwork,
  // instant readability even when email clients block remote images.
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="color-scheme" content="light" />
  <meta name="supported-color-schemes" content="light" />
  <title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#f3f1ed;color:#141414;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;">
  <!-- Hidden inbox preheader -->
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;font-size:1px;line-height:1px;color:#f3f1ed;">
    ${escapeHtml(preheader)}&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;
  </div>

  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f3f1ed;padding:36px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;background-color:#ffffff;border:1px solid #e4dfd6;">
          <!-- Editorial Masthead -->
          <tr>
            <td style="padding:28px 36px 18px 36px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td align="left" valign="middle" style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;font-size:11px;font-weight:700;letter-spacing:0.14em;text-transform:uppercase;color:#141414;">
                    ${safeOrganiser}
                  </td>
                  <td align="right" valign="middle" style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;font-size:10.5px;font-weight:600;letter-spacing:0.14em;text-transform:uppercase;color:#7a1c1c;">
                    Private Invite
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Crisp 1px Ink Hairline -->
          <tr>
            <td style="padding:0 36px;">
              <div style="height:1px;background-color:#141414;font-size:0;line-height:0;">&nbsp;</div>
            </td>
          </tr>

          <!-- Personal Letter Body -->
          <tr>
            <td style="padding:36px 36px 26px 36px;">
              <p style="margin:0 0 18px 0;font-family:Georgia,'Times New Roman',serif;font-size:26px;line-height:1.25;font-weight:400;color:#141414;letter-spacing:-0.01em;">
                Dear ${safeName},
              </p>
              <p style="margin:0 0 16px 0;font-family:Georgia,'Times New Roman',serif;font-size:16px;line-height:1.65;color:#2b2824;">
                You&rsquo;ve been personally invited to join us at <strong>${safeEvent}</strong> &mdash; Port Harcourt&rsquo;s year-in-review party.
              </p>
              <p style="margin:0;font-family:Georgia,'Times New Roman',serif;font-size:15.5px;line-height:1.65;color:#524c45;">
                Come rewind, play, and connect with us as we celebrate the best moments of the year. Your personal invitation card and entry pass are ready below.
              </p>
            </td>
          </tr>

          <!-- Print-Style Event Details Block -->
          <tr>
            <td style="padding:0 36px 28px 36px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-top:1px solid #d9d2c7;border-bottom:1px solid #d9d2c7;">
                ${detailRows.join("\n                ")}
              </table>
            </td>
          </tr>

          <!-- Sharp Editorial CTA -->
          <tr>
            <td style="padding:4px 36px 34px 36px;">
              <table role="presentation" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td align="center" style="background-color:#141414;border-radius:2px;">
                    <a href="${safeUrl}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:14px 28px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;font-size:12px;font-weight:600;letter-spacing:0.12em;text-transform:uppercase;color:#ffffff;text-decoration:none;border-radius:2px;">
                      Open Invitation &rarr;
                    </a>
                  </td>
                </tr>
              </table>
              <p style="margin:14px 0 0 0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;font-size:12px;line-height:1.5;color:#857d73;">
                Tap above to view your invitation card, confirm attendance, and access your entry QR code.
              </p>
            </td>
          </tr>

          <!-- Sign-off & Minimal Footer -->
          <tr>
            <td style="padding:22px 36px 30px 36px;border-top:1px solid #ece7df;">
              <p style="margin:0 0 14px 0;font-family:Georgia,'Times New Roman',serif;font-size:14.5px;font-style:italic;line-height:1.5;color:#4a443d;">
                We&rsquo;d love to have you there &mdash; ${safeOrganiser}
              </p>
              <p style="margin:0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;font-size:11px;line-height:1.55;color:#91897f;">
                Button not working? Copy and open this link:
                <a href="${safeUrl}" target="_blank" rel="noopener noreferrer" style="color:#524c45;text-decoration:underline;word-break:break-all;">${safeUrl}</a>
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
    `${params.organiserName} — Private Invitation`,
    "",
    `Dear ${params.recipientName},`,
    "",
    `You've been personally invited to join us at ${params.eventName} — Port Harcourt's year-in-review party.`,
    "Come rewind, play, and connect with us as we celebrate the best moments of the year.",
    "",
    `Event: ${params.eventName}`,
    readableDate ? `Date: ${readableDate}` : "",
    params.venue ? `Venue: ${params.venue.trim()}` : "",
    "Access: VIP Entry · Complimentary Drink · 3-Ticket Giveaway",
    "",
    "Open your invitation card and entry pass:",
    params.invitationUrl,
    "",
    `We'd love to have you there — ${params.organiserName}`,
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
