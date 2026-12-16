/* Special Invites — Standalone Public Invitation Experience
   Reads high-entropy token from URL fragment (#token=...), strips it from history,
   keeps it in memory only, and communicates exclusively with dedicated Edge Functions. */
(() => {
  'use strict';

  const cfg = window.TICKET_APP_CONFIG || {};
  const supabaseUrl = (cfg.supabaseUrl || '').trim().replace(/\/+$/, '');
  const supabaseAnonKey = (cfg.supabaseAnonKey || '').trim();

  let activeToken = '';
  let invitationData = null;
  let isOpening = false;
  let isAccepting = false;

  const $ = (id) => document.getElementById(id);

  function prefersReducedMotion() {
    return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  function extractTokenFromUrl() {
    let token = '';
    const hash = window.location.hash || '';
    if (hash) {
      const hashParams = new URLSearchParams(hash.replace(/^#/, ''));
      token = (hashParams.get('token') || '').trim();
    }
    if (!token && window.location.search) {
      const searchParams = new URLSearchParams(window.location.search);
      token = (searchParams.get('token') || '').trim();
    }

    // Remove token from address bar to reduce shoulder-surfing / history exposure
    if (token && window.history?.replaceState) {
      try {
        window.history.replaceState(null, document.title, window.location.pathname);
      } catch {
        // Ignore if history API is restricted
      }
    }
    return token;
  }

  async function callPublicEndpoint(functionName, token) {
    if (!supabaseUrl || !supabaseAnonKey) {
      throw new Error('service_unconfigured');
    }

    const response = await fetch(`${supabaseUrl}/functions/v1/${functionName}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: supabaseAnonKey,
      },
      body: JSON.stringify({ token }),
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const err = new Error(data?.error?.message || 'Unable to reach invitation service.');
      err.status = response.status;
      err.code = data?.error?.code || 'service_error';
      throw err;
    }
    return data;
  }

  function formatEventDate(value) {
    if (!value) return '';
    const date = new Date(`${value}T12:00:00`);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleDateString('en-GB', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });
  }

  function formatConfirmedTimestamp(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleString('en-GB', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  function hideAllSections() {
    $('stateLoading')?.classList.add('hidden');
    $('stageEnvelope')?.classList.add('hidden');
    $('stageCard')?.classList.add('hidden');
    $('stageStatus')?.classList.add('hidden');
  }

  function showStatusScreen(kind) {
    hideAllSections();
    const titleEl = $('statusTitle');
    const msgEl = $('statusMessage');
    const retryBtn = $('statusRetryBtn');

    retryBtn?.classList.add('hidden');

    if (kind === 'expired') {
      document.title = 'Invitation Expired';
      titleEl.textContent = 'This Invitation Has Expired';
      msgEl.textContent = 'The response period for this invitation has ended. Please contact the event organiser for assistance.';
    } else if (kind === 'revoked') {
      document.title = 'Invitation No Longer Available';
      titleEl.textContent = 'Invitation No Longer Available';
      msgEl.textContent = 'This invitation is no longer active. Please contact the event organiser for further information.';
    } else if (kind === 'error') {
      document.title = 'Unable to Load Invitation';
      titleEl.textContent = 'Unable to Load Your Invitation';
      msgEl.textContent = 'Something went wrong while loading your invitation. Please try again.';
      retryBtn?.classList.remove('hidden');
    } else {
      document.title = 'Invitation Unavailable';
      titleEl.textContent = 'Invitation Unavailable';
      msgEl.textContent = "We couldn't locate this invitation. Please check your invitation link or contact the event organiser.";
    }

    $('stageStatus')?.classList.remove('hidden');
  }

  function populateCardContent(inv) {
    const guestName = inv.guest_full_name || '';
    const eventName = inv.event?.name || '';
    const eventDate = formatEventDate(inv.event?.date);
    const eventVenue = (inv.event?.venue || '').trim();
    const hostName = (inv.event?.organiser_name || '').trim();

    document.title = eventName ? `Invitation — ${eventName}` : 'A Special Invitation';

    $('cardGuestName').textContent = guestName;
    $('cardEventName').textContent = eventName;

    let hasAnyDetail = false;
    if (eventDate) {
      $('cardEventDate').textContent = eventDate;
      $('cardDateRow').classList.remove('hidden');
      hasAnyDetail = true;
    } else {
      $('cardDateRow').classList.add('hidden');
    }

    if (eventVenue) {
      $('cardEventVenue').textContent = eventVenue;
      $('cardVenueRow').classList.remove('hidden');
      hasAnyDetail = true;
    } else {
      $('cardVenueRow').classList.add('hidden');
    }

    if (hostName) {
      $('cardEventHost').textContent = hostName;
      $('cardHostRow').classList.remove('hidden');
      hasAnyDetail = true;
    } else {
      $('cardHostRow').classList.add('hidden');
    }

    $('cardDetailsList').classList.toggle('hidden', !hasAnyDetail);
    renderInvitationQrCode(inv.invitation_reference);
  }

  function renderInvitationQrCode(reference) {
    const box = $('cardQrBox');
    const canvasWrap = $('cardQrCanvas');
    const refEl = $('cardQrRef');
    if (!box || !canvasWrap || !refEl) return;

    const cleanRef = String(reference || '').trim().toUpperCase();
    if (!cleanRef) {
      box.classList.add('hidden');
      return;
    }

    refEl.textContent = cleanRef;
    canvasWrap.innerHTML = '';
    box.classList.remove('hidden');

    if (typeof window.QRCode === 'function') {
      try {
        new window.QRCode(canvasWrap, {
          text: cleanRef,
          width: 176,
          height: 176,
          colorDark: '#111111',
          colorLight: '#ffffff',
          correctLevel: window.QRCode.CorrectLevel.M,
        });
      } catch {
        // Fallback: reference text remains visible below
      }
    }
  }

  function showAcceptedState(inv, acceptedAtIso) {
    const firstName = inv.guest_first_name || inv.guest_full_name || 'Guest';
    const eventName = inv.event?.name || 'the event';

    $('cardActionArea').classList.add('hidden');
    $('confirmedThanks').textContent = `Thank you, ${firstName}.`;
    $('confirmedBody').textContent = `Your attendance at ${eventName} has been confirmed.`;

    const formattedTs = formatConfirmedTimestamp(acceptedAtIso || inv.accepted_at);
    const tsEl = $('confirmedTimestamp');
    if (formattedTs) {
      tsEl.textContent = `Confirmed on ${formattedTs}`;
      tsEl.classList.remove('hidden');
    } else {
      tsEl.classList.add('hidden');
    }

    $('cardConfirmedArea').classList.remove('hidden');
  }

  function showEnvelopeStage(inv) {
    hideAllSections();
    isOpening = false;
    const stage = $('stageEnvelope');
    stage.classList.remove('is-opening', 'is-flap-open', 'is-card-rising', 'is-receding');

    const sealBtn = $('waxSealBtn');
    if (sealBtn) sealBtn.disabled = false;

    $('envGuestName').textContent = inv.guest_full_name || '';
    $('envInnerEvent').textContent = inv.event?.name || '';
    populateCardContent(inv);

    const instructionEl = $('envelopeInstruction');
    if (instructionEl) {
      instructionEl.textContent = 'Opening your invitation…';
    }

    stage.classList.remove('hidden');

    // Auto-start the envelope opening animation so guests who clicked "Open Invitation"
    // in their email go straight into the reveal without having to click a second time.
    const delayMs = prefersReducedMotion() ? 0 : 450;
    window.requestAnimationFrame(() => {
      setTimeout(() => {
        void handleOpenEnvelope();
      }, delayMs);
    });
  }

  function showCardDirectly(inv, alreadyAccepted) {
    hideAllSections();
    populateCardContent(inv);
    if (alreadyAccepted) {
      showAcceptedState(inv, inv.accepted_at);
    } else {
      $('cardActionArea').classList.remove('hidden');
      $('cardConfirmedArea').classList.add('hidden');
    }
    $('stageCard').classList.remove('hidden');
  }

  function wait(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async function handleOpenEnvelope() {
    if (isOpening || !invitationData) return;
    isOpening = true;

    const sealBtn = $('waxSealBtn');
    if (sealBtn) sealBtn.disabled = true;

    // Record deliberate envelope opening on the server (non-blocking for smooth animation, recoverable on accept)
    const openPromise = callPublicEndpoint('open-special-invitation', activeToken).catch(() => null);

    if (prefersReducedMotion()) {
      const openRes = await openPromise;
      if (openRes?.status === 'revoked') return showStatusScreen('revoked');
      if (openRes?.status === 'expired') return showStatusScreen('expired');
      if (openRes?.status === 'invalid') return showStatusScreen('invalid');
      showCardDirectly(invitationData, openRes?.status === 'accepted');
      return;
    }

    // Refined 1.9s envelope opening choreography
    const stage = $('stageEnvelope');
    stage.classList.add('is-opening');
    await wait(320);

    stage.classList.add('is-flap-open');
    await wait(520);

    stage.classList.add('is-card-rising');
    await wait(620);

    stage.classList.add('is-receding');
    await wait(440);

    const openRes = await openPromise;
    if (openRes?.status === 'revoked') return showStatusScreen('revoked');
    if (openRes?.status === 'expired') return showStatusScreen('expired');
    if (openRes?.status === 'invalid') return showStatusScreen('invalid');

    showCardDirectly(invitationData, openRes?.status === 'accepted');
    $('acceptInviteBtn')?.focus?.();
  }

  async function handleAcceptInvitation() {
    if (isAccepting || !invitationData) return;
    isAccepting = true;

    const btn = $('acceptInviteBtn');
    const errBox = $('cardAcceptError');
    errBox.textContent = '';
    errBox.classList.add('hidden');

    btn.disabled = true;
    btn.textContent = 'Confirming…';

    try {
      const res = await callPublicEndpoint('accept-special-invitation', activeToken);
      if (res.status === 'accepted') {
        invitationData.response_status = 'accepted';
        invitationData.accepted_at = res.accepted_at || invitationData.accepted_at;
        showAcceptedState(invitationData, res.accepted_at);
        return;
      }
      if (res.status === 'revoked') return showStatusScreen('revoked');
      if (res.status === 'expired') return showStatusScreen('expired');
      if (res.status === 'invalid') return showStatusScreen('invalid');

      throw new Error('Unexpected response');
    } catch {
      errBox.textContent = "We couldn't confirm your invitation at this time. Please try again.";
      errBox.classList.remove('hidden');
      btn.disabled = false;
      btn.textContent = 'Accept Invitation';
    } finally {
      isAccepting = false;
    }
  }

  async function loadInvitation() {
    hideAllSections();
    $('stateLoading').classList.remove('hidden');

    if (!activeToken) {
      showStatusScreen('invalid');
      return;
    }

    try {
      const res = await callPublicEndpoint('get-special-invitation', activeToken);

      if (res.status === 'invalid') return showStatusScreen('invalid');
      if (res.status === 'expired') return showStatusScreen('expired');
      if (res.status === 'revoked') return showStatusScreen('revoked');

      if (!res.invitation) return showStatusScreen('invalid');

      invitationData = res.invitation;

      // If already accepted, show the invitation card directly with confirmed state
      if (res.status === 'accepted' || invitationData.response_status === 'accepted') {
        showCardDirectly(invitationData, true);
        return;
      }

      showEnvelopeStage(invitationData);
    } catch {
      showStatusScreen('error');
    }
  }

  function init() {
    activeToken = extractTokenFromUrl();

    $('waxSealBtn')?.addEventListener('click', handleOpenEnvelope);
    $('acceptInviteBtn')?.addEventListener('click', handleAcceptInvitation);
    $('statusRetryBtn')?.addEventListener('click', loadInvitation);

    void loadInvitation();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
