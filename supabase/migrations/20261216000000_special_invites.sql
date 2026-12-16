-- ============================================================================
-- Special Invites Module — Additive Supabase Migration
-- Preserves all existing tables (ticket_admins, tickets, events) untouched.
-- Safe to run once via Supabase CLI migrations or SQL Editor.
-- ============================================================================

-- 1. Core invitations table
create table if not exists public.special_invitations (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete restrict,
  full_name text not null check (char_length(trim(full_name)) between 1 and 160),
  email text not null check (char_length(trim(email)) between 3 and 255),
  normalised_email text not null check (char_length(trim(normalised_email)) between 3 and 255),
  invitation_reference text not null unique check (char_length(invitation_reference) between 8 and 40),

  -- Only SHA-256 hex hashes of high-entropy tokens are stored; raw tokens are never persisted.
  token_hash text not null unique check (char_length(token_hash) = 64),
  token_version integer not null default 1 check (token_version >= 1),

  -- Staged token rotation fields so a failed resend email never invalidates a working link.
  pending_token_hash text unique check (pending_token_hash is null or char_length(pending_token_hash) = 64),
  pending_token_version integer check (pending_token_version is null or pending_token_version > token_version),

  -- Separate response and email delivery lifecycles
  response_status text not null default 'pending'
    check (response_status in ('pending', 'opened', 'accepted', 'expired', 'revoked')),
  delivery_status text not null default 'pending'
    check (delivery_status in ('pending', 'sent', 'delivered', 'failed', 'bounced')),

  created_by uuid references auth.users(id) on delete set null,
  created_by_email text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  sent_at timestamptz,
  last_sent_at timestamptz,
  opened_at timestamptz,
  accepted_at timestamptz,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  revoked_by uuid references auth.users(id) on delete set null,
  resend_count integer not null default 0 check (resend_count >= 0),

  -- Timestamp & status consistency constraints
  constraint si_accepted_consistency check (
    (response_status = 'accepted' and accepted_at is not null)
    or (response_status <> 'accepted' and accepted_at is null)
  ),
  constraint si_revoked_consistency check (
    (response_status = 'revoked' and revoked_at is not null)
    or (response_status <> 'revoked' and revoked_at is null)
  ),
  constraint si_sent_timestamps check (
    last_sent_at is null or sent_at is null or last_sent_at >= sent_at
  ),
  constraint si_normalised_lowercase check (
    normalised_email = lower(trim(normalised_email))
  )
);

-- Enforce duplicate prevention for active invitations (same event + normalised email).
-- Revoked or expired invitations remain in history while allowing a fresh reissue.
create unique index if not exists special_invitations_active_unique_idx
  on public.special_invitations (event_id, normalised_email)
  where response_status in ('pending', 'opened', 'accepted');

create index if not exists special_invitations_event_id_idx
  on public.special_invitations (event_id);

create index if not exists special_invitations_response_status_idx
  on public.special_invitations (response_status);

create index if not exists special_invitations_delivery_status_idx
  on public.special_invitations (delivery_status);

create index if not exists special_invitations_normalised_email_idx
  on public.special_invitations (normalised_email);

create index if not exists special_invitations_created_at_idx
  on public.special_invitations (created_at desc);

create index if not exists special_invitations_sent_at_idx
  on public.special_invitations (sent_at desc);

create index if not exists special_invitations_accepted_at_idx
  on public.special_invitations (accepted_at desc);

-- 2. Invitation audit activity table
create table if not exists public.special_invitation_activity (
  id uuid primary key default gen_random_uuid(),
  invitation_id uuid not null references public.special_invitations(id) on delete cascade,
  activity_type text not null check (activity_type in (
    'invitation_created',
    'email_submitted',
    'email_delivered',
    'email_failed',
    'email_bounced',
    'invitation_resent',
    'envelope_opened',
    'invitation_accepted',
    'invitation_expired',
    'invitation_revoked'
  )),
  actor_id uuid references auth.users(id) on delete set null,
  occurred_at timestamptz not null default now(),
  metadata jsonb not null default '{}'::jsonb
);

create index if not exists special_invitation_activity_inv_idx
  on public.special_invitation_activity (invitation_id, occurred_at asc);

-- 3. Email delivery attempts table
create table if not exists public.special_invitation_delivery_attempts (
  id uuid primary key default gen_random_uuid(),
  invitation_id uuid not null references public.special_invitations(id) on delete cascade,
  provider text not null default 'resend',
  provider_message_id text,
  attempt_status text not null check (attempt_status in ('pending', 'sent', 'delivered', 'failed', 'bounced')),
  attempted_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  sanitised_error text,
  idempotency_key text not null unique,
  token_version integer not null default 1
);

create index if not exists special_invitation_delivery_inv_idx
  on public.special_invitation_delivery_attempts (invitation_id, attempted_at desc);

create index if not exists special_invitation_delivery_provider_msg_idx
  on public.special_invitation_delivery_attempts (provider_message_id)
  where provider_message_id is not null;

-- 4. Webhook deduplication table
create table if not exists public.special_invitation_webhook_events (
  event_id text primary key,
  provider text not null default 'resend',
  event_type text not null,
  provider_message_id text,
  received_at timestamptz not null default now()
);

-- 5. Server-side rate limiting table (used exclusively by Edge Functions via service_role)
create table if not exists public.special_invitation_rate_limits (
  bucket_key text not null,
  window_start timestamptz not null,
  request_count integer not null default 1,
  primary key (bucket_key, window_start)
);

-- Updated_at trigger helper
create or replace function public.special_invites_set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_special_invitations_updated_at on public.special_invitations;
create trigger trg_special_invitations_updated_at
before update on public.special_invitations
for each row execute function public.special_invites_set_updated_at();

-- ============================================================================
-- Atomic Server-Side RPC Functions (service_role only)
-- ============================================================================

-- Rate limit check & increment
create or replace function public.check_special_invite_rate_limit(
  p_bucket text,
  p_limit integer,
  p_window_seconds integer
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_window_start timestamptz;
  v_count integer;
begin
  v_window_start := to_timestamp(
    floor(extract(epoch from now()) / greatest(p_window_seconds, 1)) * greatest(p_window_seconds, 1)
  );

  -- Opportunistic cleanup of old buckets (> 24h)
  delete from public.special_invitation_rate_limits
  where window_start < now() - interval '24 hours';

  insert into public.special_invitation_rate_limits (bucket_key, window_start, request_count)
  values (p_bucket, v_window_start, 1)
  on conflict (bucket_key, window_start)
  do update set request_count = public.special_invitation_rate_limits.request_count + 1
  returning request_count into v_count;

  return v_count <= p_limit;
end;
$$;

-- Atomically record first deliberate envelope opening
create or replace function public.open_special_invitation_atomic(p_token_hash text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_inv public.special_invitations%rowtype;
  v_now timestamptz := now();
  v_changed boolean := false;
begin
  select * into v_inv
  from public.special_invitations
  where token_hash = p_token_hash
  for update;

  if not found then
    return jsonb_build_object('outcome', 'not_found');
  end if;

  if v_inv.response_status = 'revoked' then
    return jsonb_build_object('outcome', 'revoked');
  end if;

  if v_inv.response_status = 'accepted' then
    return jsonb_build_object(
      'outcome', 'already_accepted',
      'response_status', 'accepted',
      'opened_at', v_inv.opened_at,
      'accepted_at', v_inv.accepted_at
    );
  end if;

  if v_inv.response_status = 'expired' or v_inv.expires_at <= v_now then
    if v_inv.response_status <> 'expired' then
      update public.special_invitations
      set response_status = 'expired'
      where id = v_inv.id;

      insert into public.special_invitation_activity (invitation_id, activity_type, occurred_at)
      values (v_inv.id, 'invitation_expired', v_now);
    end if;
    return jsonb_build_object('outcome', 'expired');
  end if;

  if v_inv.opened_at is null then
    update public.special_invitations
    set response_status = 'opened',
        opened_at = v_now
    where id = v_inv.id
    returning * into v_inv;

    insert into public.special_invitation_activity (invitation_id, activity_type, occurred_at)
    values (v_inv.id, 'envelope_opened', v_now);

    v_changed := true;
  end if;

  return jsonb_build_object(
    'outcome', 'opened',
    'changed', v_changed,
    'response_status', v_inv.response_status,
    'opened_at', v_inv.opened_at
  );
end;
$$;

-- Atomically and idempotently accept a valid invitation
create or replace function public.accept_special_invitation_atomic(p_token_hash text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_inv public.special_invitations%rowtype;
  v_now timestamptz := now();
begin
  select * into v_inv
  from public.special_invitations
  where token_hash = p_token_hash
  for update;

  if not found then
    return jsonb_build_object('outcome', 'not_found');
  end if;

  if v_inv.response_status = 'revoked' then
    return jsonb_build_object('outcome', 'revoked');
  end if;

  -- Idempotent: if already accepted, return existing acceptance without creating duplicates
  if v_inv.response_status = 'accepted' then
    return jsonb_build_object(
      'outcome', 'already_accepted',
      'response_status', 'accepted',
      'opened_at', v_inv.opened_at,
      'accepted_at', v_inv.accepted_at
    );
  end if;

  if v_inv.response_status = 'expired' or v_inv.expires_at <= v_now then
    if v_inv.response_status <> 'expired' then
      update public.special_invitations
      set response_status = 'expired'
      where id = v_inv.id;

      insert into public.special_invitation_activity (invitation_id, activity_type, occurred_at)
      values (v_inv.id, 'invitation_expired', v_now);
    end if;
    return jsonb_build_object('outcome', 'expired');
  end if;

  -- Record opening timestamp if not previously recorded
  if v_inv.opened_at is null then
    insert into public.special_invitation_activity (invitation_id, activity_type, occurred_at, metadata)
    values (v_inv.id, 'envelope_opened', v_now, jsonb_build_object('source', 'acceptance'));
  end if;

  update public.special_invitations
  set response_status = 'accepted',
      opened_at = coalesce(opened_at, v_now),
      accepted_at = v_now
  where id = v_inv.id
  returning * into v_inv;

  insert into public.special_invitation_activity (invitation_id, activity_type, occurred_at)
  values (v_inv.id, 'invitation_accepted', v_now);

  return jsonb_build_object(
    'outcome', 'accepted',
    'response_status', 'accepted',
    'opened_at', v_inv.opened_at,
    'accepted_at', v_inv.accepted_at
  );
end;
$$;

-- Atomically revoke an unaccepted invitation
create or replace function public.revoke_special_invitation_atomic(
  p_invitation_id uuid,
  p_actor_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_inv public.special_invitations%rowtype;
  v_now timestamptz := now();
begin
  select * into v_inv
  from public.special_invitations
  where id = p_invitation_id
  for update;

  if not found then
    return jsonb_build_object('outcome', 'not_found');
  end if;

  if v_inv.response_status = 'accepted' then
    return jsonb_build_object('outcome', 'already_accepted');
  end if;

  if v_inv.response_status = 'revoked' then
    return jsonb_build_object('outcome', 'already_revoked', 'revoked_at', v_inv.revoked_at);
  end if;

  update public.special_invitations
  set response_status = 'revoked',
      revoked_at = v_now,
      revoked_by = p_actor_id,
      pending_token_hash = null,
      pending_token_version = null
  where id = v_inv.id
  returning * into v_inv;

  insert into public.special_invitation_activity (invitation_id, activity_type, actor_id, occurred_at)
  values (v_inv.id, 'invitation_revoked', p_actor_id, v_now);

  return jsonb_build_object(
    'outcome', 'revoked',
    'revoked_at', v_inv.revoked_at
  );
end;
$$;

-- Restrict RPC execution strictly to service_role
revoke all on function public.check_special_invite_rate_limit(text, integer, integer) from public, anon, authenticated;
grant execute on function public.check_special_invite_rate_limit(text, integer, integer) to service_role;

revoke all on function public.open_special_invitation_atomic(text) from public, anon, authenticated;
grant execute on function public.open_special_invitation_atomic(text) to service_role;

revoke all on function public.accept_special_invitation_atomic(text) from public, anon, authenticated;
grant execute on function public.accept_special_invitation_atomic(text) to service_role;

revoke all on function public.revoke_special_invitation_atomic(uuid, uuid) from public, anon, authenticated;
grant execute on function public.revoke_special_invitation_atomic(uuid, uuid) to service_role;

-- ============================================================================
-- Row Level Security (RLS) & Column-Level Privileges
-- ============================================================================

alter table public.special_invitations enable row level security;
alter table public.special_invitation_activity enable row level security;
alter table public.special_invitation_delivery_attempts enable row level security;
alter table public.special_invitation_webhook_events enable row level security;
alter table public.special_invitation_rate_limits enable row level security;

-- Completely revoke all access from anonymous users
revoke all on public.special_invitations from anon;
revoke all on public.special_invitation_activity from anon;
revoke all on public.special_invitation_delivery_attempts from anon;
revoke all on public.special_invitation_webhook_events from anon;
revoke all on public.special_invitation_rate_limits from anon;

-- Revoke all direct writes from authenticated users (all mutations go through Edge Functions)
revoke all on public.special_invitations from authenticated;
revoke all on public.special_invitation_activity from authenticated;
revoke all on public.special_invitation_delivery_attempts from authenticated;
revoke all on public.special_invitation_webhook_events from authenticated;
revoke all on public.special_invitation_rate_limits from authenticated;

-- Grant read-only SELECT on safe non-secret columns to authenticated admins
grant select (
  id, event_id, full_name, email, normalised_email, invitation_reference,
  token_version, response_status, delivery_status,
  created_by, created_by_email, created_at, updated_at,
  sent_at, last_sent_at, opened_at, accepted_at, expires_at,
  revoked_at, revoked_by, resend_count
) on public.special_invitations to authenticated;

grant select (
  id, invitation_id, activity_type, actor_id, occurred_at, metadata
) on public.special_invitation_activity to authenticated;

grant select (
  id, invitation_id, provider, attempt_status, attempted_at, updated_at, sanitised_error, token_version
) on public.special_invitation_delivery_attempts to authenticated;

-- Helper RLS policies verifying ticket_admins membership
drop policy if exists "Admins view special invitations" on public.special_invitations;
create policy "Admins view special invitations"
  on public.special_invitations for select to authenticated
  using (exists (select 1 from public.ticket_admins ta where ta.user_id = auth.uid()));

drop policy if exists "Admins view special invitation activity" on public.special_invitation_activity;
create policy "Admins view special invitation activity"
  on public.special_invitation_activity for select to authenticated
  using (exists (select 1 from public.ticket_admins ta where ta.user_id = auth.uid()));

drop policy if exists "Admins view special invitation delivery attempts" on public.special_invitation_delivery_attempts;
create policy "Admins view special invitation delivery attempts"
  on public.special_invitation_delivery_attempts for select to authenticated
  using (exists (select 1 from public.ticket_admins ta where ta.user_id = auth.uid()));

-- Enable Supabase Realtime for special_invitations (safe if already added)
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'special_invitations'
    ) then
      alter publication supabase_realtime add table public.special_invitations;
    end if;
  end if;
end;
$$;

notify pgrst, 'reload schema';
