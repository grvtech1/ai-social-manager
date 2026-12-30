// App v5 P1D (PR D4): the storyboard. Pure: one row of 9:16 shot cards (real frames, number badge, look tag, a clear state),
// the thin timeline strip (each shot as wide as its seconds, in its look's colour, with the Play all playhead) and the voice
// track. Positions are SVG attributes (no style attribute: strict CSP); every value is escaped by html``.
import { html } from '../../core/html.js';
import { icon } from '../../ui/icons.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { shotCards, segments } from './board.model.js';
import { playSpans, playLength, clockText } from './play.model.js';
import { voiceView } from './voice.view.js';
import { offAttr } from './off.js';
import { freshView, sourceView } from './preview.view.js';

const M = STRINGS.make;
const pct = (x) => `${Math.round(Math.min(100, Math.max(0, x)) * 100) / 100}%`;
const langOf = (lang) => (lang ? html` lang="${lang}"` : '');

/** A progress bar as SVG: a width in percent, or a moving stripe when the engine gives no percent. */
export function progressView(progress, label) {
  if (progress === null) return html`<svg class="mk-pb busy" role="progressbar" aria-label="${label}"><rect class="bg" width="100%" height="100%" rx="3"/><rect class="fill" width="40%" height="100%" rx="3"/></svg>`;
  return html`<svg class="mk-pb" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${progress}" aria-label="${label}"><rect class="bg" width="100%" height="100%" rx="3"/><rect class="fill" width="${pct(progress)}" height="100%" rx="3"/></svg>`;
}

const fixLine = (fix) => (fix ? html`<span class="mk-fix"><b>${M.state.fix}</b> ${fix}</span>` : '');

/** The words over a frame for its state (queued, making, failed, waits, gone). Ready and not-made frames have none. */
function overlayView(card) {
  const s = card.status;
  if (!s || card.kind === 'notMade') return '';
  // Queued and making: the frame stays dimmed behind; the words sit on a small solid paper chip so they read over any frame.
  if (card.kind === 'queued' || card.kind === 'paused') return html`<span class="mk-ov q"><span class="mk-sc"><span class="mk-ot">${s.title}</span><span class="mk-od">${s.detail}</span></span></span>`;
  if (card.kind === 'making') return html`<span class="mk-ov m"><span class="mk-sc"><span class="mk-ot">${s.title}</span>${s.detail ? html`<span class="mk-od">${s.detail}</span>` : ''}${progressView(card.progress, s.label)}</span></span>`;
  return html`<span class="mk-ov bad k-${card.kind}">${icon('warn', { small: true })}<span class="mk-ot">${s.title}</span>${s.detail ? html`<span class="mk-od">${s.detail}</span>` : ''}${fixLine(s.fix)}</span>`;
}

/** A clip as a still picture: its first moment. It never plays by itself; "Watch" opens it. */
export const stillOfClip = (url) => html`<video class="mk-vt" src="${url}#t=0.1" muted playsinline preload="metadata" tabindex="-1" aria-hidden="true"></video>`;

/** The 9:16 frame of a shot: the made preview or the real/sample frame (the Text card is drawn), badge, tag, state. */
export function frameView(card, { lang = '', cls = 'mk-fr' } = {}) {
  const inner = card.card
    ? html`<span class="mk-txt"><span${langOf(lang)}>${card.cardText}</span></span>`
    : card.video ? stillOfClip(card.video)
      : card.img ? html`<img src="${card.img}" alt="" loading="lazy" decoding="async">` : html`<span class="mk-noimg"></span>`;
  const rib = card.kind === 'notMade' ? html`<span class="mk-rib">${M.state.notMade}</span>` : '';
  return html`<span class="fr ${cls} ${card.lookCls} k-${card.kind}">${inner}${rib}<span class="mk-num">${card.n}</span>${card.tag ? html`<span class="tag ${card.tag}">${card.lookLabel}</span>` : ''}${overlayView(card)}</span>`;
}

/** A ready 3D shot is a video on the laptop-only engine route: a visible link that opens it in a new tab; on the phone, where to watch it. */
export const watchView = (card, canWrite) => {
  if (!card.watch) return '';
  return canWrite
    ? html`<a class="link mk-watch" href="${card.watch}" target="_blank" rel="noopener">${card.watchPick ? M.reuse.watch : M.watchPreview}</a>`
    : html`<span class="mk-why mk-watch">${M.watchLaptop}</span>`;
};

const stateWord = (card) => (card.kind === 'ready' ? M.state.ready : card.status?.label ?? '');

/** One card. The selected card is pressed and is the one Tab stops on (the arrows move between cards). */
export function shotCardView(card, { selected = false, lang = '', canWrite = true, busy = false } = {}) {
  const retry = card.kind === 'failed' && card.status?.action
    ? html`<button type="button" class="btn sm mk-retry" data-retry="${card.lineId}"${offAttr(!canWrite, busy)}>${icon('redo', { small: true })}${M.state.tryAgain}</button>` : '';
  return html`<li class="mk-cell"><button type="button" class="mk-shot${selected ? ' on' : ''}" data-shot="${card.lineId}" aria-pressed="${selected ? 'true' : 'false'}" tabindex="${selected ? '0' : '-1'}" aria-label="${fmt(M.shotAria, { n: card.n, look: card.lookLabel, state: stateWord(card) })}">${frameView(card, { lang })}<span class="mk-say"${langOf(lang)}>${card.text}</span><span class="mk-tm">${card.atText}</span>${card.sample ? html`<span class="mk-tm">${M.state.sampleStyle}</span>` : ''}</button>${retry}${watchView(card, canWrite)}${freshView(card)}${sourceView(card)}</li>`;
}

/** The strip under the cards: one segment per shot, as wide as its seconds, in its look's colour; the playhead for Play all. */
export function stripView(state, selected) {
  const segs = segments(state).map((s) => html`<svg class="mk-seg ${s.cls}${s.lineId === selected ? ' on' : ''}" data-seg="${s.lineId}" x="${pct(s.from)}" y="0" width="${pct(s.width)}" height="100%"><rect x="0" y="0" width="100%" height="100%" rx="4"/><text x="50%" y="50%" dy=".35em">${s.n}</text></svg>`);
  const end = playLength(playSpans(state));
  return html`<div class="mk-tl"><span class="mk-tlh">${M.timeline}</span><svg class="mk-strip" role="img" aria-label="${M.timelineAria}">${segs}<line class="mk-ph" id="mk-ph" x1="0%" x2="0%" y1="0" y2="100%"/></svg><span class="mk-tle">${end ? `0:00 – ${clockText(end)}` : ''}</span></div>`;
}

/** The storyboard box: the cards, the strip and the voice. ui = { selected, peaks, busy, words (the stop-and-ask list state) }. */
export function boardView(state, { selected = null, peaks = null, busy = false, words = null } = {}) {
  const cards = shotCards(state).map((c) => shotCardView(c, { selected: c.lineId === selected, lang: state.lang, canWrite: state.canWrite, busy }));
  return html`<section class="mk-board" aria-label="${M.boardAria}"><div class="mk-scroll"><ul class="mk-shots mk-n${Math.min(8, state.lines.length)}">${cards}</ul></div>
${stripView(state, selected)}${voiceView(state, { peaks, selected, words })}</section>`;
}
