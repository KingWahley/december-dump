// Edge Function: resend-special-invitation
// Authenticates admin, enforces resend cooldown, performs staged token rotation
// (so a failed replacement email never invalidates the guest's existing working link),
// submits email via Resend, and logs delivery attempt + activity.

import { handlePreflight, jsonResponse, errorResponse, parseJsonBody } from "../_shared/cors.ts";
import { createServiceClient, verifyAdminRequest, enforceRateLimit } from "../_shared/auth.ts";
import { generateSecureToken, sha256Hex } from "../_shared/crypto.ts";
import { buildInvitationUrl, sendInvitationViaResend } from "../_shared/email.ts";

interface ResendPayload {
  invitation_id?: string;
}

const RESEND_COOLDOWN_MS = 60 * 1000; // 60 seconds between resends of the same invitation

Deno.serve(async (req: Request) => {
  const preflight = handlePreflight(req);
  if (preflight) return preflight;

  const { data: body, error: bodyError } = await parseJsonBody<ResendPayload>(req);
  if (bodyError) return bodyError;

  const invitationId = typeof body?.invitation_id === "string" ? body.invitation_id.trim() : "";
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(invitationId)) {
    return errorResponse(req, "invalid_invitation_id", "A valid invitation ID is required.", 400);
  }

  const serviceClient = createServiceClient();

  const auth = await verifyAdminRequest(req, serviceClient);
  if (auth.error || !auth.admin) {
    return errorResponse(req, auth.error!.code, auth.error!.message, auth.error!.status);
  }
  const admin = auth.admin;

  // Per-admin rate limit (max 20 resends per 10 minutes)
  const allowed = await enforceRateLimit(serviceClient, `admin-resend:${admin.id}`, 20, 600);
  if (!allowed) {
    return errorResponse(req, "rate_limited", "Too many resend requests. Please wait a moment and try again.", 429);
  }

  const { data: inv, error: invError } = await serviceClient
    .from("special_invitations")
    .select("id, event_id, full_name, email, invitation_reference, token_version, response_status, delivery_status, last_sent_at, sent_at, expires_at, resend_count")
    .eq("id", invitationId)
    .maybeSingle();

  if (invError || !inv) {
    return errorResponse(req, "not_found", "Invitation could not be found.", 404);
  }

  if (inv.response_status === "accepted") {
    return errorResponse(req, "already_accepted", "This invitation has already been accepted and cannot be resent.", 409);
  }
  if (inv.response_status === "revoked") {
    return errorResponse(req, "revoked", "Revoked invitations cannot be resent. Create a new invitation instead.", 409);
  }
  if (inv.response_status === "expired" || new Date(inv.expires_at).getTime() <= Date.now()) {
    return errorResponse(req, "expired", "This invitation has expired and cannot be resent.", 409);
  }

  // Enforce cooldown only if a previous successful send happened recently (allow immediate retry after failed initial send)
  if (inv.last_sent_at && inv.delivery_status !== "failed") {
    const elapsed = Date.now() - new Date(inv.last_sent_at).getTime();
    if (elapsed < RESEND_COOLDOWN_MS) {
      const waitSec = Math.ceil((RESEND_COOLDOWN_MS - elapsed) / 1000);
      return errorResponse(
        req,
        "cooldown_active",
        `Please wait ${waitSec} second${waitSec === 1 ? "" : "s"} before resending this invitation.`,
        429,
      );
    }
  }

  const { data: eventRow, error: eventError } = await serviceClient
    .from("events")
    .select("id, event_name, event_date, venue")
    .eq("id", inv.event_id)
    .maybeSingle();

  if (eventError || !eventRow) {
    return errorResponse(req, "event_not_found", "The associated event could not be found.", 404);
  }

  // Staged token replacement: stage pending_token_hash first, keep existing token_hash active until provider confirms send
  const nextVersion = (inv.token_version || 1) + 1;
  const replacementToken = generateSecureToken();
  const replacementHash = await sha256Hex(replacementToken);
  const idempotencyKey = `resend:${inv.invitation_reference}:v${nextVersion}:${Date.now()}`;

  let invitationUrl: string;
  try {
    invitationUrl = buildInvitationUrl(replacementToken);
  } catch (err) {
    return errorResponse(
      req,
      "configuration_error",
      err instanceof Error ? err.message : "Public invitation base URL is not configured.",
      500,
    );
  }

  const { error: stageError } = await serviceClient
    .from("special_invitations")
    .update({
      pending_token_hash: replacementHash,
      pending_token_version: nextVersion,
    })
    .eq("id", inv.id)
    .in("response_status", ["pending", "opened"]);

  if (stageError) {
    console.error("Failed to stage replacement token:", stageError.message);
    return errorResponse(req, "db_error", "Unable to prepare replacement invitation.", 500);
  }

  const { data: attemptRow } = await serviceClient
    .from("special_invitation_delivery_attempts")
    .insert({
      invitation_id: inv.id,
      provider: "resend",
      attempt_status: "pending",
      idempotency_key: idempotencyKey,
      token_version: nextVersion,
    })
    .select("id")
    .single();

  const organiserName = (Deno.env.get("SPECIAL_INVITES_FROM_NAME") || "MGE Events").trim();
  const sendResult = await sendInvitationViaResend({
    recipientName: inv.full_name,
    recipientEmail: inv.email,
    eventName: eventRow.event_name,
    eventDate: eventRow.event_date,
    venue: eventRow.venue,
    invitationUrl,
    organiserName,
    idempotencyKey,
  });

  const nowIso = new Date().toISOString();

  if (sendResult.ok) {
    // Activate the replacement token and invalidate the previous token atomically
    const { data: updated, error: activateError } = await serviceClient
      .from("special_invitations")
      .update({
        token_hash: replacementHash,
        token_version: nextVersion,
        pending_token_hash: null,
        pending_token_version: null,
        delivery_status: "sent",
        sent_at: inv.sent_at || nowIso,
        last_sent_at: nowIso,
        resend_count: (inv.resend_count || 0) + (inv.sent_at ? 1 : 0),
      })
      .eq("id", inv.id)
      .in("response_status", ["pending", "opened"])
      .select("id, full_name, email, invitation_reference, response_status, delivery_status, sent_at, last_sent_at, resend_count, token_version")
      .maybeSingle();

    if (activateError) {
      console.error("Failed to activate replacement token:", activateError.message);
    }

    if (attemptRow?.id) {
      await serviceClient
        .from("special_invitation_delivery_attempts")
        .update({
          attempt_status: "sent",
          provider_message_id: sendResult.providerMessageId || null,
          updated_at: nowIso,
        })
        .eq("id", attemptRow.id);
    }

    await serviceClient.from("special_invitation_activity").insert({
      invitation_id: inv.id,
      activity_type: inv.sent_at ? "invitation_resent" : "email_submitted",
      actor_id: admin.id,
      metadata: { provider: "resend", token_version: nextVersion },
    });

    return jsonResponse(req, {
      success: true,
      message: `Invitation successfully resent to ${inv.full_name}.`,
      invitation: updated || null,
    }, 200);
  }

  // Delivery failed: clear pending staged token while preserving the guest's existing working token_hash!
  await serviceClient
    .from("special_invitations")
    .update({
      pending_token_hash: null,
      pending_token_version: null,
      delivery_status: inv.sent_at ? inv.delivery_status : "failed",
    })
    .eq("id", inv.id);

  if (attemptRow?.id) {
    await serviceClient
      .from("special_invitation_delivery_attempts")
      .update({
        attempt_status: "failed",
        sanitised_error: sendResult.sanitisedError || "Resend email submission failed.",
        updated_at: nowIso,
      })
      .eq("id", attemptRow.id);
  }

  await serviceClient.from("special_invitation_activity").insert({
    invitation_id: inv.id,
    activity_type: "email_failed",
    actor_id: admin.id,
    metadata: { reason: sendResult.sanitisedError || "Email provider error", resend_attempt: true },
  });

  return errorResponse(
    req,
    "email_delivery_failed",
    `Could not resend invitation email: ${sendResult.sanitisedError || "Please try again."} Any previously delivered link remains active.`,
    502,
  );
});
