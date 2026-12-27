// Post, "Before it goes out": one paper slip. Closed it reads as sentences; open, each control stands where its sentence is; read only it
// stays sentences. Pure: model in, markup out.
import { html } from '../../core/html.js';
import { fmt } from '../../strings/en.js';
import { BG } from '../../strings/en.post-details.js';
import { CTA_KINDS, LIMITS, aiFacts, changes, conflicts, listNames, namedInWords, paidLineIn, paidState, paidWrong, savedDetails, spokenEnd, summary, tagSize, values, whatOf, stillOpen } from './details.model.js';

const off = (on) => (on ? '' : html` disabled`);
const gone = (yes) => (yes ? html` hidden` : ''); // drawn always, so typing can show and hide it without drawing the slip again
const held = (busy) => (busy ? html` readonly` : '');

const part = (title, body) => html`<section class="bg-part"><h4>${title}</h4>${body}</section>`;

/** A yes or no on one line: the switch with its words, or (forced and on, or read only) the sentence alone. */
function answer({ name, label, value, locked, help, busy, lock }) {
  const L = BG.labels;
  const says = html`<p class="bg-help">${help}</p>`;
  if (lock) return html`<p class="bg-line">${label}: <b>${value ? L.yes : L.no}</b></p>`;
  if (locked) return html`<div class="bg-answer"><p class="bg-line">${label}</p><p class="bg-fixed">${locked}</p></div>${says}`;
  return html`<div class="bg-answer"><p class="bg-line" id="bg-l-${name}">${label}</p><button type="button" class="tg${value ? ' on' : ''}" role="switch" aria-checked="${value ? 'true' : 'false'}" data-bg="${name}" aria-labelledby="bg-l-${name}"${off(!busy)}><span class="trk" aria-hidden="true"></span>${value ? L.yes : L.no}</button></div>${says}`;
}

/** Where both labels must be on and one is not, the switch that is off is there even for a platform this video does not go to. */
function labels({ pkg, on, v, saved, busy, lock }) {
  const L = BG.labels;
  const facts = aiFacts(pkg);
  const what = whatOf(facts);
  const fixed = (name) => (facts.forced && saved[name] ? fmt(L.locked, { what }) : '');
  const short = facts.forced && !(saved.yt && saved.meta);
  const tube = on.youtube || (short && !saved.yt);
  const metaKeys = on.meta.length || !(short && !saved.meta) ? on.meta : ['instagram'];
  const meta = listNames(metaKeys);
  return part(L.title, html`<p class="bg-fact">${what ? fmt(L.facts, { what }) : L.noFacts}</p>
${tube ? answer({ name: 'yt', label: L.yt, value: v.yt, locked: fixed('yt'), help: L.ytHelp, busy, lock }) : ''}
${metaKeys.length ? answer({ name: 'meta', label: fmt(L.meta, { names: meta }), value: v.meta, locked: fixed('meta'), help: metaKeys.length > 1 ? `${L.metaHelp} ${L.metaBoth}` : L.metaHelp, busy, lock }) : ''}`);
}

/** The paper labels, one per tag. Drawn again alone when a tag goes on or off, so the box he types in stays. */
export function tagListView(tags, { lock = false, busy = false } = {}) {
  if (!tags.length) return html`<p class="bg-none">${BG.tags.none}</p>`;
  const cut = (t, i) => (lock ? '' : html`<button type="button" class="bg-untag" data-bg="untag" data-i="${i}" aria-label="${fmt(BG.tags.remove, { tag: t })}"${off(!busy)}><span aria-hidden="true">&#215;</span></button>`);
  return html`<ul class="bg-tags">${tags.map((t, i) => html`<li class="bg-tag${lock ? ' still' : ''}"><span>${t}</span>${cut(t, i)}</li>`)}</ul>`;
}

export const tagCount = (tags) => fmt(BG.tags.count, { n: tags.length, size: tagSize(tags) });

function tagsPart({ v, tagText, tagSay, busy, lock }) {
  const T = BG.tags;
  if (lock) return part(T.title, tagListView(v.tags, { lock: true }));
  const full = v.tags.length >= LIMITS.tags;
  return part(T.title, html`<p class="bg-help" id="bg-tag-help">${T.help}</p>
<div id="bg-tag-list">${tagListView(v.tags, { busy })}</div>
<p class="bg-help bg-count" id="bg-tag-count">${tagCount(v.tags)}</p>
<label class="fl" for="bg-tag">${T.add}</label><input class="in bg-add" id="bg-tag" data-field="tagText" value="${tagText}" autocomplete="off" aria-describedby="bg-tag-help bg-tag-count bg-tag-say"${held(busy)}>
<p class="bg-help bad" id="bg-tag-say">${tagSay || (full ? T.full : '')}</p>`);
}

/** What a viewer reads about a partner, with the switch and the name as they stand: "Viewers see" only when the words say it. */
export function paidLine({ pkg, on: all, sent = [], v, lock = '' }) {
  const P = BG.paid;
  const open = stillOpen(all, sent);
  const on = open.youtube || open.meta.length > 0 ? open : all; // nothing left to reach: what stands in the words
  const stands = paidLineIn(pkg, on);
  if (!v.paid) {
    if (!stands) return P.seeNone;
    return savedDetails(pkg).partner ? P.taken : fmt(P.stillSays, { line: stands });
  }
  const name = v.partner.trim().replace(/\s+/g, ' ');
  if (!namedInWords(pkg, on, name)) {
    if (lock) return P.notThere;
    return name && name !== savedDetails(pkg).partner ? `${P.notYet} ${P.onSave}` : P.notYet;
  }
  const places = [on.youtube && P.inDescription, on.meta.length > 0 && fmt(P.inCaption, { names: listNames(on.meta) })].filter(Boolean);
  return fmt(P.see, { name, places: places.join(' and ') });
}

/** The one press that sets the words right: write the line, or take a left over one out. Nothing when they already are. */
function paidFix({ pkg, v, saved, draft, busy }) {
  const P = BG.paid;
  const left = !v.paid && !saved.partner && paidState(pkg).stray !== null;
  if (!left && !(v.paid && paidWrong(pkg))) return '';
  if (draft.writeLine) return html`<p class="bg-help">${left ? P.taken : P.written}</p>`;
  return html`<button type="button" class="btn sm" data-bg="write-line"${off(!busy)}>${left ? P.takeOut : P.write}</button>`;
}

function paidPart({ pkg, on, sent, v, saved, draft, busy, lock }) {
  const P = BG.paid;
  const says = paidLine({ pkg, on, sent, v, lock });
  if (lock) return part(P.title, html`<p class="bg-line">${says}</p>`);
  return part(P.title, html`<div class="bg-answer"><p class="bg-line" id="bg-l-paid">${P.ask}</p><button type="button" class="tg${v.paid ? ' on' : ''}" role="switch" aria-checked="${v.paid ? 'true' : 'false'}" data-bg="paid" aria-labelledby="bg-l-paid"${off(!busy)}><span class="trk" aria-hidden="true"></span>${v.paid ? BG.labels.yes : BG.labels.no}</button></div>
${v.paid ? html`<label class="fl" for="bg-partner">${P.name}</label><input class="in" id="bg-partner" data-field="partner" value="${v.partner}" maxlength="${LIMITS.partner}" autocomplete="off"${held(busy)}>` : ''}
<p class="bg-help" id="bg-paid-see">${says}</p>${v.paid ? html`<p class="bg-help">${fmt(P.byHand, { names: listNames([...(on.youtube ? ['youtube'] : []), ...on.meta]) })}</p>` : ''}${paidFix({ pkg, v, saved, draft, busy })}`);
}

function coverPart({ v, finished, busy, lock }) {
  const C = BG.cover;
  const said = html`<p class="bg-line">${v.cover ? html`<q>${v.cover}</q>` : C.none}</p>`;
  if (lock) return part(C.title, said);
  if (finished) return part(C.title, html`${said}<p class="bg-help">${C.finished}</p>`);
  return part(C.title, html`<label class="fl" for="bg-cover">${C.label}</label><input class="in" id="bg-cover" data-field="cover" value="${v.cover}" maxlength="${LIMITS.cover}" autocomplete="off" aria-describedby="bg-cover-help"${held(busy)}><p class="bg-help" id="bg-cover-help">${C.help}</p>`);
}

function ctaPart({ pkg, v, busy, lock }) {
  const C = BG.cta;
  const spoken = spokenEnd(pkg);
  const said = spoken ? html`<p class="bg-help">${fmt(C.spoken, { line: spoken })}</p>` : '';
  if (lock) return part(C.title, html`<p class="bg-line">${v.ctaText ? html`<q>${v.ctaText}</q> (${C.kinds[v.ctaKind] ?? v.ctaKind})` : C.none}</p>${said}`);
  const kinds = CTA_KINDS.map((k) => html`<option value="${k}"${k === v.ctaKind ? html` selected` : ''}>${C.kinds[k]}</option>`);
  return part(C.title, html`${said}<div class="bg-cta"><div><label class="fl" for="bg-ctaText">${C.text}</label><textarea class="in" id="bg-ctaText" data-field="ctaText" rows="2" maxlength="${LIMITS.cta}" autocomplete="off" aria-describedby="bg-cta-help"${held(busy)}>${v.ctaText}</textarea></div><div><label class="fl" for="bg-ctaKind">${C.kind}</label><select class="in" id="bg-ctaKind" data-field="ctaKind"${off(!busy)}>${kinds}</select></div></div><p class="bg-help" id="bg-cta-help">${C.help}</p>`);
}

/** One value in words, for the choice between the saved one and his. */
function told(field, v) {
  if (field === 'yt' || field === 'meta') return v[field] ? BG.labels.yes : BG.labels.no;
  if (field === 'ctaKind') return BG.cta.kinds[v.ctaKind] ?? (v.ctaKind || BG.other.none);
  const words = field === 'partner' ? (v.paid ? v.partner.trim() : '') : v[field];
  return words ? `"${words}"` : BG.other.none;
}

/** Fields whose saved value moved while he was editing: both values, and he chooses. */
function choices({ v, saved, other, busy }) {
  if (!other.length) return '';
  const O = BG.other;
  const press = (name, field, words) => html`<button type="button" class="btn sm" data-bg="${name}" data-f="${field}"${off(!busy)}>${words}<span class="sr">: ${O.labels[field]}</span></button>`;
  return html`<div class="bg-other" role="alert"><p><b>${O.title}</b></p>${other.map((f) => html`<div class="bg-choice"><p class="bg-line">${O.labels[f]}</p><p>${fmt(O.saved, { saved: told(f, saved) })}</p><p>${fmt(O.mine, { mine: told(f, v) })}</p><div class="acts">${press('keep-mine', f, O.keep)}${press('use-saved', f, O.use)}</div></div>`)}</div>`;
}

const box = (title, lines, buttons) => html`<div class="confirm" role="alert" tabindex="-1" data-hold="bg"><b>${title}</b>${lines.map((l) => html`<span>${l}</span>`)}<div class="acts">${buttons}</div></div>`;

function question(step, ask) {
  if (step === 'warn') return box(BG.ask.title, ask, html`<button type="button" class="btn sm k" data-bg="confirm">${BG.ask.yes}</button><button type="button" class="btn sm" data-bg="save-cancel">${BG.ask.no}</button>`);
  if (step === 'leave') return box(BG.leave.title, [BG.leave.why], html`<button type="button" class="btn sm k" data-bg="leave-cancel">${BG.leave.no}</button><button type="button" class="btn sm" data-bg="leave-go">${BG.leave.yes}</button>`);
  return '';
}

/**
 * on = platformsOf(); draft = the fields he touched; open = he opened it; lock = why nothing can change ('' = it can); part = a note about a
 * platform that already has the video; finished = the video is a finished reel; step = 'edit' | 'warn' | 'leave'; ask = the warn lines.
 */
export function slipView({ pkg, on, sent = [], exportOnly = false, draft = {}, base = {}, open = false, lock = '', partly = '', finished = false, goes = null, out = false, step = 'edit', ask = [], busy = false, error = '', stale = false, tagText = '', tagSay = '' }) {
  const dirty = !lock && (changes(pkg, draft).length > 0 || tagText.trim() !== '');
  // out = every platform has it: a record of how it went out, with nothing to press.
  const shown = !out && (open || dirty || step !== 'edit');
  const { lines, warnings } = summary(pkg, on, sent, goes);
  const toggle = html`<button type="button" class="btn sm" data-bg="toggle"${gone(dirty || step !== 'edit')} aria-expanded="${shown ? 'true' : 'false'}" aria-controls="bg-more">${shown ? BG.close : lock ? BG.see : BG.open}<span class="sr"> ${BG.about}</span></button>`;
  const v = values(pkg, lock ? {} : draft);
  const other = lock ? [] : conflicts(pkg, { draft, base });
  const all = { pkg, on, sent, v, draft, busy, lock, finished, tagText, tagSay, other, saved: values(pkg) };
  const save = html`<button type="button" class="btn sm k" data-bg="save"${off(dirty && !busy && !other.length)}>${busy ? BG.saving : BG.save}</button>`;
  const foot = lock ? '' : html`<div class="bg-foot">${error ? html`<p class="say bad" role="alert">${error}</p>` : ''}${stale ? html`<button type="button" class="btn sm" data-bg="reload"${off(!busy)}>${BG.reload}</button>` : ''}${question(step, ask)}${step === 'edit' ? html`<div class="bg-acts">${save}<button type="button" class="btn sm" data-bg="undo"${gone(!dirty)}${off(!busy)}>${BG.undo}</button></div>` : ''}</div>`;
  return html`<div class="bg-head"><h3 id="bg-h">${out ? BG.outTitle : BG.title}</h3>${out ? '' : toggle}</div>
<div class="bg-sum">${lines.map((l) => html`<p>${l}</p>`)}</div>${exportOnly ? html`<p class="bg-note">${BG.exportOnly}</p>` : ''}${warnings.map((w) => html`<p class="bg-warn">${w}</p>`)}${lock && !out ? html`<p class="bg-note">${lock}</p>` : ''}${lock && error ? html`<p class="say bad" role="alert">${error}</p>` : ''}${!lock && partly ? html`<p class="bg-note">${partly}</p>` : ''}${lock ? '' : html`<p class="bg-unsaved"${gone(!dirty)}>${BG.unsaved}</p>`}
${shown ? html`<div id="bg-more"><div class="bg-form"${step === 'edit' ? '' : html` inert`}>${choices(all)}${labels(all)}${on.youtube ? tagsPart(all) : ''}${paidPart(all)}${coverPart(all)}${ctaPart(all)}</div>${foot}</div>` : ''}`;
}
