/* Special Invites — Admin Management View Controller
   Self-contained module integrated additively into MGE via window.MGE_APP_BRIDGE. */
(() => {
  'use strict';

  const PAGE_SIZE = 15;

  const ACTIVITY_LABELS = {
    invitation_created: 'Invitation created',
    email_submitted: 'Invitation sent',
    email_delivered: 'Email delivered',
    email_failed: 'Email delivery failed',
    email_bounced: 'Email bounced',
    invitation_resent: 'Invitation resent',
    envelope_opened: 'Envelope opened',
    invitation_accepted: 'Invitation accepted',
    invitation_expired: 'Invitation expired',
    invitation_revoked: 'Invitation revoked',
  };

  const DELIVERY_LABELS = {
    pending: 'Pending',
    sent: 'Sent',
    delivered: 'Delivered',
    failed: 'Failed',
    bounced: 'Bounced',
  };

  const RESPONSE_LABELS = {
    pending: 'Pending',
    opened: 'Opened',
    accepted: 'Accepted',
    expired: 'Expired',
    revoked: 'Revoked',
  };

  const state = {
    mounted: false,
    active: false,
    loading: false,
    submitting: false,
    invitations: [],
    events: [],
    page: 1,
    filters: {
      search: '',
      eventId: 'all',
      status: 'all',
      dateSent: '',
      dateAccepted: '',
    },
    previewMode: 'envelope',
    previewData: null,
    selectedInvitation: null,
    revokeTarget: null,
    currentIdempotencyKey: null,
    unsubscribeRealtime: null,
    realtimeConnected: false,
    focusListenerBound: false,
  };

  function bridge() {
    return window.MGE_APP_BRIDGE || null;
  }

  function svc() {
    return window.SpecialInvitesService;
  }

  function esc(value) {
    return String(value ?? '').replace(/[&<>"']/g, (c) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    }[c]));
  }

  function initials(name) {
    return String(name || '?')
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() || '')
      .join('');
  }

  function toast(msg, isError = false) {
    if (bridge()?.toast) bridge().toast(msg, isError);
  }

  function refreshIcons(root) {
    if (bridge()?.refreshIcons) bridge().refreshIcons(root || document);
  }

  function isFeatureEnabled() {
    const cfg = window.TICKET_APP_CONFIG || {};
    return cfg.enableSpecialInvites !== false;
  }

  function generateClientIdempotencyKey() {
    const bytes = new Uint8Array(12);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }

  function sanitiseFullNameInput(raw) {
    return String(raw || '')
      .replace(/[\r\n\t\x00-\x1F\x7F]/g, ' ')
      .trim()
      .replace(/\s+/g, ' ');
  }

  function isValidEmailInput(email) {
    return /^[^\s@<>",;:()[\]\\]+@[^\s@<>",;:()[\]\\]+\.[^\s@<>",;:()[\]\\]{2,}$/.test(email);
  }

  function dateMatchesYmd(isoTimestamp, ymd) {
    if (!ymd) return true;
    if (!isoTimestamp) return false;
    const d = new Date(isoTimestamp);
    if (Number.isNaN(d.getTime())) return false;
    const localYmd = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    return localYmd === ymd;
  }

  function findEventById(eventId) {
    return state.events.find((ev) => ev.id === eventId) || null;
  }

  function getEventName(eventId) {
    const ev = findEventById(eventId);
    return ev?.event_name || 'Event';
  }

  function showModal(id) {
    const el = document.getElementById(id);
    if (!el) return;
    el.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
  }

  function closeModal(id) {
    const el = document.getElementById(id);
    if (!el) return;
    el.classList.add('hidden');
    if ([...document.querySelectorAll('.modal-backdrop')].every((m) => m.classList.contains('hidden'))) {
      document.body.style.overflow = '';
    }
  }

  function setBusy(button, busy, label) {
    if (!button) return;
    if (busy) {
      button.dataset.siOriginal = button.innerHTML;
      button.disabled = true;
      button.textContent = label || 'Working…';
    } else {
      button.disabled = false;
      if (button.dataset.siOriginal) {
        button.innerHTML = button.dataset.siOriginal;
        refreshIcons(button);
      }
    }
  }

  function mountShell() {
    const container = document.getElementById('view-special-invites');
    if (!container || state.mounted) return;

    container.innerHTML = `
      <div class="page-heading">
        <div>
          <p class="section-kicker">VIP GUEST INVITATIONS</p>
          <h1>Special Invites</h1>
          <p>Create, send and manage personalised invitations for your selected guests.</p>
        </div>
        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
          <span id="siRealtimePill" class="special-invites-realtime-pill hidden" title="Live updates connected">
            <span class="special-invites-realtime-dot" aria-hidden="true"></span> Live sync
          </span>
          <button type="button" class="btn btn-primary" id="siOpenSendModalBtn">
            <i data-lucide="plus"></i> Send Invitation
          </button>
        </div>
      </div>

      <div id="siOfflineNotice" class="special-invites-notice hidden" role="status">
        <i data-lucide="info"></i>
        <div>
          <strong>Supabase connection required.</strong> Special Invites sends personalised emails and records guest acceptances securely on the server. Connect your Supabase project in <code>config.js</code> and deploy the Special Invites migration and Edge Functions to send live invitations.
        </div>
      </div>

      <div class="special-invites-stat-grid" aria-label="Invitation summary statistics">
        <div class="stat-card">
          <div class="stat-top">
            <span>Total Invitations</span>
            <span class="stat-icon blue-icon"><i data-lucide="mail"></i></span>
          </div>
          <strong id="siStatTotal">0</strong>
          <small>All invitations in scope</small>
        </div>
        <div class="stat-card">
          <div class="stat-top">
            <span>Invitations Sent</span>
            <span class="stat-icon special-invites-stat-icon-gold"><i data-lucide="send"></i></span>
          </div>
          <strong id="siStatSent">0</strong>
          <small>Submitted to email provider</small>
        </div>
        <div class="stat-card">
          <div class="stat-top">
            <span>Invitations Opened</span>
            <span class="stat-icon purple-icon"><i data-lucide="mail-open"></i></span>
          </div>
          <strong id="siStatOpened">0</strong>
          <small>Envelopes unsealed by guests</small>
        </div>
        <div class="stat-card">
          <div class="stat-top">
            <span>Invitations Accepted</span>
            <span class="stat-icon green-icon"><i data-lucide="check-circle-2"></i></span>
          </div>
          <strong id="siStatAccepted">0</strong>
          <small>Confirmed guest responses</small>
        </div>
        <div class="stat-card">
          <div class="stat-top">
            <span>Awaiting Response</span>
            <span class="stat-icon orange-icon"><i data-lucide="clock"></i></span>
          </div>
          <strong id="siStatAwaiting">0</strong>
          <small>Active sent invitations</small>
        </div>
      </div>

      <div class="panel special-invites-panel">
        <div class="special-invites-toolbar">
          <div class="special-invites-toolbar-row">
            <div class="search-field">
              <span><i data-lucide="search"></i></span>
              <input id="siSearchInput" type="search" placeholder="Search full name, email address, or invitation reference" aria-label="Search invitations" />
            </div>
            <select id="siEventFilter" class="special-invites-filter-select" aria-label="Filter by event">
              <option value="all">All events</option>
            </select>
            <select id="siStatusFilter" class="special-invites-filter-select" aria-label="Filter by invitation status">
              <option value="all">All statuses</option>
              <option value="pending">Pending</option>
              <option value="sent">Sent</option>
              <option value="opened">Opened</option>
              <option value="accepted">Accepted</option>
              <option value="expired">Expired</option>
              <option value="revoked">Revoked</option>
              <option value="delivery_failed">Delivery Failed</option>
            </select>
            <button type="button" id="siRefreshBtn" class="btn btn-outline btn-small" title="Refresh invitations">
              <i data-lucide="refresh-cw"></i> Refresh
            </button>
          </div>
          <div class="special-invites-toolbar-row">
            <label class="special-invites-date-group">
              <span>Date Sent</span>
              <input id="siDateSentFilter" type="date" class="special-invites-filter-date" aria-label="Filter by date sent" />
            </label>
            <label class="special-invites-date-group">
              <span>Date Accepted</span>
              <input id="siDateAcceptedFilter" type="date" class="special-invites-filter-date" aria-label="Filter by date accepted" />
            </label>
            <button type="button" id="siClearFiltersBtn" class="btn btn-outline btn-small hidden">
              Clear filters
            </button>
          </div>
        </div>

        <div class="table-wrap">
          <table class="tickets-table special-invites-table" aria-label="Special invitations">
            <thead>
              <tr>
                <th>Guest Name</th>
                <th>Email Address</th>
                <th id="siEventColHeader">Event</th>
                <th>Status</th>
                <th>Date Sent</th>
                <th>Date Opened</th>
                <th>Date Accepted</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody id="siTableBody">
              <tr><td colspan="8" class="empty-row">No invitations yet. Click “+ Send Invitation” to invite your first guest.</td></tr>
            </tbody>
          </table>
        </div>

        <div class="special-invites-footer">
          <span id="siCountLabel">0 invitations</span>
          <div class="special-invites-pagination" id="siPagination">
            <button type="button" class="btn btn-outline btn-small" id="siPrevPageBtn" disabled>Previous</button>
            <span class="special-invites-pagination-info" id="siPageInfo">Page 1 of 1</span>
            <button type="button" class="btn btn-outline btn-small" id="siNextPageBtn" disabled>Next</button>
          </div>
        </div>
      </div>
    `;

    mountModals();
    bindModuleEvents();
    refreshIcons(container);
    state.mounted = true;
  }

  function mountModals() {
    if (document.getElementById('siSendModal')) return;

    const wrapper = document.createElement('div');
    wrapper.innerHTML = `
      <!-- Send Invitation Modal -->
      <div id="siSendModal" class="modal-backdrop hidden" role="dialog" aria-modal="true" aria-labelledby="siSendModalTitle">
        <div class="modal special-invite-modal">
          <div class="modal-title-row">
            <div>
              <span class="mini-label">SPECIAL INVITES</span>
              <h2 id="siSendModalTitle">Send Invitation</h2>
              <p>Send a personalised digital invitation envelope to your guest.</p>
            </div>
            <button type="button" class="modal-close icon-button" data-si-close="siSendModal" aria-label="Close">
              <i data-lucide="x"></i>
            </button>
          </div>
          <form id="siSendForm" novalidate>
            <div class="modal-content">
              <div id="siSendError" class="special-invite-modal-error hidden" role="alert"></div>
              <div class="form-group">
                <label for="siFullName">Full Name <em>*</em></label>
                <input id="siFullName" type="text" maxlength="160" autocomplete="name" placeholder="e.g. Chidinma Okafor" required />
                <small>Supports international names, accents, hyphens and apostrophes.</small>
              </div>
              <div class="form-group">
                <label for="siEmail">Email Address <em>*</em></label>
                <div class="input-with-icon">
                  <span><i data-lucide="mail"></i></span>
                  <input id="siEmail" type="email" maxlength="255" autocomplete="email" placeholder="e.g. guest@example.com" required />
                </div>
              </div>
              <div class="form-group" style="margin-bottom:0;">
                <label for="siEventSelect">Event <em>*</em></label>
                <select id="siEventSelect" required></select>
                <small>Uses your configured event details from Settings.</small>
              </div>
            </div>
            <div class="modal-footer">
              <button type="button" class="btn btn-outline" data-si-close="siSendModal">Cancel</button>
              <div style="display:flex;gap:8px;flex-wrap:wrap;">
                <button type="button" class="btn btn-outline" id="siPreviewBtn">
                  <i data-lucide="eye"></i> Preview Invitation
                </button>
                <button type="submit" class="btn btn-primary" id="siSubmitSendBtn">
                  <i data-lucide="send"></i> Send Invitation
                </button>
              </div>
            </div>
          </form>
        </div>
      </div>

      <!-- Preview Invitation Modal -->
      <div id="siPreviewModal" class="modal-backdrop hidden" role="dialog" aria-modal="true" aria-labelledby="siPreviewModalTitle">
        <div class="modal special-invite-modal-wide">
          <div class="modal-title-row">
            <div>
              <span class="mini-label">INVITATION PREVIEW</span>
              <h2 id="siPreviewModalTitle">Preview Invitation</h2>
              <p>Inspect how your guest will experience the sealed envelope and invitation card.</p>
            </div>
            <button type="button" class="modal-close icon-button" data-si-close="siPreviewModal" aria-label="Close">
              <i data-lucide="x"></i>
            </button>
          </div>
          <div class="modal-content">
            <div class="special-invite-preview-banner">
              <i data-lucide="shield-check"></i>
              <span>Preview only — no email has been sent, no invitation record has been created, and no public link has been generated.</span>
            </div>
            <div class="special-invite-preview-tabs" role="tablist" aria-label="Preview stage">
              <button type="button" class="special-invite-preview-tab active" data-si-preview-tab="envelope" role="tab" aria-selected="true">Sealed Envelope</button>
              <button type="button" class="special-invite-preview-tab" data-si-preview-tab="card" role="tab" aria-selected="false">Invitation Card</button>
            </div>
            <div id="siPreviewStage" class="special-invite-preview-stage"></div>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-outline" data-si-close="siPreviewModal">Back to form</button>
          </div>
        </div>
      </div>

      <!-- Invitation Details Modal -->
      <div id="siDetailsModal" class="modal-backdrop hidden" role="dialog" aria-modal="true" aria-labelledby="siDetailsModalTitle">
        <div class="modal special-invite-modal-wide">
          <div class="modal-title-row">
            <div>
              <span class="mini-label">INVITATION DETAILS</span>
              <h2 id="siDetailsModalTitle">Guest Invitation</h2>
              <p id="siDetailsSubtitle">Full status and audit history for this invitation.</p>
            </div>
            <button type="button" class="modal-close icon-button" data-si-close="siDetailsModal" aria-label="Close">
              <i data-lucide="x"></i>
            </button>
          </div>
          <div class="modal-content">
            <div id="siDetailsGrid" class="special-invite-details-grid"></div>
            <div class="special-invite-activity-title">Activity History</div>
            <ul id="siDetailsActivity" class="special-invite-activity-list"></ul>
          </div>
          <div class="modal-footer">
            <div id="siDetailsFooterActions" style="display:flex;gap:8px;flex-wrap:wrap;"></div>
            <button type="button" class="btn btn-outline" data-si-close="siDetailsModal">Close</button>
          </div>
        </div>
      </div>

      <!-- Revoke Confirmation Modal -->
      <div id="siRevokeModal" class="modal-backdrop hidden" role="dialog" aria-modal="true" aria-labelledby="siRevokeModalTitle">
        <div class="modal special-invite-modal">
          <div class="modal-title-row">
            <div>
              <span class="mini-label">CONFIRM REVOCATION</span>
              <h2 id="siRevokeModalTitle">Revoke this invitation?</h2>
            </div>
            <button type="button" class="modal-close icon-button" data-si-close="siRevokeModal" aria-label="Close">
              <i data-lucide="x"></i>
            </button>
          </div>
          <div class="modal-content">
            <p class="special-invite-revoke-copy">
              The guest will no longer be able to accept this invitation. This action will invalidate their invitation link.
            </p>
            <p id="siRevokeGuestSummary" style="margin-top:12px;font-size:12px;font-weight:700;color:#253550;"></p>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-outline" data-si-close="siRevokeModal">Cancel</button>
            <button type="button" class="btn btn-danger" id="siConfirmRevokeBtn">Revoke Invitation</button>
          </div>
        </div>
      </div>
    `;

    while (wrapper.firstElementChild) {
      document.body.appendChild(wrapper.firstElementChild);
    }
    refreshIcons(document.body);
  }

  function bindModuleEvents() {
    document.getElementById('siOpenSendModalBtn')?.addEventListener('click', openSendModal);
    document.getElementById('siRefreshBtn')?.addEventListener('click', async () => {
      await loadData();
      toast('Special Invites refreshed.');
    });

    document.getElementById('siSearchInput')?.addEventListener('input', (e) => {
      state.filters.search = e.target.value;
      state.page = 1;
      renderTable();
    });

    document.getElementById('siEventFilter')?.addEventListener('change', (e) => {
      state.filters.eventId = e.target.value;
      state.page = 1;
      renderStats();
      renderTable();
    });

    document.getElementById('siStatusFilter')?.addEventListener('change', (e) => {
      state.filters.status = e.target.value;
      state.page = 1;
      renderTable();
    });

    document.getElementById('siDateSentFilter')?.addEventListener('change', (e) => {
      state.filters.dateSent = e.target.value;
      state.page = 1;
      renderTable();
    });

    document.getElementById('siDateAcceptedFilter')?.addEventListener('change', (e) => {
      state.filters.dateAccepted = e.target.value;
      state.page = 1;
      renderTable();
    });

    document.getElementById('siClearFiltersBtn')?.addEventListener('click', () => {
      state.filters = { search: '', eventId: 'all', status: 'all', dateSent: '', dateAccepted: '' };
      state.page = 1;
      document.getElementById('siSearchInput').value = '';
      document.getElementById('siEventFilter').value = 'all';
      document.getElementById('siStatusFilter').value = 'all';
      document.getElementById('siDateSentFilter').value = '';
      document.getElementById('siDateAcceptedFilter').value = '';
      renderStats();
      renderTable();
    });

    document.getElementById('siPrevPageBtn')?.addEventListener('click', () => {
      if (state.page > 1) {
        state.page -= 1;
        renderTable();
      }
    });

    document.getElementById('siNextPageBtn')?.addEventListener('click', () => {
      state.page += 1;
      renderTable();
    });

    document.getElementById('siTableBody')?.addEventListener('click', (e) => {
      const viewBtn = e.target.closest('[data-si-view]');
      if (viewBtn) return void openDetailsModal(viewBtn.dataset.siView);

      const resendBtn = e.target.closest('[data-si-resend]');
      if (resendBtn) return void handleResend(resendBtn.dataset.siResend, resendBtn);

      const revokeBtn = e.target.closest('[data-si-revoke]');
      if (revokeBtn) return void openRevokeModal(revokeBtn.dataset.siRevoke);
    });

    document.getElementById('siSendForm')?.addEventListener('submit', handleSendSubmit);
    document.getElementById('siPreviewBtn')?.addEventListener('click', openPreviewFromForm);
    document.getElementById('siConfirmRevokeBtn')?.addEventListener('click', handleConfirmRevoke);

    document.querySelectorAll('[data-si-close]').forEach((btn) => {
      btn.addEventListener('click', () => closeModal(btn.dataset.siClose));
    });

    ['siSendModal', 'siPreviewModal', 'siDetailsModal', 'siRevokeModal'].forEach((id) => {
      const backdrop = document.getElementById(id);
      backdrop?.addEventListener('click', (e) => {
        if (e.target === backdrop) closeModal(id);
      });
    });

    document.querySelectorAll('[data-si-preview-tab]').forEach((tab) => {
      tab.addEventListener('click', () => {
        state.previewMode = tab.dataset.siPreviewTab;
        document.querySelectorAll('[data-si-preview-tab]').forEach((btn) => {
          const isActive = btn.dataset.siPreviewTab === state.previewMode;
          btn.classList.toggle('active', isActive);
          btn.setAttribute('aria-selected', String(isActive));
        });
        renderPreviewStage();
      });
    });

    if (!state.focusListenerBound) {
      window.addEventListener('focus', () => {
        if (state.active && bridge()?.isLive && bridge()?.getUser?.()) {
          void loadData({ silent: true });
        }
      });
      state.focusListenerBound = true;
    }
  }

  function populateEventDropdowns() {
    const filterEl = document.getElementById('siEventFilter');
    const selectEl = document.getElementById('siEventSelect');
    const activeEvent = bridge()?.getActiveEvent?.();

    if (filterEl) {
      const current = state.filters.eventId;
      filterEl.innerHTML = `<option value="all">All events</option>` +
        state.events.map((ev) => `<option value="${esc(ev.id)}">${esc(ev.event_name)}${ev.is_active ? ' (Active)' : ''}</option>`).join('');
      if ([...filterEl.options].some((o) => o.value === current)) {
        filterEl.value = current;
      } else {
        filterEl.value = 'all';
        state.filters.eventId = 'all';
      }
    }

    if (selectEl) {
      if (!state.events.length) {
        selectEl.innerHTML = `<option value="">No event configured — save one in Settings</option>`;
      } else {
        selectEl.innerHTML = state.events
          .map((ev) => `<option value="${esc(ev.id)}">${esc(ev.event_name)}${ev.is_active ? ' (Active)' : ''}</option>`)
          .join('');
        if (activeEvent?.id && state.events.some((ev) => ev.id === activeEvent.id)) {
          selectEl.value = activeEvent.id;
        }
      }
    }
  }

  function getScopedInvitationsForStats() {
    if (state.filters.eventId === 'all') return state.invitations;
    return state.invitations.filter((inv) => inv.event_id === state.filters.eventId);
  }

  function getFilteredInvitations() {
    const q = state.filters.search.trim().toLowerCase();
    const eventId = state.filters.eventId;
    const statusFilter = state.filters.status;
    const dateSent = state.filters.dateSent;
    const dateAccepted = state.filters.dateAccepted;

    return state.invitations.filter((inv) => {
      if (eventId !== 'all' && inv.event_id !== eventId) return false;

      if (statusFilter !== 'all') {
        const display = svc().computeDisplayStatus(inv);
        if (display.key !== statusFilter) return false;
      }

      if (dateSent && !dateMatchesYmd(inv.sent_at, dateSent)) return false;
      if (dateAccepted && !dateMatchesYmd(inv.accepted_at, dateAccepted)) return false;

      if (q) {
        const hay = [inv.full_name, inv.email, inv.invitation_reference]
          .map((v) => String(v || '').toLowerCase());
        if (!hay.some((v) => v.includes(q))) return false;
      }

      return true;
    });
  }

  function renderStats() {
    const stats = svc().computeStats(getScopedInvitationsForStats());
    const set = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.textContent = Number(val || 0).toLocaleString();
    };
    set('siStatTotal', stats.total);
    set('siStatSent', stats.sent);
    set('siStatOpened', stats.opened);
    set('siStatAccepted', stats.accepted);
    set('siStatAwaiting', stats.awaiting);
  }

  function renderTable() {
    const tbody = document.getElementById('siTableBody');
    if (!tbody) return;

    const hasFilters = Boolean(
      state.filters.search.trim() ||
      state.filters.eventId !== 'all' ||
      state.filters.status !== 'all' ||
      state.filters.dateSent ||
      state.filters.dateAccepted
    );
    document.getElementById('siClearFiltersBtn')?.classList.toggle('hidden', !hasFilters);

    const filtered = getFilteredInvitations();
    const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    if (state.page > totalPages) state.page = totalPages;

    const start = (state.page - 1) * PAGE_SIZE;
    const pageRows = filtered.slice(start, start + PAGE_SIZE);

    if (!pageRows.length) {
      const msg = state.loading
        ? 'Loading invitations…'
        : hasFilters
          ? 'No invitations match your current search or filters.'
          : 'No invitations yet. Click “+ Send Invitation” to invite your first guest.';
      tbody.innerHTML = `<tr><td colspan="8" class="empty-row">${esc(msg)}</td></tr>`;
    } else {
      tbody.innerHTML = pageRows.map((inv) => {
        const status = svc().computeDisplayStatus(inv);
        const canResend = (inv.response_status === 'pending' || inv.response_status === 'opened') && !svc().isInvitationExpired(inv);
        const canRevoke = canResend;

        return `
          <tr>
            <td data-label="Guest">
              <span class="table-name">
                <span class="table-avatar">${esc(initials(inv.full_name))}</span>
                <span class="special-invites-guest-meta">
                  <span>${esc(inv.full_name)}</span>
                  <span class="special-invites-ref">${esc(inv.invitation_reference)}</span>
                </span>
              </span>
            </td>
            <td data-label="Email"><span class="special-invites-email">${esc(inv.email)}</span></td>
            <td data-label="Event">${esc(getEventName(inv.event_id))}</td>
            <td data-label="Status">
              <span class="special-invites-badge ${esc(status.badgeClass)}">${esc(status.label)}</span>
            </td>
            <td data-label="Date Sent">${esc(svc().formatDateShort(inv.sent_at))}</td>
            <td data-label="Date Opened">${esc(svc().formatDateShort(inv.opened_at))}</td>
            <td data-label="Date Accepted">${esc(svc().formatDateShort(inv.accepted_at))}</td>
            <td data-label="" class="td-action">
              <div class="row-actions">
                <button type="button" class="table-action" data-si-view="${esc(inv.id)}">
                  <i data-lucide="eye"></i> View
                </button>
                ${canResend ? `
                  <button type="button" class="table-action" data-si-resend="${esc(inv.id)}" title="Resend invitation">
                    <i data-lucide="send"></i> Resend
                  </button>
                ` : ''}
                ${canRevoke ? `
                  <button type="button" class="table-action table-action-danger" data-si-revoke="${esc(inv.id)}" title="Revoke invitation">
                    <i data-lucide="ban"></i> Revoke
                  </button>
                ` : ''}
              </div>
            </td>
          </tr>
        `;
      }).join('');
    }

    const countLabel = document.getElementById('siCountLabel');
    if (countLabel) {
      countLabel.textContent = `${filtered.length} invitation${filtered.length === 1 ? '' : 's'} shown`;
    }

    const pageInfo = document.getElementById('siPageInfo');
    if (pageInfo) pageInfo.textContent = `Page ${state.page} of ${totalPages}`;

    const prevBtn = document.getElementById('siPrevPageBtn');
    const nextBtn = document.getElementById('siNextPageBtn');
    if (prevBtn) prevBtn.disabled = state.page <= 1;
    if (nextBtn) nextBtn.disabled = state.page >= totalPages;

    refreshIcons(tbody);
  }

  function openSendModal() {
    if (!bridge()?.isLive) {
      toast('Connect Supabase to send Special Invites.', true);
      return;
    }
    const form = document.getElementById('siSendForm');
    form?.reset();
    populateEventDropdowns();
    state.currentIdempotencyKey = generateClientIdempotencyKey();
    const errEl = document.getElementById('siSendError');
    if (errEl) {
      errEl.textContent = '';
      errEl.classList.add('hidden');
    }
    showModal('siSendModal');
    document.getElementById('siFullName')?.focus();
  }

  function setSendFormError(message) {
    const errEl = document.getElementById('siSendError');
    if (!errEl) return;
    if (!message) {
      errEl.textContent = '';
      errEl.classList.add('hidden');
    } else {
      errEl.textContent = message;
      errEl.classList.remove('hidden');
    }
  }

  function readSendForm({ validate = true } = {}) {
    const fullName = sanitiseFullNameInput(document.getElementById('siFullName')?.value);
    const email = String(document.getElementById('siEmail')?.value || '').trim();
    const eventId = String(document.getElementById('siEventSelect')?.value || '').trim();

    if (validate) {
      if (!fullName) throw new Error('Please enter the guest’s full name.');
      if (fullName.length > 160) throw new Error('Full name must be 160 characters or fewer.');
      if (!email || !isValidEmailInput(email)) throw new Error('Please enter a valid email address.');
      if (!eventId) throw new Error('Please select an event. Save your default event in Settings if none is listed.');
    }

    return { fullName, email, eventId };
  }

  function openPreviewFromForm() {
    const fullName = sanitiseFullNameInput(document.getElementById('siFullName')?.value) || 'Guest Full Name';
    const eventId = String(document.getElementById('siEventSelect')?.value || '').trim();
    const ev = findEventById(eventId) || bridge()?.getActiveEvent?.() || { event_name: 'Your Event', event_date: '', venue: '' };

    state.previewData = { fullName, event: ev };
    state.previewMode = 'envelope';
    document.querySelectorAll('[data-si-preview-tab]').forEach((btn) => {
      const isActive = btn.dataset.siPreviewTab === 'envelope';
      btn.classList.toggle('active', isActive);
      btn.setAttribute('aria-selected', String(isActive));
    });
    renderPreviewStage();
    showModal('siPreviewModal');
  }

  function renderPreviewStage() {
    const stage = document.getElementById('siPreviewStage');
    if (!stage || !state.previewData || !window.SpecialInvitesPreview) return;
    stage.innerHTML = window.SpecialInvitesPreview.renderPreviewHTML({
      fullName: state.previewData.fullName,
      event: state.previewData.event,
      mode: state.previewMode,
    });
  }

  async function handleSendSubmit(e) {
    e.preventDefault();
    if (state.submitting) return;
    setSendFormError('');

    let formValues;
    try {
      formValues = readSendForm({ validate: true });
    } catch (err) {
      setSendFormError(err.message);
      return;
    }

    state.submitting = true;
    const submitBtn = document.getElementById('siSubmitSendBtn');
    setBusy(submitBtn, true, 'Sending invitation…');

    try {
      const result = await svc().createInvitation({
        fullName: formValues.fullName,
        email: formValues.email,
        eventId: formValues.eventId,
        idempotencyKey: state.currentIdempotencyKey || generateClientIdempotencyKey(),
      });

      closeModal('siSendModal');
      await loadData({ silent: true });
      toast(result.message || `Invitation successfully sent to ${formValues.fullName}.`);
    } catch (err) {
      // Refresh list if invitation record was created despite email failure
      if (err.code === 'email_delivery_failed') {
        await loadData({ silent: true });
      }
      setSendFormError(err.message || 'Unable to send invitation. Please try again.');
    } finally {
      state.submitting = false;
      setBusy(submitBtn, false);
    }
  }

  async function openDetailsModal(invitationId) {
    const inv = state.invitations.find((row) => row.id === invitationId);
    if (!inv) return;
    state.selectedInvitation = inv;

    const status = svc().computeDisplayStatus(inv);
    document.getElementById('siDetailsModalTitle').textContent = inv.full_name;
    document.getElementById('siDetailsSubtitle').textContent = `Reference: ${inv.invitation_reference}`;

    const grid = document.getElementById('siDetailsGrid');
    grid.innerHTML = `
      <div class="special-invite-detail-item"><small>Guest Name</small><strong>${esc(inv.full_name)}</strong></div>
      <div class="special-invite-detail-item"><small>Email Address</small><strong>${esc(inv.email)}</strong></div>
      <div class="special-invite-detail-item"><small>Associated Event</small><strong>${esc(getEventName(inv.event_id))}</strong></div>
      <div class="special-invite-detail-item"><small>Invitation Reference</small><strong>${esc(inv.invitation_reference)}</strong></div>
      <div class="special-invite-detail-item"><small>Response Status</small><strong>${esc(RESPONSE_LABELS[inv.response_status] || inv.response_status)}</strong></div>
      <div class="special-invite-detail-item"><small>Delivery Status</small><strong>${esc(DELIVERY_LABELS[inv.delivery_status] || inv.delivery_status)}</strong></div>
      <div class="special-invite-detail-item"><small>Created By</small><strong>${esc(inv.created_by_email || 'Administrator')}</strong></div>
      <div class="special-invite-detail-item"><small>Date Created</small><strong>${esc(svc().formatDateTime(inv.created_at))}</strong></div>
      <div class="special-invite-detail-item"><small>Date Sent</small><strong>${esc(svc().formatDateTime(inv.sent_at))}</strong></div>
      <div class="special-invite-detail-item"><small>Date Opened</small><strong>${esc(svc().formatDateTime(inv.opened_at))}</strong></div>
      <div class="special-invite-detail-item"><small>Date Accepted</small><strong>${esc(svc().formatDateTime(inv.accepted_at))}</strong></div>
      <div class="special-invite-detail-item"><small>Validity Deadline</small><strong>${esc(svc().formatDateTime(inv.expires_at))}</strong></div>
      <div class="special-invite-detail-item"><small>Resend Count</small><strong>${esc(String(inv.resend_count ?? 0))}</strong></div>
      <div class="special-invite-detail-item"><small>Display Status</small><strong><span class="special-invites-badge ${esc(status.badgeClass)}">${esc(status.label)}</span></strong></div>
    `;

    const footerActions = document.getElementById('siDetailsFooterActions');
    const canManage = (inv.response_status === 'pending' || inv.response_status === 'opened') && !svc().isInvitationExpired(inv);
    footerActions.innerHTML = canManage
      ? `
          <button type="button" class="btn btn-outline btn-small" id="siDetailsResendBtn"><i data-lucide="send"></i> Resend Invitation</button>
          <button type="button" class="btn btn-danger btn-small" id="siDetailsRevokeBtn"><i data-lucide="ban"></i> Revoke Invitation</button>
        `
      : '';

    document.getElementById('siDetailsResendBtn')?.addEventListener('click', (e) => {
      void handleResend(inv.id, e.currentTarget, true);
    });
    document.getElementById('siDetailsRevokeBtn')?.addEventListener('click', () => {
      closeModal('siDetailsModal');
      openRevokeModal(inv.id);
    });

    const activityEl = document.getElementById('siDetailsActivity');
    activityEl.innerHTML = `<li class="special-invite-activity-row"><span class="special-invite-activity-label">Loading activity history…</span></li>`;

    refreshIcons(document.getElementById('siDetailsModal'));
    showModal('siDetailsModal');

    try {
      const items = await svc().fetchInvitationActivity(inv.id);
      if (!items.length) {
        activityEl.innerHTML = `<li class="special-invite-activity-row"><span class="special-invite-activity-label">No recorded activity yet.</span></li>`;
      } else {
        activityEl.innerHTML = items
          .map((item) => `
            <li class="special-invite-activity-row">
              <span class="special-invite-activity-label">${esc(ACTIVITY_LABELS[item.activity_type] || item.activity_type)}</span>
              <span class="special-invite-activity-time">${esc(svc().formatDateTime(item.occurred_at))}</span>
            </li>
          `)
          .join('');
      }
    } catch (err) {
      activityEl.innerHTML = `<li class="special-invite-activity-row"><span class="special-invite-activity-label">Could not load activity history: ${esc(err.message)}</span></li>`;
    }
  }

  async function handleResend(invitationId, button, fromDetails = false) {
    setBusy(button, true, 'Resending…');
    try {
      const res = await svc().resendInvitation(invitationId);
      await loadData({ silent: true });
      toast(res.message || 'Invitation resent successfully.');
      if (fromDetails) closeModal('siDetailsModal');
    } catch (err) {
      toast(err.message || 'Could not resend invitation.', true);
    } finally {
      if (button?.isConnected) setBusy(button, false);
    }
  }

  function openRevokeModal(invitationId) {
    const inv = state.invitations.find((row) => row.id === invitationId);
    if (!inv) return;
    if (inv.response_status === 'accepted') {
      toast('Accepted invitations cannot be revoked.', true);
      return;
    }
    state.revokeTarget = inv;
    const summaryEl = document.getElementById('siRevokeGuestSummary');
    if (summaryEl) {
      summaryEl.textContent = `${inv.full_name} (${inv.email}) · ${inv.invitation_reference}`;
    }
    showModal('siRevokeModal');
  }

  async function handleConfirmRevoke() {
    if (!state.revokeTarget) return;
    const btn = document.getElementById('siConfirmRevokeBtn');
    setBusy(btn, true, 'Revoking…');
    try {
      const res = await svc().revokeInvitation(state.revokeTarget.id);
      closeModal('siRevokeModal');
      state.revokeTarget = null;
      await loadData({ silent: true });
      toast(res.message || 'Invitation revoked.');
    } catch (err) {
      toast(err.message || 'Could not revoke invitation.', true);
    } finally {
      if (btn?.isConnected) setBusy(btn, false);
    }
  }

  function stopRealtime() {
    if (typeof state.unsubscribeRealtime === 'function') {
      state.unsubscribeRealtime();
      state.unsubscribeRealtime = null;
    }
    state.realtimeConnected = false;
    document.getElementById('siRealtimePill')?.classList.add('hidden');
  }

  function startRealtime() {
    if (state.unsubscribeRealtime || !bridge()?.isLive || !bridge()?.getUser?.()) return;
    state.unsubscribeRealtime = svc().subscribeToInvitations(
      () => {
        // Reconcile full state on any insert/update to special_invitations
        void loadData({ silent: true });
      },
      (status) => {
        const connected = status === 'SUBSCRIBED';
        state.realtimeConnected = connected;
        document.getElementById('siRealtimePill')?.classList.toggle('hidden', !connected);
      }
    );
  }

  async function loadData({ silent = false } = {}) {
    if (!state.mounted) mountShell();

    const isLive = Boolean(bridge()?.isLive);
    const offlineNotice = document.getElementById('siOfflineNotice');
    const sendBtn = document.getElementById('siOpenSendModalBtn');

    if (!isLive) {
      offlineNotice?.classList.remove('hidden');
      if (sendBtn) sendBtn.disabled = true;
      state.events = [];
      state.invitations = [];
      renderStats();
      renderTable();
      return;
    }

    offlineNotice?.classList.add('hidden');
    if (sendBtn) sendBtn.disabled = false;

    if (!bridge()?.getUser?.()) return;

    state.loading = true;
    if (!silent) renderTable();

    try {
      const [events, invitations] = await Promise.all([
        svc().fetchEvents(),
        svc().fetchInvitations(),
      ]);
      state.events = events;
      state.invitations = invitations;
      populateEventDropdowns();
      renderStats();
      renderTable();
    } catch (err) {
      if (!silent) {
        const hint = /relation .*special_invitations.* does not exist/i.test(err.message || '')
          ? 'Special Invites database migration has not been applied yet.'
          : `Could not load Special Invites: ${err.message}`;
        toast(hint, true);
      }
    } finally {
      state.loading = false;
      renderTable();
    }
  }

  function applyFeatureFlag() {
    const enabled = isFeatureEnabled();
    const navBtn = document.getElementById('navSpecialInvites');
    if (navBtn) navBtn.classList.toggle('hidden', !enabled);
  }

  function init() {
    applyFeatureFlag();
    if (!isFeatureEnabled()) return;
    mountShell();
  }

  function onAuthChange(loggedIn) {
    if (!isFeatureEnabled()) return;
    if (loggedIn) {
      mountShell();
      if (state.active) {
        void loadData();
        startRealtime();
      }
    } else {
      stopRealtime();
      state.invitations = [];
      state.events = [];
      renderStats();
      renderTable();
    }
  }

  function onViewActivated() {
    if (!isFeatureEnabled()) return;
    state.active = true;
    mountShell();
    void loadData();
    startRealtime();
  }

  function onViewDeactivated() {
    state.active = false;
    stopRealtime();
  }

  function onEventUpdated() {
    if (!isFeatureEnabled() || !state.mounted) return;
    if (bridge()?.isLive && bridge()?.getUser?.()) {
      void loadData({ silent: true });
    }
  }

  window.SpecialInvitesModule = {
    init,
    onAuthChange,
    onViewActivated,
    onViewDeactivated,
    onEventUpdated,
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
