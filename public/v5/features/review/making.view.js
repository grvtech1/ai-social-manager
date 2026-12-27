// Check while there is no finished video to check: the card (a strip of paper with what is true now, the steps, the ways on) and his print beside it.
// Pure: model in (making.model.js), markup out. No style attributes. data-focus names a control, so a redraw keeps the keyboard where it was.
// The times are written into their places by making.panel.js, so a second that passes does not draw the card again.
import { html } from '../../core/html.js';
import { icon } from '../../ui/icons.js';
import { pictureOf, videoPicture } from '../../ui/video-picture.js';
import { home } from '../../strings/en.home.js';
import { MAKING as M } from '../../strings/en.making.js';
import { REMAKE } from '../../strings/en.remake.js';

const MARK = Object.freeze({ done: () => icon('check', { small: true }), bad: () => icon('warn', { small: true }) });

function stepView({ name, look, say }, i) {
  const here = look === 'now' || look === 'wait';
  const text = look === 'now' ? html`<span class="mv-say" data-mv="now"></span>` : say ? html`<span class="mv-say">${say}</span>` : '';
  return html`<li class="mv-row is-${look}"${here ? html` aria-current="step"` : ''}><span class="mv-mark" aria-hidden="true">${MARK[look]?.() ?? (look === 'now' ? '' : i + 1)}</span><span>${look === 'done' ? html`<span class="sr">${M.doneStep}</span> ` : ''}<b>${name}</b></span>${text}</li>`;
}

/** The one question before it starts: what it may cost, or do by itself after. */
const askView = (asks, yes) => html`<div class="confirm" role="alert">${asks.map((text) => html`<b>${text}</b>`)}<div class="acts"><button type="button" class="btn sm k" data-mv-do="yes" data-focus="mv-yes">${yes}</button><button type="button" class="btn sm" data-mv-do="no" data-focus="mv-no">${REMAKE.back}</button></div></div>`;

function actsView({ go, main, to, stop }, { busy, stopping }) {
  const off = html` aria-disabled="true" aria-busy="true"`;
  return html`<div class="mv-acts">${go ? html`<button type="button" class="btn k" data-mv-do="go" data-focus="mv-go"${busy ? off : ''}>${busy ? M.starting : go.label}</button>` : ''}${main ? html`<a class="btn k" href="${main.href}" data-focus="mv-main">${main.label}</a>` : ''}${
    to ? html`<a class="btn" href="${to.href}" data-focus="mv-to">${to.label}</a>` : ''}${stop ? html`<button type="button" class="btn" data-mv-do="stop" data-focus="mv-stop"${stopping ? off : ''}>${stopping ? M.stopping : M.stop}</button>` : ''}</div>`;
}

/** null = the list of the videos is not here yet: an empty print keeps the place. */
const printView = (video) => html`<div class="mv-print hf${video && !pictureOf(video) ? ' paper nopic' : ''}" aria-hidden="true">${video ? videoPicture(video, { words: video.title }) : ''}</div>`;

/** Drawn once: what a screen reader hears, and the place of the card. */
export const makingShell = () => html`<p class="sr" role="status" aria-live="polite" data-mv-heard></p><div class="mv" data-mv-body></div>`;

/** p = makingPage(); picture = { title, lang, coverUrl, frameUrl } or null (not known yet); ask = the sentences of the question, or null. */
export function makingView(p, { picture = null, ask = null, busy = false, stopping = false, error = '', offline = false } = {}) {
  const times = p.kind === 'making' ? html`<b data-mv="ready"></b> ` : '';
  return html`<div class="phead"><h2 id="mv-h" tabindex="-1">${p.title}</h2></div>${printView(picture)}<div class="box mv-sheet">${
    p.lines.length ? html`<p class="mv-line">${times}${p.lines.join(' ')}</p>` : ''}${
    p.rows.length ? html`<ol class="mv-steps" aria-label="${M.list}">${p.rows.map(stepView)}</ol>` : ''}${
    p.why ? html`<p class="mv-why">${p.why}</p>` : ''}${
    p.notes.length ? html`<p class="mv-note">${p.notes.join(' ')}${p.pausedLink ? html` <a class="tlink" href="#/settings/safety">${home.posting.safety}</a>` : ''}</p>` : ''}${
    offline ? html`<p class="mv-note">${M.offline}</p>` : ''}${
    ask ? askView(ask, p.go.label) : actsView(p, { busy, stopping })}${
    error ? html`<p class="say bad" role="alert">${error}</p>` : ''}</div>`;
}
