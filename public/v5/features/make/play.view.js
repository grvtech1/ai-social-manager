// App v5 P1D (PR D4): Play all. Pure: a light 9:16 preview that moves through the shots on the voice times, with the line,
// the shot number and the clock. It is labelled as a preview of the shots, never as the final video.
import { html } from '../../core/html.js';
import { icon } from '../../ui/icons.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { shotCards } from './board.model.js';
import { frameView, progressView } from './board.view.js';
import { playSpans, playLength, clockText } from './play.model.js';

const M = STRINGS.make;

const clampIndex = (cards, index) => Math.max(0, Math.min(cards.length - 1, index));

/** 'Shot 4 of 8 · 0:16 / 0:48' (the page updates this text while it plays, without drawing the frame again). */
export function playClockText(state, index, t) {
  const total = playLength(playSpans(state));
  const n = state.lines[clampIndex(state.lines, index)]?.n ?? 1;
  return `${fmt(M.playNow, { n, total: state.lines.length })} · ${clockText(t)} / ${clockText(total)}`;
}

/** How far the preview is, in percent. */
export function playPercent(state, t) {
  const total = playLength(playSpans(state));
  return total ? Math.round((Math.min(t, total) / total) * 100) : 0;
}

/** ui = { index (the shot on now), t (seconds), playing }. */
export function playView(state, { index = 0, t = 0, playing = true } = {}) {
  const cards = shotCards(state);
  const card = cards[clampIndex(cards, index)];
  if (!card) return '';
  const shown = { ...card, kind: 'ready', status: null }; // the preview shows the frame itself, not the state words
  return html`<div class="mk-play" role="dialog" aria-modal="true" aria-labelledby="mk-play-h"><div class="mk-pbox">
<div class="mk-phead"><h3 id="mk-play-h">${M.playTitle}</h3><button type="button" class="btn sm q" data-act="play-close">${icon('close', { small: true })}${M.playClose}</button></div>
<div class="mk-pstage">${frameView(shown, { lang: state.lang, cls: 'mk-pfr' })}</div>
<p class="mk-pline"${state.lang ? html` lang="${state.lang}"` : ''}>“${card.text}”</p>
<div class="mk-pctl"><button type="button" class="btn sm" data-act="play-toggle">${icon(playing ? 'pause' : 'play', { small: true })}${playing ? M.playPause : M.playResume}</button>${progressView(playPercent(state, t), M.playTitle)}<span class="mk-pclock">${playClockText(state, index, t)}</span></div>
</div></div>`;
}
