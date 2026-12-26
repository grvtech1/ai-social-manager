// A caption drawn as the video draws it (src/media/captions.js buildAss), as SVG on the final frame of 1080 x 1920: the same letters, outline, marker and place,
// for the picture over the player and for the samples in the Captions panel. Pure: the width of a text comes in from outside. Attributes only, no style.
import { html } from '../../core/html.js';
import { ownPath } from '../../core/own-path.js';
import { linesOf } from './cap.cues.js';
import { keyOf } from './cap.model.js';
import { placeOf } from './controls.model.js';

export const FRAME = Object.freeze({ w: 1080, h: 1920 });
const SAFE = Object.freeze({ top: 220, bottom: 470, left: 72, right: 150 }); // config/default-settings.json safeArea
const FACE_BOTTOM = 210; // src/media/face-caption-zone.js: a video of him on camera lets captions stand lower
export const EM = 2048 / 2929; // the render's font size counts the font's full height (Inter ExtraBold: 2269 over the line and 660 under it, on an em of 2048)
export const DROP = 660 / 2929; // the part of that height under the line
const OUTLINE = 7;
const SHADOW = 3;
const SPACING = 1; // between two letters
const PAD = 10; // round the marked word
const PLACES = Object.freeze({ top: 0.34, middle: 0.6, bottom: 1 });
const FONT = 'Caption, Inter, sans-serif';
const textOf = (words) => words.map((w) => w.text).join(' ');

/** A width good enough when nothing can measure (tests). */
export const roughWidth = (text, em) => String(text).length * em * 0.62;

/** Where the block of a caption stands: { x: its middle, bottom, room: its widest line }. "Auto" is the lowest free place; the video moves it only to stay clear of his face. */
export function captionSpot(pkg, settings) {
  const safe = { ...SAFE, ...settings?.production?.safeArea };
  const face = (pkg?.presenter?.layout ?? settings?.presenter?.cameraLayout ?? 'face') === 'face';
  const low = FRAME.h - (face ? Math.min(FACE_BOTTOM, safe.bottom) : safe.bottom);
  const place = placeOf(pkg);
  const position = pkg?.editSettings?.captions?.position;
  const y = place === 'auto' ? 1 : PLACES[place] ?? position?.y ?? 1;
  return Object.freeze({
    x: place === 'auto' ? (safe.left + FRAME.w - safe.right) / 2 : (position?.x ?? 0.5) * FRAME.w,
    bottom: Math.min(low, y * FRAME.h),
    room: place === 'auto' ? FRAME.w * 0.97 : FRAME.w - safe.left - safe.right - 2 * (OUTLINE + SHADOW),
  });
}

/** One caption: words [{ text }], `on` = the word being said, look = captionStyle(), spot = captionSpot(). */
export function captionSvg({ words, on = 0, look, spot, measure = roughWidth }) {
  const em = look.size * EM;
  const wide = (text) => measure(text, em) + text.length * SPACING;
  const all = words.map((w, n) => ({ text: w.text, n }));
  const lines = linesOf(all, (text) => measure(text, look.size), spot.room);
  const active = all.length > 1 && look.style !== 'none' ? on : -1; // a single word is never marked in the video
  const boxed = look.style === 'highlighter' || look.style === 'box';
  const plain = (w) => (look.keys?.has(keyOf(w.text)) ? look.colours.key : look.colours.text);
  const marked = { highlighter: '#111111', box: '#FFFFFF' }[look.style] ?? look.colours.active;
  return html`${lines.map((line, i) => {
    const y = spot.bottom - (lines.length - 1 - i) * look.size - look.size * DROP;
    const word = line.find((w) => w.n === active);
    const under = (w) => (w === word && look.style === 'underline' ? html` text-decoration="underline"` : '');
    const text = (attrs, paint) => html`<text x="${Math.round(spot.x)}" y="${Math.round(y)}" text-anchor="middle" font-family="${FONT}" font-weight="800" font-size="${em.toFixed(1)}" letter-spacing="${SPACING}" ${attrs}>${line.map((w, j) => html`${j ? ' ' : ''}<tspan ${paint(w)}${under(w)}>${w.text}</tspan>`)}</text>`;
    const before = word ? line.slice(0, line.indexOf(word)) : [];
    const x = spot.x - wide(textOf(line)) / 2 + (before.length ? wide(`${textOf(before)} `) : 0);
    const box = word && boxed ? html`<rect x="${Math.round(x - PAD)}" y="${Math.round(y - look.size * (1 - DROP) - PAD)}" width="${Math.round(wide(word.text) + PAD * 2)}" height="${Math.round(look.size + PAD * 2)}" fill="${look.style === 'box' ? '#000000' : look.colours.active}"${look.style === 'box' ? html` fill-opacity="0.8"` : ''}/>` : '';
    const edge = text(html`fill="none" stroke-width="${OUTLINE * 2}" stroke-linejoin="round"`, (w) => html`stroke="${w === word && boxed ? 'none' : '#000000'}"`);
    return html`${edge}${box}${text('', (w) => html`fill="${w === word ? marked : plain(w)}"`)}`;
  })}`;
}

/**
 * A small print of the video with one caption on it, for the eye only (the button around it has the name): cut out of a frame of his recording (`still`) round
 * the place where the caption stands. At the edge of the picture the cut moves, never the caption.
 */
export function sampleView({ words, look, spot, still = null, measure = roughWidth }) {
  const lines = linesOf(words, (text) => measure(text, look.size), spot.room);
  const w = Math.max(560, ...lines.map((line) => Math.ceil(measure(textOf(line), look.size * EM)) + 80)); // as wide as the words need
  const tall = lines.length * look.size;
  const h = Math.max(Math.round(w * 0.41), tall + 80);
  const cut = (middle, size, all) => Math.round(Math.max(0, Math.min(all - size, middle - size / 2)));
  const x = cut(spot.x, w, FRAME.w);
  const y = cut(spot.bottom - tall / 2, h, FRAME.h);
  const frame = ownPath(still, ['/api/takes/']);
  return html`<svg class="cap-print" viewBox="${x} ${y} ${w} ${h}" aria-hidden="true" focusable="false"><rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#A79F8B"/>${frame ? html`<image href="${frame}" width="${FRAME.w}" height="${FRAME.h}" preserveAspectRatio="xMidYMid slice"/>` : ''}${captionSvg({ words, on: Math.min(1, words.length - 1), look, spot, measure })}</svg>`;
}
