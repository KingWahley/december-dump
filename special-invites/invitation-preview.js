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
      ].filter(Boolean).join('');

      return `
        <div class="special-invite-card-preview" role="region" aria-label="Invitation card preview">
          <div class="special-invite-card-preview-kicker">YOU ARE SPECIALLY INVITED</div>
          <div class="special-invite-card-preview-guest">${esc(guestName)}</div>
          <div class="special-invite-card-preview-copy">It is our pleasure to invite you to</div>
          <div class="special-invite-card-preview-event">${esc(eventName)}</div>
          <div class="special-invite-card-preview-copy">
            Join us for a memorable occasion as we come together to celebrate this special event.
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
