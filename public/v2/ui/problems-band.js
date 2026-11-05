// R4-V2 P3-B1: the problems band ("fix these first"). First child of Today; hidden at 0 rows; CLOSED on every load (the
// explanations sit behind a real Details button with aria-expanded and nothing is remembered). Every problem is in the markup:
// on a phone CSS shows the first 3 and a "Show all N" button; nothing is ever dropped (never hides a problem).
import { html } from '../core/dom.js';
import { button, icon, oneOf } from './button.js';

const PHONE_ROWS = 3;
const SEVERITIES = Object.freeze(['danger', 'warning']);
const TEXT = Object.freeze({
  one: 'problem', many: 'problems', fixFirst: ' · fix these first',
  details: 'Details', hide: 'Hide details', showAll: (n) => `Show all ${n}`, showFewer: 'Show fewer',
});

const plural = (n) => `${n} ${n === 1 ? TEXT.one : TEXT.many}`;

function item(row, index) {
  const sev = oneOf(row.severity, SEVERITIES, 'danger');
  const more = index >= PHONE_ROWS ? ' pmore' : '';
  const action = row.button ? button({ size: 'sm', ...row.button }) : '';
  return html`<li class="pitem${more}"><span class="sev sev-${sev}">${icon(row.icon)}</span><div class="pi-txt"><p class="pi-t">${row.short}</p><p class="pi-s">${row.detail}</p></div>${action}</li>`;
}

/** problemsBand({ rows: [{ severity: 'danger'|'warning', icon, short, detail, button: { label, action } }], jobsLine? }) */
export function problemsBand({ rows, jobsLine } = {}) {
  if (!Array.isArray(rows) || rows.length === 0) return html``;
  const extra = rows.length - PHONE_ROWS;
  const toggle = html`<button class="btn btn-quiet btn-sm pband-tog" type="button" data-action="pband-details" aria-expanded="false" aria-controls="pband-list">${TEXT.details}${icon('chev-r', 'chev')}</button>`;
  const all = extra > 0 ? html`<button class="btn btn-quiet btn-sm pband-all" type="button" data-action="pband-all" aria-expanded="false" aria-controls="pband-list">${TEXT.showAll(rows.length)}</button>` : '';
  return html`<section class="pband${extra > 0 ? ' pband-more' : ''}" id="pband" data-open="false" data-all="false" data-total="${rows.length}" aria-labelledby="h-prob"><div class="pband-head"><h2 class="pband-h" id="h-prob">${icon('alert')}<span>${plural(rows.length)}</span><span class="pband-sub">${TEXT.fixFirst}</span></h2>${toggle}${all}</div><ul class="pband-list" id="pband-list">${rows.map(item)}</ul>${jobsLine ? html`<p class="pband-jobs small">${jobsLine}</p>` : ''}</section>`;
}

const label = (el, text) => { if (el.firstChild) el.firstChild.textContent = text; };

/** Details open / closed. Returns the new open state. */
export function togglePbandDetails(toggle, band = toggle.closest('.pband')) {
  const open = band.getAttribute('data-open') !== 'true';
  band.setAttribute('data-open', open ? 'true' : 'false');
  toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
  label(toggle, open ? TEXT.hide : TEXT.details);
  return open;
}

/** Phone: first 3 rows / all rows. Returns the new "all" state. */
export function togglePbandAll(button_, band = button_.closest('.pband')) {
  const all = band.getAttribute('data-all') !== 'true';
  band.setAttribute('data-all', all ? 'true' : 'false');
  button_.setAttribute('aria-expanded', all ? 'true' : 'false');
  label(button_, all ? TEXT.showFewer : TEXT.showAll(band.getAttribute('data-total')));
  return all;
}

/** One delegated click listener on `root` for both toggles. */
export function bindProblemsBand(root) {
  root.addEventListener('click', (ev) => {
    const t = ev.target?.closest?.('[data-action="pband-details"], [data-action="pband-all"]');
    if (!t) return;
    if (t.getAttribute('data-action') === 'pband-all') togglePbandAll(t);
    else togglePbandDetails(t);
  });
}
