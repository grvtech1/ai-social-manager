// A2: Hook gate before recording — shown on the Script tab.
// Calls GET /api/content/:id/hookcheck (pure server-side checks, no AI/network).
// Warn only; never blocks.  One-line mount: mountHookCheck(el, contentId)
import { api, html, mount } from '../lib.js';

const STATUS_ICON = { pass: '✓', warn: '⚠' };

/**
 * Mount the hook-gate panel into `el`.
 * Fetches the 3 Hinglish verdicts for the content item's current package and
 * renders them as a compact advisory card.  Warn only — never prevents the
 * next step.
 *
 * @param {Element} el         Container element to render into
 * @param {string}  contentId  The content item id
 */
export async function mountHookCheck(el, contentId) {
  try {
    const { verdicts } = await api('GET', `/api/content/${contentId}/hookcheck`);
    if (!verdicts?.length) return;
    const allPass = verdicts.every((v) => v.status === 'pass');
    mount(el, html`
      <details class="hookcheck-card ${allPass ? 'pass' : 'warn'}" ${allPass ? '' : 'open'}>
        <summary class="hookcheck-summary">
          Hook check — before recording
          ${allPass
            ? html`<span class="badge good">No automatic flags</span>`
            : html`<span class="badge warn">${verdicts.filter((v) => v.status === 'warn').length} to check</span>`}
        </summary>
        <ul class="hookcheck-list">
          ${verdicts.map((v) => html`
            <li class="hookcheck-item hookcheck-${v.status}">
              <span class="hookcheck-icon" aria-hidden="true">${STATUS_ICON[v.status] ?? '?'}</span>
              <span class="hookcheck-question">${v.question}</span>
              ${v.id === 'hook.formula' && v.detail ? html`<div class="hookcheck-hint">${v.detail}</div>` : ''}
              ${v.hint ? html`<div class="hookcheck-hint">${v.hint}</div>` : ''}
            </li>
          `)}
        </ul>
      </details>
    `);
  } catch {
    // Show a small muted hint — never block the Script tab.
    mount(el, html`<p class="hookcheck-error muted small">Hook check could not run — save the script and reopen.</p>`);
  }
}
