// Thumbnails / covers for Shorts and Reels: his real frame with the face large, plus 2–5 huge words.
// One 1080×1920 picture has to survive every crop the platforms make:
//   YouTube search and channel page show the whole 9:16 picture, but small → the words must be huge.
//   Instagram's profile grid shows the middle 3:4 (y 240–1680); some shelves the middle 1:1 (y 420–1500).
// So the words and the face both stay inside y 420–1500 (SAFE). Three looks, so he can choose.
// "*word*" in the line marks the word that gets the accent colour.
// His takes put his head near the top of the frame, so the picture may be moved down; the band it
// leaves at the top is a dark field the picture fades into. His face
// stays the take's own pixels: never upscaled, regraded or retouched.
import fs from 'node:fs';
import { evenLines, measure, wrapText } from './fonts.js';
import { H, W } from './slides.js';
import { THEMES, propSvg } from './thumb-props.js';

export const SAFE = Object.freeze({ top: 420, bottom: 1500, side: 60 });
export const LOOKS = Object.freeze(['bold', 'box', 'badge']);
const ACCENT = '#FFD400';
const INK = '#111111';
const WEIGHT = 800;
const SIZES = [170, 150, 132, 116, 100, 88];
const MAX_LINES = 3;
const LINE_HEIGHT = 1.08;
const MAX_SHIFT = 0.5 * H; // how far the picture may move down (the band above it is a blurred copy)
const FEATHER = 160;
const BAND = '#121212';
// Where the face goes (centre y, forehead-to-chin height) for each look: words above it, or below.
const FACE = { bold: { y: 1230, h: 640 }, box: { y: 1230, h: 640 }, badge: { y: 820, h: 540 } };
export const EYE_AT = 0.38; // eyes sit ~38 % down from the forehead point (MediaPipe 10) to the chin (152)
const MOUTH_AT = 0.78;
const BADGE_SIZE = 84;

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** Words of the line with their accent flag: "ChatGPT *bhool* gaya?" → [{ w: 'ChatGPT' }, { w: 'bhool', accent: true }, …]. */
export function parseLine(line) {
  return String(line ?? '').trim().split(/\s+/).filter(Boolean).map((w) => {
    const m = w.match(/^\*(.+)\*([?!.,]*)$/);
    return m ? { w: `${m[1]}${m[2]}`, accent: true } : { w };
  });
}

/**
 * Scale and offset that put the face at (W/2, faceY) with the given on-canvas height.
 * The zoom never goes past the still's own pixels (maxScale 1: his face is never upscaled to look
 * bigger); a still smaller than the canvas is only scaled up to fill it, and that is reported.
 * Sideways and at the bottom the picture always reaches the edge; at the top it may start up to
 * MAX_SHIFT lower (`shift`), leaving a band for the blurred fill.
 */
export function placePicture({ iw, ih, face, faceHeight = FACE.bold.h, faceY = FACE.bold.y, maxScale = 1 }) {
  const cover = Math.max(W / iw, H / ih);
  const scale = Math.max(cover, Math.min(faceHeight / face.h, maxScale));
  const w = iw * scale;
  const h = ih * scale;
  const x = Math.min(0, Math.max(W - w, W / 2 - face.cx * scale));
  const y = Math.min(MAX_SHIFT, Math.max(H - h, faceY - face.cy * scale));
  const r = (v) => Math.round(v);
  return { scale, x: r(x), y: r(y), w: r(w), h: r(h), shift: Math.max(0, r(y)), faceAt: { x: r(x + face.cx * scale), y: r(y + face.cy * scale) }, faceH: r(face.h * scale) };
}

const blockHeight = (size, lines) => Math.round(size * LINE_HEIGHT * (lines - 1) + size * 1.06);

/** The biggest size at which the words fit `maxWidth` (and `maxHeight`) in at most three lines. */
export function fitWords(words, maxWidth, maxHeight = Infinity) {
  const plain = words.map((x) => x.w).join(' ');
  for (const size of SIZES) {
    const { lines, overflow } = wrapText(plain, { size, weight: WEIGHT, maxWidth, maxLines: MAX_LINES });
    if (!overflow && blockHeight(size, lines.length) <= maxHeight) return { size, lines: evenLines(lines, { size, weight: WEIGHT }), overflow: false };
  }
  const size = SIZES.at(-1);
  return { size, ...wrapText(plain, { size, weight: WEIGHT, maxWidth, maxLines: MAX_LINES }), overflow: true };
}

// Each line as positioned <tspan>s (centred), the accent word in its own colour.
function lineSpans(lineText, accents, { size, y, fill, accentFill }) {
  const words = lineText.split(' ');
  const space = measure(' ', size, WEIGHT);
  const width = words.reduce((s, w) => s + measure(w, size, WEIGHT), 0) + space * (words.length - 1);
  let x = (W - width) / 2;
  return words.map((w) => {
    const span = `<tspan x="${Math.round(x)}" y="${Math.round(y)}" fill="${accents.has(w) ? accentFill : fill}">${esc(w)}</tspan>`;
    x += measure(w, size, WEIGHT) + space;
    return span;
  }).join('');
}

/** The words laid out from `top`: { svg, height, width, overflow }. */
function textBlock(words, { top, maxWidth, maxHeight = Infinity, fill, accentFill, stroke }) {
  const fit = fitWords(words, maxWidth, maxHeight);
  const accents = new Set(words.filter((x) => x.accent).map((x) => x.w));
  const step = fit.size * LINE_HEIGHT;
  const spans = fit.lines.map((l, i) => lineSpans(l, accents, { size: fit.size, y: top + fit.size * 0.86 + i * step, fill, accentFill })).join('');
  const strokeAttrs = stroke ? ` stroke="${stroke}" stroke-width="${Math.round(fit.size * 0.09)}" stroke-linejoin="round" paint-order="stroke"` : '';
  const height = blockHeight(fit.size, fit.lines.length);
  const width = Math.round(Math.max(...fit.lines.map((l) => measure(l, fit.size, WEIGHT))));
  return { svg: `<text font-family="Inter, 'Noto Sans Devanagari'" font-size="${fit.size}" font-weight="${WEIGHT}"${strokeAttrs}>${spans}</text>`, height, width, overflow: fit.overflow };
}

function picture(still, place) {
  const mime = /\.png$/i.test(still.file) ? 'image/png' : 'image/jpeg';
  const href = `data:${mime};base64,${fs.readFileSync(still.file).toString('base64')}`;
  const sharp = `<image href="${href}" x="${place.x}" y="${place.y}" width="${place.w}" height="${place.h}" preserveAspectRatio="none"/>`;
  if (!place.shift) return sharp;
  // The band above the moved picture is a plain dark field (a blurred copy showed a ghost of his
  // face there); the picture's top edge fades into it.
  return `<defs><linearGradient id="fe" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#fff" stop-opacity="1"/></linearGradient>`
    + `<mask id="mk"><rect x="0" y="${place.shift}" width="${W}" height="${FEATHER}" fill="url(#fe)"/><rect x="0" y="${place.shift + FEATHER}" width="${W}" height="${H}" fill="#fff"/></mask></defs>`
    + `<rect width="${W}" height="${H}" fill="${BAND}"/><g mask="url(#mk)">${sharp}</g>`;
}

function shade(fromY, toY, { darkAtBottom = false } = {}) {
  const [a, b] = darkAtBottom ? ['1', '0'] : ['0', '1'];
  return `<defs><linearGradient id="sh" x1="0" y1="${a}" x2="0" y2="${b}"><stop offset="0" stop-color="#000" stop-opacity="0.82"/><stop offset="1" stop-color="#000" stop-opacity="0"/></linearGradient></defs>`
    + `<rect x="0" y="${Math.round(fromY)}" width="${W}" height="${Math.round(toY - fromY)}" fill="url(#sh)"/>`;
}

function badgeSvg(tag, { x = SAFE.side, y = SAFE.top + 10 } = {}) {
  const w = Math.round(measure(tag, BADGE_SIZE, WEIGHT) + BADGE_SIZE * 1.1);
  const h = Math.round(BADGE_SIZE * 1.5);
  return `<g transform="rotate(-4 ${x + w / 2} ${y + h / 2})"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${Math.round(h / 2)}" fill="${ACCENT}" stroke="#000" stroke-width="6"/>`
    + `<text x="${x + w / 2}" y="${Math.round(y + BADGE_SIZE * 1.08)}" text-anchor="middle" font-family="Inter" font-size="${BADGE_SIZE}" font-weight="${WEIGHT}" fill="${INK}">${esc(tag)}</text></g>`;
}

/**
 * One cover. still = { file, width, height, face: { cx, cy, h } } (forehead-to-chin, in the still's
 * pixels), line = "ChatGPT *bhool* gaya?", look = bold | box | badge, badge = a short tag ("1 FIX").
 * crop = { faceHeight, faceY } (src/media/cover-crops.js) puts the face there instead of at the look's own place.
 * Returns { svg, issues }: issues name anything clipped, covering the face, or too small to read.
 */
export function thumbnailSvg({ still, line, look = 'bold', badge = '', crop = null }) {
  if (!LOOKS.includes(look)) throw new Error(`Unknown look "${look}"`);
  const words = parseLine(line);
  if (!words.length) throw new Error('The cover needs a line of text');
  const target = crop ? { h: crop.faceHeight, y: crop.faceY } : FACE[look];
  const place = placePicture({ iw: still.width, ih: still.height, face: still.face, faceHeight: target.h, faceY: target.y });
  const issues = [];
  if (place.scale > 1.02) issues.push(`the frame is smaller than the cover and was enlarged ×${place.scale.toFixed(2)}: use the original take`);
  if (place.faceH < target.h * 0.55) issues.push('the face stays small: pick a frame where he sits closer');
  const forehead = place.faceAt.y - place.faceH / 2;
  const eyes = forehead + place.faceH * EYE_AT;
  const mouth = forehead + place.faceH * MOUTH_AT;
  const chin = forehead + place.faceH;
  const maxWidth = W - 2 * SAFE.side - (look === 'box' ? 90 : 0);
  let overlay;
  if (look === 'bold' || look === 'box') {
    const top = SAFE.top + (look === 'box' ? 50 : 10);
    const t = look === 'bold'
      ? textBlock(words, { top, maxWidth, fill: '#FFFFFF', accentFill: ACCENT, stroke: '#000000' })
      : textBlock(words, { top, maxWidth, fill: INK, accentFill: '#D0021B', stroke: null });
    const pad = 44;
    const bottom = top + t.height + (look === 'box' ? pad : 0);
    if (look === 'bold') overlay = shade(0, bottom + 260) + t.svg;
    else {
      const bw = t.width + pad * 2;
      overlay = `<g transform="rotate(-2.5 ${W / 2} ${top + t.height / 2})"><rect x="${Math.round((W - bw) / 2)}" y="${Math.round(top - pad * 0.6)}" width="${bw}" height="${Math.round(t.height + pad * 1.2)}" rx="22" fill="${ACCENT}" stroke="#000" stroke-width="6"/>${t.svg}</g>`;
    }
    if (t.overflow) issues.push('line too long for three lines');
    if (bottom > SAFE.bottom) issues.push('words reach below the safe area');
    if (bottom > eyes - 30) issues.push('words cover the eyes: shorten the line');
  } else {
    // Below the chin: the words shrink to the room left above the safe area's bottom.
    const room = SAFE.bottom - (chin - 40);
    const probe = textBlock(words, { top: 0, maxWidth, maxHeight: room, fill: '#FFFFFF', accentFill: ACCENT, stroke: '#000000' });
    const top = Math.max(chin - 40, SAFE.bottom - probe.height);
    const t = textBlock(words, { top, maxWidth, maxHeight: room, fill: '#FFFFFF', accentFill: ACCENT, stroke: '#000000' });
    const tag = String(badge || '').trim().slice(0, 12);
    overlay = shade(top - 300, H, { darkAtBottom: true }) + t.svg + (tag ? badgeSvg(tag) : '');
    if (t.overflow) issues.push('line too long for three lines');
    if (top + t.height > SAFE.bottom) issues.push('words reach below the safe area');
    if (top < mouth) issues.push('words cover the mouth: shorten the line');
    if (!tag) issues.push('badge look without a badge: add --badge');
  }
  return { svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${picture(still, place)}${overlay}</svg>`, issues };
}

const href = (file) => `data:${/\.png$/i.test(file) ? 'image/png' : 'image/jpeg'};base64,${fs.readFileSync(file).toString('base64')}`;
const PROP_SIZE = 380;

/**
 * His cut-out with its white sticker edge, moved down by `dy` (never scaled). The edge is for his head and
 * shoulders: it fades out below his chest, and the bottom of the cut-out fades into the background (14 Oct real
 * run: around the chair and his legs at the bottom of the take the edge drew messy white blobs).
 * chin and fh are in the take's own pixels (before the move). `lift` adds a soft shadow under the edge.
 */
export function personSvg({ cutout, dy = 0, chin, fh, lift = false }) {
  const edgeFrom = Math.round(chin + fh * 0.9);
  const edgeTo = Math.round(chin + fh * 1.6);
  const bottom = H - dy; // the canvas bottom, in the take's pixels
  const fade = (id, from, to) => `<linearGradient id="${id}g" gradientUnits="userSpaceOnUse" x1="0" y1="${from}" x2="0" y2="${to}"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#000"/></linearGradient>`
    + `<mask id="${id}" maskUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${H}"><rect width="${W}" height="${H}" fill="url(#${id}g)"/></mask>`;
  return `<defs>${fade('pedge', edgeFrom, edgeTo)}${fade('pbottom', bottom - 320, bottom)}</defs>`
    + `<g transform="translate(0 ${dy})"><image href="${href(cutout.outline)}" x="0" y="0" width="${W}" height="${H}" mask="url(#pedge)"${lift ? ' filter="url(#lift)"' : ''}/>`
    + `<image href="${href(cutout.file)}" x="0" y="0" width="${W}" height="${H}" mask="url(#pbottom)"/></g>`;
}

/**
 * The "pro" cover: his cut-out (the frame's own pixels + an alpha channel, at the same place and size as
 * in the take) with a white sticker edge, on a designed background in the topic's colours, a topic
 * prop beside him, the words big below his face and the badge above them.
 * cutout = { file, outline } (RGBA PNGs the size of the still, from look/thumb_cutout.py).
 * Returns { svg, issues }.
 */
export function proThumbnailSvg({ still, cutout, line, badge = '', prop = '' }) {
  const words = parseLine(line);
  if (!words.length) throw new Error('The cover needs a line of text');
  if (!cutout?.file || !cutout?.outline) throw new Error('The pro look needs the cut-out (look/thumb_cutout.py)');
  if (still.width !== W || still.height !== H) throw new Error(`The pro look needs a ${W}×${H} frame (got ${still.width}×${still.height})`);
  const theme = THEMES[prop] ?? THEMES.plain;
  const issues = [];
  const { cx, cy, h: fh } = still.face;
  const chin = cy + fh / 2;
  const faceHalfW = fh * 0.42;
  // Words below the chin, as large as the room above the safe area's bottom allows.
  const room = SAFE.bottom - (chin + 20);
  const maxWidth = W - 2 * SAFE.side;
  const probe = textBlock(words, { top: 0, maxWidth, maxHeight: room, fill: '#FFFFFF', accentFill: ACCENT, stroke: '#000000' });
  if (room < 200) issues.push('his face sits too low for words below it: pick a frame where he sits higher');
  const top = Math.max(chin + 20, SAFE.bottom - probe.height);
  const t = textBlock(words, { top, maxWidth, maxHeight: room, fill: '#FFFFFF', accentFill: ACCENT, stroke: '#000000' });
  if (t.overflow) issues.push('line too long for the space below his face');
  // Prop on the side with more room, never over his face: beside the face, or below the chin above the
  // words, whichever leaves it bigger (a prop over a hand or the shirt is fine; over the face it is not).
  const side = cx < W / 2 ? 'right' : 'left';
  const faceLeft = cx - faceHalfW;
  const faceRight = cx + faceHalfW;
  const besideW = side === 'right' ? W - SAFE.side - (faceRight + 12) : faceLeft - 12 - SAFE.side;
  const beside = { size: Math.min(PROP_SIZE, besideW, top - 30 - (SAFE.top + 30)), y: Math.max(SAFE.top + 30, Math.min(cy - fh * 0.15, top - 30 - PROP_SIZE)) };
  beside.x = side === 'right' ? W - SAFE.side - beside.size : SAFE.side;
  const below = { size: Math.min(PROP_SIZE, top - 30 - (chin - 20)), y: chin - 20 };
  below.x = side === 'right' ? W - SAFE.side - below.size : SAFE.side;
  const place = beside.size >= below.size ? beside : below;
  const { x: px, y: py, size } = place;
  if (prop && size < 200) issues.push('little room for the prop: it is small');
  const tag = String(badge || '').trim().slice(0, 12);
  // Badge: the first spot that touches neither his face, the prop nor the words (12 Oct: it sat on the prop).
  const bw = Math.round(measure(tag, BADGE_SIZE, WEIGHT) + BADGE_SIZE * 1.1);
  const bh = Math.round(BADGE_SIZE * 1.5);
  const hit = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  const avoid = [
    { x: faceLeft, y: cy - fh * 0.8, w: faceRight - faceLeft, h: chin - (cy - fh * 0.8) },
    // A prop reaches past its box (the chat window's "?", a tilted card): the badge keeps clear of that too.
    ...(prop ? [{ x: px - size * 0.15, y: py - size * 0.15, w: size * 1.3, h: size * 1.3 }] : []),
    { x: SAFE.side, y: top, w: W - 2 * SAFE.side, h: t.height },
  ];
  const propX = side === 'right' ? W - SAFE.side - bw : SAFE.side;
  const otherX = side === 'right' ? SAFE.side : W - SAFE.side - bw;
  const spots = [
    { x: SAFE.side, y: top - bh - 26 }, { x: W - SAFE.side - bw, y: top - bh - 26 },
    { x: propX, y: py + size * 1.15 + 14 }, { x: propX, y: py - size * 0.15 - bh - 14 },
    { x: otherX, y: cy - bh / 2 }, { x: SAFE.side, y: SAFE.top + 10 },
  ].map((s) => ({ ...s, w: bw, h: bh }));
  const spot = spots.find((s) => s.y >= 250 && s.y + bh <= SAFE.bottom && !avoid.some((b) => hit(s, b)));
  if (tag && !spot) issues.push('no free spot for the badge: it overlaps something');
  const badgeAt = spot ?? spots[0];
  const bg =`<defs><radialGradient id="bgr" cx="${(cx / W).toFixed(3)}" cy="${(cy / H).toFixed(3)}" r="0.85"><stop offset="0" stop-color="${theme.inner}"/><stop offset="1" stop-color="${theme.outer}"/></radialGradient>`
    + `<radialGradient id="glow" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stop-color="${theme.glow}" stop-opacity="0.55"/><stop offset="1" stop-color="${theme.glow}" stop-opacity="0"/></radialGradient>`
    + `<pattern id="grid" width="72" height="72" patternUnits="userSpaceOnUse"><path d="M72 0 L0 0 0 72" fill="none" stroke="#FFFFFF" stroke-opacity="0.06" stroke-width="2"/></pattern></defs>`
    + `<rect width="${W}" height="${H}" fill="url(#bgr)"/><rect width="${W}" height="${H}" fill="url(#grid)"/>`
    + `<circle cx="${Math.round(cx)}" cy="${Math.round(cy)}" r="${Math.round(fh * 1.25)}" fill="url(#glow)"/>`;
  const person = personSvg({ cutout, chin, fh });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${bg}${person}`
    + `${propSvg(prop, { x: px, y: py, size })}${shade(top - 280, H, { darkAtBottom: true })}${t.svg}`
    + `${tag ? badgeSvg(tag, { x: Math.round(badgeAt.x), y: Math.round(badgeAt.y) }) : ''}</svg>`;
  return { svg, issues };
}
