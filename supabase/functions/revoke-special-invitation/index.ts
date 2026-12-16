// Edge Function: revoke-special-invitation
// Authenticates admin and atomically revokes an unaccepted invitation.
// Accepted invitations cannot be revoked.

import { handlePreflight, jsonResponse, errorResponse, parseJsonBody } from "../_shared/cors.ts";
import { createServiceClient, verifyAdminRequest, enforceRateLimit } from "../_shared/auth.ts";

interface RevokePayload {
  invitation_id?: string;
}

Deno.serve(async (req: Request) => {
  const preflight = handlePreflight(req);
  if (preflight) return preflight;

  const { data: body, error: bodyError } = await parseJsonBody<RevokePayload>(req);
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

  const allowed = await enforceRateLimit(serviceClient, `admin-revoke:${admin.id}`, 30, 600);
  if (!allowed) {
    return errorResponse(req, "rate_limited", "Too many requests. Please wait a moment and try again.", 429);
  }

  const { data, error } = await serviceClient.rpc("revoke_special_invitation_atomic", {
    p_invitation_id: invitationId,
    p_actor_id: admin.id,
  });

  if (error) {
    console.error("revoke_special_invitation_atomic failed:", error.message);
    return errorResponse(req, "service_error", "Could not revoke invitation. Please try again.", 500);
  }

  const outcome = data?.outcome || "not_found";
  if (outcome === "not_found") {
    return errorResponse(req, "not_found", "Invitation could not be found.", 404);
  }
  if (outcome === "already_accepted") {
    return errorResponse(req, "already_accepted", "Accepted invitations cannot be revoked.", 409);
  }

  return jsonResponse(req, {
    success: true,
    outcome,
    revoked_at: data?.revoked_at || null,
    message: outcome === "already_revoked"
      ? "This invitation was already revoked."
      : "Invitation has been revoked and its link is no longer active.",
  }, 200);
});
