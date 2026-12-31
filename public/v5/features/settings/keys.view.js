// App v5 (UI3 Settings slice C1, keys): the 24 key slots and the three sign-in readouts as markup. Pure: state in, markup out (core/html.js escapes
// every value). The frame is written once: each slot is a row with its name, its hint and (on a laptop) an empty password field that is never given a
// value; the status, the buttons, the confirm and the message of a row are a region of their own, drawn again when the state changes. So a key that is
// being typed is never wiped by something else being drawn. A phone gets words only: no field, no button. A key is never shown, not even to its owner.
import { html, raw } from '../../core/html.js';
import { keys as K } from '../../strings/en.keys.js';
import { fill } from './accounts.model.js';
import { button, chip, messageView, partLine, confirmView } from './accounts.parts.js';
import { KEY_SLOTS, KEY_GROUPS, SIGN_INS, REMOVE_ONLY, slotsOfGroup, slotState } from './keys.model.js';

const STATE_TONE = new Map([['saved', 'ok'], ['missing', 'off'], ['unreadable', 'warn'], ['unknown', 'off']]);
const SIGN_IN_TONE = new Map([['stored', 'ok'], ['none', 'off'], ['unknown', 'off']]);
const REGIONS = Object.freeze(['keys-top', ...KEY_SLOTS.map((s) => `row-${s.name}`), 'signins']);

/** The region names, in the order they are drawn. The page fills the regions it finds in the frame; this list is for the tests (every region has markup, and none is missing from the frame). */
export const keyRegionIds = () => REGIONS;

function rowFrame({ name }, phone) {
  const w = K.names[name];
  const hint = w.hint ? html`<span class="set-hint" id="key-h-${name}">${w.hint}</span>` : '';
  const described = w.hint ? raw(` aria-describedby="key-h-${name}"`) : '';
  const noField = phone || REMOVE_ONLY.includes(name);
  const label = noField ? html`<b class="key-name" id="key-l-${name}">${w.label}</b>` : html`<label class="key-name" id="key-l-${name}" for="key-in-${name}">${w.label}</label>`;
  const field = noField ? '' : html`<input class="set-in key-in" id="key-in-${name}" type="password" autocomplete="new-password" data-1p-ignore data-lpignore="true" autocapitalize="off" spellcheck="false" placeholder="${K.pasteLabel}"${described} data-acc-input="key" data-fid="key-in:${name}">`;
  return html`<li class="key-row" id="key-${name}" tabindex="-1"><div class="key-text">${label}${hint}</div>${field}<div data-region="row-${name}"></div></li>`;
}

/** The fixed frame of the keys part: written once (and again when the page is written again, or when it turns into a phone's page). */
export function keysSkeletonView({ phone = false } = {}) {
  const group = (g) => html`<div class="key-group" role="group" aria-labelledby="key-g-${g}"><h4 id="key-g-${g}">${K.groups[g]}</h4><ul class="key-list">${slotsOfGroup(g).map((s) => rowFrame(s, phone))}</ul></div>`;
  return html`<section class="set-card acc-card keys-card" id="acc-keys" aria-labelledby="acc-h-keys" tabindex="-1"><div data-region="keys-top"></div>${KEY_GROUPS.map(group)}<div data-region="signins"></div></section>`;
}

function topRegion(state, { phone }) {
  const section = state.keys;
  const note = phone ? html`<p class="set-note" data-tone="info">${K.phoneLine}</p>` : html`<p class="set-intro">${K.intro}</p>`;
  const refresh = phone ? '' : html`<div class="acc-act">${button({ act: 'refresh', fid: 'keys-refresh', label: K.refresh, small: true, locked: state.busy !== null })}</div>`;
  const reading = section.status === 'idle' || section.status === 'loading' ? html`<p class="acc-state" role="status">${K.loading}</p>` : '';
  const failed = section.status === 'failed' ? partLine(section, { words: K.readFailed, id: 'keys' }) : '';
  return html`<div class="acc-head"><h3 id="acc-h-keys">${K.title}</h3></div>${note}${refresh}${reading}${failed}${messageView(state.message, 'group')}`;
}

function rowRegion(slot, state, { phone }) {
  const w = K.names[slot];
  const data = state.keys.data;
  const st = slotState(data, slot);
  const day = st === 'saved' && data.slots[slot].day ? html` <span class="set-hint">${fill(K.savedOn, { day: data.slots[slot].day })}</span>` : '';
  const head = html`<p class="key-state">${chip(STATE_TONE.get(st), K.state[st])}${day}</p>`;
  const note = st === 'unreadable' ? html`<p class="set-hint" data-tone="warn">${K.unreadableNote}</p>` : '';
  const message = messageView(state.message, slot);
  if (phone || !data) return html`${head}${message}`;
  const locked = state.busy !== null;
  const at = state.busy === slot;
  const extra = (aria) => html` data-name="${slot}" aria-label="${fill(aria, { name: w.label })}"`;
  const may = st === 'saved' || st === 'unknown'; // a slot that may hold a key: replace and remove (each with a confirm)
  const buttons = html`${REMOVE_ONLY.includes(slot) ? '' : may
    ? button({ act: 'replace', fid: `key-replace:${slot}`, label: K.replace, small: true, locked, busy: at, extra: extra(K.replaceAria) })
    : button({ act: 'save', fid: `key-save:${slot}`, label: K.save, small: true, locked, busy: at, extra: extra(K.saveAria) })}${st === 'missing'
    ? '' : button({ act: 'remove', fid: `key-remove:${slot}`, label: K.remove, small: true, locked, busy: at, extra: extra(K.removeAria) })}`;
  const c = state.confirm?.name === slot ? state.confirm : null;
  const sure = !c ? '' : c.kind === 'replace'
    ? confirmView({ kind: 'replace', title: fill(K.replaceTitle, { name: w.label }), body: K.replaceBody, confirmLabel: K.replaceConfirm, part: 'key' })
    : confirmView({ kind: 'remove', title: fill(K.removeTitle, { name: w.label }), body: K.removeBody, confirmLabel: K.removeConfirm, part: 'key' });
  return html`${head}${note}<div class="acc-act">${buttons}</div>${sure}${message}`;
}

function signInsRegion(state) {
  const data = state.keys.data;
  const rows = SIGN_INS.map((name) => {
    const st = data ? data.signIns[name] : 'unknown';
    return html`<li><span>${K.signIns.names[name]}</span> ${chip(SIGN_IN_TONE.get(st), K.signIns[st])}</li>`;
  });
  return html`<div class="key-signins"><h4>${K.signIns.title}</h4><p class="set-hint">${K.signIns.note}</p><ul class="acc-steps">${rows}</ul></div>`;
}

/**
 * Every region's markup from the controller's state: { [region]: markup }. `phone` = this page may not change anything (no button; the frame has
 * no field either).
 */
export function keyRegionViews(state, { phone = false } = {}) {
  const ctx = { phone };
  return Object.freeze({
    'keys-top': topRegion(state, ctx),
    ...Object.fromEntries(KEY_SLOTS.map((s) => [`row-${s.name}`, rowRegion(s.name, state, ctx)])),
    signins: signInsRegion(state),
  });
}
