// A caption drawn as the video draws it (src/media/captions.js buildAss), as SVG on the final frame of 1080 x 1920: the same letters, outline, marker and place,
// for the picture over the player and for the samples in the Captions panel. Pure: the width of a text comes in from outside. Attributes only, no style.
import { html } from '../../core/html.js';
import { ownPath } from '../../core/own-path.js';
import { placeOf } from './controls.model.js';

export const FRAME = Object.freeze({ w: 1080, h: 1920 });
const SAFE = Object.freeze({ top: 220, bottom: 470, left: 72, right: 150 }); // config/default-settings.json safeArea
const FACE_BOTTOM = 210; // src/media/face-caption-zone.js: a video of him on camera lets captions stand lower
const EM = 1 / 1.21; // the render's font size counts the whole height of the letters (Inter: 1.21 of its em)
const DROP = 0.2; // the part of that height under the baseline
const OUTLINE = 7;
const PAD = 10; // round the marked word
const PLACES = Object.freeze({ top: 0.34, middle: 0.6, bottom: 1 });
const FONT = 'Caption, Inter, sans-serif';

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
  return Object.freeze({ x: place === 'auto' ? (safe.left + FRAME.w - safe.right) / 2 : (position?.x ?? 0.5) * FRAME.w, bottom: Math.min(low, y * FRAME.h), room: FRAME.w - safe.left - safe.right });
}

/** The words in lines no wider than the room. */
function linesOf(words, em, room, measure) {
  return words.reduce((out, w) => {
    const last = out.at(-1);
    return last && measure([...last, w].map((x) => x.text).join(' '), em) <= room ? [...out.slice(0, -1), [...last, w]] : [...out, [w]];
  }, []);
}

/** One caption: words [{ text }], `on` = the word being said, look = captionStyle(), spot = captionSpot(). */
export function captionSvg({ words, on = 0, look, spot, measure = roughWidth }) {
  const em = look.size * EM;
  const all = words.map((w, n) => ({ text: w.text, n }));
  const lines = linesOf(all, em, spot.room, measure);
  const active = all.length > 1 && look.style !== 'none' ? on : -1; // a single word is never marked in the video
  const marked = look.style === 'highlighter' || look.style === 'box';
  return html`${lines.map((line, i) => {
    const y = spot.bottom - (lines.length - 1 - i) * look.size - look.size * DROP;
    const wide = measure(line.map((w) => w.text).join(' '), em);
    const start = (w) => spot.x - wide / 2 + (w === line[0] ? 0 : measure(`${line.slice(0, line.indexOf(w)).map((x) => x.text).join(' ')} `, em));
    const word = line.find((w) => w.n === active);
    const box = word && marked;
    const text = (attrs, inner) => html`<text x="${Math.round(spot.x)}" y="${Math.round(y)}" text-anchor="middle" font-family="${FONT}" font-weight="800" font-size="${em.toFixed(1)}" ${attrs}>${inner}</text>`;
    const fill = (w) => (w !== word ? look.colours.text : look.style === 'highlighter' ? '#111111' : look.style === 'box' ? '#FFFFFF' : look.colours.active);
    const inner = line.map((w, j) => html`${j ? ' ' : ''}<tspan fill="${fill(w)}"${w === word && look.style === 'underline' ? html` text-decoration="underline"` : ''}>${w.text}</tspan>`);
    return html`${text(html`fill="none" stroke="#000000" stroke-width="${OUTLINE * 2}" stroke-linejoin="round"`, line.map((w) => w.text).join(' '))}${box ? html`<rect x="${Math.round(start(word) - PAD)}" y="${Math.round(y - look.size * (1 - DROP) - PAD)}" width="${Math.round(measure(word.text, em) + PAD * 2)}" height="${Math.round(look.size + PAD * 2)}" fill="${look.style === 'box' ? '#000000' : look.colours.active}"${look.style === 'box' ? html` fill-opacity="0.8"` : ''}/>` : ''}${text('', inner)}`;
  })}`;
}

/** A small print of the video with one caption on it: `still` = a frame of his recording. It is a picture for the eye only; the button around it has the name. */
export function sampleView({ words, look, still = null, measure }) {
  const spot = { x: 330, bottom: 200, room: 600 };
  const frame = ownPath(still, ['/api/takes/']);
  return html`<svg class="cap-print" viewBox="0 0 660 270" aria-hidden="true" focusable="false"><rect width="660" height="270" fill="#A79F8B"/>${frame ? html`<image href="${frame}" x="0" y="-560" width="660" height="1174" preserveAspectRatio="xMidYMid slice"/>` : ''}${captionSvg({ words, on: Math.min(1, words.length - 1), look, spot, measure })}</svg>`;
}
