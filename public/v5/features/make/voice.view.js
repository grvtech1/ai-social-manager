// App v5 P1D (PR D4): the voice track under the storyboard. Pure: the narration's waveform (GET /api/assets/:id/waveform peaks)
// with a mark where each shot starts and the selected shot's stretch lit, and whether every line matches the voice.
// Every position is an SVG attribute in percent (no style attribute).
import { html } from '../../core/html.js';
import { icon } from '../../ui/icons.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { segments } from './board.model.js';
import { PAST_SCRIPT } from './choose.model.js';
import { OWN } from '../../strings/en.record.js';
import { START } from '../../strings/en.make-start.js';
import { needsTitle } from './voice-words.view.js';
import { WAYS as W } from '../../strings/en.make-ways.js';

const M = STRINGS.make;
const BARS = 180;
const pct = (x) => `${Math.round(Math.min(100, Math.max(0, x)) * 100) / 100}%`;

/** At most BARS bars: the loudest peak of each bucket (0..1). */
function bars(peaks) {
  if (!Array.isArray(peaks) || !peaks.length) return [];
  const n = Math.min(BARS, peaks.length);
  return Array.from({ length: n }, (_, k) => {
    const from = Math.floor((k * peaks.length) / n);
    const to = Math.max(from + 1, Math.floor(((k + 1) * peaks.length) / n));
    return Math.max(0, Math.min(1, ...peaks.slice(from, to).map((p) => Number(p) || 0)));
  });
}

/** The Fix of a voice that is missing or no longer fits: what to do, and the button that opens the AI voice panel (start.flow.js). A phone only reads. */
const fixView = (state, fix, label) => html`<span class="mk-vfix"><b>${M.state.fix}</b> ${state.canWrite === false ? M.laptop : html`${fix} <button type="button" class="btn sm" data-start="aivoice">${label}</button>`}</span>`;

/** "All 8 lines match the voice", the mismatch with its Fix, "Voice not made yet" with its Fix, or (W0.3) the stop on words with its Fix. */
function statusView(state, words) {
  const v = state.voice;
  if (words?.stopped && words.words.length && !words.done && v.matches !== true) return html`<span class="mk-vs warn">${icon('warn', { small: true })}${needsTitle(words.words.length)}</span><span class="mk-vfix"><b>${M.state.fix}</b> ${M.voiceNeedsFix}</span>`;
  if (!v.assetId) return html`<span class="mk-vs warn">${icon('warn', { small: true })}${M.voiceNone}</span>${fixView(state, M.voiceNoneFix, START.voice.make)}`;
  if (v.own && v.matches === false) return html`<span class="mk-vs bad">${icon('warn', { small: true })}${OWN.mismatch}</span><span class="mk-vfix"><b>${M.state.fix}</b> <a class="tlink" href="#/record/${encodeURIComponent(state.id)}">${OWN.again}</a> ${OWN.after}</span>`;
  if (v.own && v.matches === true) return html`<span class="mk-vs ok">${icon('check', { small: true })}${OWN.match}</span>`;
  if (v.matches === false) return html`<span class="mk-vs bad">${icon('warn', { small: true })}${M.voiceMismatch}</span>${fixView(state, M.voiceMismatchFix, START.voice.makeAgain)}`;
  if (v.matches === true) return html`<span class="mk-vs ok">${icon('check', { small: true })}${fmt(M.voiceMatch, { n: state.lines.length })}</span>`;
  return html`<span class="mk-vs">${M.voiceUnknown}</span>`;
}

const nameView = (name) => html`<span class="mk-vl">${icon('mic', { small: true })}<b>${name}</b></span>`;

/** { peaks (null while loading), selected (lineId), words (the stop-and-ask list state, or null) } -> the voice row. A video that plays its own clip has nothing to make here. */
export function voiceView(state, { peaks = null, selected = null, words = null } = {}) {
  if (state.voice.clip) return html`<div class="mk-voice mk-vclip">${nameView(state.voice.clip === 'camera' ? W.own : W.clipVoice)}</div>`;
  // A face video that is made already: its sound is his recording, whatever the video's answer kept of the clip.
  if (!state.voice.assetId && state.presenter === 'camera' && PAST_SCRIPT.has(state.itemState)) return html`<div class="mk-voice mk-vclip">${nameView(W.own)}</div>`;
  // A face video before its clip: the sound will be the clip's own (the render's rule), so there is no AI voice to make here.
  if (!state.voice.assetId && state.presenter === 'camera') return html`<div class="mk-voice mk-vclip">${nameView(W.ownLater)}${state.canWrite === false ? '' : html`<a class="tlink" href="#/record/${encodeURIComponent(state.id)}">${W.record.name}</a>`}</div>`;
  if (!state.voice.assetId && state.presenter === 'avatar') return html`<div class="mk-voice mk-vclip">${nameView(W.avatarLater)}</div>`;
  const segs = segments(state);
  const sel = segs.find((s) => s.lineId === selected);
  const wave = bars(peaks);
  const drawn = wave.length
    ? wave.map((p, k) => { const h = Math.max(8, p * 100); return html`<rect class="mk-bar" x="${pct((k / wave.length) * 100)}" y="${pct((100 - h) / 2)}" width="${pct(55 / wave.length)}" height="${pct(h)}" rx="1"/>`; })
    : html`<line class="mk-flat" x1="0" x2="100%" y1="50%" y2="50%"/>`;
  const cuts = segs.slice(1).map((s) => html`<line class="mk-cut" x1="${pct(s.from)}" x2="${pct(s.from)}" y1="0" y2="100%"/>`);
  return html`<div class="mk-voice">${nameView(state.voice.own ? W.ownShort : M.voice)}<svg class="mk-wave" aria-hidden="true">${sel ? html`<rect class="mk-span" x="${pct(sel.from)}" y="0" width="${pct(sel.width)}" height="100%" rx="4"/>` : ''}${drawn}${cuts}</svg><span class="mk-vst">${statusView(state, words)}</span></div>`;
}
