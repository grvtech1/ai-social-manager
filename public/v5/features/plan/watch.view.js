// UI3 "Before the voice is made", point 1: "Watch the plan" on the page: the big print of the scene that is on now, a strip of paper with the words
// that are said, and beside it the contact sheet: every scene as a small print, with a line under it that fills while it plays. Pure: film in,
// markup out. While it plays watch.actions.js changes only what stands in the [data-pw] places; no style attribute anywhere.
import { html } from '../../core/html.js';
import { icon } from '../../ui/icons.js';
import { fmt } from '../../strings/en.js';
import { QUICK, WATCH as W } from '../../strings/en.plan-watch.js';
import { clock } from './plan.model.js';
import { scenePictureView } from './plan.scene.view.js';

/** The button on the plan that starts it; nothing where there is no plan to watch. */
export const watchButtonView = (film) => (film ? html`<button type="button" class="btn pw-open" data-watch="open" data-focus="watch">${icon('play', { small: true })}${W.open}</button>` : null);

const langOf = (lang) => (lang ? html` lang="${lang}"` : '');

/** The picture of one scene as a print; with more scenes to come it lies on top of the next ones. */
export const printView = (film, index) => html`<div class="pw-stack">${index < film.shots.length - 1 ? html`<span class="pw-under"></span>` : ''}<div class="pw-print${index % 2 ? ' odd' : ''}">${scenePictureView(film.shots[index].scene, { now: true })}</div></div>`;

/** The words said now (`phrase`), or the whole line when the film goes on by a press. '' = nothing is said. */
export function wordsNow(film, { index, phrase }, whole) {
  const shot = film.shots[index];
  return whole ? shot.scene.line : shot.phrases[phrase]?.text ?? '';
}

export const clockText = (film, t) => fmt(film.approx ? W.clockGuess : W.clock, { at: clock(Math.floor(t)), total: clock(film.total) });
export const sceneText = (film, index) => `${fmt(W.scene, { n: film.shots[index].scene.n, count: film.shots.length })}. ${film.shots[index].scene.kindText}`;

/** The main button: what the next press does. state = 'playing' | 'stopped' | 'ended' | 'step' (one scene a press) | 'steps-ended'. */
const MAIN = Object.freeze({ playing: ['pause', W.pause], stopped: ['play', W.play], ended: ['play', W.again], step: ['arrow', W.next], 'steps-ended': ['play', W.restart] });
export const mainLabel = (state) => html`${icon(MAIN[state][0], { small: true })}${MAIN[state][1]}`;

const smallPrint = (shot, i, now) => html`<li><button type="button" class="pw-small" data-watch="jump" data-n="${i}" aria-label="${fmt(W.sceneAt, { n: shot.scene.n, at: clock(shot.start) })}"${i === now ? html` aria-current="true"` : ''}><span class="pw-thumb" aria-hidden="true"><span class="pw-mini">${scenePictureView(shot.scene)}</span></span><span class="pw-n" aria-hidden="true">${shot.scene.n}</span><svg class="pw-bar" aria-hidden="true"><rect class="pw-seen" width="0%" height="100%"/></svg></button></li>`;

/** The whole stage, drawn once when he presses Watch the plan. ui = { index, state, lang, less (one scene a press), canChange, canQuick (the quick video has a place on the plan) }. */
export function stageView(film, { index = 0, state = 'playing', lang = '', less = false, canChange = false, canQuick = false } = {}) {
  const words = wordsNow(film, { index, phrase: 0 }, less);
  return html`<section class="pw" aria-labelledby="pw-h">
<div class="pw-desk"><div data-pw="print">${printView(film, index)}</div><p class="pw-words${less ? ' whole' : ''}" data-pw="words"${langOf(lang)}>${words}</p></div>
<div class="pw-side"><div class="pw-head"><h2 id="pw-h">${W.open}</h2><p class="pw-about" data-pw="about">${film.about}${less ? ` ${W.less}` : ''}</p></div>
<div class="pw-ctl"><button type="button" class="btn y pw-main" data-watch="main" data-pw="main">${mainLabel(state)}</button><p class="pw-time" data-pw="clock">${clockText(film, film.shots[index].start)}</p></div>
<p class="pw-now" data-pw="scene">${sceneText(film, index)}</p>
<ol class="pw-sheet" aria-label="${W.prints}" data-pw="sheet">${film.shots.map((shot, i) => smallPrint(shot, i, index))}</ol>
<div class="pw-foot">${canChange ? html`<button type="button" class="btn sm" data-watch="change">${W.change}</button>` : ''}${canQuick ? html`<button type="button" class="btn sm" data-watch="quick">${QUICK.see}</button>` : ''}<button type="button" class="btn sm" data-watch="close">${W.close}</button></div>${less ? '' : html`<p class="pw-keys">${W.keys}</p>`}</div></section>`;
}
