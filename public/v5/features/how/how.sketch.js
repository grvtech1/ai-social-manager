// The small drawing of the frame: ink on paper, with his own still in it. Pure: the sketch model in, SVG out (every place is
// a number in an attribute, so no style attribute is needed). The picture stays in this browser.
import { html } from '../../core/html.js';
import { CAPTION_LOW, FRAME_H, FRAME_W } from './sketch.model.js';

const r = (n) => Math.round(n);

/** Head and shoulders around the face at height `f` of a part `h` tall. */
const outline = (f, h) => ({
  head: { cx: 540, cy: r(f), rx: 215, ry: 285 },
  shoulders: `M60 ${r(h)}C60 ${r(f + 470)} 290 ${r(f + 300)} 540 ${r(f + 300)}C790 ${r(f + 300)} 1020 ${r(f + 470)} 1020 ${r(h)}Z`,
});
const parts = (shape) => html`<path d="${shape.shoulders}"/><ellipse cx="${shape.head.cx}" cy="${shape.head.cy}" rx="${shape.head.rx}" ry="${shape.head.ry}"/>`;
const figure = (shape, cls) => html`<g class="${cls}">${parts(shape)}</g>`;

/** A drawn studio behind him: a wall, a lamp on a stand and a shelf. */
const studioView = (h) => html`<rect class="hs-wall" width="${FRAME_W}" height="${r(h)}"/><path class="hs-pen" d="M150 ${r(h)}V${r(h * 0.34)}M70 ${r(h * 0.34)}l160 -90 60 110 -160 90zM760 ${r(h * 0.3)}H1040M790 ${r(h * 0.3)}v-120h60v120M880 ${r(h * 0.3)}v-90h110v90"/>`;

function himView(sketch, still) {
  const { him, studio, soft, polish } = sketch;
  const { place, h, y } = him;
  const shape = outline(place.faceRow, h);
  const picture = (cls, cut) => html`<image class="${cls}" href="${still.url}" x="${r(place.x)}" y="${r(place.y)}" width="${r(place.w)}" height="${r(place.h)}" preserveAspectRatio="none"${cut ? html` clip-path="url(#hs-cut)"` : ''}/>`;
  const sharp = polish ? 'hs-polish' : 'hs-plain';
  const cutOut = studio || soft;
  const body = !still
    ? figure(shape, 'hs-figure')
    : cutOut ? html`${soft ? picture('hs-soft') : ''}${picture(sharp, true)}${studio ? figure(shape, 'hs-edge') : ''}` : picture(sharp);
  return html`<svg class="hs-him" x="0" y="${r(y)}" width="${FRAME_W}" height="${r(h)}" viewBox="0 0 ${FRAME_W} ${r(h)}">${cutOut && still ? html`<defs><clipPath id="hs-cut">${parts(shape)}</clipPath></defs>` : ''}<rect class="hs-back" width="${FRAME_W}" height="${r(h)}"/>${studio ? studioView(h) : ''}${body}</svg>`;
}

/** What the picture part holds, drawn in a 1000 x 800 box that is fitted into the part. */
function things(what) {
  if (what === 'page') return html`<rect class="hs-sheet" x="110" y="40" width="780" height="720"/><rect class="hs-mark" x="170" y="326" width="540" height="62"/><path class="hs-pen thick" d="M170 150H700"/><path class="hs-pen" d="M170 250H830M170 356H690M170 450H830M170 540H760M170 630H830"/>`;
  if (what === 'card') return html`<rect class="hs-sheet" x="100" y="90" width="800" height="620"/><rect class="hs-accent" x="100" y="90" width="800" height="150"/><path class="hs-pen fat" d="M220 400H780"/><path class="hs-pen" d="M290 520H710M340 610H660"/>`;
  if (what === 'clip') return html`<rect class="hs-sheet" x="80" y="120" width="840" height="560"/><path class="hs-pen" d="M80 210H920M80 590H920M170 120v90M320 120v90M470 120v90M620 120v90M770 120v90M170 590v90M320 590v90M470 590v90M620 590v90M770 590v90"/><path class="hs-play" d="M420 300L620 400 420 500Z"/>`;
  return html`<rect class="hs-sheet" x="110" y="90" width="780" height="620"/><path class="hs-pen" d="M110 620L360 360 520 520 640 430 890 660"/><circle class="hs-mark" cx="690" cy="240" r="62"/>`;
}

const pictureView = (sketch) => html`<svg class="hs-part hs-c-${sketch.card}" x="0" y="${r(sketch.picture.y)}" width="${FRAME_W}" height="${r(sketch.picture.h)}" viewBox="0 0 ${FRAME_W} ${r(sketch.picture.h)}"><rect class="hs-ground" width="${FRAME_W}" height="${r(sketch.picture.h)}"/><svg x="0" y="0" width="${FRAME_W}" height="${r(sketch.picture.h)}" viewBox="0 0 1000 800" preserveAspectRatio="xMidYMid meet">${things(sketch.what)}</svg></svg>`;

const floatView = (card) => html`<g class="hs-float hs-c-${card}"><rect class="hs-ground" x="96" y="250" width="888" height="520"/><rect class="hs-accent" x="96" y="250" width="888" height="110"/><path class="hs-pen fat" d="M210 510H870"/><path class="hs-pen" d="M290 640H790"/></g>`;

/** The captions: a strip with two ink lines, on the seam of a half screen, else low over his chest. */
const captionView = (at) => html`<g class="hs-cap"><rect x="200" y="${r(at - 62)}" width="680" height="124"/><path class="hs-pen fat" d="M270 ${r(at - 16)}H810"/><path class="hs-pen" d="M360 ${r(at + 28)}H720"/></g>`;

/** `scene` = this video's own first frame, for a video with nobody in the picture: it has its captions, so none are drawn over it. */
export const sketchView = (sketch, still = null, scene = null) => (scene && sketch.kind === 'alone'
  ? html`<svg class="hs-frame" viewBox="0 0 ${FRAME_W} ${FRAME_H}" role="img" aria-label="${sketch.sentence}"><image class="hs-scene" href="${scene.url}" x="0" y="0" width="${FRAME_W}" height="${FRAME_H}" preserveAspectRatio="xMidYMid slice"/></svg>`
  : html`<svg class="hs-frame" viewBox="0 0 ${FRAME_W} ${FRAME_H}" role="img" aria-label="${sketch.sentence}">${sketch.picture ? pictureView(sketch) : ''}${sketch.him ? himView(sketch, still) : ''}${sketch.float ? floatView(sketch.card) : ''}${sketch.seam ? html`<path class="hs-seam" d="M0 ${r(sketch.seam)}H${FRAME_W}"/>` : ''}${captionView(sketch.seam ?? CAPTION_LOW)}</svg>`);

/** A card style as a small print: its paper, its band and two lines of ink. */
export const cardPrint = (style) => html`<svg class="hs-print hs-c-${style}" viewBox="0 0 90 120" aria-hidden="true" focusable="false"><rect class="hs-ground" width="90" height="120"/><rect class="hs-accent" width="90" height="38"/><rect class="hs-sheet" x="9" y="52" width="72" height="56"/><path class="hs-pen" d="M19 70H71M19 84H63M19 98H55"/></svg>`;
