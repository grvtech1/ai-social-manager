// App v5 (UI3 parity, slice A): the Settings screen as markup. Pure: model in, markup out (core/html.js escapes every value). One generic
// control per field kind, drawn from the older field definitions; the names and hints are the older screens' own words (STRINGS.settingsB),
// the frame of the page is in strings/en.settings.js. Nothing here carries a style attribute (the CSP blocks it). A phone gets words only.
import { html, raw } from '../../core/html.js';
import { fmt } from '../../strings/en.js';
import { settings as W } from '../../strings/en.settings.js';
import { OLDER } from '../../strings/en.older.js';
import { returnWords as RW } from '../../strings/en.return.js';
import { backLabel } from '../../core/return-target.js';
import { STRINGS as V2 } from '../../../v2/strings/en.js';
import { linked, uiHref } from '../../ui/text-links.js';
import { aiWords, aiOptionLabel } from './ai.words.js';
import { systemWords, systemOptionLabel } from './system.words.js';
import { system as SYS } from '../../strings/en.system.js';
import { ai as AI } from '../../strings/en.ai.js';
import { opsRoutines as RT } from '../../strings/en.ops-routines.js';
import { brief as BRIEF } from '../../strings/en.brief.js';
import { timeText } from '../../core/clock.js';
import { DRAWER, GROUPS, LIVE_GROUPS, GLOBAL_SWITCHES, valueNow, isShown, formatControl } from './settings.model.js';

const T = V2.settingsB;
const plural = (n, forms) => fmt(forms[n === 1 ? 'one' : 'other'], { n });
const flag = (name, on) => (on ? raw(` ${name}`) : '');

export const idFor = (path) => `set-${String(path).replace(/[^a-z0-9]+/gi, '-')}`;
// The first edit says who reads his words on a line of its own (needs.page.js), so its help is only the first sentence here.
const HERE = new Map([['aiEdit.firstEdit', { ...T.f['aiEdit.firstEdit'], hint: W.firstEdit }]]);
export const fieldWords = (path) => HERE.get(path) ?? T.f[path] ?? aiWords(path) ?? systemWords(path) ?? { label: path }; // the AI fields' words are the older AI screen's (ai.words.js)
// Own names only: a saved value such as 'constructor' must not find a function on the object's prototype.
export const optionLabel = (path, value) => {
  const names = Object.hasOwn(T.opt, path) ? T.opt[path] : null;
  return names && Object.hasOwn(names, value) ? names[value] : aiOptionLabel(path, value) ?? systemOptionLabel(path, value) ?? String(value);
};

/** The sentence of an error key for one field ("Enter a number from 0.7 to 1.4."). */
export const errorText = (code, def = {}) => fmt(T.errors[code] ?? SYS.errors[code] ?? T.errors.number, { min: def.min ?? def.lineMin, max: def.max ?? def.lineMax, ...def.limits });

const hintAt = (id, hint, tag = 'p') => (hint ? html`<${raw(tag)} class="set-hint" id="${id}-hint">${hint}</${raw(tag)}>` : '');
const describedBy = (id, hint, extra = '') => { const ids = [hint ? `${id}-hint` : '', extra].filter(Boolean).join(' '); return ids ? html` aria-describedby="${ids}"` : ''; };
const labelFor = (id, text) => html`<label class="set-label" for="${id}">${text}</label>`;

function textControl(def, value, id, w) {
  const text = formatControl(def.kind, value);
  if (def.kind === 'textarea' || def.kind === 'lines') {
    return html`${labelFor(id, w.label)}<textarea class="set-in" id="${id}" rows="4"${describedBy(id, w.hint)}>${text}</textarea>${hintAt(id, w.hint)}`;
  }
  const number = def.kind === 'number';
  const extra = number ? html`${def.min === undefined ? '' : html` min="${def.min}"`}${def.max === undefined ? '' : html` max="${def.max}"`} step="${def.step ?? (def.int ? 1 : 'any')}" inputmode="${def.int ? 'numeric' : 'decimal'}"` : def.max !== undefined ? html` maxlength="${def.max}"` : '';
  return html`${labelFor(id, w.label)}<input class="set-in" id="${id}" type="${def.kind}" value="${text}"${extra}${describedBy(id, w.hint)}>${hintAt(id, w.hint)}`;
}

function selectControl(def, value, id, w) {
  const known = def.options.includes(value);
  const odd = !known && value !== undefined && value !== null && value !== '' ? html`<option value="${value}" selected>${String(value)}</option>` : '';
  const options = def.options.map((v) => html`<option value="${v}"${flag('selected', v === value)}>${optionLabel(def.path, v)}</option>`);
  return html`${labelFor(id, w.label)}<select class="set-in" id="${id}"${describedBy(id, w.hint)}>${odd}${options}</select>${hintAt(id, w.hint)}`;
}

/** A group of choices: radio buttons (one pick) or checkboxes (any of them) inside a fieldset with a legend. */
function choiceControl(def, value, id, w) {
  const many = def.kind === 'multi';
  const picked = new Set(many ? (Array.isArray(value) ? value : []) : [value]);
  const items = def.options.map((v) => html`<label class="set-opt"><input type="${many ? 'checkbox' : 'radio'}" name="${def.path}" value="${v}"${flag('checked', picked.has(v))}><span>${optionLabel(def.path, v)}</span></label>`);
  return html`<fieldset class="set-seg"${describedBy(id, w.hint)}><legend class="set-label">${w.label}</legend><div class="set-seg-row">${items}</div>${hintAt(id, w.hint)}</fieldset>`;
}

function switchControl(def, value, id, w) {
  const on = value === true;
  const all = GLOBAL_SWITCHES.includes(def.path); // a switch that acts on every video says so, in one line
  const allLine = all ? html`<span class="set-hint set-all" id="${id}-all">${W.allVideos}</span>` : '';
  return html`<div class="set-sw"><div class="set-sw-text"><span class="set-label" id="${id}-l">${w.label}</span>${hintAt(id, w.hint, 'span')}${allLine}</div><button type="button" class="tg${on ? ' on' : ''}" role="switch" id="${id}" aria-checked="${on ? 'true' : 'false'}" aria-labelledby="${id}-l"${describedBy(id, w.hint, all ? `${id}-all` : '')}><span class="trk" aria-hidden="true"></span><span class="tg-w">${on ? W.on : W.off}</span></button></div>`;
}

function colourControl(def, value, id, w) {
  // No valid saved colour: the picker shows the browser's own colour but the page says "Not set", and nothing is written until one is picked.
  const hex = /^#[0-9a-f]{6}$/i.test(String(value)) ? String(value) : null;
  return html`${labelFor(id, w.label)}<div class="set-colour"><input class="set-pick" id="${id}" type="color"${hex ? html` value="${hex}"` : ''}${describedBy(id, w.hint)}><code class="set-hex">${hex ?? W.notSet}</code></div>${hintAt(id, w.hint)}`;
}

const CONTROL = Object.freeze({ select: selectControl, seg: choiceControl, multi: choiceControl, switch: switchControl, color: colourControl });

/** What a phone shows for a value: words, never a control. */
export function readOnlyText(def, value) {
  if (def.kind === 'switch') return value === true ? W.on : W.off;
  if (def.kind === 'select' || def.kind === 'seg') return value === undefined || value === null || value === '' ? '—' : optionLabel(def.path, value);
  if (def.kind === 'multi') return Array.isArray(value) && value.length ? value.map((v) => optionLabel(def.path, v)).join(', ') : '—';
  return (def.kind === 'time' ? timeText(value) : '') || formatControl(def.kind, value) || '—'; // a time reads the same everywhere: 6:30 pm
}

/** A routine that he can also start by hand says where, under the setting that starts it by itself. */
const BY_HAND = new Map([['production.autoDraftDaysAhead', ['scripts', RT.scripts.button]], ['export.weeklyBundle', ['week', RT.week.button]]]);
function byHand(path) {
  const [part, text] = BY_HAND.get(path) ?? [];
  return part ? html`<p class="set-hint"><a href="#/settings/operations?field=${part}">${text}</a></p>` : '';
}

/** One setting: the control (or, with readOnly, its name and value as words), tied to its label, hint and error line. `hidden` = it waits on another choice. */
export function controlView(def, value, { hidden = false, readOnly = false } = {}) {
  // the morning phone message's switch: the same words can be read here (ui/brief.sheet.js answers the press)
  const read = def.path === 'notifications.dailyBrief' ? html`<button type="button" class="tlink set-read" data-brief>${BRIEF.read}</button>` : '';
  const id = idFor(def.path);
  const w = fieldWords(def.path);
  const attrs = html`data-path="${def.path}" data-kind="${def.kind}"${flag('hidden', hidden)}`;
  if (readOnly || def.fileOnly) { // words, never a box: a phone sees every setting so, and a setting only the laptop's own file may change says so (AI: the address of the AI on this PC)
    const note = def.fileOnly ? html`<span class="set-hint set-ro-note">${AI.fileOnly}</span>` : '';
    return html`<div class="set-ro" ${attrs}><span class="set-ro-l">${w.label}</span><span class="set-ro-v">${readOnlyText(def, value)}</span>${note}${read}</div>`;
  }
  const inner = (CONTROL[def.kind] ?? textControl)(def, value, id, w);
  return html`<div class="set-ctl" ${attrs}>${inner}${read}${byHand(def.path)}${def.path === 'production.voice.provider' ? needSlot('voice') : ''}${def.path === 'aiEdit.firstEdit' ? html`<p class="set-hint">${linked(W.firstEditAlways)}</p><p class="set-hint" data-reader></p>` : ''}<p class="set-err" id="${id}-err" hidden></p></div>`;
}

/** Where a choice that cannot work yet says what is missing (needs.page.js fills it; empty = nothing is missing, or it is not known). */
const needSlot = (id) => html`<div class="set-need" data-need="${id}" hidden></div>`;
const NEEDS_AT = new Map([['system-cloud', 'kaggle'], ['system-clips', 'kaggle']]);

export const cardTitle = (card) => card.title ?? W.titles[card.id] ?? T.tabs[card.section][card.tab];

/** A card = one older tab: its fields in order, then the optional ones ("more") in a fold that opens by itself when one of them has a change. */
export function cardView(card, { store, readOnly = false }) {
  const shownNow = (d) => isShown(d, (p) => valueNow(store, p));
  const edits = store.entries();
  // A page that turned read-only after a change was typed still shows what was typed (as words); an editable page shows the saved value.
  const draw = (d) => controlView(d, readOnly ? valueNow(store, d.path) : store.baselineValue(d.path), { hidden: !shownNow(d), readOnly });
  const main = card.defs.filter((d) => d.level !== 'more');
  const more = card.defs.filter((d) => d.level === 'more');
  const moreShown = more.filter(shownNow);
  const open = moreShown.some((d) => edits.has(d.path));
  const waits = card.defs.length > 0 && card.defs.every((d) => d.showIf);
  const note = waits ? html`<p class="set-note" data-when-empty${flag('hidden', card.defs.some(shownNow))}>${W.autoOnly} <button type="button" class="tlink" data-find="publishing.mode">${W.autoOpen}</button></p>` : '';
  const fold = more.length ? html`<details class="set-more"${flag('open', open)}${flag('hidden', moreShown.length === 0)}><summary>${fmt(W.more, { n: moreShown.length })}</summary><div class="set-fields">${more.map(draw)}</div></details>` : '';
  const id = `set-c-${card.id}`;
  const sub = card.sub ? html`<p class="set-hint set-card-sub">${card.sub}</p>` : '';
  const ops = card.ops ? html`<p class="set-ops"><a class="tlink" href="#/settings/operations?field=${card.opsPart}">${card.ops}</a></p>` : ''; // the buttons of this card stand in Backups and repairs
  const need = !readOnly && NEEDS_AT.has(card.id) ? needSlot(NEEDS_AT.get(card.id)) : '';
  const sample = card.id === 'voice-captions' ? html`<div data-caption-sample></div>` : card.id === 'brand-look' && !readOnly ? html`<div data-colour-sample></div>` : ''; // drawn by sample.page.js
  return html`<section class="set-card" aria-labelledby="${id}"><h3 id="${id}" tabindex="-1">${cardTitle(card)}</h3>${sub}${need}${note}${sample}<div class="set-fields">${main.map(draw)}</div>${fold}${ops}</section>`;
}

// A live group leaves a slot at the top of its panel: its own file draws what is not a field (the stop and the pauses; the AI chooser and switches).
const SLOT_CLASS = new Map([['safety', 'saf-slot'], ['ai', 'ai-slot'], ['accounts', 'acc-slot'], ['personal', 'per-slot'], ['operations', 'ops-slot']]);
const keysSlot = html`<div class="keys-slot" data-slot="keys"></div>`; // the Accounts group has a second slot, for its keys
const liveSlot = (group) => (LIVE_GROUPS.includes(group.id) ? html`<div class="${SLOT_CLASS.get(group.id) ?? ''}" data-slot="${group.id}"></div>${group.id === 'accounts' ? keysSlot : ''}` : '');
// A part that is not a setting sits between two cards of its group: the Series list (System) goes after the Research card (series.page.js draws it).
const SLOT_AFTER = new Map([['system-research', html`<div class="ser-slot" data-slot="series"></div>`], ['voice-reel', html`<div data-slot="reel-check"></div>`], ['voice-captions', html`<div data-slot="word-fixes"></div>`]]); // and the 3D check after its switch (reel-check.page.js)
const aboutView = (id, readOnly) => (W.about[id] && !readOnly ? html`<p class="set-about">${W.about[id]}</p>` : '');
const MANY = 4; // a sheet with this many parts names them under its title
/** One line of plain links under the title of a long sheet: each leads to one part of it. The address stays (settings.page.js moves the page and the focus). */
function jumpsView(group) {
  const parts = W.jumps[group.id] ?? group.cards.map((c) => [`set-c-${c.id}`, cardTitle(c)]);
  return parts.length < MANY ? '' : html`<ul class="set-jumps" aria-label="${W.jumpsLabel}">${parts.map(([id, label]) => html`<li><button type="button" class="tlink" data-jump="${id}">${label}</button></li>`)}</ul>`;
}
/** The AI section asks one thing: who writes. Everything else of it is behind one fold (the switches and the free AIs in a slot of their own). */
const aiPanel = (group, ctx) => html`${liveSlot(group)}<details class="set-fold" id="ai-more"><summary><span class="fold-w"><b>${AI.fold.title}</b><span class="set-hint">${AI.fold.inside}</span></span></summary>${aboutView('ai', ctx.readOnly)}<div class="ai-slot" data-slot="ai-more"></div>${group.cards.map((c) => cardView(c, ctx))}</details>`;
const panelView = (group, ctx, current) => html`<section class="set-panel" id="set-p-${group.id}" aria-labelledby="set-g-${group.id}"${flag('hidden', group.id !== current)}><h2 id="set-g-${group.id}" tabindex="-1">${W.groups[group.id]}</h2>${group.id === 'ai' ? aiPanel(group, ctx) : html`${jumpsView(group)}${aboutView(group.id, ctx.readOnly)}${liveSlot(group)}${group.cards.map((c) => html`${cardView(c, ctx)}${SLOT_AFTER.get(c.id) ?? ''}`)}`}</section>`;

const here = (on) => (on ? raw(' aria-current="true"') : '');
const slip = (id, current) => html`<li><button type="button" class="set-go" data-go="${id}" aria-controls="set-p-${id}"${here(id === current)}><b>${W.groups[id]}</b><span>${W.inside[id]}</span></button></li>`;

/** The drawer: index cards behind three dividers. Buttons, not links, so opening another card keeps what has been typed. The first card is the page as it opens. */
export const navView = (current) => html`<nav class="set-nav" aria-label="${W.sectionsLabel}"><ul class="set-first"><li><button type="button" class="set-go" data-go="" aria-controls="set-start"${here(current === null)}><b>${W.start}</b></button></li></ul>${DRAWER.map((d) => html`<h2 class="set-div" id="set-d-${d.id}">${W.drawer[d.id]}</h2><ul aria-labelledby="set-d-${d.id}">${d.groups.map((id) => slip(id, current))}</ul>`)}</nav>`;

const problemNames = (problems) => [...new Set(problems.map((p) => {
  if (!p?.path) return T.page.allSettings;
  const area = String(p.path).split('.')[0];
  return T.f[p.path]?.label ?? systemWords(p.path)?.label ?? (Object.hasOwn(T.page.areas, area) ? T.page.areas[area] : T.page.otherSetting);
}))];

/** "Some saved settings were not valid ...", naming them in plain words once each; nothing when there are none. */
export const problemsNote = (problems) => (Array.isArray(problems) && problems.length
  ? html`<p class="set-note" data-tone="warn">${fmt(T.page.problems, { list: problemNames(problems).join(', ') })}</p>` : '');

/**
 * The save bar and the status line (what happened to the last save). `status`: { text, tone: ok | error }. While something is unsaved the bar holds
 * the count, the two buttons and, under them, the status (one small bar, so it never hides much of the page). With nothing unsaved the status is
 * one quiet line. A read-only page has no buttons at all, whatever is waiting: only the status line.
 * `elsewhere` = the section the changes stand in, while a section that works at once is open: one line instead of the bar.
 * `back` (an accepted return target): a second button, Save and go back, next to Save.
 */
export function barView({ count = 0, status = null, readOnly = false, back = null, busy = false, elsewhere = null }) {
  const off = busy ? html` disabled aria-busy="true"` : '';
  const line = status ? html`<p class="set-status" id="set-status" tabindex="-1" data-tone="${status.tone}">${status.text}</p>` : '';
  if (readOnly || !Number.isInteger(count) || count <= 0) return line;
  if (elsewhere) return html`${line}<p class="set-elsewhere">${plural(count, W.bar.elsewhere)} <button type="button" class="tlink" data-go="${elsewhere}">${W.bar.goThere}</button></p>`; // this section works at once: no Save here
  return html`<div class="set-savebar" role="region" aria-label="${W.bar.region}"><p class="set-count">${plural(count, W.bar.unsaved)}</p><div class="set-act"><span class="set-keys">${W.bar.keys}</span><button type="button" class="btn" data-act="discard"${off}>${plural(count, W.bar.discard)}</button>${back ? html`<button type="button" class="btn" data-act="save-back"${off}>${RW.saveGo}</button>` : ''}<button type="button" class="btn k" data-act="save"${off}>${W.bar.save}</button></div>${line}</div>`;
}

export const loadingView = () => html`<div class="wrap"><p class="board-state" role="status">${W.loading}</p></div>`;
/** The failed state: one sentence and, unless trying again cannot help (`retry: false`), a Try again button; with a return target, the way back too. */
export const failedView = (message, { retry = true, back = null } = {}) => html`<div class="wrap"><div class="board-state" role="alert"><span>${message}</span>${retry ? html`<button type="button" class="btn sm" data-act="retry">${W.retry}</button>` : ''}</div>${backLine(back)}</div>`;

/** The one plain line that leads back to where he came from (a blocked shot), in the focus order right after the title. Nothing without an accepted target. */
export const backLine = (back) => (back ? html`<p class="set-back"><a class="tlink" id="set-back" href="${back.hash}">${backLabel(back)}</a></p>` : '');

const olderLine = html`<p class="set-older"><b>${W.olderTitle}</b> ${W.olderHelp} <a class="tlink" href="${`${uiHref(2)}&to=settings`}">${W.olderLink}</a> ${OLDER.stays}</p>`;

/**
 * The whole screen: heading with the line that says what is true now, the search, the drawer, the start (six notes) or the sheet of the open section, the
 * bar slot and two live lines. `current` = the open section, or null for the start. `data-open` lets a phone show either the drawer or the open sheet.
 */
export function pageView(model, { current = null, back = null } = {}) {
  const ctx = { store: model.store, readOnly: model.readOnly };
  const note = model.readOnly ? html`<p class="set-note" data-tone="info">${W.phoneLine}</p>` : '';
  return html`<div class="wrap set-page" data-screen="settings" data-open="${current ?? ''}"><header class="set-head"><h1 id="set-h">${W.title}</h1><p class="set-now" id="set-now" role="status"></p>${backLine(back)}</header>${note}${problemsNote(model.problems)}<div class="set-find" id="set-find"></div><div class="set-layout">${navView(current)}<div class="set-main"><button type="button" class="set-up" data-go="">${W.back}</button><div class="set-start" id="set-start"${flag('hidden', current !== null)}><section class="set-quick" id="set-quick" aria-label="${W.start}"></section>${olderLine}</div>${GROUPS.map((g) => panelView(g, ctx, current))}</div></div><div class="set-bar" id="set-bar"></div><p class="set-live" id="set-say" role="status" aria-live="polite"></p><p class="set-live" id="set-alert" role="alert"></p></div>`;
}
