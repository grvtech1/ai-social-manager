// The caption over the player, moving with the video. Browser only; what stands there and how it looks: cap.cues.js, cap.sample.js. A press on it opens its sentence.
import { html } from '../../core/html.js';
import { CS } from '../../strings/en.capsound.js';
import { cueAt, wordAt } from './cap.cues.js';
import { captionSvg, roughWidth } from './cap.sample.js';
import { fxLook } from './capfx/index.js';
import { drawnStyle, lookTrack } from './capfx/preview.js';
import { fxSvg } from './capfx/write-svg.js';

/** The width of a text in the caption's own letters. */
export function createMeasure(doc = globalThis.document) {
  const pen = doc?.createElement?.('canvas')?.getContext?.('2d') ?? null;
  return (text, em) => {
    if (!pen) return roughWidth(text, em);
    pen.font = `800 ${em}px Caption, Inter, sans-serif`;
    pen.fontKerning = 'none'; // the render sets letter after letter
    return pen.measureText(text).width;
  };
}

const stillAsked = () => Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);

/** slot(): the <svg id="e-cap"> over the video. show({ cues, inVideo (clock.model.js videoTime), look, spot, near }) after every change; at(t) with every frame of the player.
 *  reduced(): the viewer asked for less motion, so a moving look stands at rest. */
export function createCaptionStage({ slot, say, measure, reduced = stillAsked }) {
  let now = { cues: [], inVideo: (t) => t, look: null, spot: null, near: false };
  let t = 0;
  let drawn = '';
  let track = null; // of a moving look, made anew after every change
  let look = null; // now.look as the video draws it: decided once from the words of every caption (drawnStyle)
  const asDrawn = () => now.look && { ...now.look, style: drawnStyle(now.look.style, now.cues.flatMap((c) => c.words.map((w) => w.text))) };
  const moving = () => Boolean(look && !look.moving && !look.hand && fxLook(look.style));
  const put = (svg, key, inner) => {
    if (key === drawn) return;
    drawn = key;
    svg.innerHTML = inner();
  };
  const drawLook = (svg) => {
    let v = now.inVideo(t);
    let i = track.indexAt(v);
    // as cueAt: a sentence whose caption is hidden shows none, on a still player too
    if (i < 0 && now.near && !now.cues.some((c) => v >= c.from && v < c.to)) [i, v] = track.near(v);
    const at = i < 0 ? null : track.frame(i, v);
    const on = at ? wordAt(at.cue, v) : 0;
    put(svg, at ? `${i} ${on} ${at.frame.key}` : '', () => (at ? String(html`<g class="capst-cue" data-capline="${at.cue.words[on].k}">${fxSvg(at.frame, 'capst')}</g>`) : ''));
  };
  const draw = () => {
    const svg = slot();
    if (!svg) return;
    if (track) return drawLook(svg);
    const cue = look && !look.moving && !look.hand ? cueAt(now.cues, now.inVideo(t), now) : null;
    const on = cue ? wordAt(cue, now.inVideo(t)) : 0;
    put(svg, cue ? `${cue.k} ${cue.from} ${on}` : '', () => (cue ? String(html`<g class="capst-cue" data-capline="${cue.words[on].k}">${captionSvg({ words: cue.words, on, look, spot: now.spot, marginV: cue.marginV, measure })}</g>`) : ''));
  };
  return Object.freeze({
    show(next) {
      now = { ...now, ...next };
      look = asDrawn();
      track = moving() ? lookTrack(now.cues, { look, spot: now.spot, measure, motion: !reduced() }) : null;
      drawn = null;
      draw();
      const line = say();
      // what stands on the player is the caption of the video (cap.cues.js); only a kind that cannot be drawn here is worth a word
      if (line) line.textContent = now.cues.some((c) => c.words.length) && (now.look?.moving || now.look?.hand) ? CS.notHere : '';
    },
    at(time) { t = time; draw(); },
  });
}
