// What the small drawing of the frame shows, in the frame's own numbers (1080 x 1920). His place is the video's own rule (edit/place.rule.js), the halves are
// splitFrame (src/media/slides.js); a test pins them together.
import { fmt } from '../../strings/en.js';
import { HOW as W } from '../../strings/en.how.js';
import { CARDS_AT, facePlacement, hisPlace, ownFace, standsLow } from '../edit/place.rule.js';
import { seamUnder } from '../edit/over.shape.js';
import { effective } from './how.model.js';

export const FRAME_W = 1080;
export const FRAME_H = 1920;
const CHROME_TOP = 220; // the platform's own buttons at the top and its caption at the bottom
const CHROME_BOTTOM = 470; //   (Settings' safe area as it is shipped)
const CAPTION_ROWS = 102; // of the caption over the seam
export const CAPTION_LOW = 1400;

/** Where his picture of iw x ih lies in his part, and the row his face is on there. */
const laid = ({ iw, ih }, { scale, cropY, shift }, faceY) => Object.freeze({ x: (FRAME_W - iw * scale) / 2, y: shift - cropY, w: iw * scale, h: ih * scale, faceRow: faceY * ih * scale - cropY + shift });

/** The two halves: which part is his and which the picture's, and where his face sits in his. `head`: his head as it was measured, or null; `least`: the row the cards need. */
export function halves(presenterHeight, order, head = null, least = 0) {
  const half = Math.round(presenterHeight / 2) * 2;
  const under = order === 'clipTop' && head ? seamUnder(head, { line: FRAME_H - CHROME_BOTTOM, lowest: FRAME_H - half, cap: CAPTION_ROWS, top: CHROME_TOP, least }) : null;
  const presH = under ? FRAME_H - under.seam : half;
  const clipH = FRAME_H - presH;
  if (order !== 'clipTop') return Object.freeze({ him: { y: 0, h: presH }, picture: { y: presH, h: clipH }, seam: presH, at: CARDS_AT });
  const at = under ? under.faceAt : Math.min(0.42, Math.max(0.25, (FRAME_H - CHROME_BOTTOM - clipH - 120) / presH));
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

/** What stands above him for these choices: a page or a card on half the screen keeps his upper part free in the whole video, and a title goes behind his cut-out head. */
function aboveHim(screen, now, cutOut) {
  const { above, cutsOut } = screen.his;
  return { ...above, cards: above.cards || screen.lines.some((l) => l.card && l.n > 1 && now.showOf(l) === 'half'), cutOut: cutsOut && cutOut };
}

/** The drawing: the parts, where his picture lies in his part (`still` = { w, h } of it, or null) and one sentence that says it. */
export function sketchOf(screen, draft, still = null) {
  const now = effective(screen, draft);
  const found = arrangement(screen, draft);
  const { kind } = found;
  const known = now.mode === screen.mode ? screen.his.head : null; // another file is another picture of him
  const split = kind === 'half' ? halves(screen.presenterHeight, now.splitOrder, known, screen.his.seam) : null;
  const him = kind === 'alone' || kind === 'full' ? null : split?.him ?? { y: 0, h: FRAME_H };
  const picture = kind === 'face' ? null : split?.picture ?? { y: 0, h: FRAME_H };
  const size = still ? { iw: still.w, ih: still.h } : { iw: FRAME_W, ih: FRAME_H };
  const room = now.mode === 'camera' || now.mode === 'avatar' ? now.background : 'original';
  const [studio, soft] = [room === 'studio', now.mode === 'camera' && room !== 'studio' && now.look === 'depth'];
  const face = ownFace(known, size);
  const faceY = draft.focusY ?? screen.chosenY ?? face?.faceY ?? screen.focusY;
  const above = aboveHim(screen, now, studio || soft);
  const place = !him ? null
    : split ? laid(size, facePlacement({ ...size, h: him.h, faceY, at: split.at, maxShift: 0 }), faceY)
      : laid(size, hisPlace({ ...size, focusY: faceY, face, above, safeTop: screen.his.safeTop }), face?.faceY ?? faceY);
  return Object.freeze({
    kind,
    what: found.what,
    him: him ? Object.freeze({ ...him, place }) : null,
    picture: picture ? Object.freeze(picture) : null,
    float: kind === 'face' && !found.first && now.faceFirst && screen.his.above.cards, // the small card that lies over his picture
    low: standsLow(above),
    seam: split?.seam ?? null,
    studio,
    soft,
    polish: now.mode === 'camera' && room !== 'studio' && now.look !== 'original',
    card: now.card,
    sentence: sentenceOf(found, now.splitOrder),
  });
}

/** Why the slider moves nothing in this drawing of him on the whole screen: 'filmed', he stays as he filmed himself; 'top', he cannot go higher than that; else ''. */
export function heldAt(screen, draft, still = null) {
  const { kind, low, him } = sketchOf(screen, draft, still);
  if (kind !== 'face') return '';
  if (!low) return 'filmed';
  return him.place.y === sketchOf(screen, { ...draft, focusY: 1 }, still).him.place.y ? 'top' : '';
}
