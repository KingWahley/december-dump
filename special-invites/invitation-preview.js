/* Special Invites — Non-Persisted Invitation Preview Renderer
   Previewing never sends an email, never creates a live record, and never generates a usable link. */
(() => {
  'use strict';

  function esc(value) {
    return String(value ?? '').replace(/[&<>"']/g, (c) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    }[c]));
  }

  function renderPreviewHTML({ fullName, event, mode = 'envelope' }) {
    const guestName = (fullName || '').trim() || 'Guest Full Name';
    const eventName = event?.event_name || 'Selected Event';
    const formattedDate = event?.event_date && window.SpecialInvitesService
      ? window.SpecialInvitesService.formatEventDate(event.event_date)
      : '';
    const venue = (event?.venue || '').trim();

    if (mode === 'card') {
      const metaItems = [
        formattedDate ? `<div>${esc(formattedDate)}</div>` : '',
        venue ? `<div>${esc(venue)}</div>` : '',
        `<div>Hosted by Marshall &amp; The Gypsies</div>`,
      ].filter(Boolean).join('');

      return `
        <div class="special-invite-card-preview" role="region" aria-label="Invitation card preview">
          <div class="special-invite-card-preview-kicker">YOU ARE SPECIALLY INVITED</div>
          <div class="special-invite-card-preview-guest">${esc(guestName)}</div>
          <div class="special-invite-card-preview-copy">On behalf of Marshall &amp; The Gypsies Entertainment, you&rsquo;ve been officially invited to</div>
          <div class="special-invite-card-preview-event">${esc(eventName)}</div>
          <div class="special-invite-card-preview-copy" style="font-style:italic;color:#8c6b30;margin-top:-8px;">Port Harcourt&rsquo;s year-in-review Party</div>
          <div class="special-invite-card-preview-copy">
            Come rewind, play, and connect with us as we celebrate the best moments of the year.
          </div>
          <div class="special-invite-card-preview-copy" style="background:rgba(184,148,81,0.08);border:1px solid rgba(184,148,81,0.25);border-radius:7px;padding:9px 12px;color:#1d222a;">
            This invite comes with a VIP access of 3 and a reserved High Stool Table from our Cali Cask And Vine Bar<br />
            For you to come and have a pleasant End of year Dump
          </div>
          <div class="special-invite-card-preview-copy" style="font-size:11px;color:#6e675c;">
            <strong>Partners:</strong> Wilo, Cali Cask And Vine, Budweiser, Wingside, The Cravers Cafe
          </div>
          ${metaItems ? `<div class="special-invite-card-preview-meta">${metaItems}</div>` : ''}
          <div class="special-invite-card-preview-copy" style="font-style:italic;margin-bottom:18px;">
            Your presence would be an honour.
          </div>
          <span class="special-invite-card-preview-btn" aria-disabled="true">Accept Invitation</span>
        </div>
      `;
    }

    return `
      <div class="special-invite-envelope-preview" role="region" aria-label="Sealed envelope preview">
        <div class="special-invite-envelope-preview-flap">
          <div class="special-invite-envelope-preview-kicker">A SPECIAL INVITATION</div>
        </div>
        <div class="special-invite-envelope-preview-seal" aria-hidden="true">VIP</div>
        <div class="special-invite-envelope-preview-body">
          <div class="special-invite-envelope-preview-sub">Exclusively for</div>
          <div class="special-invite-envelope-preview-name">${esc(guestName)}</div>
          <div class="special-invite-envelope-preview-hint">Open the seal to reveal your invitation</div>
        </div>
      </div>
    `;
  }

  window.SpecialInvitesPreview = {
    renderPreviewHTML,
  };
})();
