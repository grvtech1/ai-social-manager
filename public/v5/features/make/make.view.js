// App v5 P1D (PR D4): the whole Make screen as markup. Pure: state (make.data.js) + ui in, markup out. The route keeps `ui`
// ({ selected, peaks, oneOpen, note, busy, error, session, remaking, pollError, playing, playIndex, playT }) and redraws.
import { html } from '../../core/html.js';
import { icon } from '../../ui/icons.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { stageTrackView } from '../post/post.view.js';
import { readout, looksDiffer, heavyNotMade } from './board.model.js';
import { nextState, paperReelHref } from './next.model.js';
import { RISO } from '../../strings/en.riso-desk.js';
import { playSpans, playLength, clockText } from './play.model.js';
import { selectedLine } from './shot.model.js';
import { boardView, progressView } from './board.view.js';
import { looksBarView } from './looks-bar.view.js';
import { detailView } from './detail.view.js';
import { stateView, bandsView } from './states.view.js';
import { playView } from './play.view.js';
import { offAttr } from './off.js';
import { triesFootView, triesHeadView, triesListView } from './tries.view.js';
import { captionsLink } from '../captions/way-in.view.js';

const M = STRINGS.make;
const MAKE_STAGE = 1; // Script, Make or Record, Edit, Check, Post
const enc = encodeURIComponent;

/** Back to My videos, the title, and the stage track with Make now and Script a link back. */
export const makeTopView = ({ title, lang, id }) => html`<div class="ptop"><a class="back" href="#/videos">${icon('back', { small: true })}${M.back}</a><h1 class="vt"${lang ? html` lang="${lang}"` : ''}>${title}</h1>${stageTrackView(MAKE_STAGE, { links: { 0: `#/script/${enc(id)}` } })}</div>`;

/** "AI gave each line..." only when AI chose every look; Paper drawing is always his hand pick, so it never counts as AI. */
const allByAi = (lines) => lines.length > 0 && lines.every((l) => l.source === 'ai' && l.look !== 'riso');

function hintView(state, note) {
  const said = note?.notes?.[0];
  if (said) return html`<p class="mk-hint">${said}</p>`;
  if (allByAi(state.lines) && looksDiffer(state.lines)) return html`<p class="mk-hint">${M.hintA}<b>${M.hintB}</b>${M.hintC}</p>`;
  return html`<p class="mk-hint">${M.hintPlain}</p>`;
}

/** The head: heading, hint, the readout (bar, "6 of 8 ready", time left, Fix shot N for the first line that cannot go in, Make the rest), Play all and Next: Check. */
export function headView(state, { note = null, busy = false } = {}) {
  const r = readout(state);
  const rest = heavyNotMade(state).length > 0 && state.canWrite;
  const length = clockText(playLength(playSpans(state)));
  const go = nextState(state);
  return html`<section class="mk-head"><div class="mk-htext"><h2>${M.heading}</h2>${hintView(state, note)}</div>
<div class="mk-acts"><div class="mk-prog">${progressView(r.pct, r.text)}<span class="mk-rt"><b>${r.text}</b>${r.left ? html` · ${r.left}` : ''}</span>${r.fix ? html`<button type="button" class="btn sm" data-fix="${r.fix.lineId}">${r.fix.label}</button>` : ''}${rest ? html`<button type="button" class="btn sm" data-act="rest"${offAttr(false, busy)}>${M.makeRest}</button>` : ''}</div>
<button type="button" class="btn" data-act="play"${state.lines.length ? '' : html` disabled`}>${icon('play', { small: true })}${fmt(M.playAll, { length })}</button>
<div class="mk-next"><button type="button" class="btn k" data-act="next"${offAttr(!go.can, busy)} aria-describedby="mk-next-why">${M.next}${icon('arrow', { small: true })}</button><p class="mk-why" id="mk-next-why">${go.why}</p>${captionsLink(state.id, 'make')}${paperReelHref(state) ? html`<a class="link mk-reel" href="${paperReelHref(state)}">${RISO.link}</a>` : ''}</div></div></section>`;
}

/** The ready screen, or the state page (recording-first, no script) under the same top row. */
export function makePageView(state, ui = {}) {
  const top = makeTopView(state);
  const other = stateView(state);
  if (other) return html`<div class="wrap make-page">${top}${other}</div>`;
  const line = selectedLine(state, ui.selected);
  return html`<div class="wrap make-page">${top}${headView(state, ui)}${bandsView(state, ui)}${looksBarView(state, ui)}
${boardView(state, { selected: line?.lineId ?? null, peaks: ui.peaks ?? null, busy: ui.busy === true })}
${triesHeadView(state, ui.tries)}${triesListView(state, ui.tries)}${triesFootView(state, ui.tries)}
${detailView(state, line, ui)}<p class="mk-keys">${M.keys}</p>
${ui.playOpen ? playView(state, { index: ui.playIndex ?? 0, t: ui.playT ?? 0, playing: ui.playing === true }) : ''}</div>`;
}
