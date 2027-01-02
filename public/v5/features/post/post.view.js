// App v5 P1A (PR 2): the Post screen renderers. Pure: model in, markup out (core/html.js escapes every value). No style attributes.
import { html } from '../../core/html.js';
import { linked } from '../../ui/text-links.js';
import { aiPick } from '../../ui/ai-pick.js';
import { icon } from '../../ui/icons.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { CHECK_POST } from '../../strings/en.check-post.js';
import { WAYS } from '../../strings/en.make-ways.js';
import { CROP_WORDS } from '../../strings/cover-crops.js';
import { decide } from '../../strings/en.decide.js';
import { PLAN } from '../../strings/en.post-plan.js';
import { LIMITS, joinCaption } from './caption.model.js';
import { ownFile } from '../../core/own-path.js'; // only this app's own files (/files/...) are loaded as media; any other address shows none
import { goneView } from '../../ui/film-gone.js';

const C = STRINGS.caption;
const V = STRINGS.cover;
const NAMES = STRINGS.post.platform;
const TABS = Object.freeze(['instagram', 'youtube', 'facebook']);
const count = (s) => [...String(s ?? '')].length;

/** The "needs a new OK" strip: a title, why, and two buttons (`attr` = the data attribute the page listens on). */
const confirmView = ({ title, why, yes, no, attr }) => html`<div class="confirm" role="alert" tabindex="-1" data-hold="${attr}"><b>${title}</b><span>${why}</span><div class="acts"><button type="button" class="btn sm k" data-${attr}="confirm">${yes}</button><button type="button" class="btn sm" data-${attr}="cancel">${no}</button></div></div>`;

/** One quiet line under the Hashtags box: tags stored before that are not in the caption, with the press that puts them in the box. */
function orphanLine(orphans, busy) {
  if (!orphans.length) return '';
  const one = orphans.length === 1;
  return html`<p class="muted">${fmt(one ? C.orphanOne : C.orphanMany, { tags: orphans.join(' ') })} <button type="button" class="btn sm" data-cap="add-tags"${busy ? html` disabled` : ''}>${one ? C.addOne : C.addMany}</button></p>`;
}

function captionBody(tab, fields, lang, busy, orphans) {
  // While saving, the fields are read-only: words typed now would be replaced by the saved copy on the reload.
  const l = html`${lang ? html` lang="${lang}"` : ''}${busy ? html` readonly` : ''}`;
  if (tab === 'instagram') {
    const f = fields.instagram;
    return html`<label class="fl" for="cap-text">${C.caption}</label><textarea class="in" id="cap-text" rows="5" maxlength="${LIMITS.caption}"${l}>${f.caption}</textarea>
<label class="fl" for="cap-tags">${C.hashtags}</label><input class="in" id="cap-tags" type="text" autocomplete="off"${l} value="${f.hashtags}">${orphanLine(orphans, busy)}`;
  }
  if (tab === 'youtube') {
    const f = fields.youtube;
    return html`<label class="fl" for="cap-title">${C.ytTitle}</label><input class="in" id="cap-title" type="text" autocomplete="off" maxlength="${LIMITS.title}"${l} value="${f.title}">
<label class="fl" for="cap-desc">${C.description}</label><textarea class="in" id="cap-desc" rows="4" maxlength="${LIMITS.description}"${l}>${f.description}</textarea>`;
  }
  return html`<p class="muted">${C.facebook}</p>`;
}

const countText = (tab, fields) => (tab === 'instagram' ? fmt(C.count, { n: count(joinCaption(fields.instagram.caption, fields.instagram.hashtags)), max: LIMITS.caption })
  : tab === 'youtube' ? fmt(C.count, { n: count(fields.youtube.title), max: LIMITS.title }) : '');

const D = STRINGS.draft;

/** W1.4: the strip over the caption fields when kept typing came back ('restored') or waits because the saved words changed ('changed'). */
function draftNote(notice) {
  if (!notice) return '';
  const changed = notice.kind === 'changed';
  const keep = changed ? html`<button type="button" class="btn sm k" data-draft="keep">${D.keepMine}</button>` : '';
  return html`<div class="confirm draft-note" role="status"><b>${changed ? D.changed : D.restored}</b>${changed ? html`<span>${D.changedWhy}</span>` : ''}<div class="acts">${keep}<button type="button" class="btn sm" data-draft="discard">${D.useSaved}</button></div></div>`;
}

/**
 * The caption panel: the platform tabs, that platform's fields, Save, and (step 'warn') the "needs a new OK" strip before the save.
 * fields = captionsOf() (or what he typed); lang = the lang attribute of his words (Hinglish captions); error = a refusal to show.
 * dirty = this tab's words differ from the saved ones (Save); changed = any tab's do (Cancel puts the saved words back).
 */
export function captionView({ tab = 'instagram', fields, step = 'edit', dirty = false, changed = false, busy = false, error = '', lang = '', notice = null, waiting = '', orphans = [] }) {
  const tabs = TABS.map((k) => html`<button type="button" role="tab" aria-selected="${k === tab ? 'true' : 'false'}" data-tab="${k}"${k === tab ? '' : html` tabindex="-1"`}>${NAMES[k]}</button>`);
  const editable = tab !== 'facebook';
  const undo = html`<button type="button" class="btn sm" data-cap="cancel"${!changed || busy ? html` disabled` : ''}>${C.undo}</button>`;
  const save = editable ? html`<button type="button" class="btn sm" data-cap="save"${!dirty || busy ? html` disabled` : ''}>${busy ? C.saving : C.save}</button>` : '';
  return html`<div class="cap"><div class="hd"><div class="seg" role="tablist" aria-label="${C.tabs}">${tabs}</div><span class="muted cnt" id="cap-count">${countText(tab, fields)}</span></div>
${draftNote(notice)}<div class="bd" role="tabpanel">${captionBody(tab, fields, lang, busy, orphans)}</div>
<div class="ft"><span class="say${error ? ' bad' : ''}" role="status" aria-live="polite">${error}</span>${undo}${save}</div>
${step === 'warn' ? confirmView({ title: C.warn, why: [C.warnWhy, waiting].filter(Boolean).join(' '), yes: C.confirm, no: C.cancel, attr: 'cap' }) : ''}</div>`;
}

const isCrop = (c) => Boolean(CROP_WORDS.names[c.crop]);
const noteId = (c) => `crop-note-${c.run}-${c.id}`; // each picture button points to its own note (a run and a picture id are unique together)

/** A crops run: one line per picture, its name and the eyes and number results in the server's words (never a tick). Nothing for an older cover. */
function cropNotes(items) {
  const rows = items.filter(isCrop);
  if (!rows.length) return '';
  const line = (c) => [`${CROP_WORDS.names[c.crop]}.`, c.checks?.eyes?.text, c.checks?.number?.text].filter((t) => typeof t === 'string' && t).join(' ');
  return html`<ul class="crop-notes">${rows.map((c) => html`<li id="${noteId(c)}">${line(c)}</li>`)}</ul>`;
}

/** The cover choices (picture buttons; pressed = chosen), the AI PICK note with Undo, and (step 'warn') the "needs a new OK" strip. */
export function coverView(model, { step = 'edit', error = '', canMake = false, making = false, busy = false, pickId = null, canUndo = false } = {}) {
  if (!model.items.length) {
    const make = canMake ? html`<button type="button" class="btn sm" data-cv="make"${making ? html` disabled aria-busy="true"` : ''}>${making ? V.making : V.make}</button>` : '';
    return html`${make}${error ? html`<p class="say bad" role="alert">${error}</p>` : ''}`;
  }
  const items = model.items.map((c, i) => html`<button type="button" class="cv${c.on ? ' on' : ''}" data-run="${c.run}" data-id="${c.id}"${busy ? html` disabled aria-busy="true"` : ''} aria-pressed="${c.on ? 'true' : 'false'}" aria-label="${isCrop(c) ? fmt(CROP_WORDS.label, { n: i + 1, crop: CROP_WORDS.names[c.crop] }) : fmt(V.one, { n: i + 1 })}"${isCrop(c) ? html` aria-describedby="${noteId(c)}"` : ''}>${ownFile(c.url) ? html`<img src="${c.url}" alt="" loading="lazy" decoding="async">` : ''}</button>`);
  return html`<div class="covers">${items}</div>${cropNotes(model.items)}${model.aiPick ? aiPick({ reason: model.aiPick.reason, undoId: canUndo ? (pickId ?? 'cover') : null }) : ''}${error ? html`<p class="say bad" role="alert">${error}</p>` : ''}${step === 'warn' ? confirmView({ title: V.warn, why: V.warnWhy, yes: V.confirm, no: V.cancel, attr: 'cv' }) : ''}`;
}

const P = STRINGS.post;
export const LOGO = Object.freeze({ instagram: 'ig', youtube: 'yt', facebook: 'fb' });

/**
 * Where a finished step of the bar opens. Check (Review) opens for any video. A video made from a script opens Script and Make, not
 * Edit (Edit asks for his recording there); a video from his recording opens Edit only. No id: no links.
 */
export function stageLinks({ id = null, make = false } = {}) {
  if (!id) return Object.freeze({});
  const to = (name) => `#/${name}/${encodeURIComponent(id)}`;
  return Object.freeze({ ...(make ? { 0: to('script'), 1: to('make') } : {}), ...(make ? {} : { 2: to('edit') }), 3: to('review') });
}

/** The steps before Post that really happened: Script, Make and Edit once the video is made, Check only with a current approval. */
export const doneSteps = ({ made = false, approved = false } = {}) => (made ? (approved ? [0, 1, 2, 3] : [0, 1, 2]) : []);

/**
 * Script, Make or Record, Edit, Check and Post: the video's stages. `now` = the index of this screen (default Post); later ones are open.
 * links = { [index]: href } makes a done step a link back to its screen (P1D: Make links back to Script).
 * ahead = a later step with a link opens too (Make, Record and Takes); optionalEdit = step 3 reads "Edit, if you like".
 * done = the indexes that happened; an earlier step not in it shows its number, not a tick (still a link when it has one). Without it every earlier step is done.
 */
export function stageTrackView(now = P.stageNames.length - 1, { links = {}, done = null, ahead = false, optionalEdit = false } = {}) {
  const steps = P.stageNames.map((word, i) => {
    const soft = optionalEdit && i === 2; // nothing has to be cut: the step says so, in quiet ink
    const name = soft ? WAYS.editIfYouLike : word;
    if (i < now && done && !done.includes(i)) return links[i] ? html`<li class="st next"><a class="st-link" href="${links[i]}"><b>${i + 1}</b><span>${name}</span></a></li>` : html`<li class="st next"><b>${i + 1}</b><span>${name}</span></li>`;
    if (i < now && links[i]) return html`<li class="st done"><a class="st-link" href="${links[i]}">${icon('check', { small: true })}<span>${name}</span></a></li>`;
    if (i < now) return html`<li class="st done">${icon('check', { small: true })}<span>${name}</span></li>`;
    if (i === now) return html`<li class="st now" aria-current="step"><b>${i + 1}</b><span>${name}</span></li>`;
    const inner = html`<b>${i + 1}</b><span>${name}</span>`;
    return html`<li class="st next${soft ? ' soft' : ''}">${ahead && links[i] ? html`<a class="st-link" href="${links[i]}">${inner}</a>` : inner}</li>`;
  });
  return html`<ol class="steps" aria-label="${P.stages}">${steps}</ol>`;
}

/** The screen's top row: back to My videos, the video title, the stage track (its done steps are the links back). */
export const postTopView = ({ title, lang = '', id = null, make = false, done = null }) => html`<div class="ptop"><a class="back" href="#/videos">${icon('back', { small: true })}${P.back}</a><h1 class="vt"${lang ? html` lang="${lang}"` : ''}>${title}</h1>${stageTrackView(undefined, { links: stageLinks({ id, make }), done })}</div>`;

/**
 * The head: "Ready to post" (or not yet, while something holds the button), one line, and where the filled-in day came from (note). The button
 * and its sentence are in the bar (goView, plan.view.js). done = no platform can take the video and its posts are shown below: there is no
 * bar at all then, so nothing offers to post it again, and what happened is said here.
 * state = postHead()'s words for any other state (head.model.js); bar = the bar with the button is on the page, else #post-done is here.
 */
export function headView({ line, action, done = false, stopped = '', note = '', state = null, bar = true, off = [] }) {
  if (state && !stopped) {
    const open = state.open ? html`<a class="btn k" href="${state.open.href}">${state.open.label}</a>` : '';
    return html`<section class="phead"><div><h2>${state.title}</h2>${state.line ? html`<p class="line">${linked(state.line)}</p>` : ''}${offView(off)}</div>
<div class="acts">${open}${bar ? '' : html`<span id="post-done" role="status" tabindex="-1" aria-live="polite"></span>`}</div></section>`;
  }
  if (done || stopped) {
    return html`<section class="phead"><div><h2>${stopped ? decide.stopped.head : P.doneHeading}</h2><p class="line">${stopped || P.doneLine}</p></div>
<div class="acts"><span id="post-done" role="status" tabindex="-1" aria-live="polite"></span></div></section>`;
  }
  return html`<section class="phead"><div><h2>${action.disabled ? PLAN.notYet : P.heading}</h2><p class="line">${line}</p>${note ? html`<p class="from-home">${note}</p>` : ''}${offView(off)}</div>${bar ? '' : html`<div class="acts"><span id="post-done" role="status" tabindex="-1" aria-live="polite"></span></div>`}</section>`;
}

/** Why some platforms are not offered (head.model.js offLines): one short list, the place to mend it as a link. */
export const offView = (lines) => (lines.length ? html`<ul class="p-off">${lines.map((line) => html`<li>${linked(line)}</li>`)}</ul>` : '');

/** The 3 platform rows: logo, name, note or reason, the On/Off switch in words; Facebook's "Make the Facebook version" when it can. */
export function platformsView(rows, { fbBusy = false } = {}) {
  return html`<div class="plats">${rows.map((r) => {
    const fix = r.fix === 'make'
      ? html`<button type="button" class="btn sm" data-fbfix="make"${fbBusy ? html` disabled` : ''}>${fbBusy ? P.makingFb : P.makeFb}</button>`
      : r.fix === 'repeat' ? html`<button type="button" class="btn sm" data-repeat="ok">${PLAN.repeat.send}</button>` : '';
    const tg = html`<button type="button" class="tg${r.on ? ' on' : ''}" role="switch" aria-checked="${r.on ? 'true' : 'false'}" data-pf="${r.key}" aria-label="${r.name}"${r.canPost ? '' : html` disabled`}><span class="trk" aria-hidden="true"></span>${r.on ? P.on : P.off}</button>`;
    return html`<div class="pl${r.canPost ? '' : ' bad'}"><span class="lg lg-${r.key}">${icon(LOGO[r.key])}</span><div><b>${r.name}</b><span class="d">${r.canPost ? r.note : linked(r.reason)}</span></div><div class="rt">${fix}${tg}</div></div>`;
  })}</div>`;
}

/** When: Now, the next free day at his usual time (or his planned time), or Pick a time (day and time fields). */
export function whenView({ choice = 'slot', slotLabel = '', planned = false, after = '', picked = { date: '', time: '' } }) {
  const opt = (key, title, note, disabled = false) => html`<button type="button" class="wn${choice === key ? ' on' : ''}" data-when="${key}" aria-pressed="${choice === key ? 'true' : 'false'}"${disabled ? html` disabled` : ''}><b>${title}</b><span>${note}</span></button>`;
  const fields = choice === 'pick'
    ? html`<div class="pick-at"><div><label class="fl" for="pick-date">${P.day}</label><input class="in" id="pick-date" type="date" value="${picked.date}"></div><div><label class="fl" for="pick-time">${P.time}</label><input class="in" id="pick-time" type="time" value="${picked.time}"></div></div>`
    : '';
  return html`<div class="when">${opt('now', P.now, P.nowNote)}${opt('slot', slotLabel || P.noSlot, after ? fmt(CHECK_POST.limit.moved, { names: after }) : planned ? P.plannedNote : P.slotNote, !slotLabel)}${opt('pick', P.pick, P.pickNote)}</div>${fields}`;
}

/** His real video in a light frame, the cover as its poster; nothing is loaded until he presses play. */
// at: a second to open on (the link of a repeat finding on Check); the browser seeks there itself, nothing plays.
export const previewView = ({ videoUrl, posterUrl = null, at = null, gone = null, tz }) => (gone ? goneView(gone, posterUrl, tz) : ownFile(videoUrl)
  ? html`<div class="phone"><video class="screen" src="${videoUrl}${at === null ? '' : `#t=${at}`}"${ownFile(posterUrl) && at === null ? html` poster="${posterUrl}"` : ''} controls preload="${at === null ? 'none' : 'metadata'}" playsinline></video></div>`
  : html`<div class="phone empty"><p>${P.noVideo}</p></div>`);
