// UI3 step 5b (F9): the looks he cannot use now, in one quiet list under the ones he can: which looks, what is missing (said once for all the
// looks that miss the same thing) and the way to fix it. Pure.
import { html } from '../../core/html.js';
import { linked } from '../../ui/text-links.js';
import { STRINGS } from '../../strings/en.js';
import { NOT_READY } from '../../strings/en.make-start.js';

/** [{ reason, fix, ... }] -> [{ reason, fix, items }], in the order the reasons first come. */
export function byReason(items) {
  const keys = [...new Set(items.map((i) => JSON.stringify([i.reason, i.fix])))];
  return keys.map((key) => {
    const [reason, fix] = JSON.parse(key);
    return Object.freeze({ reason, fix, items: Object.freeze(items.filter((i) => i.reason === reason && i.fix === fix)) });
  });
}

/** items = [{ reason, fix, ... }]; one(item) = how a look is drawn in the list (its off button, or its name). '' when there are none. */
export function notReadyView(items, one, { back = null } = {}) {
  if (!items.length) return '';
  const row = (g) => html`<li class="mk-nr dim"><span class="mk-nrs">${g.items.map(one)}</span><p class="mk-off">${g.reason}${g.fix ? html` <span class="mk-fix"><b>${STRINGS.make.state.fix}</b> ${linked(g.fix, { back })}</span>` : ''}</p></li>`;
  return html`<div class="mk-notready"><h4>${NOT_READY.title}</h4><ul>${byReason(items).map(row)}</ul></div>`;
}
