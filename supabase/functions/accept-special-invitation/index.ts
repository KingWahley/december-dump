// Edge Function: accept-special-invitation
// Atomically & idempotently records guest acceptance using server-generated timestamps.
// Verifies token, revocation, expiry, and creates acceptance activity in the same transaction.

import { handlePreflight, jsonResponse, errorResponse, parseJsonBody, getClientIp } from "../_shared/cors.ts";
import { createServiceClient, enforceRateLimit } from "../_shared/auth.ts";
import { isValidTokenFormat, sha256Hex } from "../_shared/crypto.ts";

interface TokenPayload {
  token?: string;
}

Deno.serve(async (req: Request) => {
  const preflight = handlePreflight(req);
  if (preflight) return preflight;

  const { data: body, error: bodyError } = await parseJsonBody<TokenPayload>(req);
  if (bodyError) return bodyError;

  const serviceClient = createServiceClient();

  const ip = getClientIp(req);
  const allowed = await enforceRateLimit(serviceClient, `public-accept:${ip}`, 30, 300);
  if (!allowed) {
    return errorResponse(req, "rate_limited", "Too many requests. Please try again shortly.", 429);
  }

  if (!isValidTokenFormat(body?.token)) {
    return jsonResponse(req, { status: "invalid" }, 200);
  }

  const tokenHash = await sha256Hex(body.token.trim());

  const { data, error } = await serviceClient.rpc("accept_special_invitation_atomic", {
    p_token_hash: tokenHash,
  });

  if (error) {
    console.error("accept_special_invitation_atomic failed:", error.message);
    return errorResponse(req, "service_error", "We couldn't confirm your invitation at this time. Please try again.", 500);
  }

  const outcome = data?.outcome || "not_found";
  if (outcome === "not_found") return jsonResponse(req, { status: "invalid" }, 200);
  if (outcome === "revoked") return jsonResponse(req, { status: "revoked" }, 200);
  if (outcome === "expired") return jsonResponse(req, { status: "expired" }, 200);

  return jsonResponse(req, {
    status: "accepted",
    already_accepted: outcome === "already_accepted",
    response_status: "accepted",
    opened_at: data.opened_at || null,
    accepted_at: data.accepted_at || null,
  }, 200);
});
