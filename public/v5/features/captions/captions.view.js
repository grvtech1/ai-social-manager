// "Captions and sound" (pure views): the picture of the video, the looks as prints, the tunes and levels, and Save with what it makes.
import { html } from '../../core/html.js';
import { icon } from '../../ui/icons.js';
import { fmt, STRINGS } from '../../strings/en.js';
import { CD } from '../../strings/en.captions.js';
import { CS } from '../../strings/en.capsound.js';
import { REMAKE } from '../../strings/en.remake.js';
import { LOOK_STYLES, SIZES } from '../edit/cap.model.js';
import { hasHindiLetters } from '../edit/capfx/preview.js';
import { levelText, MIX_LIMITS, PLACES } from '../edit/controls.model.js';
import { FADE_NAMES } from '../edit/sound.model.js';
import { tunesLink } from '../files/way-in.view.js';
import { cutSvg, lookPrint, standIn, stillSvg } from './captions.draw.js';

const E = STRINGS.edit;
const off = (is) => (is ? html` disabled` : '');
const pressed = (is) => (is ? 'true' : 'false');
const enc = encodeURIComponent;

export const topView = ({ title, lang, id, from }) => html`<div class="ptop"><a class="back" href="#/${from === 'check' ? 'review' : 'make'}/${enc(id)}">${icon('back', { small: true })}${from === 'check' ? CD.backCheck : CD.backMake}</a><h1 class="vt"${lang ? html` lang="${lang}"` : ''}>${title}</h1></div>`;

export const headView = () => html`<div class="cd-head"><h2 tabindex="-1">${CD.title}</h2><p>${CD.lead}</p></div>`;

const WAY = Object.freeze({ onEdit: ['edit', CD.openEdit], finished: ['review', CD.openCheck], locked: ['post', STRINGS.post.stageNames[4]] });

/** The whole page when this is not the place to change them: why, and where to go. */
export const awayView = ({ page, state, id }) => {
  const [screen, label] = WAY[page];
  const why = page === 'locked' ? CD.locked[state] : CD[page];
  return html`<div class="cd-away"><p>${why}</p><a class="btn k" href="#/${screen}/${enc(id)}">${label}</a></div>`;
};

// ---- the picture ----
function stillNote({ still, failed }) {
  if (failed) return html`<span class="cd-bad">${fmt(CD.stillFailed, { why: failed })}</span>`;
  if (!still) return CD.loading;
  if (still.kinetic) return CD.stillMoving;
  const main = still.presenter ? CD.stillPresenter : still.picture ? CD.stillReal : CD.stillPaper;
  return [main, still.hand ? CD.stillHand : '', still.presenter && !still.faceMeasured ? CD.stillFace : ''].filter(Boolean).join(' ');
}

export function stillView({ still, failed = '', look, measure }) {
  const words = still?.caption?.lines.flat().join(' ') ?? '';
  const paper = still && !still.picture;
  const label = words ? fmt(paper ? CD.paperAlt : CD.stillAlt, { words }) : CD.stillAltNone;
  const drawn = { picture: still?.picture, caption: still?.caption, look, measure };
  return html`${cutSvg(drawn)}${stillSvg({ ...drawn, label })}<figcaption>${stillNote({ still, failed })}</figcaption>`;
}

// ---- captions ----
const choice = (title, buttons) => html`<div class="cd-choice"><p class="lb">${title}</p><div class="cd-ops" role="group" aria-label="${title}">${buttons}</div></div>`;
const op = (attrs, on, name) => html`<button type="button" class="cd-op" ${attrs} aria-pressed="${pressed(on)}">${name}</button>`;

export function captionsSheet({ look, place, still, measure }) {
  const caption = still?.caption ?? standIn(look.size);
  return html`<h3 class="cd-h">${CD.captions}</h3>
<div class="cd-looks" role="group" aria-label="${CD.look}">${Object.entries(LOOK_STYLES).map(([key, style]) => html`<button type="button" class="cd-look" data-cap="${key}" aria-pressed="${pressed(look.look === key && !look.moving)}">${lookPrint({ picture: still?.picture, caption, look: { ...look, style }, measure })}<span class="nm">${CS.looks[key]}</span></button>`)}</div>
${look.hindi || hasHindiLetters(caption.lines.flat()) ? html`<p class="cd-help">${CS.hindiKeeps}</p>` : look.crowded?.includes(look.style) ? html`<p class="cd-help">${CS.roomKeeps}</p>` : ''}<div class="cd-row">${choice(CD.size, SIZES.map((s) => op(html`data-cs="size:${s}"`, look.sizeName === s, CS.sizes[s])))}
${choice(CD.place, PLACES.map((p) => op(html`data-place="${p}"`, place === p, CD.places[p])))}</div>
<p class="cd-help">${CD.placeNote}</p>`;
}

// ---- music and sound ----
function tuneView(r, playing) {
  const on = playing === r.id;
  return html`<li class="snd"><button type="button" class="snd-hear" data-cs="hear:${r.id}" aria-pressed="${pressed(on)}" aria-label="${fmt(on ? CD.stopOf : CD.hearOf, { name: r.name })}"${off(!r.url)}>${icon(on ? 'pause' : 'play', { small: true })}<span><b>${r.name}</b>${r.about ? html`<small>${r.about}</small>` : ''}</span></button>${r.now ? html`<span class="snd-now">${CS.inVideo}</span>` : html`<button type="button" class="btn sm" data-cs="use:${r.id}" aria-label="${fmt(CS.useOf, { name: r.name })}"${off(!r.url)}>${CS.use}</button>`}</li>`;
}

function tunesView({ tunes, failed, playing, say, on }) {
  if (failed) return html`<p class="cd-warn">${CS.tunesFailed}</p><button type="button" class="btn sm" data-cs="tunes">${CS.again}</button>`;
  if (!tunes) return html`<p class="cd-help">${CS.loadingTunes}</p>`;
  const none = on.music ? html`<button type="button" class="btn sm" data-cs="use:" aria-label="${fmt(CS.useOf, { name: CD.noMusic })}">${CS.use}</button>` : html`<span class="snd-now">${CS.inVideo}</span>`;
  return html`<ul class="snd-list">${tunes.map((r) => tuneView(r, playing))}<li class="snd"><b class="snd-none">${CD.noMusic}</b>${none}</li></ul>
<p class="cd-help">${say || (tunes.some((r) => r.url) ? CD.hearNote : CS.noTunes)}</p>${tunesLink()}`;
}

const LEVELS = Object.freeze([['voice', E.mixVoice], ['music', E.mixMusic], ['sfx', E.mixSfx]]);

function levelRow([key, name], value, has) {
  const { min, max } = MIX_LIMITS[key];
  // With no such sound the buttons are off, except one that moves a stored level back toward "As made".
  const stop = (limit, back) => off(value === limit || (!has && !back));
  return html`<div class="cd-level"><span>${name}</span>
<button type="button" class="btn sm" data-mix="${key}-down" aria-label="${fmt(E.quieterOf, { name })}"${stop(min, value > 0)}>${E.quieter}</button>
<output id="cd-mix-${key}">${levelText(value, key)}</output>
<button type="button" class="btn sm" data-mix="${key}-up" aria-label="${fmt(E.louderOf, { name })}"${stop(max, value < 0)}>${E.louder}</button></div>`;
}

const fadeChoice = (side, title, now) => choice(title, FADE_NAMES.map((n) => op(html`data-cs="fade:${side}:${n}"`, now === n, CS.fades[n])));

/** tunes: tuneRows(), null while they load; playing: the id of the tune he hears. */
export function soundSheet({ tunes, failed, playing, say, mix, on, fades, more }) {
  const has = { voice: Boolean(on.music || on.sfx), ...on }; // a louder voice lowers the music and effects, so it needs one
  return html`<h3 class="cd-h">${CD.music}</h3>${tunesView({ tunes, failed, playing, say, on })}
<div class="cd-row">${choice(CD.sfx, ['on', 'off'].map((w) => op(html`data-cs="sfx:${w}"`, (on.sfx ? 'on' : 'off') === w, CS[w])))}</div>
<p class="cd-help">${CS.sfxNote}</p>
<div class="cd-levels" role="group" aria-label="${CD.levels}"><p class="lb">${CD.levels}</p>${LEVELS.map((row) => levelRow(row, mix[row[0]], has[row[0]]))}</div>
${on.music ? html`<details class="cd-more"${more ? html` open` : ''}><summary id="cd-more">${CD.fades}</summary><div class="cd-row">${fadeChoice('in', CS.fadeIn, fades.in)}${fadeChoice('out', CS.fadeOut, fades.out)}</div></details>` : ''}`;
}

// ---- save ----
/** The question before Save takes back his OK or a waiting post, in the words the Edit screen uses. */
export const askView = (scheduled) => html`<div class="cd-ask confirm" role="alert"><b>${scheduled ? E.warnScheduled : E.warn}</b><div class="cd-acts"><button type="button" class="btn sm k" data-cs="save:yes">${CD.yes}</button><button type="button" class="btn sm" data-cs="save:no">${CD.no}</button></div></div>`;

/** The question before everything that is not saved is thrown away. n: how many changes; of: 'throw' | 'old' (which buttons answer). */
const throwView = (n, of) => html`<div class="cd-ask confirm" role="alert"><b>${n === 1 ? CD.throwAskOne : fmt(CD.throwAskMany, { n })}</b><div class="cd-acts"><button type="button" class="btn sm" data-cs="${of}:yes">${CD.throwYes}</button><button type="button" class="btn sm" data-cs="${of}:no">${CD.throwNo}</button></div></div>`;

/** dirty: there is something to save; mine: some of it was changed here; makes: makesLine(); asking: saveCost() or null; throwAsk: a number while "throw away" asks; blocked: why it cannot be saved now. */
export function saveView({ dirty, mine = false, saving = false, makes, asking = null, throwAsk = null, blocked = '', error = '', said = '' }) {
  const state = saving ? CD.saving : blocked || said || (dirty ? CD.notYet : CD.nothing);
  const open = Boolean(asking) || throwAsk !== null;
  const question = asking ? askView(asking.scheduled) : throwAsk !== null ? throwView(throwAsk, 'throw') : html`<p class="cd-makes">${makes}</p>`;
  return html`<div class="cd-go"><button type="button" class="btn k" id="cd-save" data-cs="save"${off(!dirty || saving || Boolean(blocked) || open)}>${CD.save}</button>
<p class="cd-state${blocked ? ' cd-bad' : ''}">${state}</p></div>
${question}
${dirty && mine && !open && !saving ? html`<button type="button" class="link cd-link" data-cs="throw">${CD.throwMine}</button>` : ''}
${error ? html`<p class="cd-bad" role="alert">${error}</p>` : ''}`;
}

/** The warnings before the full video is made (features/review/remake.model.js warnings): it may cost, or post by itself after. */
const fullAsk = ({ paid, auto }) => html`<div class="cd-ask confirm" role="alert"><p>${CD.fullAsk}</p>${paid ? html`<p><b>${REMAKE.paid}</b></p>` : ''}${auto ? html`<p><b>${REMAKE[auto]}</b></p>` : ''}
<div class="cd-acts"><button type="button" class="btn sm k" data-cs="full:yes">${CD.fullYes}</button><button type="button" class="btn sm" data-cs="full:no">${CD.fullNo}</button></div></div>`;

function fullView({ full, id }) {
  const check = (main) => html`<a class="btn${main ? ' k' : ''}" href="#/review/${enc(id)}">${CD.toCheck}</a>`;
  if (full.state === 'made') return html`<p class="cd-state">${CD.makingFull}</p><div class="cd-acts">${check(true)}</div>`;
  if (full.state === 'ask') return fullAsk(full.warn);
  return html`<p class="cd-makes">${CD.savedFull}</p><div class="cd-acts"><button type="button" class="btn k" data-cs="full"${off(full.state === 'sending')}>${CD.makeFull}</button>${check(false)}</div>`;
}

/** After Save. saved: { waitingFor, previewable, time }; full: { state: 'no' | 'ask' | 'sending' | 'made', warn, error }. */
export function savedView({ saved, full, id }) {
  const preview = saved.waitingFor ? fmt(CD.savedWaits, { what: saved.waitingFor }) : saved.previewable ? `${CD.savedPreview} ${saved.time}` : CD.savedNoPreview;
  return html`<h3 class="cd-h" id="cd-saved" tabindex="-1">${CD.savedTitle}</h3><p class="cd-makes">${preview}</p>
${saved.waitingFor ? html`<div class="cd-acts"><a class="btn k" href="#/review/${enc(id)}">${CD.toCheck}</a></div>` : fullView({ full, id })}
${full.error ? html`<p class="cd-bad" role="alert">${full.error}</p>` : ''}`;
}

/** Changes left from before (another screen, or an earlier visit): keep them or throw them away. A stale draft can only go. ask: how many, once "Throw them away" was pressed. */
export function oldView({ stale, ask = null }) {
  const choices = html`<div class="cd-acts">${stale ? '' : html`<button type="button" class="btn sm" data-cs="old:keep">${CD.oldKeep}</button>`}<button type="button" class="btn sm" data-cs="old:throw">${CD.oldThrow}</button></div>`;
  return html`<div class="cd-old" role="group" aria-label="${stale ? CD.staleText : CD.oldTitle}"><p>${stale ? CD.staleText : CD.oldTitle}</p>${ask === null ? choices : throwView(ask, 'old')}</div>`;
}

/** The page before anything is drawn into it. */
export const shellView = () => html`<div class="wrap cd-page"><p class="sr" role="status" aria-live="polite" id="cd-say"></p><div data-slot="top"></div><div data-slot="away"><p class="cd-help">${CD.loading}</p></div>
<div class="cd-desk" data-slot="desk" hidden>
<div class="cd-old-slot" data-slot="old"></div>
<div class="cd-left"><figure class="cd-still" data-slot="still"></figure><section class="cd-save" aria-label="${CD.save}" data-slot="save"></section></div>
<div class="cd-sheets"><section class="cd-sheet cd-wide" data-slot="captions"></section><section class="cd-sheet" data-slot="sound"></section><section class="cd-sheet" data-slot="keep"></section></div>
</div></div>`;

export const errorView = (why) => html`<div class="cd-away" role="alert"><p>${fmt(CD.loadFailed, { why })}</p><button type="button" class="btn k" data-cs="reload">${CD.retry}</button></div>`;
