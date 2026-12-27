// The caption over the player, moving with the video. Browser only; what stands there and how it looks: cap.cues.js, cap.sample.js. A press on it opens its sentence.
import { html } from '../../core/html.js';
import { CS } from '../../strings/en.capsound.js';
import { cueAt, wordAt } from './cap.cues.js';
import { captionSvg, roughWidth } from './cap.sample.js';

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

/** slot(): the <svg id="e-cap"> over the video. show({ cues, inVideo (clock.model.js videoTime), look, spot, near }) after every change; at(t) with every frame of the player.
 * seam(t): the line it stands on while a clip fills the upper half (over.route.js), else null. */
export function createCaptionStage({ slot, say, measure, seam = () => null }) {
  let now = { cues: [], inVideo: (t) => t, look: null, spot: null, near: false };
  let t = 0;
  let drawn = '';
  const draw = () => {
    const svg = slot();
    if (!svg) return;
    const cue = now.look && !now.look.moving && !now.look.hand ? cueAt(now.cues, now.inVideo(t), now) : null;
    const on = cue ? wordAt(cue, now.inVideo(t)) : 0;
    const bottom = cue ? seam(t) : null;
    const key = cue ? `${cue.k} ${cue.from} ${on} ${bottom}` : '';
    if (key === drawn) return;
    drawn = key;
    svg.innerHTML = cue ? String(html`<g class="capst-cue" data-capline="${cue.words[on].k}">${captionSvg({ words: cue.words, on, look: now.look, spot: bottom === null ? now.spot : { ...now.spot, bottom }, measure })}</g>`) : '';
  };
  return Object.freeze({
    show(next) {
      now = { ...now, ...next };
      drawn = null;
      draw();
      const line = say();
      // what stands on the player is the caption of the video (cap.cues.js); only a kind that cannot be drawn here is worth a word
      if (line) line.textContent = now.cues.some((c) => c.words.length) && (now.look?.moving || now.look?.hand) ? CS.notHere : '';
    },
    at(time) { t = time; draw(); },
  });
}
