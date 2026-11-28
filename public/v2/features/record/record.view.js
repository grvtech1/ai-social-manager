// R4-V2 P6.5: the markup of recording mode. Every state has the page title (h1) and at most ONE primary button; the line is escaped text.
// The rail and bars are hidden by the CSS on :root[data-route="record"], so this page is the whole screen. The buttons live in ONE bar at the bottom
// (.pp-rec__bar, pinned on a phone) so a thumb always finds Next line in the same place; Leave recording is in the header, away from it.
import { html } from '../../core/dom.js';
import { button, attr, fmt } from '../../ui/button.js';
import { loading, error as errorBox } from '../../ui/state.js';
import { STRINGS as S } from '../../strings/en.js';
import { frames, filmMode, isDone, DEFAULT_SIZE_STEP } from './record.model.js';

const T = S.record;

const videoHref = (id) => `#/videos/${encodeURIComponent(id)}`;
const head = (title, id) => html`<header class="pp-rec__head"><div class="pp-rec__id"><p class="strip mono">${T.strip}</p><h1 class="pp-rec__title" tabindex="-1">${title}</h1></div>${id ? html`<p class="pp-rec__leave">${button({ variant: 'quiet', size: 'sm', label: T.leave, href: videoHref(id) })}</p>` : ''}</header>`;
const shell = (title, body, id = null) => html`<div class="pp-rec">${head(title, id)}${body}</div>`;
const bar = (buttons) => html`<div class="pp-rec__bar pp-rec__actions">${buttons}</div>`;

const wakeNote = (wake) => (wake ? html`<p class="pp-rec__wake" data-wake="${wake}">${wake === 'on' ? T.wakeOn : T.wakeOff}</p>` : '');

/** Where we are: the counter in words, then one frame per line (up to 24 lines) or a thin progress bar (longer scripts). */
function where(st) {
  const count = html`<p class="pp-rec__count">${fmt(T.line, { n: Math.min(st.index + 1, st.total), total: st.total })}</p>`;
  if (filmMode(st.total) === 'bar') return html`${count}<progress class="pp-rec__progress" value="${st.index}" max="${st.total}" aria-label="${T.filmLabel}"></progress>`;
  return html`${count}<ol class="pp-rec__film" aria-label="${T.filmLabel}">${frames(st).map((f) => html`<li class="pp-rec__frame is-${f}"></li>`)}</ol>`;
}

/** How to say the line: its energy, pace (when not normal) and tone as one plain sentence; null when the line has no style. */
const how = (cue) => [cue.energy && T.energy[cue.energy], cue.pace && cue.pace !== 'normal' && T.pace[cue.pace], cue.tone].filter(Boolean).join(', ');
const cueLine = (cue) => (cue && how(cue) ? html`<p class="pp-rec__cue">${fmt(T.cue, { how: how(cue) })}</p>` : '');
/** Stressed words are bold and underlined, a pause is the word "pause" in a box: no meaning is carried by colour. */
const mark = (part) => (part.pause
  ? html`<span class="pp-rec__pause" data-pause="${part.pause}">${part.pause === 'long' ? T.longPause : T.pause}</span>`
  : part.stress ? html`<strong class="pp-rec__stress">${part.word}</strong>` : part.word);
const marked = (parts) => parts.map((part, i) => html`${i ? ' ' : ''}${mark(part)}`);

/** The next-line preview: shown when there is a line after the current one; aria-hidden so the live region ignores it. */
const nextPreview = (model, st) => {
  const nextText = model.lines[st.index + 1];
  if (!nextText) return '';
  return html`<p class="pp-rec__next" aria-hidden="true"><span class="pp-rec__next-label">${T.nextLabel}</span> ${nextText}</p>`;
};

const lineMain = (model, st) => {
  const cue = model.cues?.[st.index] ?? null;
  return html`${where(st)}${cueLine(cue)}<p class="pp-rec__line"${attr('lang', model.lang || null)}>${cue?.parts ? marked(cue.parts) : model.lines[st.index]}</p>${nextPreview(model, st)}${model.hasMarks ? html`<p class="pp-rec__legend">${T.legend}</p>` : ''}${sizeGroup()}`;
};
/** Text size: its own small group under the line (the pinned bar keeps Back and Next only); short visible labels, full names for screen readers. */
const sizeGroup = () => html`<div class="pp-rec__size">${button({ variant: 'quiet', size: 'sm', label: T.smallerShort, ariaLabel: T.smallerText, action: 'sizeDown', keyshortcuts: '-' })}${button({ variant: 'quiet', size: 'sm', label: T.largerShort, ariaLabel: T.largerText, action: 'sizeUp', keyshortcuts: '+' })}</div>`;
const lineBar = (st) => bar(html`${st.index > 0 ? button({ size: 'lg', label: T.back, action: 'back', keyshortcuts: 'ArrowLeft' }) : ''}${button({ variant: 'primary', size: 'lg', label: T.next, action: 'next', keyshortcuts: 'Space' })}`);

const doneMain = (st) => html`${where(st)}<h2 class="pp-rec__done">${T.doneTitle}</h2><p class="pp-rec__sub">${T.doneBody}</p>`;
const doneBar = (id) => bar(html`${button({ size: 'lg', label: T.readAgain, action: 'back', keyshortcuts: 'ArrowLeft' })}${button({ variant: 'primary', size: 'lg', label: T.addTakes, href: `${videoHref(id)}?tab=takes` })}`);

const emptyMain = () => html`<p class="pp-rec__sub">${T.empty}</p>`;
const emptyBar = (id) => bar(button({ variant: 'primary', size: 'lg', label: T.toVideo, href: videoHref(id) }));

/** The page for a loaded video: model = linesFrom(detail), st = the position,
 *  ui.wake = 'on' | 'off' | null, ui.sizeStep = current size step index (default = DEFAULT_SIZE_STEP). */
export function recordHtml(id, model, st, ui = {}) {
  const title = model.title || T.title;
  const sizeStep = typeof ui.sizeStep === 'number' ? ui.sizeStep : DEFAULT_SIZE_STEP;
  if (!model.lines.length) return shell(title, html`<div class="pp-rec__main">${emptyMain()}</div>${emptyBar(id)}`, id);
  const done = isDone(st);
  // data-size is always set so the CSS custom property is always applied; the base CSS sets the default value.
  return html`<div class="pp-rec" data-size="${sizeStep}">${head(title, id)}<div class="pp-rec__main">${done ? doneMain(st) : lineMain(model, st)}${wakeNote(ui.wake)}<p class="pp-rec__hint">${T.hint}</p></div>${done ? doneBar(id) : lineBar(st)}</div>`;
}

export const loadingHtml = () => shell(T.title, html`<div class="pp-rec__main">${loading({ shape: 'page' })}</div>`);
/** A sentence that says what failed; `retry` adds the one Try again button. */
export const problemHtml = (what, retry = false) => shell(T.title, html`<div class="pp-rec__main">${errorBox({ what, retryAction: retry ? 'retry' : undefined })}</div>`);
