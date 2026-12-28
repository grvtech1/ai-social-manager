// UI3 step 8 S1: the status chip in the top row. `status` = chipOf() from status.model.js. The chip is made of PERSISTENT nodes, drawn once with the top row:
//   #e-status  a polite live region for the saved states; its text changes only when the state changes
//   #e-saving  the short "Saving..." everyone sees but nobody hears (not a live region), so every cut does not talk
//   #e-alert   a failure is an alert, and only a failure
//   #e-sacts   Retry (when the server really refused) and Dismiss
// statusParts() says what each node holds; paintStatus() writes only what differs.
import { html } from '../../core/html.js';
import { icon } from '../../ui/icons.js';
import { STRINGS, fmt } from '../../strings/en.js';

const E = STRINGS.edit;
const LIVE = Object.freeze({ draft: E.statusDraft, video: E.statusVideo, stale: E.statusStale, unsure: E.statusUnsure });

/** { cls, live, alert, saving, retry, dismiss }. live / alert null = leave that node as it is (while saving, the last saved state stays in the live region). */
export function statusParts({ key, retry = false, n = 1, what = E.lost.any } = {}) {
  if (key === 'failed') return { cls: key, live: '', alert: n > 1 ? fmt(E.statusFailedMany, { n }) : fmt(E.statusFailed, { what }), saving: false, retry, dismiss: true };
  if (key === 'stepFailed') return { cls: key, live: '', alert: E.statusStepFailed, saving: false, retry: false, dismiss: true };
  if (key === 'saving') return { cls: key, live: null, alert: null, saving: true, retry: false, dismiss: false };
  return { cls: key, live: LIVE[key] ?? '', alert: '', saving: false, retry: false, dismiss: key === 'unsure' }; // an answer that never came can be let go (Next: Post waits until it is)
}

const actsOf = (p) => html`${p.retry ? html`<button type="button" class="btn sm" data-retry>${E.retry}</button>` : ''}${p.dismiss ? html`<button type="button" class="btn sm" data-dismiss>${E.dismiss}</button>` : ''}`;
const markIcon = (p) => (p.cls === 'video' ? icon('check', { small: true }) : '');

/** The chip's nodes, filled for `status` (the first draw of the top row). */
export function statusView(status) {
  const p = statusParts(status);
  return html`<span class="saved ${p.cls}" id="e-saved"><span id="e-sic" aria-hidden="true">${markIcon(p)}</span><span id="e-status" role="status" aria-live="polite"${p.saving ? html` hidden` : ''}>${p.live ?? ''}</span><span id="e-saving" aria-hidden="true"${p.saving ? '' : html` hidden`}>${E.saving}</span><span id="e-alert" role="alert">${p.alert ?? ''}</span><span id="e-sacts">${actsOf(p)}</span></span>`;
}

const drawn = new WeakMap(); // node -> the markup it holds (to write it only when it differs)
const write = (node, markup) => { if (node && drawn.get(node) !== markup) { node.innerHTML = markup; drawn.set(node, markup); } };
const text = (node, value) => { if (node && value !== null && node.textContent !== value) node.textContent = value; };

/** Brings the chip's nodes (found under `root`) to `status`. Nothing is written for a node that already holds it. Returns false when the chip is not there. */
export function paintStatus(root, status) {
  const saved = root.querySelector('#e-saved');
  if (!saved) return false;
  const p = statusParts(status);
  const cls = `saved ${p.cls}`;
  if (saved.className !== cls) saved.className = cls;
  const live = root.querySelector('#e-status');
  text(live, p.live);
  if (live && live.hidden !== p.saving) live.hidden = p.saving;
  const saving = root.querySelector('#e-saving');
  if (saving && saving.hidden !== !p.saving) saving.hidden = !p.saving;
  text(root.querySelector('#e-alert'), p.alert);
  write(root.querySelector('#e-sic'), String(markIcon(p)));
  write(root.querySelector('#e-sacts'), String(actsOf(p)));
  return true;
}
