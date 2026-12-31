// A caption drawn as the video draws it (src/media/captions.js buildAss), as SVG on the final frame of 1080 x 1920: the same letters, outline, marker and place,
// for the picture over the player and for the samples in the Captions panel. Pure: the width of a text comes in from outside. Attributes only, no style.
import { html } from '../../core/html.js';
import { ownPath } from '../../core/own-path.js';
import { linesOf } from './cap.cues.js';
import { keyOf } from './cap.model.js';
import { blockOf, fxLook } from './capfx/index.js';
import { drawnStyle, lookLines, lookPlace, stillFrame } from './capfx/preview.js';
import { fxSvg } from './capfx/write-svg.js';
import { CAPTION_OUTLINE, CAPTION_POP, CAPTION_SPACING, captionPlacement, captionRoom } from './cap.rule.js';
import { inHisPlace } from './his.view.js';

export const FRAME = Object.freeze({ w: 1080, h: 1920 });
const SAFE = Object.freeze({ top: 220, bottom: 470, left: 72, right: 150 }); // config/default-settings.json safeArea
export const EM = 2048 / 2929; // the render's font size counts the font's full height (Inter ExtraBold: 2269 over the line and 660 under it, on an em of 2048)
export const DROP = 660 / 2929; // the part of that height under the line
const PAD = 10; // round the marked word
const FONT = 'Caption, Inter, sans-serif';
const textOf = (words) => words.map((w) => w.text).join(' ');

/** A width good enough when nothing can measure (tests). */
export const roughWidth = (text, em) => String(text).length * em * 0.62;

/** Where captionPlacement puts a caption; a size or a place that the video refuses (it says why when it is made) stands on the usual line here. */
function placed(cue, by) {
  try { return captionPlacement(cue, by); } catch { return { bottom: by.frame.captionBottom, fontSize: by.fontSize }; }
}

/**
 * Where the captions of this video stand, by the rule of the video itself (cap.rule.js): { room: the widest line, place({ lines, size, measure, marginV }) -> { x: their middle,
 * bottom, size, header? } }, header: true only where the video makes the picture smaller for them. face: { safeBottom, faceTop?, faceBottom? }, where his face stands in the finished video (src/content/caption-face.js); null when the video does not measure
 * it. marginV: of a caption that stands on the seam under his own file (cap.cues.js onSeam).
 */
export function captionSpot(pkg, settings, face = null) {
  const safe = { ...SAFE, ...settings?.production?.safeArea };
  const captions = { ...settings?.production?.captions, ...pkg?.editSettings?.captions };
  const his = { production: { captions, safeArea: { ...safe, bottom: face?.safeBottom ?? safe.bottom } } };
  const frame = { w: FRAME.w - safe.left - safe.right, captionBottom: FRAME.h - his.production.safeArea.bottom };
  const scale = captions.popScale ? CAPTION_POP : 1;
  // block: what a moving look takes at a size (capfx blockOf); its box and its own rise are in it, so the captions' pop is not.
  const place = ({ lines, size, measure, marginV, block = null }) => {
    const widthAtSize = (px) => Math.max(...lines.map((line) => measure(line, px) + Math.max(0, line.length - 1) * CAPTION_SPACING)) * scale;
    const at = placed(marginV ? { marginV } : { ...face }, { settings: his, frame, fontSize: size, lineCount: lines.length, scale: block ? 1 : scale, widthAtSize, block });
    const where = { x: at.positioned ? at.x : (safe.left + FRAME.w - safe.right) / 2, bottom: at.bottom, size: at.fontSize };
    return at.fallback === 'header' ? { ...where, header: true } : where; // header: the picture is made smaller to make room
  };
  return Object.freeze({ room: captionRoom(his, frame), place });
}
/** These lines at their place: as the video puts them, or where a caller already knows it (the Captions screen: { x, bottom }). */
const standing = (spot, lines, { look, measure, marginV }) => spot.place?.({ lines: lines.map(textOf), size: look.size, measure, marginV }) ?? { x: spot.x, bottom: spot.bottom, size: look.size };

/**
 * One caption: words [{ text }], `on` = the word being said, look = captionStyle(), spot = captionSpot(), marginV: as there. counts: how many words stand on each line,
 * where the caller knows the video's own lines (the Captions screen).
 */
export function captionSvg({ words, counts = null, on = 0, look, spot, marginV, measure = roughWidth }) {
  const all = words.map((w, n) => ({ text: w.text, n }));
  const from = (i) => counts.slice(0, i).reduce((sum, n) => sum + n, 0);
  const style = drawnStyle(look, words.map((w) => w.text));
  if (fxLook(style)) {
    const moving = { ...look, style };
    const texts = counts ? counts.map((n, i) => all.slice(from(i), from(i) + n).map((w) => w.text)) : lookLines(all, moving, spot);
    return fxSvg(stillFrame({ lines: texts, on, look: moving, spot, marginV, measure }), `cap-${style}`);
  }
  const lines = counts ? counts.map((n, i) => all.slice(from(i), from(i) + n)) : linesOf(all, (text) => measure(text, look.size), spot.room);
  const { x: middle, bottom, size } = standing(spot, lines, { look, measure, marginV });
  const em = size * EM;
  const wide = (text) => measure(text, em) + text.length * CAPTION_SPACING;
  const active = all.length > 1 && look.style !== 'none' ? on : -1; // a single word is never marked in the video
  const boxed = look.style === 'highlighter' || look.style === 'box';
  const plain = (w) => (look.keys?.has(keyOf(w.text)) ? look.colours.key : look.colours.text);
  const marked = { highlighter: '#111111', box: '#FFFFFF' }[look.style] ?? look.colours.active;
  return html`${lines.map((line, i) => {
    const y = bottom - (lines.length - 1 - i) * size - size * DROP;
    const word = line.find((w) => w.n === active);
    const under = (w) => (w === word && look.style === 'underline' ? html` text-decoration="underline"` : '');
    const text = (attrs, paint) => html`<text x="${Math.round(middle)}" y="${Math.round(y)}" text-anchor="middle" font-family="${FONT}" font-weight="800" font-size="${em.toFixed(1)}" letter-spacing="${CAPTION_SPACING}" ${attrs}>${line.map((w, j) => html`${j ? ' ' : ''}<tspan ${paint(w)}${under(w)}>${w.text}</tspan>`)}</text>`;
    const before = word ? line.slice(0, line.indexOf(word)) : [];
    const x = middle - wide(textOf(line)) / 2 + (before.length ? wide(`${textOf(before)} `) : 0);
    const box = word && boxed ? html`<rect x="${Math.round(x - PAD)}" y="${Math.round(y - size * (1 - DROP) - PAD)}" width="${Math.round(wide(word.text) + PAD * 2)}" height="${Math.round(size + PAD * 2)}" fill="${look.style === 'box' ? '#000000' : look.colours.active}"${look.style === 'box' ? html` fill-opacity="0.8"` : ''}/>` : '';
    const edge = text(html`fill="none" stroke-width="${CAPTION_OUTLINE * 2}" stroke-linejoin="round"`, (w) => html`stroke="${w === word && boxed ? 'none' : '#000000'}"`);
    return html`${edge}${box}${text('', (w) => html`fill="${w === word ? marked : plain(w)}"`)}`;
  })}`;
}

/**
 * A small print of the video with one caption on it, for the eye only (the button around it has the name): cut out of a frame of his recording (`still`) round
 * the place where the caption stands, with him where the finished video has him (`his`). At the edge of the picture the cut moves, never the caption.
 */
export function sampleView({ words, look, spot, still = null, his = null, measure = roughWidth }) {
  const fx = fxLook(drawnStyle(look, words.map((w) => w.text)));
  const lines = fx ? lookLines(words, look, spot) : linesOf(words, (text) => measure(text, look.size), spot.room).map((line) => line.map((word) => word.text));
  const at = fx ? lookPlace(lines, { look, spot, measure }) : spot.place?.({ lines: lines.map((line) => line.join(' ')), size: look.size, measure }) ?? { x: spot.x, bottom: spot.bottom, size: look.size };
  const block = fx ? blockOf(fx, lines) : null;
  const w = Math.max(560, ...(block ? [Math.ceil(block.width(at.size)) + 40] : lines.map((line) => Math.ceil(measure(line.join(' '), at.size * EM)) + 80))); // as wide as the words need
  const tall = block ? Math.ceil(block.height(at.size)) : lines.length * at.size;
  const h = Math.max(Math.round(w * 0.41), tall + 80);
  const cut = (middle, size, all) => Math.round(Math.max(0, Math.min(all - size, middle - size / 2)));
  const x = cut(at.x, w, FRAME.w);
  const y = cut(at.bottom - tall / 2, h, FRAME.h);
  const frame = ownPath(still, ['/api/takes/']);
  return html`<svg class="cap-print" viewBox="${x} ${y} ${w} ${h}" aria-hidden="true" focusable="false"><rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#A79F8B"/>${frame ? inHisPlace(html`<image href="${frame}" width="${FRAME.w}" height="${FRAME.h}" preserveAspectRatio="xMidYMid slice"/>`, his) : ''}${captionSvg({ words, on: Math.min(1, words.length - 1), look, spot, measure })}</svg>`;
}
