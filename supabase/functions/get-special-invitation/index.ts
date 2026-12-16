// Edge Function: get-special-invitation
// Public read-only endpoint validated strictly by high-entropy invitation token.
// NEVER marks an invitation as Opened or Accepted (protects against link scanners/previews).
// Returns only the minimum guest & event information required to render the invitation.

import { handlePreflight, jsonResponse, errorResponse, parseJsonBody, getClientIp } from "../_shared/cors.ts";
import { createServiceClient, enforceRateLimit } from "../_shared/auth.ts";
import { isValidTokenFormat, sha256Hex, extractFirstName } from "../_shared/crypto.ts";

interface TokenPayload {
  token?: string;
}

Deno.serve(async (req: Request) => {
  const preflight = handlePreflight(req);
  if (preflight) return preflight;

  const { data: body, error: bodyError } = await parseJsonBody<TokenPayload>(req);
  if (bodyError) return bodyError;

  const serviceClient = createServiceClient();

  // Rate limit by client IP to prevent token enumeration (60 req / 5 min)
  const ip = getClientIp(req);
  const allowed = await enforceRateLimit(serviceClient, `public-get:${ip}`, 60, 300);
  if (!allowed) {
    return errorResponse(req, "rate_limited", "Too many requests. Please try again shortly.", 429);
  }

  if (!isValidTokenFormat(body?.token)) {
    return jsonResponse(req, { status: "invalid" }, 200);
  }

  const tokenHash = await sha256Hex(body.token.trim());

  const { data: inv, error: lookupError } = await serviceClient
    .from("special_invitations")
    .select("full_name, invitation_reference, response_status, opened_at, accepted_at, expires_at, event_id")
    .eq("token_hash", tokenHash)
    .maybeSingle();

  if (lookupError) {
    console.error("get-special-invitation lookup error:", lookupError.message);
    return errorResponse(req, "service_error", "Unable to load invitation at this time.", 500);
  }

  if (!inv) {
    return jsonResponse(req, { status: "invalid" }, 200);
  }

  if (inv.response_status === "revoked") {
    return jsonResponse(req, { status: "revoked" }, 200);
  }

  const isExpired =
    inv.response_status === "expired" ||
    (inv.response_status !== "accepted" && new Date(inv.expires_at).getTime() <= Date.now());

  if (isExpired) {
    return jsonResponse(req, { status: "expired" }, 200);
  }

  const { data: eventRow, error: eventError } = await serviceClient
    .from("events")
    .select("event_name, event_date, venue")
    .eq("id", inv.event_id)
    .maybeSingle();

  if (eventError || !eventRow) {
    return jsonResponse(req, { status: "invalid" }, 200);
  }

  const organiserName = (Deno.env.get("SPECIAL_INVITES_FROM_NAME") || "MGE Events").trim();

  // Return minimum necessary details — never return email, database IDs, or token metadata
  return jsonResponse(req, {
    status: inv.response_status === "accepted" ? "accepted" : "valid",
    invitation: {
      guest_full_name: inv.full_name,
      guest_first_name: extractFirstName(inv.full_name),
      invitation_reference: inv.invitation_reference,
      response_status: inv.response_status,
      opened_at: inv.opened_at,
      accepted_at: inv.accepted_at,
      expires_at: inv.expires_at,
      event: {
        name: eventRow.event_name,
        date: eventRow.event_date || null,
        venue: eventRow.venue || null,
        organiser_name: organiserName,
      },
    },
  }, 200);
});
