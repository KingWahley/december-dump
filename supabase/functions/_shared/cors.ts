// Shared CORS, security headers, and JSON response helpers for Special Invites Edge Functions.

export function getCorsHeaders(req: Request): Record<string, string> {
  const allowedOrigin = Deno.env.get("SPECIAL_INVITES_ALLOWED_ORIGIN")?.trim() || "*";
  const requestOrigin = req.headers.get("origin");
  let origin = allowedOrigin;

  if (allowedOrigin !== "*" && requestOrigin) {
    const allowedList = allowedOrigin.split(",").map((s) => s.trim()).filter(Boolean);
    origin = allowedList.includes(requestOrigin) ? requestOrigin : allowedList[0] || "";
  }

  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
    "Cache-Control": "no-store, no-cache, must-revalidate",
    "Pragma": "no-cache",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
  };
}

export function handlePreflight(req: Request): Response | null {
  if (req.method === "OPTIONS") {
    return new Response("ok", { status: 204, headers: getCorsHeaders(req) });
  }
  return null;
}

export function jsonResponse(
  req: Request,
  body: Record<string, unknown>,
  status = 200,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...getCorsHeaders(req),
      "Content-Type": "application/json; charset=utf-8",
    },
  });
}

export function errorResponse(
  req: Request,
  code: string,
  message: string,
  status = 400,
): Response {
  return jsonResponse(req, { error: { code, message } }, status);
}

const MAX_BODY_BYTES = 16 * 1024; // 16 KB

export async function parseJsonBody<T = Record<string, unknown>>(
  req: Request,
): Promise<{ data?: T; error?: Response }> {
  if (req.method !== "POST") {
    return { error: errorResponse(req, "method_not_allowed", "Method not allowed.", 405) };
  }

  const contentLength = Number(req.headers.get("content-length") || "0");
  if (contentLength > MAX_BODY_BYTES) {
    return { error: errorResponse(req, "payload_too_large", "Request body is too large.", 413) };
  }

  try {
    const text = await req.text();
    if (text.length > MAX_BODY_BYTES) {
      return { error: errorResponse(req, "payload_too_large", "Request body is too large.", 413) };
    }
    const parsed = text ? JSON.parse(text) : {};
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { error: errorResponse(req, "invalid_json", "Invalid request payload.", 400) };
    }
    return { data: parsed as T };
  } catch {
    return { error: errorResponse(req, "invalid_json", "Malformed JSON request body.", 400) };
  }
}

export function getClientIp(req: Request): string {
  const xff = req.headers.get("x-forwarded-for");
  if (xff) return xff.split(",")[0].trim().slice(0, 64);
  return (req.headers.get("cf-connecting-ip") || req.headers.get("x-real-ip") || "unknown").slice(0, 64);
}
