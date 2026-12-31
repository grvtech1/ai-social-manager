// The caption over a picture of the video (pure), on the video's own 1080 x 1920 frame. What stands together, how big and where come from the server,
// read out of the file the video is burned with (src/content/caption-still.js); the letters are drawn as on the Edit screen (features/edit/cap.sample.js).
import { html } from '../../core/html.js';
import { ownPath } from '../../core/own-path.js';
import { captionSvg, EM, FRAME, roughWidth } from '../edit/cap.sample.js';
import { blockOf, fxLook, lookSize } from '../edit/capfx/index.js';
import { drawnStyle } from '../edit/capfx/preview.js';

/** For a print of a look when the video's own caption cannot be drawn (moving words). */
export const standIn = (size) => ({ lines: [['Your', 'words']], size, x: 501, bottom: 1450 });

/** The caption on the server's own lines. */
export function captionMarks({ caption, look, measure = roughWidth }) {
  const words = caption.lines.flat().map((text) => ({ text }));
  return captionSvg({ words, counts: caption.lines.map((line) => line.length), on: words.length > 1 ? 1 : 0, look: { ...look, size: caption.size }, spot: { x: caption.x, bottom: caption.bottom }, measure });
}

const pictureMarks = (picture) => {
  const url = ownPath(picture, ['/files/']);
  return url
    ? html`<image href="${url}" width="${FRAME.w}" height="${FRAME.h}" preserveAspectRatio="xMidYMid slice"/>`
    : html`<rect width="${FRAME.w}" height="${FRAME.h}" fill="#CBBD9B"/><rect x="36" y="36" width="${FRAME.w - 72}" height="${FRAME.h - 72}" fill="none" stroke="#57534A" stroke-width="4" stroke-dasharray="22 18"/>`;
};

const CUT = 540; // px of the video: how high the piece round the caption is
/** Where that piece begins: the caption in its middle; at the edge of the picture the piece stops, never the caption. */
const cutTop = ({ lines, size, bottom }) => Math.round(Math.max(0, Math.min(FRAME.h - CUT, bottom - (lines.length * size + CUT) / 2)));

/** The piece of the picture round the caption, as wide as the picture: in a low window it stands large (captions.css), so the letters can be judged. For the eye only: the whole frame has the name. */
export const cutSvg = ({ picture, caption, look, measure }) => html`<svg class="cd-cut" viewBox="0 ${cutTop(caption ?? standIn(look.size))} ${FRAME.w} ${CUT}" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">${pictureMarks(picture)}${caption ? captionMarks({ caption, look, measure }) : ''}</svg>`;

/** The whole frame: the picture (or the paper frame) with the caption where the video has it. Small beside the large piece, it is dark round that piece (cd-veil). */
export function stillSvg({ picture, caption, look, measure, label }) {
  const top = cutTop(caption ?? standIn(look.size));
  return html`<svg class="cd-frame" viewBox="0 0 ${FRAME.w} ${FRAME.h}" role="img" aria-label="${label}">${pictureMarks(picture)}${caption ? captionMarks({ caption, look, measure }) : ''}<path class="cd-veil" d="M0 0H${FRAME.w}V${FRAME.h}H0ZM0 ${top}V${top + CUT}H${FRAME.w}V${top}Z" fill="#14110A" fill-opacity="0.55" fill-rule="evenodd"/></svg>`;
}

/** A small print of one look: cut out of the frame round the place where the caption stands. For the eye only (the button around it has the name). */
export function lookPrint({ picture, caption, look, measure = roughWidth }) {
  const fx = fxLook(drawnStyle(look.style, caption.lines.flat(), look.hindi));
  const size = fx ? lookSize(fx, caption.size) : caption.size; // a moving look has its own letters and its box round them
  const block = fx ? blockOf(fx, caption.lines) : null;
  const widest = block ? block.width(size) - 40 : Math.max(...caption.lines.map((line) => measure(line.join(' '), size * EM)));
  const tall = block ? Math.ceil(block.height(size)) : caption.lines.length * size;
  const w = Math.min(FRAME.w, Math.max(560, Math.ceil(widest) + 80));
  const h = Math.max(Math.round(w * 0.5), tall + 80);
  const cut = (middle, size, all) => Math.round(Math.max(0, Math.min(all - size, middle - size / 2)));
  return html`<svg class="cd-print" viewBox="${cut(caption.x, w, FRAME.w)} ${cut(caption.bottom - tall / 2, h, FRAME.h)} ${w} ${h}" aria-hidden="true" focusable="false">${pictureMarks(picture)}${captionMarks({ caption, look, measure })}</svg>`;
}
