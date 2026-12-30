// App v5 P1D (PR D4): the whole Make screen as markup. Pure: state (make.data.js) + ui in, markup out. The route keeps `ui`
// ({ selected, peaks, oneOpen, note, busy, error, session, remaking, pollError, playing, playIndex, playT }) and redraws.
import { html } from '../../core/html.js';
import { icon } from '../../ui/icons.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { stageTrackView } from '../post/post.view.js';
import { ACTIVE, hasActiveShot, readout, looksDiffer, heavyNotMade, shotCards, stoppers } from './board.model.js';
import { nextState, nextTarget, paperReelHref } from './next.model.js';
import { nothingStarted } from './choose.model.js';
import { WAYS as W } from '../../strings/en.make-ways.js';
import { RISO } from '../../strings/en.riso-desk.js';
import { playSpans, playLength, clockText } from './play.model.js';
import { selectedLine } from './shot.model.js';
import { boardView, progressView } from './board.view.js';
import { looksBarView } from './looks-bar.view.js';
import { detailView } from './detail.view.js';
import { stateView, bandsView } from './states.view.js';
import { playView } from './play.view.js';
import { offAttr } from './off.js';
import { wordsAsked } from './voice-words.view.js';
import { triesFootView, triesHeadView, triesListView } from './tries.view.js';
import { captionsLink } from '../captions/way-in.view.js';

const M = STRINGS.make;
const MAKE_STAGE = 1; // Script, Make or Record, Edit, Check, Post
const enc = encodeURIComponent;

/** Back to My videos, the title, and the stage track with Make now and Script a link back. */
export const makeTopView = ({ title, lang, id, editable = false, state = 'ready' }) => html`<div class="ptop"><a class="back" href="#/videos">${icon('back', { small: true })}${M.back}</a><h1 class="vt"${lang ? html` lang="${lang}"` : ''}>${title}</h1>${stageTrackView(MAKE_STAGE, { links: { 0: `#/script/${enc(id)}`, 2: `#/edit/${enc(id)}` }, ahead: true, optionalEdit: state === 'ready' && !editable })}</div>`;

/** "AI gave each line..." only when AI chose every look; Paper drawing is always his hand pick, so it never counts as AI. */
const allByAi = (lines) => lines.length > 0 && lines.every((l) => l.source === 'ai' && l.look !== 'riso');

function hintView(state, note) {
  const said = note?.notes?.[0];
  if (said) return html`<p class="mk-hint">${said}</p>`;
  if (allByAi(state.lines) && looksDiffer(state.lines)) return html`<p class="mk-hint">${M.hintA}<b>${M.hintB}</b>${M.hintC}</p>`;
  return html`<p class="mk-hint plain">${M.hintPlain}</p>`; // "plain" says nothing about this video: a narrow screen leaves it out
}

const playButton = (state) => html`<button type="button" class="btn" data-act="play"${state.lines.length ? '' : html` disabled`}>${icon('play', { small: true })}${fmt(M.playAll, { length: clockText(playLength(playSpans(state))) })}</button>`;
const reelLink = (state) => (paperReelHref(state) ? html`<a class="link mk-reel" href="${paperReelHref(state)}">${RISO.link}</a>` : '');
const restShown = (state, drafts) => heavyNotMade(state, drafts).length > 0 && state.canWrite; // drafts: his new Word or Repair choices, by line
const step = (black) => (black ? html` aria-describedby="mk-next-why"` : ''); // the sentence under the next step says what is missing
const restButton = (black, busy) => html`<button type="button" class="btn${black ? ' k' : ' sm'}"${step(black)} data-act="rest"${offAttr(false, busy)}>${M.makeRest}</button>`;
/** Beside Make the rest: when that press starts an AI clip, where it is made and what it uses. '' = no clip among them. */
const restClip = (state) => { const c = restShown(state) ? heavyNotMade(state).find((x) => x.look === 'clip') : null; return c ? fmt(W.restClip, { n: c.n }) : ''; };
const fixButton = (fix, black) => html`<button type="button" class="btn${black ? ' k' : ' sm'}"${step(black)} data-fix="${fix.lineId}">${fix.label}</button>`;

/** While nothing is made the head is the question; the three ways stand under it (start.view.js). `video` = its own record, once read. */
function askHead(state, note, video) {
  const n = state.lines.length;
  const s = Math.round(state.seconds ?? 0);
  const lines = n === 1 ? W.oneLine : fmt(W.manyLines, { n });
  const script = s > 0 ? fmt(W.hasScript, { lines, s }) : '';
  // what its record says beats "Nothing is made yet": work under way, or a finished reel that it keeps
  const known = video?.working === true ? W.working : video?.keepsFinishedReel === true ? script : null;
  const said = note?.notes?.[0] ?? known ?? (s > 0 ? fmt(W.state, { lines, s }) : W.stateShort);
  return html`<section class="mk-head mk-how"><div class="mk-htext"><h2 id="mk-how">${W.question}</h2>${said ? html`<p class="mk-hint">${said}</p>` : ''}</div></section>`;
}

/** What "Or go shot by shot" holds, in a few words: the lines, and how many of them have no look. */
function insideWords(lines) {
  const count = lines.length === 1 ? W.oneLine : fmt(W.manyLines, { n: lines.length });
  const none = lines.filter((l) => !l.look).length;
  return fmt(none === 0 ? W.inAllLook : none === lines.length ? W.inNoLook : W.inSomeLook, { lines: count, n: none });
}

/** "Or go shot by shot" while nothing is made: one folded line. Open, it has the head's buttons, and the shots follow it. */
export function orView(state, { busy = false, shotsOpen = false, threeAction = {} } = {}) {
  if (!nothingStarted(state)) return '';
  const fold = html`<h3><button type="button" class="mk-fold" data-act="shots" aria-expanded="${shotsOpen ? 'true' : 'false'}"><b>${W.or}</b><span>${insideWords(state.lines)}</span></button></h3>`;
  if (!shotsOpen) return html`<div class="mk-or">${fold}</div>`;
  const { fix } = readout(state);
  // lines on looks that need no work can go into the video as they are; nothing is made, so there is nothing to play yet
  const next = nextState(state).can ? html`<button type="button" class="btn sm" data-act="next"${offAttr(false, busy)}>${nextTarget(state).label}</button>` : '';
  return html`<div class="mk-or">${fold}${next}${fix ? fixButton(fix, false) : ''}${restShown(state, threeAction) ? restButton(false, busy) : ''}${captionsLink(state.id, 'make')}${reelLink(state)}${restClip(state) ? html`<p class="mk-why">${restClip(state)}</p>` : ''}</div>`;
}

/** The shot to open next: the first one that cannot go in, else the first that is not made and not being made. */
function toOpen(state) {
  const held = new Set(Object.values(stoppers(state)).flat().map((l) => l.lineId));
  const cards = shotCards(state);
  return cards.find((c) => held.has(c.lineId)) ?? cards.find((c) => c.kind !== 'ready' && !ACTIVE.has(c.kind)) ?? null;
}

/**
 * The one next step: Next when every shot can go in, else the press that gets there (never a grey Next). A shot that cannot go in comes
 * before Make the rest: the sentence under the button names it. `black` is off while a way of the row below is open. '' = nothing to press.
 */
function stepButton(state, go, fix, busy, black, drafts) {
  const cls = black ? 'btn k' : 'btn';
  const next = nextTarget(state);
  if (go.can) return html`<button type="button" class="${cls}" data-act="next"${offAttr(false, busy)} aria-describedby="mk-next-why">${next.label}${icon('arrow', { small: true })}</button>`;
  if (fix) return fixButton(fix, black);
  const open = state.canWrite ? toOpen(state) : null;
  const goShot = open ? html`<button type="button" class="${cls}"${step(true)} data-fix="${open.lineId}">${fmt(W.goShot, { n: open.n })}</button>` : '';
  if (!restShown(state, drafts)) return goShot;
  const stopped = Object.values(stoppers(state)).some((lines) => lines.length > 0);
  return stopped && goShot ? html`${goShot}${restButton(false, busy)}` : restButton(black, busy);
}

/** The head: heading, hint, the readout (bar, "6 of 8 ready", time left), Play all and the next step with what is still missing under it. */
export function headView(state, { note = null, busy = false, detail = null, panelOpen = false, vw = null, threeAction = {} } = {}) {
  if (nothingStarted(state)) return askHead(state, note, detail);
  const r = readout(state);
  const go = nextState(state);
  const count = r.ready > 0 || hasActiveShot(state) ? html`<div class="mk-prog">${progressView(r.pct, r.text)}<span class="mk-rt"><b>${r.text}</b>${r.left ? html` · ${r.left}` : ''}</span></div>` : '';
  return html`<section class="mk-head"><div class="mk-htext"><h2>${M.heading}</h2>${hintView(state, note)}</div>
<div class="mk-acts">${count}${playButton(state)}
<div class="mk-next">${stepButton(state, go, r.fix, busy, !panelOpen && !wordsAsked(vw), threeAction)}<p class="mk-why" id="mk-next-why">${[go.why, go.can || r.fix ? '' : restClip(state)].filter(Boolean).join(' ')}</p>${captionsLink(state.id, 'make')}${reelLink(state)}</div></div></section>`;
}

/** The ready screen, or the state page (recording-first, no script) under the same top row. */
export function makePageView(state, ui = {}) {
  const top = makeTopView(state);
  const other = stateView(state);
  if (other) return html`<div class="wrap make-page">${top}${other}</div>`;
  const line = selectedLine(state, ui.selected);
  const board = boardView(state, { selected: line?.lineId ?? null, peaks: ui.peaks ?? null, busy: ui.busy === true });
  // Something made: the shots come first and the looks stand under them (make.draw.js has the same order).
  const [above, under] = nothingStarted(state) ? [looksBarView(state, ui), ''] : ['', looksBarView(state, ui)];
  return html`<div class="wrap make-page">${top}${headView(state, ui)}${bandsView(state, ui)}${orView(state, ui)}${above}
${board}${under}
${triesHeadView(state, ui.tries)}${triesListView(state, ui.tries)}${triesFootView(state, ui.tries)}
${detailView(state, line, ui)}<p class="mk-keys">${M.keys}</p>
${ui.playOpen ? playView(state, { index: ui.playIndex ?? 0, t: ui.playT ?? 0, playing: ui.playing === true }) : ''}</div>`;
}
