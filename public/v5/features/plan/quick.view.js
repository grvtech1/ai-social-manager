// UI3 "Before the voice is made", point 2: the quick video, the real thing in a small picture with the voice, made on this laptop and played here. It is
// offered only when there is a voice that speaks these words and making it costs nothing. It changes no version: it is something to look at. Pure.
import { html } from '../../core/html.js';
import { QUICK } from '../../strings/en.plan-watch.js';

const AT_WORK = new Set(['queued', 'running']);

/**
 * What to show: null = nothing, else { state: 'none' | 'making' | 'stopped' | 'ready', url, old }. voice = the storyboard answer's { matches };
 * quick = GET /api/content/:id/preview { allowed, preview: { url, current } | null, job: { status } | null }.
 */
export function quickOf(voice, quick) {
  if (voice?.matches !== true || quick?.allowed !== true) return null;
  const url = quick.preview?.url ?? '';
  const state = AT_WORK.has(quick.job?.status) ? 'making' : quick.job?.status === 'failed' ? 'stopped' : url ? 'ready' : 'none';
  return Object.freeze({ state, url, old: Boolean(url) && quick.preview.current !== true });
}

const wordsFor = (q) => {
  if (q.state === 'making') return QUICK.making;
  if (q.state === 'stopped') return html`${QUICK.stopped} <a class="tlink" href="#/settings/operations?field=jobs">${QUICK.jobs}</a>`;
  return q.state === 'none' ? QUICK.what : q.old ? QUICK.old : QUICK.ready;
};

/** The slip under the scenes. canMake = the plan is free (nothing else is at work on this video, and not on the phone); error = why the last press did not work. */
export function quickView(q, { canMake = false, busy = false, error = '' } = {}) {
  if (!q || (q.state === 'none' && !canMake)) return null;
  const button = canMake && (q.state !== 'ready' || q.old) && q.state !== 'making'
    ? html`<button type="button" class="btn" data-quick="make" data-focus="quick"${busy ? html` aria-disabled="true"` : ''}>${q.state === 'stopped' ? QUICK.again : q.old ? QUICK.renew : QUICK.make}</button>` : '';
  return html`<section class="pw-quick" aria-labelledby="pw-quick-h">${q.url ? html`<video class="pw-film" src="${q.url}" controls playsinline preload="metadata" aria-label="${QUICK.title}"></video>` : ''}
<div class="pw-qtext"><h3 id="pw-quick-h" tabindex="-1" data-focus="quick-h">${QUICK.title}</h3><p>${wordsFor(q)}</p>${error ? html`<p class="pw-told bad">${error}</p>` : ''}${button}</div></section>`;
}
