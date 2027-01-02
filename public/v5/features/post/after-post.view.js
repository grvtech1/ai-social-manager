// App v5 (UI3 D1a): the markup of the after-Post buttons inside the "Your posts" panel. Pure: model and flow state in, markup out
// (core/html.js escapes every value). No style attributes: the sizes are in css/post.css (.pa-btn is a 44 px target).
import { html } from '../../core/html.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { afterPost } from '../../strings/en.after-post.js';
import { postExtra } from '../../strings/en.post-extra.js';
import { buttonsOf, SENDS_AGAIN } from './after-post.model.js';
import { waitsForLimit } from './states.model.js';
import { CHECK_POST } from '../../strings/en.check-post.js';

const A = afterPost;
const NAME = STRINGS.post.platform;
// Try again asks too, after a lost answer (the page cannot tell if the first try arrived): the same question as Send it again.
const ASK = Object.freeze({ sendAgain: A.sendAgain, tryAgain: A.sendAgain, sendNew: A.sendNew, postedMyself: A.postedMyself, notMine: A.notMine, cancelPost: A.cancelPost });

const same = (state, a) => Boolean(state.action) && state.action.kind === a.kind && (state.action.key ?? '') === (a.key ?? '');

/** A button of a row or Export is off while a request is on its way, a question is open, or the page could not read the video after a change. */
const locked = (state) => Boolean(state.busy || state.step || state.stale);

/** Off. With a question open it is aria-disabled, so a second press still arrives (and goes to the keep button); else disabled. */
const offAttr = (state, limitedHere) => {
  if (!limitedHere && !locked(state)) return '';
  return !limitedHere && state.step && !state.stale ? html` aria-disabled="true"` : html` disabled`;
};

/** One button of a post. Off while it is locked; off with its reason next to it where a phone may not press it. */
function button(a, { state, phone, limited }, label = A.labels[a.kind], main = false) {
  const limitedHere = phone && limited.includes(a.kind);
  const why = `after-why-${a.kind}-${a.key}`;
  const attrs = html`${offAttr(state, limitedHere)}${state.busy && same(state, a) ? html` aria-busy="true"` : ''}${limitedHere ? html` aria-describedby="${why}"` : ''}`;
  return html`<button type="button" class="btn sm${main ? ' k' : ''} pa-btn" data-after="${a.kind}" data-key="${a.key}"${attrs}>${label}</button>${limitedHere ? html`<span class="d" id="${why}">${A.laptopOnly}</span>` : ''}`;
}

/**
 * A failed post: one button first (Connect again when signing in is the cause, else Try again), the others under "More". The app stopped a
 * repeat: the old video can be opened beside it.
 * More stays open while he has it open, and while one of its buttons is asking or working.
 */
function failedButtons(entry, after) {
  const list = buttonsOf(entry.act);
  const connect = entry.why.connect;
  const { hand, fix, wait } = entry.why;
  // One button, the way that works: connect, upload it himself, change what was refused, or send it again.
  const lead = connect || fix || waitsForLimit(entry.why) ? null : (hand ? list.find((a) => a.kind === 'postedMyself') : SENDS_AGAIN.includes(list[0]?.kind) ? list[0] : null) ?? null;
  const rest = list.filter((a) => a !== lead);
  const busy = rest.some((a) => same(after.state, a)) && Boolean(after.state.step || after.state.busy || after.state.error);
  const open = busy || Boolean(after.moreOpen?.includes(entry.key));
  const first = connect ? html`<a class="btn sm k pa-btn" href="#/settings/accounts">${connect}</a>` : fix ? fixButton(entry, fix, after.contentId) : lead ? button(lead, after, A.labels[lead.kind], hand || !wait) : '';
  const others = rest.length ? html`<details class="pa-more" data-key="${entry.key}"${open ? html` open` : ''}><summary>${CHECK_POST.fail.more}</summary><div class="pa">${rest.map((a) => button(a, after))}</div></details>` : '';
  const old = entry.why.link ? html`<a class="btn sm pa-btn" href="${entry.why.link}" target="_blank" rel="noopener noreferrer">${CHECK_POST.fail.repeat.open}</a>` : '';
  return first || others ? html`<div class="pa">${first}${old}${others}</div>` : '';
}

/** The change that is still possible: the Caption row, the tags under "Before it goes out", or Edit. */
function fixButton(entry, fix, contentId) {
  const words = CHECK_POST.fail.fixes[fix];
  if (fix === 'size') return html`<a class="btn sm k pa-btn" href="#/edit/${encodeURIComponent(contentId)}">${words}</a>`;
  return html`<button type="button" class="btn sm k pa-btn" data-go="${fix === 'tags' ? 'tags' : 'caption'}" data-key="${entry.key}">${words}</button>`;
}

/** The buttons under one post's line ('' when it has none, or when the page has no after-Post state). */
export function rowButtons(entry, after) {
  if (after && entry.why) return failedButtons(entry, after);
  const list = buttonsOf(entry.act);
  return after && list.length ? html`<div class="pa">${list.map((a) => button(a, after))}</div>` : '';
}

const fieldError = (state, field) => (state.error && state.field === field ? html` aria-invalid="true" aria-describedby="after-err"` : '');
const errorLine = (state) => (state.error ? html`<p class="say bad" id="after-err" role="alert">${state.error}</p>` : '');
const answer = (state, keep, go) => html`<div class="acts"><button type="button" class="btn sm pa-btn" data-after="no"${state.busy ? html` disabled` : ''}>${keep}</button><button type="button" class="btn sm k pa-btn" data-after="go"${state.busy ? html` disabled` : ''}>${go}</button></div>`;

/** The form with a day and a time (Change time, Choose a new time). */
function timeForm(state, tz) {
  const T = A.time;
  const title = state.action.kind === 'chooseTime' ? T.chooseTitle : T.changeTitle;
  return html`<div class="pa-step" role="group" aria-labelledby="after-h"><h4 id="after-h">${title}</h4><label class="fl" for="after-date">${T.day}</label><input class="in" id="after-date" type="date" value="${state.input.date}"${fieldError(state, 'date')}><label class="fl" for="after-time">${fmt(T.clock, { tz })}</label><input class="in" id="after-time" type="time" value="${state.input.time}"${fieldError(state, 'time')}><p class="d">${fmt(T.hint, { tz })}</p>${errorLine(state)}<div class="acts"><button type="button" class="btn sm k pa-btn" data-after="go"${state.busy ? html` disabled` : ''}>${T.save}</button><button type="button" class="btn sm pa-btn" data-after="no"${state.busy ? html` disabled` : ''}>${T.keep}</button></div></div>`;
}

/** The question before an action that cannot be taken back: Cancel comes first, and the page puts the focus on it. */
function question(state) {
  const words = state.action.ask ? postExtra.tryMissed : ASK[state.action.kind];
  if (!words) return '';
  const name = NAME[state.action.key] ?? '';
  const link = state.action.kind === 'postedMyself'
    ? html`<label class="fl" for="after-url">${words.field}</label><input class="in" id="after-url" type="url" value="${state.input.url}" autocomplete="off"${fieldError(state, 'url')}>`
    : '';
  return html`<section class="confirm pa-step" role="group" aria-labelledby="after-h"><b id="after-h">${fmt(words.title, { name })}</b><span>${fmt(words.say, { name })}</span>${link}${errorLine(state)}${answer(state, words.keep, fmt(words.confirm, { name }))}</section>`;
}

const exportBlock = ({ state, phone, limited }, canExport) => {
  if (!canExport) return '';
  const limitedHere = phone && limited.includes('export');
  const busy = state.busy && state.action?.kind === 'export';
  const why = 'after-why-export';
  const note = state.folder ? html`<p class="d pa-note">${A.export.folderIs} <code class="pa-folder">${state.folder}</code>. ${A.export.nothing}</p>` : '';
  return html`<div class="pa-export"><button type="button" class="btn sm pa-btn" data-after="export"${offAttr(state, limitedHere)}${busy ? html` aria-busy="true"` : ''}${limitedHere ? html` aria-describedby="${why}"` : ''}>${A.labels.export}</button>${limitedHere ? html`<span class="d" id="${why}">${A.laptopOnly}</span>` : ''}${note}</div>`;
};

/** Before any post: one "I posted it on {name} myself" button for each platform that has no post (after.manual = the offers). */
const manualBlock = (after) => (after.manual?.length ? html`<div class="pa">${after.manual.map((a) => button(a, after, fmt(A.manualFor, { name: NAME[a.key] })))}</div>` : '');

/** Under the rows: the open form or question, a failure with Try again, the hand-posted links, and Export for a manual upload. */
function outside(after) {
  const { state } = after;
  const open = state.step && state.action ? (state.step === 'time' ? timeForm(state, after.tz) : question(state)) : '';
  const failure = state.error && !state.step
    ? html`<div class="say bad pa-err" role="alert"><span>${state.error}</span>${state.failed ? html`<button type="button" class="btn sm pa-btn" data-after="repeat"${state.busy ? html` disabled` : ''}>${A.repeatLabels[state.failed.kind] ?? A.repeatLabels.tryAgain}</button>` : ''}</div>`
    : '';
  return html`${open}${failure}`;
}

/** The same, not folded: the panel that is all about uploading by hand (no post yet). */
export function afterView(after) {
  return html`${outside(after)}${manualBlock(after)}${exportBlock(after, after.canExport)}`;
}

/**
 * Under the posts: uploading by hand is the rare way, so its buttons stand in one folded line that says what it is. The open
 * question and a failure stay outside it; it stands open while one of its buttons is asking or working, a folder is named, or the
 * app sends nothing itself (then it is the only way).
 */
export function byHandView(after) {
  const { state } = after;
  const inside = html`${manualBlock(after)}${exportBlock(after, after.canExport)}`;
  if (!String(inside)) return afterView(after);
  const own = state.action?.kind === 'export' || (state.action?.kind === 'postedMyself' && !state.action.postId);
  const open = Boolean(after.exportOnly || after.unfolded || state.folder || (own && (state.step || state.busy || state.error)));
  return html`${outside(after)}<details class="by-hand pa-hand"${open ? html` open` : ''}><summary>${A.upload.heading}</summary><p class="d">${after.gone ? A.upload.sayGone : A.upload.say}</p>${inside}</details>`;
}
