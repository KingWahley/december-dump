// Shared Supabase service-role client & server-side administrator verification.
import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";

export function createServiceClient(): SupabaseClient {
  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) {
    throw new Error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY environment variable.");
  }
  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export interface AuthenticatedAdmin {
  id: string;
  email: string | null;
}

export async function verifyAdminRequest(
  req: Request,
  serviceClient: SupabaseClient,
): Promise<{ admin?: AuthenticatedAdmin; error?: { status: number; code: string; message: string } }> {
  const authHeader = req.headers.get("authorization") || req.headers.get("Authorization") || "";
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    return {
      error: { status: 401, code: "unauthorized", message: "Authentication is required." },
    };
  }

  const jwt = match[1].trim();
  const { data: userData, error: userError } = await serviceClient.auth.getUser(jwt);
  if (userError || !userData?.user) {
    return {
      error: { status: 401, code: "unauthorized", message: "Invalid or expired session." },
    };
  }

  const user = userData.user;
  const { data: adminRow, error: adminError } = await serviceClient
    .from("ticket_admins")
    .select("user_id")
    .eq("user_id", user.id)
    .maybeSingle();

  if (adminError || !adminRow) {
    return {
      error: { status: 403, code: "forbidden", message: "You are not authorised to manage Special Invites." },
    };
  }

  return {
    admin: {
      id: user.id,
      email: user.email || null,
    },
  };
}

export async function enforceRateLimit(
  serviceClient: SupabaseClient,
  bucket: string,
  limit: number,
  windowSeconds: number,
): Promise<boolean> {
  const { data, error } = await serviceClient.rpc("check_special_invite_rate_limit", {
    p_bucket: bucket,
    p_limit: limit,
    p_window_seconds: windowSeconds,
  });
  if (error) {
    console.error("Rate limit check error:", error.message);
    return true; // Fail open on transient DB rate-limit table error, never block valid flows silently
  }
  return Boolean(data);
}
