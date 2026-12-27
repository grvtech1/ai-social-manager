// App v5 (UI3 Settings slice C3): the Operations group as markup. The frame is written once (a line for a phone, then one card per part in a fixed order);
// each card is then filled from the controller's state, one region at a time, so a card that did not change is not written again (a choice being made in
// another card is never wiped). Pure: state in, markup out (core/html.js escapes every value). Nothing here carries a style attribute (the CSP blocks it).
import { html } from '../../core/html.js';
import { operations as S } from '../../strings/en.operations.js';
import { PART_IDS, SHEETS } from './ops.model.js';
import { headline, jobsView, runView } from './ops.view.jobs.js';
import { healthView, costsView, dataView, systemView } from './ops.view.info.js';
import { cloudView } from './ops.view.cloud.js';
import { backupsView, vaultView, cleanupView } from './ops.view.backup.js';
import { risoView, takesView } from './ops.view.riso.js';
import { scriptsView, weekView, linksView } from './ops.routines.view.js';

const VIEWS = new Map([
  ['jobs', jobsView], ['system', systemView],
  ['scripts', scriptsView], ['week', weekView], ['links', linksView], ['backups', backupsView], ['run', runView], ['cleanup', cleanupView], ['takes', takesView], ['riso', risoView],
  ['health', healthView], ['vault', vaultView], ['costs', costsView], ['cloud', cloudView], ['data', dataView],
]);
/** The rows that have a heading of their own; the other two are named by what they are. */
const NAMED = new Set(PART_IDS.filter((id) => !['jobs', 'system', 'run'].includes(id)));

/**
 * The fixed frame: a region for the first line and a place for the rows that need him, then the work of the app; the two long lists are folds that say what is inside. Written once; the regions are filled by regionViews. Every
 * row starts hidden: the page shows it once it has markup, so the rows of the paper reels (none while their switch is not exactly on) leave no gap behind.
 */
export function frameView() {
  const row = (id) => html`<div class="ops-card" id="ops-card-${id}" data-part="${id}" data-region="${id}" tabindex="-1" role="group"${NAMED.has(id) ? html` aria-labelledby="ops-h-${id}"` : html` aria-label="${S.parts[id]}"`} hidden></div>`;
  const sheet = ({ id, parts }) => (id === 'now'
    ? html`<section class="ops-sheet" id="ops-s-now" aria-labelledby="ops-sh-now"><h3 id="ops-sh-now">${S.sheets.now}</h3><div class="ops-top" data-region="top"></div><div class="ops-needs" data-needs></div>${parts.map(row)}</section>`
    : html`<details class="set-fold ops-more" id="ops-s-${id}"><summary><span class="fold-w"><b>${S.sheets[id]}</b><span class="set-hint">${S.inside[id]}</span></span></summary>${parts.map(row)}</details>`);
  return html`<div class="ops-wrap">${SHEETS.map(sheet)}</div>`;
}

/** [region, markup] for the first line and every row. `ctx` = { phone, timeZone, now, picks: { open, vault, cloud, riso, links } }. */
export function regionViews(state, ctx) {
  const phone = ctx.phone ? html`<p class="ops-phone" role="note">${S.phoneLine}</p>` : '';
  return [['top', String(html`${headline(state, ctx)}${phone}`)], ...PART_IDS.map((id) => [id, String(VIEWS.get(id)(state, ctx))])];
}
