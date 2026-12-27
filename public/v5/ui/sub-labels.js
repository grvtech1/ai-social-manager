// The small paper labels under the bar: the pages that hung on scattered links. On the four places and on these pages themselves,
// never on the steps of one video. Beside Comments stands the app's own cheap count (GET /api/comments/waiting); beside Picture posts
// the number that waits for him (the link on My videos said it before).
import { parseHash } from '../../v2/core/route-parse.js';
import { html } from '../core/html.js';
import { ROUTES } from '../core/routes.js';
import { screenName } from '../core/page-title.js';
import { readWaiting } from '../features/pictures/pictures.waiting.js';
import { LABELS } from '../strings/en.labels.js';

// The first page of each row is the place in the bar; the others are its labels.
const ROWS = Object.freeze({
  home: Object.freeze(['ideas', 'calendar', 'files']),
  videos: Object.freeze(['recording', 'pictures']),
  results: Object.freeze(['comments', 'learned']),
});

/** { names, current } for an address, or null where no labels stand. */
export function labelsFor(hash) {
  const route = parseHash(hash);
  if (!route) return null;
  const name = Object.hasOwn(ROUTES, route.name) ? route.name : 'home';
  const names = Object.entries(ROWS).find(([place, list]) => place === name || list.includes(name))?.[1];
  // An address with an id is inside one thing (a picture post being made): no labels there. Ideas and Files are one page each.
  if (!names || (route.rest.length && !ROUTES[name].onePage)) return null;
  return { names, current: names.includes(name) ? name : '' };
}

// How many wait behind a label. A read that fails is none: the label stands without a number.
const COUNTS = Object.freeze({
  comments: async api => Number((await api('GET', '/api/comments/waiting'))?.waiting) || 0,
  pictures: readWaiting,
});

const mark = (name, n) => (n > 0 ? html`<b data-waiting="${name}">${n}</b>` : html`<b data-waiting="${name}" hidden></b>`);

export function labelsView({ names, current }, waiting = {}) {
  return html`<nav class="labels" aria-label="${LABELS.nav}">${names.map(name => html`<a href="#/${name}"${name === current ? html` aria-current="page"` : ''}>${screenName(name)}${COUNTS[name] ? mark(name, waiting[name]) : ''}</a>`)}</nav>`;
}

/** Puts the row before `view`; returns update(), to call when the address has a new screen. */
export function mountLabels(view, { api, doc = globalThis.document, win = globalThis.window } = {}) {
  const slot = doc.createElement('div');
  view.before(slot);
  let drawn = '';
  const waiting = {}; // the last counts stay in sight while the new ones are read
  const show = (name, n) => {
    waiting[name] = n;
    const at = slot.querySelector(`[data-waiting="${name}"]`);
    if (!at) return;
    at.textContent = n > 0 ? String(n) : '';
    at.hidden = !(n > 0);
  };
  return () => {
    const model = labelsFor(win.location.hash);
    const key = model ? `${model.names.join()} ${model.current}` : '';
    if (key !== drawn) {
      drawn = key;
      slot.innerHTML = model ? String(labelsView(model, waiting)) : '';
    }
    for (const name of model?.names ?? []) if (COUNTS[name]) Promise.resolve(COUNTS[name](api)).then(n => show(name, n), () => {});
  };
}
