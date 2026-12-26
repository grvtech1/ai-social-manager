// App v5 (UI3 Settings slice C3): the Operations group as markup. The frame is written once (a line for a phone, then one card per part in a fixed order);
// each card is then filled from the controller's state, one region at a time, so a card that did not change is not written again (a choice being made in
// another card is never wiped). Pure: state in, markup out (core/html.js escapes every value). Nothing here carries a style attribute (the CSP blocks it).
import { html } from '../../core/html.js';
import { operations as S } from '../../strings/en.operations.js';
import { PART_IDS } from './ops.model.js';
import { jobsView } from './ops.view.jobs.js';
import { healthView, costsView, dataView, systemView } from './ops.view.info.js';
import { cloudView } from './ops.view.cloud.js';
import { backupsView, vaultView, cleanupView } from './ops.view.backup.js';
import { risoView } from './ops.view.riso.js';
import { scriptsView, weekView } from './ops.routines.view.js';

const VIEWS = new Map([
  ['scripts', scriptsView], ['week', weekView],
  ['jobs', jobsView], ['health', healthView], ['costs', costsView], ['cloud', cloudView], ['data', dataView],
  ['backups', backupsView], ['vault', vaultView], ['cleanup', cleanupView], ['system', systemView], ['riso', risoView],
]);

/**
 * The fixed frame: a region for the phone line, then a card for each part. Written once; the regions are filled by regionViews. Every card starts hidden: the page
 * shows a card once it has markup, so the Riso card (which has none while the Riso switch is not exactly on) leaves no box behind.
 */
export function frameView() {
  const cards = PART_IDS.map((id) => html`<section class="set-card ops-card" id="ops-card-${id}" data-part="${id}" data-region="${id}" tabindex="-1" aria-labelledby="ops-h-${id}" hidden></section>`);
  return html`<div class="ops-wrap"><div data-region="top"></div>${cards}</div>`;
}

/** [region, markup] for the top line and every card. `ctx` = { phone, timeZone, picks: { vault, cloud } }. */
export function regionViews(state, ctx) {
  const top = ctx.phone ? html`<p class="ops-phone" role="note">${S.phoneLine}</p>` : '';
  return [['top', String(top)], ...PART_IDS.map((id) => [id, String(VIEWS.get(id)(state, ctx))])];
}
