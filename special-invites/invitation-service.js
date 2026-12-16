/* Special Invites — Data & Edge Function Service Layer
   Reuses the existing Supabase client from window.MGE_APP_BRIDGE without exposing any secret keys. */
(() => {
  'use strict';

  function getBridge() {
    return window.MGE_APP_BRIDGE || null;
  }

  function getClient() {
    return getBridge()?.getClient?.() || null;
  }

  function getConfig() {
    return window.TICKET_APP_CONFIG || {};
  }

  function formatDateTime(value) {
    if (!value) return '—';
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleString('en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  function formatDateShort(value) {
    if (!value) return '—';
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  }

  function formatEventDate(value) {
    if (!value) return '';
    const d = new Date(`${value}T12:00:00`);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleDateString('en-GB', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });
  }

  function isInvitationExpired(inv) {
    if (!inv) return false;
    if (inv.response_status === 'expired') return true;
    if (inv.response_status === 'accepted' || inv.response_status === 'revoked') return false;
    if (!inv.expires_at) return false;
    const exp = new Date(inv.expires_at).getTime();
    return !Number.isNaN(exp) && exp <= Date.now();
  }

  function computeDisplayStatus(inv) {
    if (!inv) return { key: 'pending', label: 'Pending', badgeClass: 'special-invites-badge-pending' };
    if (inv.response_status === 'accepted') {
      return { key: 'accepted', label: 'Accepted', badgeClass: 'special-invites-badge-accepted' };
    }
    if (inv.response_status === 'revoked') {
      return { key: 'revoked', label: 'Revoked', badgeClass: 'special-invites-badge-revoked' };
    }
    if (isInvitationExpired(inv)) {
      return { key: 'expired', label: 'Expired', badgeClass: 'special-invites-badge-expired' };
    }
    if (inv.response_status === 'opened') {
      return { key: 'opened', label: 'Opened', badgeClass: 'special-invites-badge-opened' };
    }
    if (inv.delivery_status === 'failed' || inv.delivery_status === 'bounced') {
      return { key: 'delivery_failed', label: 'Delivery Failed', badgeClass: 'special-invites-badge-failed' };
    }
    if (inv.delivery_status === 'sent' || inv.delivery_status === 'delivered' || inv.sent_at) {
      return { key: 'sent', label: 'Sent', badgeClass: 'special-invites-badge-sent' };
    }
    return { key: 'pending', label: 'Pending', badgeClass: 'special-invites-badge-pending' };
  }

  function computeStats(invitations) {
    const list = Array.isArray(invitations) ? invitations : [];
    const total = list.length;
    let sent = 0;
    let opened = 0;
    let accepted = 0;
    let awaiting = 0;

    for (const inv of list) {
      const wasSent = Boolean(inv.sent_at) || inv.delivery_status === 'sent' || inv.delivery_status === 'delivered';
      const wasOpened = Boolean(inv.opened_at) || inv.response_status === 'opened' || inv.response_status === 'accepted';
      const isAccepted = inv.response_status === 'accepted';
      const isRevoked = inv.response_status === 'revoked';
      const expired = isInvitationExpired(inv);

      if (wasSent) sent += 1;
      if (wasOpened) opened += 1;
      if (isAccepted) accepted += 1;
      if (wasSent && !isAccepted && !isRevoked && !expired) awaiting += 1;
    }

    return { total, sent, opened, accepted, awaiting };
  }

  async function invokeEdgeFunction(functionName, payload) {
    const client = getClient();
    const cfg = getConfig();
    if (!client || !cfg.supabaseUrl || !cfg.supabaseAnonKey) {
      throw new Error('Supabase is not configured. Connect Supabase to use Special Invites.');
    }

    const { data: sessionData, error: sessionError } = await client.auth.getSession();
    const token = sessionData?.session?.access_token;
    if (sessionError || !token) {
      throw new Error('Your administrator session has expired. Please sign in again.');
    }

    const baseUrl = cfg.supabaseUrl.trim().replace(/\/+$/, '');
    const response = await fetch(`${baseUrl}/functions/v1/${functionName}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: cfg.supabaseAnonKey.trim(),
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload || {}),
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const message = data?.error?.message || data?.message || `Request failed (HTTP ${response.status}).`;
      const err = new Error(message);
      err.code = data?.error?.code || 'request_failed';
      err.status = response.status;
      err.payload = data;
      throw err;
    }
    return data;
  }

  async function fetchEvents() {
    const client = getClient();
    if (!client) return [];
    const { data, error } = await client
      .from('events')
      .select('id, event_name, event_date, venue, is_active, updated_at')
      .order('is_active', { ascending: false })
      .order('updated_at', { ascending: false });
    if (error) throw new Error(error.message);
    return data || [];
  }

  async function fetchInvitations() {
    const client = getClient();
    if (!client) return [];
    const { data, error } = await client
      .from('special_invitations')
      .select(`
        id, event_id, full_name, email, normalised_email, invitation_reference,
        token_version, response_status, delivery_status,
        created_by, created_by_email, created_at, updated_at,
        sent_at, last_sent_at, opened_at, accepted_at, expires_at,
        revoked_at, revoked_by, resend_count
      `)
      .order('created_at', { ascending: false })
      .limit(1000);
    if (error) throw new Error(error.message);
    return data || [];
  }

  async function fetchInvitationActivity(invitationId) {
    const client = getClient();
    if (!client) return [];
    const { data, error } = await client
      .from('special_invitation_activity')
      .select('id, invitation_id, activity_type, actor_id, occurred_at, metadata')
      .eq('invitation_id', invitationId)
      .order('occurred_at', { ascending: true });
    if (error) throw new Error(error.message);
    return data || [];
  }

  async function createInvitation({ fullName, email, eventId, idempotencyKey }) {
    return invokeEdgeFunction('create-special-invitation', {
      full_name: fullName,
      email,
      event_id: eventId,
      idempotency_key: idempotencyKey,
    });
  }

  async function resendInvitation(invitationId) {
    return invokeEdgeFunction('resend-special-invitation', {
      invitation_id: invitationId,
    });
  }

  async function revokeInvitation(invitationId) {
    return invokeEdgeFunction('revoke-special-invitation', {
      invitation_id: invitationId,
    });
  }

  function subscribeToInvitations(onChange, onStatus) {
    const client = getClient();
    if (!client || typeof client.channel !== 'function') return null;

    const channel = client
      .channel('special-invites-live-updates')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'special_invitations' },
        (payload) => {
          if (typeof onChange === 'function') onChange(payload);
        }
      )
      .subscribe((status) => {
        if (typeof onStatus === 'function') onStatus(status);
      });

    return () => {
      try {
        client.removeChannel(channel);
      } catch {
        // Ignore cleanup errors
      }
    };
  }

  window.SpecialInvitesService = {
    formatDateTime,
    formatDateShort,
    formatEventDate,
    isInvitationExpired,
    computeDisplayStatus,
    computeStats,
    fetchEvents,
    fetchInvitations,
    fetchInvitationActivity,
    createInvitation,
    resendInvitation,
    revokeInvitation,
    subscribeToInvitations,
  };
})();
