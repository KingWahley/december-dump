// Edge Function: special-invitation-webhook
// Verifies Resend (Svix) signed webhook events, deduplicates replays,
// updates email delivery status (delivered / bounced / failed) without ever
// modifying guest response_status (e.g. accepted).

import { jsonResponse, errorResponse } from "../_shared/cors.ts";
import { createServiceClient } from "../_shared/auth.ts";
import { verifySvixSignature } from "../_shared/crypto.ts";

const STATUS_PRIORITY: Record<string, number> = {
  pending: 0,
  sent: 1,
  delivered: 2,
  failed: 3,
  bounced: 4,
};

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") {
    return errorResponse(req, "method_not_allowed", "Method not allowed.", 405);
  }

  const webhookSecret = (Deno.env.get("RESEND_WEBHOOK_SECRET") || "").trim();
  if (!webhookSecret) {
    return errorResponse(req, "webhook_not_configured", "Webhook signing secret is not configured.", 500);
  }

  const rawBody = await req.text();
  if (rawBody.length > 64 * 1024) {
    return errorResponse(req, "payload_too_large", "Webhook payload too large.", 413);
  }

  const verified = await verifySvixSignature(rawBody, req.headers, webhookSecret);
  if (!verified) {
    return errorResponse(req, "invalid_signature", "Webhook signature verification failed.", 401);
  }

  let event: { type?: string; data?: { email_id?: string; bounce?: { message?: string } } };
  try {
    event = JSON.parse(rawBody);
  } catch {
    return errorResponse(req, "invalid_json", "Malformed webhook JSON.", 400);
  }

  const eventId = req.headers.get("svix-id") || "";
  const eventType = String(event?.type || "");
  const providerMessageId = typeof event?.data?.email_id === "string" ? event.data.email_id : "";

  if (!eventId || !eventType) {
    return errorResponse(req, "invalid_event", "Missing webhook event metadata.", 400);
  }

  const serviceClient = createServiceClient();

  // Deduplicate webhook events by svix-id
  const { error: dedupError } = await serviceClient
    .from("special_invitation_webhook_events")
    .insert({
      event_id: eventId,
      provider: "resend",
      event_type: eventType,
      provider_message_id: providerMessageId || null,
    });

  if (dedupError) {
    if (dedupError.code === "23505") {
      return jsonResponse(req, { received: true, duplicate: true }, 200);
    }
    console.error("Webhook dedup error:", dedupError.message);
    return errorResponse(req, "db_error", "Could not process webhook event.", 500);
  }

  // Map supported Resend delivery events
  let nextDeliveryStatus: "delivered" | "bounced" | "failed" | null = null;
  let activityType: "email_delivered" | "email_bounced" | "email_failed" | null = null;

  if (eventType === "email.delivered") {
    nextDeliveryStatus = "delivered";
    activityType = "email_delivered";
  } else if (eventType === "email.bounced") {
    nextDeliveryStatus = "bounced";
    activityType = "email_bounced";
  } else if (eventType === "email.delivery_delayed" || eventType === "email.complained") {
    // Do not downgrade delivered; ignore non-terminal notifications safely
    return jsonResponse(req, { received: true, ignored: true }, 200);
  } else {
    return jsonResponse(req, { received: true, ignored: true }, 200);
  }

  if (!providerMessageId) {
    return jsonResponse(req, { received: true, unmatched: true }, 200);
  }

  // Find matching delivery attempt
  const { data: attempt } = await serviceClient
    .from("special_invitation_delivery_attempts")
    .select("id, invitation_id, attempt_status, token_version")
    .eq("provider_message_id", providerMessageId)
    .maybeSingle();

  if (!attempt) {
    return jsonResponse(req, { received: true, unmatched: true }, 200);
  }

  const nowIso = new Date().toISOString();

  // Prevent out-of-order downgrade of attempt status
  if ((STATUS_PRIORITY[nextDeliveryStatus] ?? 0) >= (STATUS_PRIORITY[attempt.attempt_status] ?? 0)) {
    await serviceClient
      .from("special_invitation_delivery_attempts")
      .update({
        attempt_status: nextDeliveryStatus,
        updated_at: nowIso,
        sanitised_error: nextDeliveryStatus === "bounced"
          ? String(event?.data?.bounce?.message || "Email bounced by recipient server.").slice(0, 240)
          : null,
      })
      .eq("id", attempt.id);
  }

  // Only update invitation delivery_status if this attempt belongs to the current token_version
  // NEVER modify response_status (guest acceptance is never overwritten by delivery webhooks)
  const { data: inv } = await serviceClient
    .from("special_invitations")
    .select("id, token_version, delivery_status")
    .eq("id", attempt.invitation_id)
    .maybeSingle();

  if (inv && inv.token_version === attempt.token_version) {
    if ((STATUS_PRIORITY[nextDeliveryStatus] ?? 0) >= (STATUS_PRIORITY[inv.delivery_status] ?? 0)) {
      await serviceClient
        .from("special_invitations")
        .update({ delivery_status: nextDeliveryStatus })
        .eq("id", inv.id);
    }
  }

  if (activityType) {
    await serviceClient.from("special_invitation_activity").insert({
      invitation_id: attempt.invitation_id,
      activity_type: activityType,
      occurred_at: nowIso,
      metadata: { provider: "resend", token_version: attempt.token_version },
    });
  }

  return jsonResponse(req, { received: true, processed: true }, 200);
});
