// Hook comparison card: shows all hook options side by side so the creator can pick the
// strongest opening before recording.  Each column shows the hook text, its estimated read
// time (red when over 3 s), the QC checks, and a "Use this hook" button.
// Choosing a hook calls POST /api/content/:id/hooks/choose: a new version whose opening line and
// Instagram caption say the new hook (src/content/hook-choice.js). The UI asks first, because the
// recording may say the old hook and an approved video loses its approval.

import { html, api, act, badge } from '../lib.js';

const LOCKED = new Set(['approved', 'scheduled', 'uploading', 'published']);

/**
 * Render the hooks comparison card.
 * @param {object} item    — the content_item row (state, id, etc.)
 * @param {object[]} data  — array from GET /api/content/:id/hooks
 * @returns {string} HTML string
 */
export function hooksCard(item, data) {
  if (!data?.length) {
    return html`<div class="empty">No hook options yet — prepare the script first.</div>`.toString();
  }
  // False once his opening line no longer starts with the chosen hook: then hooks change in Script.
  const rewritable = data.every((h) => h.rewritable !== false);

  const cols = data.map((h, i) => {
    const timeBadge = h.overTime
      ? html`<span class="badge bad" title="Over 3 s: the viewer may stop watching before the hook finishes">~${h.estimatedSeconds} s</span>`
      : html`<span class="badge good">~${h.estimatedSeconds} s</span>`;

    const checks = (h.checks ?? []).map((c) =>
      html`<div class="hook-check"><span class="dot ${c.status}" title="${c.status}"></span><span class="small">${c.label}</span></div>`
    );

    const chosen = h.chosen
      ? html`<div class="alert good small"><span>Current choice</span></div>`
      : '';

    const usable = !h.chosen && rewritable;
    const btn = html`<button class="btn ${usable ? 'sm primary' : 'sm'}" type="button" data-choose="${i}" ${usable ? '' : 'disabled'}${!h.chosen && !rewritable ? ' title="Your opening line is your own: change it in Script"' : ''}>${h.chosen ? 'Using this' : 'Use this hook'}</button>`;

    return html`<div class="hook-col ${h.chosen ? 'hook-chosen' : ''}">
      <div class="hook-col-head">
        ${badge(h.angle ?? 'option')} ${timeBadge}
        ${chosen}
      </div>
      <p class="hook-text">${h.text}</p>
      <div class="hook-checks">${checks}</div>
      <div class="hook-col-foot">${btn}</div>
    </div>`;
  });

  return html`
    <div class="hooks-card">
      <p class="small muted">The chosen hook is what the video says first. <em>Use this hook</em> changes the opening line of the script and the first line of the Instagram caption (a new version); if you have recorded already, record the opening again.</p>
      ${rewritable ? '' : html`<div class="alert info small"><span>Your opening line no longer starts with the chosen hook, so it is not changed here: change it in Script.</span></div>`}
      <div class="hooks-grid">${cols}</div>
    </div>`.toString();
}

/**
 * Wire the "Use this hook" buttons inside `container` for `item`.
 * Wired on the card itself (made new each time the tab is shown), so one click never runs twice.
 * `data`: the list the card shows. Its script version and words go back with the choice: a script changed meanwhile is refused.
 */
export function wireHooksCard(container, item, data, refresh) {
  const card = container?.querySelector('.hooks-card');
  if (!card) return;
  card.onclick = (e) => {
    const btn = e.target.closest('[data-choose]');
    if (!btn || btn.disabled) return;
    const index = Number(btn.dataset.choose);

    const ok = confirm([
      'Use this hook? The opening line of the script and the first line of the Instagram caption change to it (a new version).',
      'If you have recorded already, record the opening again.',
      LOCKED.has(item.state) ? 'Your approval is cancelled: the video must be rendered and approved again.' : '',
    ].filter(Boolean).join('\n\n'));
    if (!ok) return;

    act(btn, async () => {
      const { versionId, text } = data[index];
      const r = await api('POST', `/api/content/${item.id}/hooks/choose`, { index, versionId, text }).catch(async (err) => {
        if (err.status === 409) await refresh();            // the openings of now, under the message
        throw err;
      });
      await refresh();
      return r;
    }, (r) => (r?.unchanged ? 'This hook is in use already' : r?.waitingFor ? `Hook changed: the video renders once ${r.waitingFor} is there` : 'Hook changed: the video is being made again'));
  };
}
