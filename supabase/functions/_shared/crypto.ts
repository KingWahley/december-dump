// Cryptographic token generation, SHA-256 hashing, validation, and sanitisation utilities.

const TOKEN_BYTES = 32; // 256 bits of cryptographic entropy
const REF_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function generateSecureToken(): string {
  const bytes = new Uint8Array(TOKEN_BYTES);
  crypto.getRandomValues(bytes);
  return bytesToBase64Url(bytes);
}

export function isValidTokenFormat(token: unknown): token is string {
  if (typeof token !== "string") return false;
  const trimmed = token.trim();
  // 32 bytes base64url = 43 chars; allow 32..128 URL-safe chars
  return /^[A-Za-z0-9_-]{32,128}$/.test(trimmed);
}

export async function sha256Hex(value: string): Promise<string> {
  const data = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return bytesToHex(new Uint8Array(digest));
}

export function generateInvitationReference(): string {
  const now = new Date();
  const yy = String(now.getUTCFullYear()).slice(-2);
  const mm = String(now.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(now.getUTCDate()).padStart(2, "0");
  const rand = new Uint32Array(8);
  crypto.getRandomValues(rand);
  const suffix = Array.from(rand, (n) => REF_ALPHABET[n % REF_ALPHABET.length]).join("");
  return `INV-${yy}${mm}${dd}-${suffix}`;
}

export function sanitiseFullName(raw: unknown): string {
  if (typeof raw !== "string") return "";
  // Strip control characters (prevents header injection), collapse internal whitespace, preserve international Unicode letters
  return raw
    .replace(/[\r\n\t\x00-\x1F\x7F]/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

export function normaliseEmail(raw: unknown): { email: string; normalised: string } {
  if (typeof raw !== "string") return { email: "", normalised: "" };
  const cleaned = raw.replace(/[\r\n\t\x00-\x1F\x7F]/g, "").trim();
  return { email: cleaned, normalised: cleaned.toLowerCase() };
}

export function isValidEmail(email: string): boolean {
  if (!email || email.length > 254) return false;
  if (/[\r\n]/.test(email)) return false;
  // Practical RFC-aligned email format check
  return /^[^\s@<>",;:()[\]\\]+@[^\s@<>",;:()[\]\\]+\.[^\s@<>",;:()[\]\\]{2,}$/.test(email);
}

export function escapeHtml(value: string): string {
  return String(value ?? "").replace(/[&<>"']/g, (ch) =>
    ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    }[ch] || ch)
  );
}

export function extractFirstName(fullName: string): string {
  const parts = fullName.trim().split(/\s+/);
  return parts[0] || fullName;
}

export function computeInvitationExpiry(eventDate: string | null | undefined): string {
  const now = new Date();
  if (eventDate && /^\d{4}-\d{2}-\d{2}$/.test(eventDate)) {
    // End of event date UTC (23:59:59Z)
    const endOfEventDay = new Date(`${eventDate}T23:59:59.000Z`);
    if (!Number.isNaN(endOfEventDay.getTime())) {
      return endOfEventDay.toISOString();
    }
  }
  // Default documented validity rule when event has no date set: 30 days from creation
  const thirtyDays = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
  return thirtyDays.toISOString();
}

export function formatEventDateReadable(eventDate: string | null | undefined): string | null {
  if (!eventDate) return null;
  const date = new Date(`${eventDate}T12:00:00Z`);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

// Constant-time string comparison for webhook signature verification
function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

// Verify Resend (Svix) webhook HMAC-SHA256 signature
export async function verifySvixSignature(
  payload: string,
  headers: Headers,
  secret: string,
): Promise<boolean> {
  const svixId = headers.get("svix-id");
  const svixTimestamp = headers.get("svix-timestamp");
  const svixSignature = headers.get("svix-signature");

  if (!svixId || !svixTimestamp || !svixSignature || !secret) return false;

  // Replay protection: reject timestamps older/newer than 5 minutes
  const ts = Number(svixTimestamp);
  const nowSec = Math.floor(Date.now() / 1000);
  if (!Number.isFinite(ts) || Math.abs(nowSec - ts) > 300) return false;

  const rawSecret = secret.startsWith("whsec_") ? secret.slice(6) : secret;
  let keyBytes: Uint8Array;
  try {
    const bin = atob(rawSecret);
    keyBytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) keyBytes[i] = bin.charCodeAt(i);
  } catch {
    return false;
  }

  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );

  const signedContent = `${svixId}.${svixTimestamp}.${payload}`;
  const sigBuf = await crypto.subtle.sign(
    "HMAC",
    cryptoKey,
    new TextEncoder().encode(signedContent),
  );

  let binary = "";
  const sigBytes = new Uint8Array(sigBuf);
  for (let i = 0; i < sigBytes.length; i++) binary += String.fromCharCode(sigBytes[i]);
  const expected = btoa(binary);

  const candidates = svixSignature.split(" ").map((part) => {
    const [, sig] = part.split(",");
    return sig || "";
  });

  return candidates.some((candidate) => candidate && timingSafeEqual(candidate, expected));
}
