// The check card of the 3D engine as markup. Pure: { status: idle | loading | ready | failed | phone, data } in, markup out.
import { html } from '../../core/html.js';
import { reelCheck as W } from '../../strings/en.personal.js';
import { fill } from './accounts.model.js';

const missingWords = (n) => fill(n === 1 ? W.missingOne : W.missingMany, { n });

function headline({ state, rows }) {
  const missing = rows.filter((r) => r.ok === false).length;
  if (state === 'unchecked') return W.failed;
  if (rows.some((r) => r.ok === null)) return W.unknownTools;
  if (state === 'off') return missing ? `${W.off} ${missingWords(missing)}` : `${W.off} ${W.allFound}`;
  return missing ? `${W.notSetUp} ${missingWords(missing)}` : `${W.ready} ${W.allFound}`;
}

const mark = new Map([[true, ['yes', W.found]], [false, ['no', W.notFound]], [null, ['unknown', W.notKnown]]]);
const line = ({ id, ok }) => {
  const [key, word] = mark.get(ok);
  return html`<li data-check="${id}" data-ok="${key}"><b>${W.names[id]}</b> <span class="chip" data-tone="${ok ? 'ok' : ok === false ? 'warn' : 'off'}">${word}</span></li>`;
};

function repair(rows) {
  const missing = rows.filter((r) => r.ok !== true);
  if (!missing.length) return '';
  const folder = missing.some((r) => r.id === 'reels') ? html`<p class="set-hint per-text">${W.fixFolder}</p>` : '';
  const programs = missing.some((r) => r.id !== 'reels') ? html`<p class="set-hint per-text">${W.fixPrograms}</p>` : '';
  return html`${folder}${programs}`;
}

/** The parts of the card that change: the words of the state, the list under them, and whether a reading is on its way. */
export function reelCheckParts({ status = 'idle', data = null } = {}) {
  const said = status === 'phone' ? W.phone : status === 'failed' ? W.failed : status === 'ready' && data ? headline(data) : W.checking;
  const list = status !== 'phone' && data?.rows.length ? html`<ul class="acc-rows checks">${data.rows.map(line)}</ul>${repair(data.rows)}` : '';
  return Object.freeze({ said, list, busy: status === 'idle' || status === 'loading' });
}

export function reelCheckView(state = {}) {
  const { said, list, busy } = reelCheckParts(state);
  const off = busy ? html` aria-disabled="true" aria-busy="true"` : '';
  const again = state.status === 'phone' ? '' : html`<div class="acc-act"><button type="button" class="btn sm" data-reel="check"${off}>${W.again}</button></div>`;
  return html`<section class="set-card acc-card" id="reel-check" aria-labelledby="reel-check-h"><div class="acc-head"><h3 id="reel-check-h">${W.title}</h3></div><p class="per-text" role="status" aria-live="polite" data-reel-said>${said}</p><div data-reel-list>${list}</div>${again}</section>`;
}
