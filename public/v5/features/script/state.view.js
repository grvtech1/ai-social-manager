// App v5 P1B (PR B4): the panel shown when there is no script to show (none, writing, failed, recording, empty, unknown).
// Pure. Every state has one visible button (never a dead page). A button that writes is disabled on the phone, with the reason.
import { html } from '../../core/html.js';
import { STRINGS } from '../../strings/en.js';
import { confirmView } from './confirm.view.js';

const S = STRINGS.script;
const WRITES = new Set(['write', 'retry']);

/**
 * model = stateModel(); ui: { busy (the fix is running), canWrite, error (a refusal to show), strip (the "needs a new OK" strip
 * to show before a write: { title, why, yes, no }, answered through data-ask) }.
 */
export function stateView(model, { busy = false, canWrite = true, locked = false, error = '', strip = null } = {}) {
  const { fix } = model;
  const writes = WRITES.has(fix.action);
  const off = busy || (writes && (!canWrite || locked)); // locked: a script is still being written, no second one now
  const again = locked && writes ? html`<button type="button" class="btn sm" data-act="reload">${STRINGS.script.ask.reload}</button>` : '';
  const button = fix.href
    ? html`<a class="btn k" href="${fix.href}" data-act="${fix.action}">${fix.label}</a>`
    : html`<button type="button" class="btn ${fix.quiet ? 'sm' : 'k'}" data-act="${fix.action}"${off ? html` disabled` : ''}${busy ? html` aria-busy="true"` : ''}>${busy ? S.states.starting : fix.label}</button>`;
  return html`<section class="sstate"><h2>${model.title}</h2><p>${model.message}</p>${model.reason ? html`<p class="why" role="alert">${model.reason}</p>` : ''}
<div class="acts">${button}${again}${writes && !canWrite ? html`<p class="why">${S.laptop}</p>` : ''}</div>${error ? html`<p class="say bad" role="alert">${error}</p>` : ''}${strip ? confirmView({ ...strip, attr: 'ask' }) : ''}</section>`;
}
