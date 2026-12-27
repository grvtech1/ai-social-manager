// Screen-tutorial panel: status, privacy items, scan/blur controls.
// No inline styles (CSP: style-src 'self'). Laptop-only writes go through act(); the
// server rejects them from the phone with laptop_only, which act() surfaces as a toast.
import { api, act, html, mount, raw } from '../lib.js';
import { screenSummary, formatSpan, kindName } from './screen-panel-text.js';

const POLL_MS = 3000;

/**
 * Mount a screen-tutorial panel into `el` for the given asset.
 * el        - DOM element to render into (must already be in the document)
 * assetId   - string asset id
 * onChange  - called after a scan or keep-toggle settles
 */
export function screenPanel(el, assetId, { onChange } = {}) {
  if (!el) return;
  let pollTimer = null;

  function stopPolling() {
    if (pollTimer !== null) { clearInterval(pollTimer); pollTimer = null; }
  }

  async function load() {
    if (!el.isConnected) { stopPolling(); return; }
    let data;
    try {
      data = await api('GET', `/api/assets/${assetId}/screen`);
    } catch {
      if (el.isConnected) mount(el, html`<p class="muted small">Could not load scan status.</p>`);
      stopPolling();
      return;
    }
    if (!el.isConnected) { stopPolling(); return; }

    const { state, screen, cleanUrl } = data;
    render(state, screen, cleanUrl);

    if (state === 'queued' || state === 'running') {
      if (pollTimer === null) pollTimer = setInterval(() => load().catch(() => {}), POLL_MS);
    } else {
      stopPolling();
    }
  }

  function render(state, screen, cleanUrl) {
    const items = screen?.privacy?.items ?? [];
    const summary = screenSummary(screen, state);
    const isRunning = state === 'queued' || state === 'running';

    mount(el, html`
      <div class="screen-panel">
        <p class="screen-panel-status ${isRunning ? 'screen-panel-scanning' : ''}">${summary}</p>
        ${items.length ? html`
          <ul class="screen-panel-items">
            ${items.map((item) => html`
              <li class="screen-panel-item">
                <span class="screen-panel-kind">${kindName(item.kind)}</span>
                <span class="screen-panel-label">${item.label}</span>
                <span class="screen-panel-time muted small">${formatSpan(item.t0, item.t1)}</span>
                <button class="btn sm" data-keep-item="${item.id}" data-keep="${item.keep ? 'false' : 'true'}" type="button">${item.keep ? 'Blur it again' : 'Not private'}</button>
              </li>`)}
          </ul>` : ''}
        <div class="row screen-panel-actions">
          ${cleanUrl ? html`<a class="btn sm" href="${cleanUrl}" target="_blank" rel="noopener">See the blurred version</a>` : ''}
          <button class="btn sm" data-scan type="button"${isRunning ? raw(' disabled') : ''}>Scan again</button>
        </div>
        <p class="screen-panel-remind small muted">Still look for names, chats and notifications yourself, then press <strong>I checked it</strong>.</p>
      </div>`);

    el.querySelectorAll('[data-keep-item]').forEach((btn) => {
      btn.onclick = () => act(btn, async () => {
        const itemId = btn.dataset.keepItem;
        const keep = btn.dataset.keep === 'true';
        // `at` names the look this list is from; after a new one the server says so and the list is read again.
        const result = await api('POST', `/api/assets/${assetId}/screen/items/${itemId}`, { keep, at: screen.at }).catch(async (err) => {
          await load();
          throw err;
        });
        if (!result.unchanged) {
          onChange?.();
          await load();
        }
      });
    });

    el.querySelector('[data-scan]')?.addEventListener('click', (e) => {
      act(e.currentTarget, async () => {
        await api('POST', `/api/assets/${assetId}/screen/scan`);
        onChange?.();
        await load();
      });
    });
  }

  load().catch(() => {});
}
