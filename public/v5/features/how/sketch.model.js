// What the small drawing of the frame shows, in the frame's own numbers (1080 x 1920). The geometry is the render's:
// splitFrame and facePlacement (src/media/slides.js) and faceCrop (src/media/split.js); a test pins them together.
import { fmt } from '../../strings/en.js';
import { HOW as W } from '../../strings/en.how.js';
import { effective } from './how.model.js';

export const FRAME_W = 1080;
export const FRAME_H = 1920;
const FACE_AT = 0.56; // the face centre, on the whole screen and on the upper half
const MAX_SHIFT = 0.25; // a face that sits high is pushed down by at most this share
const CHROME_TOP = 220; // the platform's own buttons at the top and its caption at the bottom
const CHROME_BOTTOM = 470; //   (Settings' safe area as it is shipped)
export const CAPTION_LOW = 1400;

/** Where a picture of iw x ih goes in a box 1080 x h so that the face (faceY of its height) lands at `at` of the box. */
export function placeFace({ iw, ih, h = FRAME_H, faceY, at = FACE_AT, maxShift = MAX_SHIFT }) {
  const scale = Math.max(FRAME_W / iw, h / ih);
  const w = iw * scale;
  const tall = ih * scale;
  const want = faceY * tall - h * at;
  const cropY = want >= 0 ? Math.round(Math.min(want, tall - h)) : 0;
  const shift = want >= 0 ? 0 : Math.round(Math.min(-want, h * maxShift) / 2) * 2;
  return Object.freeze({ x: (FRAME_W - w) / 2, y: shift - cropY, w, h: tall, cropY, shift, faceRow: faceY * tall - cropY + shift });
}

/** The two halves: which part is his and which the picture's, and where his face sits in his. */
export function halves(presenterHeight, order) {
  const presH = Math.round(presenterHeight / 2) * 2;
  const clipH = FRAME_H - presH;
  if (order !== 'clipTop') return Object.freeze({ him: { y: 0, h: presH }, picture: { y: presH, h: clipH }, seam: presH, at: FACE_AT });
  const at = Math.min(0.42, Math.max(0.25, (FRAME_H - CHROME_BOTTOM - clipH - 120) / presH));
  return Object.freeze({ him: { y: clipH, h: presH }, picture: { y: 0, h: clipH }, seam: clipH, at });
}

const whatOf = (line) => (line?.clip === 'page' ? 'page' : line?.clip === 'motion' ? 'card' : line?.moving ? 'clip' : 'picture');

/** Which arrangement `view` is: { kind: 'face' | 'half' | 'full' | 'alone', what, n } ('first' also says the opening line). */
function arrangement(screen, draft) {
  const now = effective(screen, draft);
  const line = draft.view.startsWith('line:') ? screen.lines.find((l) => `line:${l.id}` === draft.view) ?? null : null;
  const n = line?.n ?? null;
  if (now.mode === 'none') return { kind: 'alone', what: whatOf(line ?? screen.lines.find((l) => l.card)), n };
  if (draft.view === 'first' && now.faceFirst) {
    const auto = screen.coldMode === 'off' ? null : screen.suggestion;
    const id = now.coldOpen === 'auto' ? auto : now.coldOpen;
    const opener = id ? screen.openers.find((o) => o.id === id) : null;
    return opener ? { kind: 'half', what: 'clip', n: opener.n, first: true } : { kind: 'face', what: null, n: null, first: true };
  }
  if (!now.faceFirst) return { kind: 'half', what: whatOf(line), n }; // a photo or a split video: every line on half
  if (draft.view === 'half') return { kind: 'half', what: 'picture', n: null };
  if (!line || line.n === 1) return { kind: 'face', what: null, n };
  if (line.card) return { kind: now.showOf(line) === 'full' ? 'full' : 'half', what: whatOf(line), n };
  return line.moving ? { kind: 'half', what: whatOf(line), n } : { kind: 'face', what: null, n };
}

function sentenceOf({ kind, what, n, first }, order) {
  const D = W.drawing;
  if (first) return `${D.first}${kind === 'face' ? D.firstFace : fmt(D.firstClip, { n })}`;
  const words = { face: D.face, alone: D.alone, full: D.full, half: order === 'clipTop' ? D.halfBottom : D.halfTop };
  return `${n ? fmt(D.line, { n }) : ''}${fmt(words[kind], { what: W.what[what ?? 'picture'] })}`;
}

/** The drawing: the parts, where his picture lies in his part (`still` = { w, h } of it, or null) and one sentence that says it. */
export function sketchOf(screen, draft, still = null) {
  const now = effective(screen, draft);
  const found = arrangement(screen, draft);
  const { kind } = found;
  const split = kind === 'half' ? halves(screen.presenterHeight, now.splitOrder) : null;
  const him = kind === 'alone' || kind === 'full' ? null : split?.him ?? { y: 0, h: FRAME_H };
  const picture = kind === 'face' ? null : split?.picture ?? { y: 0, h: FRAME_H };
  const size = still ? { iw: still.w, ih: still.h } : { iw: FRAME_W, ih: FRAME_H };
  const place = him ? placeFace({ ...size, h: him.h, faceY: now.focusY, at: split ? split.at : FACE_AT, maxShift: split ? 0 : MAX_SHIFT }) : null;
  const room = now.mode === 'camera' || now.mode === 'avatar' ? now.background : 'original';
  return Object.freeze({
    kind,
    what: found.what,
    him: him ? Object.freeze({ ...him, place }) : null,
    picture: picture ? Object.freeze(picture) : null,
    float: kind === 'face' && !found.first && now.faceFirst, // the small card that lies over his picture
    seam: split?.seam ?? null,
    studio: room === 'studio',
    soft: now.mode === 'camera' && room !== 'studio' && now.look === 'depth',
    polish: now.mode === 'camera' && room !== 'studio' && now.look !== 'original',
    card: now.card,
    sentence: sentenceOf(found, now.splitOrder),
  });
}

/** True when moving the slider higher changes nothing in this drawing: on the whole screen he cannot go above how he was filmed. */
export function atTop(screen, draft, still = null) {
  const sketch = sketchOf(screen, draft, still);
  if (sketch.kind !== 'face' || !sketch.him) return false;
  const size = still ? { iw: still.w, ih: still.h } : { iw: FRAME_W, ih: FRAME_H };
  const at = (faceY) => placeFace({ ...size, faceY }).y;
  const { focusY } = effective(screen, draft);
  return focusY < 1 && at(focusY) === at(1);
}
