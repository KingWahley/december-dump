// Edge Function: open-special-invitation
// Called ONLY when the guest deliberately activates the envelope seal.
// Atomically records first envelope opening and creates an activity record once.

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
  const allowed = await enforceRateLimit(serviceClient, `public-open:${ip}`, 40, 300);
  if (!allowed) {
    return errorResponse(req, "rate_limited", "Too many requests. Please try again shortly.", 429);
  }

  if (!isValidTokenFormat(body?.token)) {
    return jsonResponse(req, { status: "invalid" }, 200);
  }

  const tokenHash = await sha256Hex(body.token.trim());

  const { data, error } = await serviceClient.rpc("open_special_invitation_atomic", {
    p_token_hash: tokenHash,
  });

  if (error) {
    console.error("open_special_invitation_atomic failed:", error.message);
    return errorResponse(req, "service_error", "Could not record invitation opening.", 500);
  }

  const outcome = data?.outcome || "not_found";
  if (outcome === "not_found") return jsonResponse(req, { status: "invalid" }, 200);
  if (outcome === "revoked") return jsonResponse(req, { status: "revoked" }, 200);
  if (outcome === "expired") return jsonResponse(req, { status: "expired" }, 200);

  return jsonResponse(req, {
    status: outcome === "already_accepted" ? "accepted" : "opened",
    response_status: data.response_status,
    opened_at: data.opened_at || null,
    accepted_at: data.accepted_at || null,
  }, 200);
});
