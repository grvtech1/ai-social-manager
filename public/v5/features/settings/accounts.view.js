// App v5 (UI3 Settings slice C1): the Accounts group as markup (the three platform cards, the pasted-token form and the Facebook switch; phone access
// and Telegram are in accounts.phone.view.js). Pure: state in, markup out (core/html.js escapes every value, so a hostile account name is only text).
// The group is drawn as a fixed skeleton of named regions and the page fills each region from its own markup: a region whose markup did not change is
// left alone, so a pasted token that is being typed is never wiped by something else being drawn. A phone sees words only: no button, no field.
import { html, raw } from '../../core/html.js';
import { accounts as S } from '../../strings/en.accounts.js';
import { PLATFORM_IDS, actionsOf, lineOf, fill, MAX_PAGES } from './accounts.model.js';
import { button, reasonLine, chip, messageView, partLine, confirmView, headView } from './accounts.parts.js';
import { phoneRegion, devicesRegion, telegramRegion } from './accounts.phone.view.js';

const CHIP_TONE = Object.freeze({ connected: 'ok', needs: 'warn', off: 'off', unknown: 'off' });
const ACT = new Map([['connect', 'connect'], ['disconnect', 'disconnect'], ['token', 'token-open'], ['resetTrial', 'reset-trial']]);
const REGIONS = Object.freeze(['top', ...PLATFORM_IDS.map((id) => `card-${id}`), 'token-instagram', 'token-facebook', 'fb', 'phone', 'devices', 'telegram']);
const unknownCard = (id) => Object.freeze({ id, status: 'unknown', name: null, type: '', link: null, expiry: null, configured: false, signInPossible: true, trialIneligible: false });
const pending = (section) => section.status === 'idle' || section.status === 'loading';

/** The fixed frame of the group: a section for each part with an empty region (or two) inside. Written once; the regions are filled after. */
export function skeletonView() {
  const place = (id, ...regions) => html`<section class="set-card acc-card" id="acc-${id}" aria-labelledby="acc-h-${id}" tabindex="-1">${regions.map((r) => raw(`<div data-region="${r}"></div>`))}</section>`;
  return html`<div class="acc-wrap"><div data-region="top"></div>${place('youtube', 'card-youtube')}${place('instagram', 'card-instagram', 'token-instagram')}${place('facebook', 'card-facebook', 'token-facebook')}${place('facebook-switch', 'fb')}${place('phone', 'phone')}${place('devices', 'devices')}${place('telegram', 'telegram')}</div>`;
}

/** The region names, in the order they are drawn. The page fills the regions it finds in the frame; this list is for the tests (every region has markup, and none is missing from the frame). */
export const regionIds = () => REGIONS;

function topRegion(state, { phone }) {
  const parts = [state.accounts, state.fb, ...(phone ? [] : [state.phone, state.telegram])];
  const note = phone ? html`<p class="set-note" data-tone="info">${S.phoneLine}</p>` : ''; // that a press works at once stands under the title already
  const reading = parts.every(pending) ? html`<p class="acc-state" role="status">${S.loading}</p>` : '';
  const failed = state.accounts.status === 'failed' ? partLine(state.accounts, { words: S.readFailed, id: 'accounts' }) : '';
  const refresh = phone ? '' : html`<div class="acc-act">${button({ act: 'refresh', fid: 'refresh', label: S.refresh, small: true, locked: state.busy !== null })}</div>`;
  return html`${note}${refresh}${reading}${failed}${messageView(state.message, 'group')}`;
}

/** The one account that waits for him: a sign-in that ended first; when nothing is connected yet, the first one. Only its button is black. */
export function leadOf(cards) {
  const has = (status) => PLATFORM_IDS.find((id) => cards?.[id]?.status === status) ?? null;
  return has('needs') ?? (has('connected') ? null : has('off'));
}

function cardRegion(id, state, { phone }) {
  const section = state.accounts;
  const card = section.data?.[id] ?? unknownCard(id);
  const name = S.platforms.names[id];
  if (!section.data && pending(section)) return html`${headView(id, name, '')}<p class="acc-state" role="status">${S.loading}</p>`;
  const locked = state.busy !== null;
  const actions = actionsOf(card, { phone });
  const lead = leadOf(section.data);
  const buttons = actions.map((a) => html`<span class="acc-btn">${button({
    act: ACT.get(a.id), fid: `${ACT.get(a.id)}:${id}`, label: a.label, primary: id === lead && a.id !== 'disconnect' && a === actions[0], locked: locked || !a.allowed,
    busy: state.busy === (a.id === 'resetTrial' ? 'resetTrial' : `${a.id}:${id}`), why: a.reason, whyId: `acc-why-${id}-${a.id}`, extra: raw(` data-platform="${id}"`),
  })}${reasonLine(`acc-why-${id}-${a.id}`, a.reason)}</span>`);
  const link = card.link ? html` <a class="tlink" href="${card.link}" target="_blank" rel="noopener noreferrer">${S.platforms.openPage}</a>` : '';
  const expiry = card.expiry ? html`<p class="set-hint" data-tone="${card.expiry.kind === 'until' ? 'ok' : 'warn'}">${fill(S.platforms.expiry[card.expiry.kind], { day: card.expiry.day })}</p>` : '';
  const httpNote = id === 'instagram' && !card.signInPossible && card.status !== 'connected' ? html`<p class="set-note">${S.platforms.instagramHttpNote}</p>` : '';
  const helper = card.noLinkHelper ? html`<p class="set-note" data-tone="warn">${S.platforms.noLinkHelper}</p>` : '';
  const reels = card.reelsWay ? html`<p class="set-hint" data-tone="${card.reelsWay === 'direct' ? 'ok' : 'warn'}">${S.platforms.reelsWay[card.reelsWay]}</p>` : '';
  const sure = !phone && state.confirm?.kind === 'disconnect' && state.confirm.platform === id
    ? confirmView({ kind: 'disconnect', title: fill(S.platforms.disconnect.title, { name }), body: fill(S.platforms.disconnect.body, { name }), confirmLabel: S.platforms.disconnect.confirm }) : '';
  return html`${headView(id, name, chip(CHIP_TONE[card.status], S.platforms.status[card.status]))}<p class="acc-line">${lineOf(card)}${link}</p>${expiry}${helper}${reels}${httpNote}${buttons.length ? html`<div class="acc-act">${buttons}</div>` : ''}${sure}${messageView(state.message, `platform:${id}`)}`;
}

/** The pasted-token form of Instagram or Facebook: nothing when it is not open. The field is empty when drawn and is emptied again by the page after every press. */
function tokenRegion(id, state, { phone }) {
  const form = !phone && state.token?.platform === id ? state.token : null;
  if (!form) return '';
  const T = S.platforms.token;
  const sending = state.busy === `token:${id}`;
  const pages = form.pages
    ? html`<label class="set-label" for="acc-tok-page-${id}">${T.whichPage}</label><select class="set-in" id="acc-tok-page-${id}" data-acc-input="page" data-fid="token-page:${id}"><option value="">${T.pickPage}</option>${form.pages.map((p) => html`<option value="${p.id}">${p.canPost ? p.name : `${p.name} ${T.cannotPost}`}</option>`)}</select>` : '';
  const full = form.pages?.length >= MAX_PAGES ? html`<p class="set-hint">${fill(T.manyPages, { n: MAX_PAGES })}</p>` : '';
  return html`<div class="acc-token" role="group" aria-labelledby="acc-tok-h-${id}"><h4 id="acc-tok-h-${id}">${T.title[id]}</h4><p class="set-hint">${T.help[id]}</p>${pages}${full}<label class="set-label" for="acc-tok-in-${id}">${T.label}</label><input class="set-in" id="acc-tok-in-${id}" type="password" autocomplete="new-password" data-1p-ignore data-lpignore="true" autocapitalize="off" spellcheck="false" data-acc-input="token" data-fid="token-in:${id}" aria-describedby="acc-tok-hint-${id}"><span class="set-hint" id="acc-tok-hint-${id}">${T.hint}</span>${messageView(state.message, `token:${id}`)}<div class="acts">${button({ act: 'token-close', fid: `token-close:${id}`, label: T.close, small: true, locked: sending })}${button({ act: 'token-send', fid: `token-send:${id}`, label: T.send, small: true, primary: true, locked: sending, busy: sending, extra: raw(` data-platform="${id}"`) })}</div></div>`;
}

const rowsView = (rows) => (rows.length ? html`<ul class="acc-rows">${rows.map((r) => html`<li>${r.title ? fill(S.fb.row, { title: r.title, when: r.when }) : fill(S.fb.rowNoTitle, { when: r.when })}</li>`)}</ul>` : '');

/** What the confirm lists: what is waiting, the next few posts by name and time, and how many more. */
const offBody = (lines) => html`<p>${S.fb.confirmBody}</p><ul class="acc-rows">${lines.summary.map((s) => html`<li>${s}</li>`)}${lines.rows.map((r) => html`<li>${r}</li>`)}</ul>${lines.more ? html`<p class="set-hint">${lines.more}</p>` : ''}`;

function fbRegion(state, { phone }) {
  const section = state.fb;
  const head = (c = '') => headView('facebook-switch', S.fb.title, c);
  if (!section.data) return html`${head()}${partLine(section, { words: S.fb.unknown, id: 'fb' })}${messageView(state.message, 'fb')}`;
  const fb = section.data;
  const locked = state.busy !== null;
  const skipped = fb.skipped.count === 1 ? S.fb.skippedOne : fb.skipped.count > 1 ? fill(S.fb.skippedMany, { n: fb.skipped.count }) : '';
  const ahead = fb.ahead.count > 0 ? html`<p class="set-hint">${S.fb.aheadTitle}</p>${rowsView(fb.ahead.rows)}` : '';
  const sure = !phone && state.confirm?.kind === 'fb-off'
    ? confirmView({ kind: 'fb-off', title: S.fb.confirmTitle, body: offBody(state.confirm.lines), confirmLabel: S.fb.confirmButton }) : '';
  const buttons = phone ? '' : html`<div class="acc-act"><span class="acc-btn">${button({ act: 'fb-toggle', fid: 'fb-toggle', label: fb.on ? S.fb.turnOff : S.fb.turnOn, locked, busy: state.busy === 'fb' || state.busy === 'fb-ask' })}</span><span class="acc-btn">${button({ act: 'fb-check', fid: 'fb-check', label: S.fb.check, locked, busy: state.busy === 'fb-check' })}</span></div><p class="set-hint">${S.fb.checkHint}</p>`;
  return html`${head(chip(fb.on ? 'ok' : 'off', fb.on ? S.fb.on : S.fb.off))}<p class="acc-line">${fb.on ? S.fb.noteOn : S.fb.noteOff}</p>${fb.unreadable ? html`<p class="set-hint" data-tone="warn">${S.fb.unreadable}</p>` : ''}${skipped ? html`<p class="set-hint">${skipped}</p>${rowsView(fb.skipped.rows)}` : ''}${ahead}${buttons}${state.eligibility ? html`<p class="acc-line" role="status">${state.eligibility}</p>` : ''}${sure}${messageView(state.message, 'fb')}`;
}

/**
 * Every region's markup from the controller's state: { [region]: markup }. `phone` = this page may not change anything (no button, no field);
 * `now` and `timeZone` are only for the time a pairing code ends.
 */
export function regionViews(state, { phone = false, now = new Date(), timeZone } = {}) {
  const ctx = { phone, now, timeZone };
  return Object.freeze({
    top: topRegion(state, ctx),
    ...Object.fromEntries(PLATFORM_IDS.map((id) => [`card-${id}`, cardRegion(id, state, ctx)])),
    'token-instagram': tokenRegion('instagram', state, ctx),
    'token-facebook': tokenRegion('facebook', state, ctx),
    fb: fbRegion(state, ctx),
    phone: phoneRegion(state, ctx),
    devices: devicesRegion(state, ctx),
    telegram: telegramRegion(state, ctx),
  });
}
