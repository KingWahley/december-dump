# Special Invites Module — Deployment, Security & Rollback Guide

## 1. Architecture Overview

The **Special Invites** module is implemented as an additive, self-contained extension to the MGE ticketing platform:

- **Admin UI:** `special-invites/special-invites.js`, `special-invites/special-invites.css`, `special-invites/invitation-service.js`, `special-invites/invitation-preview.js`
- **Public Guest Experience:** `invite/index.html`, `invite/invite.css`, `invite/invite.js`, `invite/assets/wax-seal.svg`, `invite/assets/envelope.svg`
- **Database Migration:** `supabase/migrations/20261216000000_special_invites.sql`
- **Supabase Edge Functions:** `supabase/functions/{create,get,open,accept,resend,revoke}-special-invitation/` and `supabase/functions/special-invitation-webhook/`

Accepting a Special Invite records an RSVP in `public.special_invitations` and `public.special_invitation_activity`. It does **not** create a ticket, reduce capacity, generate a QR code, or alter ticket revenue/reports.

---

## 2. Environment Variables (Supabase Edge Function Secrets)

Configure the following secrets on your Supabase project before deploying the Edge Functions:

```bash
supabase secrets set \
  RESEND_API_KEY="re_xxxxxxxxx" \
  SPECIAL_INVITES_FROM_EMAIL="invitations@yourdomain.com" \
  SPECIAL_INVITES_FROM_NAME="MGE Events" \
  PUBLIC_INVITATION_BASE_URL="https://yourdomain.com/invite" \
  SPECIAL_INVITES_ALLOWED_ORIGIN="https://yourdomain.com" \
  RESEND_WEBHOOK_SECRET="whsec_xxxxxxxxx"
```

Optional:
- `SPECIAL_INVITES_REPLY_TO="rsvp@yourdomain.com"`

> **Security:** Never place `RESEND_API_KEY`, `RESEND_WEBHOOK_SECRET`, or `SUPABASE_SERVICE_ROLE_KEY` in `config.js` or any frontend file.

---

## 3. Resend Email Provider Setup

1. Create an account at [resend.com](https://resend.com) and add your sending domain.
2. Configure the DNS records provided by Resend: **SPF**, **DKIM**, and **DMARC** (`v=DMARC1; p=quarantine;` or `p=reject;`).
3. Verify the domain in Resend, then set `SPECIAL_INVITES_FROM_EMAIL` to an address on that domain.
4. Disable click tracking on the Resend domain/sending settings so sensitive `#token=...` invitation URLs are not rewritten through third-party tracking redirects.
5. *(Optional, for `Delivered` and `Bounced` status updates)*: In Resend **Webhooks**, add endpoint:
   `https://<your-project-ref>.supabase.co/functions/v1/special-invitation-webhook`
   Subscribe to `email.delivered` and `email.bounced`, and store the signing secret as `RESEND_WEBHOOK_SECRET`.

---

## 4. Deployment Instructions

1. **Apply the database migration** (staging first, then production):
   ```bash
   supabase db push
   ```
   *(Or execute `supabase/migrations/20261216000000_special_invites.sql` in the Supabase SQL Editor.)*

2. **Deploy all Edge Functions**:
   ```bash
   supabase functions deploy create-special-invitation
   supabase functions deploy resend-special-invitation
   supabase functions deploy revoke-special-invitation
   supabase functions deploy get-special-invitation --no-verify-jwt
   supabase functions deploy open-special-invitation --no-verify-jwt
   supabase functions deploy accept-special-invitation --no-verify-jwt
   supabase functions deploy special-invitation-webhook --no-verify-jwt
   ```

3. **Deploy static frontend files** (`index.html`, `config.js`, `app.js`, `special-invites/`, `invite/`) over HTTPS to your static host (Netlify, Vercel, Cloudflare Pages, etc.).

---

## 5. Invitation Lifecycle & Validity Rules

- **Response states:** `pending` → `opened` (only on deliberate seal activation) → `accepted` (atomic, idempotent) | `expired` | `revoked`.
- **Delivery states:** `pending` → `sent` → `delivered` (webhook only) | `failed` | `bounced`. Delivery webhooks never overwrite `response_status = 'accepted'`.
- **Validity deadline:** Automatically set to `23:59:59Z` on the associated event's `event_date` (or 30 days from creation if the event has no date set).
- **Staged token rotation on resend:** Generating a replacement link stages `pending_token_hash` and only activates it after Resend confirms submission, ensuring a failed resend email never breaks an already-delivered link.

---

## 6. Security Summary

- **Token security:** 32-byte CSPRNG tokens (`crypto.getRandomValues`), stored only as SHA-256 hashes (`token_hash`). Column-level Postgres privileges revoke `SELECT` on `token_hash` and `pending_token_hash` even from authenticated admins.
- **RLS:** Enabled on all 5 new tables. `anon` has zero privileges. `authenticated` has read-only `SELECT` on safe columns only if listed in `public.ticket_admins`. All writes go through Edge Functions.
- **Rate limiting:** DB-backed rate limits enforced on all public token endpoints and admin send/resend/revoke endpoints.
- **Privacy:** Public invitation page uses `noindex, nofollow, noarchive`, `Referrer-Policy: no-referrer`, keeps token in `#token=...` fragment, and immediately strips it from browser history via `history.replaceState`.

---

## 7. Rollback Plan (Non-Destructive)

To disable Special Invites without affecting existing ticketing or deleting historical invitation records:

1. **Instant UI disable (Feature Flag):** Set `enableSpecialInvites: false` in `config.js`. This immediately hides the Special Invites navigation entry and disables the admin module.
2. **Disable new creation / resend:** Remove or disable `create-special-invitation` and `resend-special-invitation` Edge Functions (`supabase functions delete create-special-invitation resend-special-invitation`).
3. **Protect issued links:** Keep `get-special-invitation`, `open-special-invitation`, and `accept-special-invitation` deployed if you want previously sent links to remain functional, OR delete them so guests see the clean "Unable to Load Your Invitation" screen.
4. **Revert minimal host edits (if desired):** Revert the additive lines in `config.js`, `index.html`, and `app.js`.
5. **Preserve data:** Do **not** drop `special_invitations`, `special_invitation_activity`, or `special_invitation_delivery_attempts` so audit history remains intact.
