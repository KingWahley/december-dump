// Edge Function: create-special-invitation
// Authenticates admin, validates input, prevents duplicates, generates CSPRNG token,
// persists invitation, sends personalised email via Resend, and logs delivery attempt + activity.

import { handlePreflight, jsonResponse, errorResponse, parseJsonBody } from "../_shared/cors.ts";
import { createServiceClient, verifyAdminRequest, enforceRateLimit } from "../_shared/auth.ts";
import {
  generateSecureToken,
  sha256Hex,
  generateInvitationReference,
  sanitiseFullName,
  normaliseEmail,
  isValidEmail,
  computeInvitationExpiry,
} from "../_shared/crypto.ts";
import { buildInvitationUrl, sendInvitationViaResend } from "../_shared/email.ts";

interface CreatePayload {
  full_name?: string;
  email?: string;
  event_id?: string;
  idempotency_key?: string;
}

Deno.serve(async (req: Request) => {
  const preflight = handlePreflight(req);
  if (preflight) return preflight;

  const { data: body, error: bodyError } = await parseJsonBody<CreatePayload>(req);
  if (bodyError) return bodyError;

  const serviceClient = createServiceClient();

  // 1. Verify administrator authentication & ticket_admins allowlist
  const auth = await verifyAdminRequest(req, serviceClient);
  if (auth.error || !auth.admin) {
    return errorResponse(req, auth.error!.code, auth.error!.message, auth.error!.status);
  }
  const admin = auth.admin;

  // 2. Rate limit per administrator (max 30 invitations per 10 minutes)
  const allowed = await enforceRateLimit(serviceClient, `admin-create:${admin.id}`, 30, 600);
  if (!allowed) {
    return errorResponse(req, "rate_limited", "Too many invitation requests. Please wait a moment and try again.", 429);
  }

  // 3. Validate input
  const fullName = sanitiseFullName(body?.full_name);
  if (!fullName || fullName.length > 160) {
    return errorResponse(req, "invalid_full_name", "Please enter a valid full name (1–160 characters).", 400);
  }

  const { email, normalised } = normaliseEmail(body?.email);
  if (!isValidEmail(email)) {
    return errorResponse(req, "invalid_email", "Please enter a valid email address.", 400);
  }

  // 4. Resolve and verify event
  let eventQuery = serviceClient
    .from("events")
    .select("id, event_name, event_date, venue, is_active");

  if (body?.event_id && typeof body.event_id === "string") {
    eventQuery = eventQuery.eq("id", body.event_id);
  } else {
    eventQuery = eventQuery.eq("is_active", true).order("updated_at", { ascending: false }).limit(1);
  }

  const { data: eventRow, error: eventError } = await eventQuery.maybeSingle();
  if (eventError || !eventRow) {
    return errorResponse(req, "event_not_found", "The selected event could not be found. Please save your event in Settings first.", 404);
  }

  // Check if event date has already concluded
  const expiresAt = computeInvitationExpiry(eventRow.event_date);
  if (new Date(expiresAt).getTime() <= Date.now()) {
    return errorResponse(
      req,
      "event_ended",
      "Invitations cannot be created for an event whose date has already passed.",
      400,
    );
  }

  // 5. Check for existing active invitation (same event + normalised email)
  const { data: existingActive } = await serviceClient
    .from("special_invitations")
    .select("id, invitation_reference, response_status, delivery_status")
    .eq("event_id", eventRow.id)
    .eq("normalised_email", normalised)
    .in("response_status", ["pending", "opened", "accepted"])
    .maybeSingle();

  if (existingActive) {
    return errorResponse(
      req,
      "duplicate_invitation",
      "An invitation has already been created for this guest. You can view or resend the existing invitation.",
      409,
    );
  }

  // 6. Generate cryptographically secure token (never stored raw, never logged)
  const rawToken = generateSecureToken();
  const tokenHash = await sha256Hex(rawToken);
  const invitationReference = generateInvitationReference();
  const deliveryIdempotencyKey = (typeof body?.idempotency_key === "string" && body.idempotency_key.trim().length >= 8)
    ? `create:${body.idempotency_key.trim().slice(0, 64)}`
    : `create:${invitationReference}:v1`;

  let invitationUrl: string;
  try {
    invitationUrl = buildInvitationUrl(rawToken);
  } catch (err) {
    return errorResponse(
      req,
      "configuration_error",
      err instanceof Error ? err.message : "Public invitation base URL is not configured.",
      500,
    );
  }

  // 7. Insert invitation record (DB partial unique index provides final race-condition guard)
  const { data: created, error: insertError } = await serviceClient
    .from("special_invitations")
    .insert({
      event_id: eventRow.id,
      full_name: fullName,
      email,
      normalised_email: normalised,
      invitation_reference: invitationReference,
      token_hash: tokenHash,
      token_version: 1,
      response_status: "pending",
      delivery_status: "pending",
      created_by: admin.id,
      created_by_email: admin.email,
      expires_at: expiresAt,
    })
    .select("id, event_id, full_name, email, invitation_reference, response_status, delivery_status, created_at, expires_at")
    .single();

  if (insertError) {
    if (insertError.code === "23505") {
      return errorResponse(
        req,
        "duplicate_invitation",
        "An invitation has already been created for this guest. You can view or resend the existing invitation.",
        409,
      );
    }
    console.error("Failed to insert special invitation:", insertError.message);
    return errorResponse(req, "db_error", "Unable to create invitation record. Please try again.", 500);
  }

  // Record creation activity
  await serviceClient.from("special_invitation_activity").insert({
    invitation_id: created.id,
    activity_type: "invitation_created",
    actor_id: admin.id,
    metadata: { event_id: eventRow.id, invitation_reference: created.invitation_reference },
  });

  // 8. Record pending delivery attempt
  const { data: attemptRow } = await serviceClient
    .from("special_invitation_delivery_attempts")
    .insert({
      invitation_id: created.id,
      provider: "resend",
      attempt_status: "pending",
      idempotency_key: deliveryIdempotencyKey,
      token_version: 1,
    })
    .select("id")
    .single();

  // 9. Submit email via Resend
  const organiserName = (Deno.env.get("SPECIAL_INVITES_FROM_NAME") || "MGE Events").trim();
  const sendResult = await sendInvitationViaResend({
    recipientName: fullName,
    recipientEmail: email,
    eventName: eventRow.event_name,
    eventDate: eventRow.event_date,
    venue: eventRow.venue,
    invitationUrl,
    organiserName,
    idempotencyKey: deliveryIdempotencyKey,
  });

  const nowIso = new Date().toISOString();

  if (sendResult.ok) {
    await serviceClient
      .from("special_invitations")
      .update({
        delivery_status: "sent",
        sent_at: nowIso,
        last_sent_at: nowIso,
      })
      .eq("id", created.id);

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
      invitation_id: created.id,
      activity_type: "email_submitted",
      actor_id: admin.id,
      metadata: { provider: "resend", token_version: 1 },
    });

    return jsonResponse(req, {
      success: true,
      message: `Invitation successfully sent to ${fullName}.`,
      invitation: {
        ...created,
        delivery_status: "sent",
        sent_at: nowIso,
        last_sent_at: nowIso,
      },
    }, 201);
  }

  // Email submission failed — retain invitation record with delivery_status = 'failed' for retry
  await serviceClient
    .from("special_invitations")
    .update({ delivery_status: "failed" })
    .eq("id", created.id);

  if (attemptRow?.id) {
    await serviceClient
      .from("special_invitation_delivery_attempts")
      .update({
        attempt_status: "failed",
        sanitised_error: sendResult.sanitisedError || "Email submission failed.",
        updated_at: nowIso,
      })
      .eq("id", attemptRow.id);
  }

  await serviceClient.from("special_invitation_activity").insert({
    invitation_id: created.id,
    activity_type: "email_failed",
    actor_id: admin.id,
    metadata: { reason: sendResult.sanitisedError || "Email provider error" },
  });

  return jsonResponse(req, {
    success: false,
    error: {
      code: "email_delivery_failed",
      message: `Invitation record was saved, but email submission failed: ${sendResult.sanitisedError || "Please retry using Resend Invitation."}`,
    },
    invitation: {
      ...created,
      delivery_status: "failed",
    },
  }, 502);
});
