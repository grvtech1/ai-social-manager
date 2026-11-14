// E1-A: editor banners — renders the banner strip above the editor workspace.
// Banners: conflict (409), stale draft, applying, crash recovery, empty (no version yet).
// No inline style attributes; no unescaped data via innerHTML (uses html helper). R4-V2 E1.
import { html, raw } from '../../core/dom.js';
import { icon, button } from '../../ui/button.js';
import { STRINGS } from '../../strings/en.js';

const T = STRINGS.editor.banners;

/**
 * bannerHtml(state, { onReload, onReset }) → safe html
 *
 * Returns the banner markup for the current editor state, or empty html when no banner is needed.
 * The caller mounts this into the banner container on each state change.
 *
 * @param {{ status: string, conflictMessage: string|null, draft: object|null, error: string|null }} state
 * @param {{ onReload: Function, onReset: Function, onDismissError: Function }} callbacks
 */
export function bannerHtml(state, { onReload, onReset, onDismissError } = {}) {
  const { status, conflictMessage, draft, error } = state;

  if (status === 'conflict') {
    return html`<div class="ed-banner ed-banner--conflict" role="alert" aria-live="assertive">
      <span class="ed-banner__msg">${conflictMessage ?? T.conflict.default}</span>
      ${button({ label: T.conflict.reload, variant: 'secondary', size: 'sm', onClick: onReload })}
    </div>`;
  }

  if (draft?.stale) {
    return html`<div class="ed-banner ed-banner--stale" role="status">
      <span class="ed-banner__msg">${T.stale.message}</span>
      ${button({ label: T.stale.reset, variant: 'quiet', size: 'sm', onClick: onReset })}
    </div>`;
  }

  if (status === 'error' && error) {
    return html`<div class="ed-banner ed-banner--error" role="alert" aria-live="assertive">
      <span class="ed-banner__msg">${error}</span>
      ${onDismissError ? button({ label: T.error.dismiss, variant: 'quiet', size: 'sm', onClick: onDismissError }) : raw('')}
    </div>`;
  }

  if (status === 'applying') {
    return html`<div class="ed-banner ed-banner--applying" aria-busy="true" aria-live="polite">
      ${icon('spin')}
      <span class="ed-banner__msg">${T.applying}</span>
    </div>`;
  }

  return raw('');
}

/**
 * emptyBannerHtml() — shown when the video has no version yet (the editor cannot open).
 */
export function emptyBannerHtml() {
  return html`<div class="ed-banner ed-banner--empty">
    <p>${T.empty.message}</p>
  </div>`;
}
