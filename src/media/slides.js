// Original slide designs as SVG, rendered to PNG with resvg. Text is fitted and wrapped inside
// the configured safe area; anything that cannot fit is reported, not clipped.
// Every visual can be drawn in "reveal steps" (bullets one by one, prompt lines typed in,
// compare cards in sequence) so the picture changes every 1–2 s instead of every 7–9 s.
import fs from 'node:fs';
import { Resvg, renderAsync } from '@resvg/resvg-js';
import { evenLines, fitText, fontPaths, measure } from './fonts.js';
import { truncate } from '../core/util.js';
import { styleOfSettings, styleDefs, badgeSvg, badgeInk, tagSvg } from './card-style.js';
import { wallSvg } from './wall-above.js';
import { hisPlace, wallEnds } from '../../public/v5/features/edit/place.rule.js';
import { seamUnder } from '../../public/v5/features/edit/over.shape.js';

export const W = 1080;
export const H = 1920;
export const VIDEO_CANVAS = Object.freeze({ w: W, h: H });
export const CAROUSEL_CANVAS = Object.freeze({ w: 1080, h: 1350 });
const FAMILY = "Inter, 'Noto Sans Devanagari'";
// Code cards: a monospace font, where every character is 0.6 em wide (so the fitting size is exact).
const MONO = "'Roboto Mono'";
const MONO_ADVANCE = 0.6;
const CODE_MIN_SIZE = 24;
const TERMINAL = { bg: '#0d1117', command: '#e6edf3', output: '#9da7b3', comment: '#8b949e', dots: ['#ff5f56', '#ffbd2e', '#27c93f'] };
const MAX_PROMPT_STEPS = 6;

// Characters XML does not allow (most control characters, U+FFFE/U+FFFF) are dropped: one in a script line would make
// resvg refuse the whole drawing, and the render would fail.
const XML_ILLEGAL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g;
const esc = (s) => String(s ?? '').replace(XML_ILLEGAL, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function layoutFrame(settings) {
  const sa = settings.production.safeArea;
  const cap = settings.production.captions;
  const captionBlock = Math.round(cap.fontSize * 1.3 * cap.maxLines + 60);
  const captionTop = H - sa.bottom - captionBlock;
  return {
    canvas: VIDEO_CANVAS,
    x: sa.left,
    w: W - sa.left - sa.right,
    top: sa.top + 70,
    bottom: captionTop - 56,
    captionTop,
    captionBottom: H - sa.bottom,
    progressY: sa.top + 18,
    sourceY: captionTop - 22,
  };
}

/**
 * Split-screen geometry: presenter on top (presenterHeight px), the clip half below. Captions
 * sit on the seam as one line; clip-half content keeps clear of the caption and of the
 * platform buttons at the bottom (safe area). Clip-half values are in clip-local pixels.
 * order "clipTop" (18 Oct, his choice per video): the clip half on top, in the clear band under the
 * platform's top icons, and you below with your face above the line where the platform's caption,
 * name and buttons start (they cover the bottom of the frame, which a face tolerates and a headline
 * does not). presY / clipY: where each part starts; faceAt: your face centre in your part (0–1).
 * `head` (render.js splitFrameOf): with your head as it was measured the seam of "clipTop" goes up until the whole of it has
 * room above that line, and the caption stands over the seam, not on it (over.shape.js seamUnder); `least`: not above this row.
 */
export function splitFrame(settings, order = settings.presenter.splitOrder ?? 'faceTop', head = null, least = 0) {
  const sa = settings.production.safeArea;
  const cap = settings.production.captions;
  const capBlock = Math.round(cap.fontSize * 1.3 + 44);
  const halfCap = Math.round(capBlock / 2);
  const clipTop = order === 'clipTop';
  const half = Math.round(settings.presenter.presenterHeight / 2) * 2;
  const capRows = 2 * Math.round((cap.fontSize * 1.3) / 2) + 14; // of a caption over the seam (over-captions.js halfOf)
  const under = clipTop && head ? seamUnder(head, { line: H - sa.bottom, lowest: H - half, cap: capRows, top: sa.top, least }) : null;
  const presH = under ? H - under.seam : half;
  const clipH = H - presH;
  const seamY = clipTop ? clipH : presH;
  // Clip-half content: under the seam caption and above the platform's caption (you on top), or under the
  // platform's top icons and above the seam caption (clip on top).
  const top = clipTop ? sa.top + 16 : halfCap + 22;
  const captionBottom = under ? seamY - 8 : seamY + halfCap;
  const captionTop = under ? seamY - capRows : seamY - halfCap;
  const contentBottom = clipTop ? captionTop - 22 : clipH - sa.bottom - 16;
  // Your face: 56 % down your part on top (clear of the top icons), else as high as needed for your chin to stay
  // above the platform's caption line (about 120 px under the face centre), a third down at most.
  const faceAt = under ? under.faceAt : clipTop ? Math.min(0.42, Math.max(0.25, (H - sa.bottom - clipH - 120) / presH)) : FACE_SPLIT_AT;
  return {
    split: true,
    order: clipTop ? 'clipTop' : 'faceTop',
    byHead: Boolean(under),
    presH,
    clipH,
    seamY,
    presY: clipTop ? clipH : 0,
    clipY: clipTop ? 0 : presH,
    faceAt: Math.round(faceAt * 1000) / 1000,
    // The soft dark band of a clip half where the seam caption sits over it (at its top, or at its bottom).
    seamBand: Math.round(((under ? capRows : halfCap) + 22) * 1.4),
    canvas: { w: W, h: clipH },
    x: sa.left,
    w: W - sa.left - sa.right,
    top,
    bottom: contentBottom - 40,
    sourceY: contentBottom - 6,
    captionBottom,
    captionTop,
    captionMaxLines: 1,
    progressY: sa.top + 18,
  };
}

// Your face centre in the presenter part on top of a split screen: below the platform's top icons.
// (split.js FACE_AT is the same number; it is kept here so the geometry has no import cycle.)
export const FACE_SPLIT_AT = 0.56;

// Face-first layout: where he stands in the frame is one rule for the render, the player and the sketch. With cards over him the
// middle of his face sits at 56 % of the height, which leaves the upper part for them.
export { CARDS_AT as FACE_FULL_AT, facePlacement } from '../../public/v5/features/edit/place.rule.js';

/**
 * Face-first geometry: your face fills the frame; each point's visual is a floating card over
 * the upper part (below the platform's top buttons); captions sit low, over your chest.
 * x/w/top/bottom are card-local pixels, like the clip half of a split video.
 */
export function faceFrame(settings) {
  const sa = settings.production.safeArea;
  const full = layoutFrame(settings);
  const cardW = W - 2 * 54;
  // Card bottom ≈ your forehead (face centre at FACE_FULL_AT); your chin stays above the captions.
  const cardH = 590;
  return {
    face: true,
    split: true, // compact type sizes, as in the clip half
    card: { x: 54, y: sa.top + 40, w: cardW, h: cardH },
    canvas: { w: cardW, h: cardH },
    x: 46,
    w: cardW - 92,
    top: 34,
    bottom: cardH - 52,
    sourceY: cardH - 20,
    hookY: sa.top + 70,
    captionTop: full.captionTop,
    captionBottom: full.captionBottom,
    progressY: full.progressY,
  };
}

/** A scene card as a floating card: rounded corners, a soft shadow, transparent around it. */
export function floatingCardSvg(innerSvg, card) {
  const pad = 28;
  const W2 = card.w + pad * 2;
  const H2 = card.h + pad * 2;
  const shadow = cachedLayer(`card-shadow:${card.w}x${card.h}`, `<svg xmlns="http://www.w3.org/2000/svg" width="${W2}" height="${H2}">`
    + `<filter id="sh" x="-10%" y="-10%" width="120%" height="135%"><feDropShadow dx="0" dy="10" stdDeviation="14" flood-color="#000" flood-opacity="0.45"/></filter>`
    + `<rect x="${pad}" y="${pad}" width="${card.w}" height="${card.h}" rx="34" fill="#000" filter="url(#sh)"/></svg>`);
  return {
    pad,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${W2}" height="${H2}">`
      + `<defs><clipPath id="rc"><rect x="${pad}" y="${pad}" width="${card.w}" height="${card.h}" rx="34"/></clipPath></defs>`
      + `<image href="${shadow}" x="0" y="0" width="${W2}" height="${H2}"/>`
      // The scene's own SVG nested in place (no PNG round trip).
      + `<g clip-path="url(#rc)">${innerSvg.replace(/^<svg /, `<svg x="${pad}" y="${pad}" `)}</g>`
      + `<rect x="${pad + 1}" y="${pad + 1}" width="${card.w - 2}" height="${card.h - 2}" rx="33" fill="none" stroke="#ffffff" stroke-opacity="0.18" stroke-width="2"/></svg>`,
  };
}

const HOOK_LEAST = 44; // the smallest letters of the hook line
const HOOK_PAD = 14; // round the hook line's own picture, for its shadow
const HOOK_GAP = 72; // between its box and his hair: the punch-in brings that about 42 px up, and 30 are left as under a pop-up

/** The highest row its picture begins at: the box begins where the pop-ups do (insertCardBox). */
const highestHook = (settings) => settings.production.safeArea.top + 40 - HOOK_PAD;
/** The most the hook line's own picture may be high to stay clear of hair at this row. */
export const hookRoom = (settings, hairAt) => hairAt - HOOK_GAP + HOOK_PAD - highestHook(settings);
/** The row that picture, `h` high, begins at over hair at this row: the usual one, or higher by the pixels that are missing. */
export const hookRow = (settings, hairAt, h) => Math.max(highestHook(settings), Math.min(faceFrame(settings).hookY, hairAt - HOOK_GAP + HOOK_PAD - h));

/** The white-box hook line (bold black text) at most `maxH` high, as content placed at (x, y), plus its size. */
function hookBox(line, x = 0, y = 0, maxH = Infinity) {
  const maxW = 920;
  const high = ({ size, lines }) => Math.round(size * 1.18) * lines.length + 38;
  let fit = null;
  for (let maxSize = 66; !fit || (high(fit) > maxH && fit.size > HOOK_LEAST); maxSize = fit.size - 2) fit = fitText(line, { maxSize, minSize: HOOK_LEAST, weight: 800, maxWidth: maxW - 60, maxLines: 2 });
  fit = fit.overflow ? fit : { ...fit, lines: evenLines(fit.lines, { size: fit.size, weight: 800 }) };
  const lh = Math.round(fit.size * 1.18);
  const boxW = Math.round(Math.min(maxW, Math.max(...fit.lines.map((l) => measure(l, fit.size, 800))) + 60));
  const boxH = high(fit);
  const lines = fit.lines.map((l, i) => `<text x="${x + boxW / 2}" y="${Math.round(y + 19 + fit.size * 0.84 + i * lh)}" text-anchor="middle" font-family="${FAMILY}" font-weight="800" font-size="${fit.size}" fill="#000000">${esc(l)}</text>`).join('');
  return {
    w: boxW,
    h: boxH,
    overflow: fit.overflow,
    svg: `<rect x="${x}" y="${y}" width="${boxW}" height="${boxH}" rx="18" fill="#ffffff" filter="url(#hs)"/>${lines}`,
  };
}
const HOOK_SHADOW = '<defs><filter id="hs" x="-10%" y="-20%" width="120%" height="150%"><feDropShadow dx="0" dy="6" stdDeviation="8" flood-color="#000" flood-opacity="0.35"/></filter></defs>';

/** The hook line as its own transparent PNG-ready SVG (overlaid over your face at the start), at most `maxH` high while its letters still read. */
export function hookBoxSvg(line, maxH = Infinity) {
  const pad = HOOK_PAD;
  const box = hookBox(line, pad, pad, maxH - pad * 2);
  return { svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${box.w + pad * 2}" height="${box.h + pad * 2}">${HOOK_SHADOW}${box.svg}</svg>`, w: box.w + pad * 2, h: box.h + pad * 2, overflow: box.overflow };
}

/** Cover for the face-first layout: your face full frame, at its `place` in the video (place.rule.js), and the hook line in the white box above your hair. */
export function coverFaceSvg(pkg, settings, still, line, place = hisPlace({ iw: still.width, ih: still.height, focusY: pkg.presenter?.focusY ?? settings.presenter.focusY })) {
  const mime = /.png$/i.test(still.file) ? 'image/png' : 'image/jpeg';
  const b64 = fs.readFileSync(still.file).toString('base64');
  const iw = Math.round(still.width * place.scale);
  const ih = Math.round(still.height * place.scale);
  const him = `<image id="him" href="data:${mime};base64,${b64}" x="${Math.round((W - iw) / 2)}" y="${-place.cropY}" width="${iw}" height="${ih}" preserveAspectRatio="none"/>`;
  const picture = place.shift
    ? `<defs>${him}</defs><use href="#him" y="${place.shift}"/>${wallSvg({ w: W, shift: place.shift, hair: wallEnds(place), picture: '#him' })}`
    : him;
  const room = hookRoom(settings, place.hairAt) - HOOK_PAD;
  const probe = hookBox(line, 0, 0, room);
  const box = hookBox(line, Math.round((W - probe.w) / 2), hookRow(settings, place.hairAt, probe.h + HOOK_PAD), room);
  return {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${HOOK_SHADOW}${picture}${box.svg}</svg>`,
    overflow: box.overflow ? ['cover hook line too long'] : [],
  };
}

/** Width ÷ height of a PNG or JPEG file, or null when it cannot be read. */
export function imageAspect(file) {
  try {
    const b = fs.readFileSync(file);
    if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47) return b.readUInt32BE(16) / b.readUInt32BE(20);
    // JPEG: walk the markers to the frame header (SOF0–SOF15, except DHT/JPG/DAC).
    let i = 2;
    while (b[0] === 0xff && b[1] === 0xd8 && i + 9 < b.length) {
      if (b[i] !== 0xff) {
        i += 1;
        continue;
      }
      const m = b[i + 1];
      if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return b.readUInt16BE(i + 7) / b.readUInt16BE(i + 5);
      i += 2 + b.readUInt16BE(i + 2);
    }
  } catch {
    // unreadable: the frame keeps its default shape
  }
  return null;
}

function text({ lines, size, weight, color, x, y, anchor = 'start', lh = 1.17 }) {
  const spans = lines.map((l, i) => `<tspan x="${x}" y="${Math.round(y + size * 0.8 + i * size * lh)}">${esc(l)}</tspan>`).join('');
  return {
    svg: lines.length ? `<text font-family="${FAMILY}" font-size="${size}" font-weight="${weight}" fill="${color}" text-anchor="${anchor}">${spans}</text>` : '',
    height: Math.round(size * lh * (Math.max(1, lines.length) - 1) + size * 1.05),
  };
}

function pill({ label, x, y, size, bg, fg, anchor = 'start', stroke = null }) {
  const width = Math.round(measure(label, size, 700) + size * 1.3);
  const height = Math.round(size * 1.7);
  const left = anchor === 'middle' ? x - width / 2 : x;
  return {
    svg: `<rect x="${left}" y="${y}" width="${width}" height="${height}" rx="${height / 2}" fill="${bg}"${stroke ? ` stroke="${stroke}" stroke-width="3"` : ''}/>` +
      `<text font-family="${FAMILY}" font-size="${size}" font-weight="700" fill="${fg}" x="${left + width / 2}" y="${Math.round(y + height / 2 + size * 0.36)}" text-anchor="middle">${esc(label)}</text>`,
    width,
    height,
  };
}

// A style's tag colours for a pill (Neo-Pop's tags carry its black outline).
const tagPill = (style) => ({ bg: style.tag.fill, fg: style.tag.ink, stroke: style.tag.stroke });

const CHIP_MIN = 22;
const CHIP_U = 0.3; // a chip is a small panel: Neo-Pop's outline and offset shadow at 0.3 of a card's

/**
 * A short line on the backdrop (a source, a note, a handle, a page number) sits on a small panel of its own: what is
 * under it may be Blue's band or paper, Pink's gradient or Neo-Pop's paper, and a panel in soft ink reads on all of them.
 */
function chip(style, { label, x, y, size, maxWidth, anchor = 'start', weight = 600 }) {
  const room = maxWidth - size;
  let line = String(label);
  let sz = size;
  while (sz > Math.min(size, CHIP_MIN) && measure(line, sz, weight) > room) sz -= 2;
  while (line.length > 4 && measure(line, sz, weight) > room) line = `${line.slice(0, -2).trimEnd()}…`;
  const width = Math.round(measure(line, sz, weight) + sz);
  const height = Math.round(sz * 1.6);
  const left = anchor === 'middle' ? x - width / 2 : anchor === 'end' ? x - width : x;
  return {
    svg: style.panelSvg({ x: left, y, w: width, h: height, r: height / 2 / CHIP_U, u: CHIP_U })
      + `<text font-family="${FAMILY}" font-size="${sz}" font-weight="${weight}" fill="${style.inkSoft}" x="${Math.round(left + width / 2)}" y="${Math.round(y + height / 2 + sz * 0.36)}" text-anchor="middle">${esc(line)}</text>`,
    width,
    height,
  };
}

/** The arrow from one card to the next, on a small panel disc so it reads on any backdrop. */
function arrowDisc(style, { cx, cy, r }) {
  const w = Math.max(3, Math.round(r * 0.18));
  return style.panelSvg({ x: cx - r, y: cy - r, w: 2 * r, h: 2 * r, r: r / CHIP_U, u: CHIP_U })
    + `<path d="M ${Math.round(cx - r * 0.42)} ${Math.round(cy - r * 0.14)} L ${Math.round(cx)} ${Math.round(cy + r * 0.3)} L ${Math.round(cx + r * 0.42)} ${Math.round(cy - r * 0.14)}" fill="none" stroke="${style.inkSoft}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
}

function promptLines(v, z, s) {
  const isQuote = /^[“"]/.test(v.text);
  const fit = fitText(v.text, { maxSize: Math.round(52 * s), minSize: 30, weight: isQuote ? 600 : 400, maxWidth: z.w - 96, maxLines: 11 });
  return { ...fit, isQuote };
}

/** How many reveal steps a visual has (1 = shown all at once). */
export function revealSteps(visual, settings) {
  if (settings.production.motion !== 'dynamic') return 1;
  switch (visual.type) {
    case 'title':
      return visual.sub ? 2 : 1;
    case 'bullets':
      return 1 + visual.items.length;
    case 'flow':
      return (visual.heading ? 1 : 0) + visual.steps.length;
    case 'compare':
    case 'stat':
      return 2;
    case 'prompt': {
      const lines = promptLines(visual, { w: layoutFrame(settings).w }, 1).lines.length;
      return Math.max(1, Math.min(MAX_PROMPT_STEPS, lines));
    }
    case 'code':
      return visual.lines.length;
    default:
      return 1;
  }
}

/**
 * Each renderer lays out top-down from y=0 and returns {svg, height, overflow}. Layout is always
 * computed for the full content so nothing jumps; `r` (reveal count) only hides later elements.
 * Second parameter is a card-style object (from card-style.js): every colour comes through it.
 */
const RENDERERS = {
  title(v, style, z, s, { r }) {
    const parts = [];
    let y = 0;
    const overflow = [];
    if (v.kicker) {
      const p = pill({ label: truncate(v.kicker, 40), x: z.x, y, size: 34, ...tagPill(style) });
      parts.push(p.svg);
      y += p.height + 40;
    }
    const h = fitText(v.headline, { maxSize: Math.round(112 * s), minSize: 56, weight: 800, maxWidth: z.w, maxLines: 5 });
    if (h.overflow) overflow.push('headline');
    const ht = text({ lines: v.even && !h.overflow ? evenLines(h.lines, { size: h.size, weight: 800 }) : h.lines, size: h.size, weight: 800, color: style.onBackdrop, x: z.x, y });
    parts.push(style.headingFilter ? `<g filter="${style.headingFilter}">${ht.svg}</g>` : ht.svg);
    y += ht.height;
    const headBottom = y;
    if (v.sub) {
      const sb = fitText(v.sub, { maxSize: Math.round(52 * s), minSize: 32, weight: 400, maxWidth: z.w - 64, maxLines: 3 });
      if (sb.overflow) overflow.push('sub');
      const panPad = Math.round(28 * s);
      const subT = text({ lines: sb.lines, size: sb.size, weight: 400, color: style.ink, x: z.x + panPad, y: y + 34 + panPad });
      const panH = panPad + subT.height + panPad;
      if (r >= 2) {
        parts.push(style.panelSvg({ x: z.x, y: y + 34, w: z.w, h: panH, r: Math.round(28 * s), u: s }));
        parts.push(subT.svg);
      }
      y += 34 + panH;
    }
    return { svg: parts.join(''), height: y, overflow, headBottom };
  },

  bullets(v, style, z, s, { r }) {
    const parts = [];
    const overflow = [];
    const hd = fitText(v.heading, { maxSize: Math.round(76 * s), minSize: 44, weight: 800, maxWidth: z.w, maxLines: 3 });
    if (hd.overflow) overflow.push('heading');
    const ht = text({ lines: hd.lines, size: hd.size, weight: 800, color: style.onBackdrop, x: z.x, y: 0 });
    parts.push(style.headingFilter ? `<g filter="${style.headingFilter}">${ht.svg}</g>` : ht.svg);
    let y = ht.height + Math.round(56 * s);
    const rowGap = Math.round(40 * s);
    const badgeR = Math.round(36 * s);
    const cx0 = z.x + Math.round(48 * s);
    const textX = z.x + Math.round(120 * s);
    v.items.forEach((item, i) => {
      const it = fitText(item, { maxSize: Math.round(60 * s), minSize: 36, weight: 600, maxWidth: z.w - Math.round(120 * s), maxLines: 2 });
      if (it.overflow) overflow.push(`item ${i + 1}`);
      const itemH = text({ lines: it.lines, size: it.size, weight: 600, color: style.ink, x: textX, y: 0 }).height;
      const rowH = Math.max(Math.round(88 * s), itemH + Math.round(44 * s));
      if (r >= i + 2) {
        parts.push(style.panelSvg({ x: z.x, y, w: z.w, h: rowH, r: Math.round(20 * s), u: s }));
        parts.push(badgeSvg(style, { cx: cx0, cy: y + rowH / 2, r: badgeR, index: i, u: s }));
        const numSize = Math.round(it.size * 0.65);
        parts.push(`<text font-family="${FAMILY}" font-size="${numSize}" font-weight="800" fill="${badgeInk(style, i)}" x="${cx0}" y="${Math.round(y + rowH / 2 + numSize * 0.36)}" text-anchor="middle">${v.marker === 'letter' ? 'ABCD'[i] : i + 1}</text>`);
        parts.push(text({ lines: it.lines, size: it.size, weight: 600, color: style.ink, x: textX, y: y + (rowH - itemH) / 2 }).svg);
      }
      y += rowH + rowGap;
    });
    return { svg: parts.join(''), height: y - rowGap, overflow, headBottom: ht.height };
  },

  compare(v, style, z, s, { r }) {
    const parts = [];
    const overflow = [];
    let y = 0;
    let headBottom = 0;
    if (v.heading) {
      const hd = fitText(v.heading, { maxSize: Math.round(66 * s), minSize: 40, weight: 800, maxWidth: z.w, maxLines: 2 });
      if (hd.overflow) overflow.push('heading');
      const ht = text({ lines: hd.lines, size: hd.size, weight: 800, color: style.onBackdrop, x: z.x, y });
      parts.push(style.headingFilter ? `<g filter="${style.headingFilter}">${ht.svg}</g>` : ht.svg);
      headBottom = ht.height;
      y += ht.height + Math.round(44 * s);
    }
    const pad = Math.round(40 * s);
    const negative = /^(myth|before|without|low|re-?reading|search engine|no )/i;
    const positive = /^(reality|after|with|high|testing|has )/i;
    const cards = [
      { label: v.leftLabel, body: v.leftText, tone: negative.test(v.leftLabel) ? style.danger : style.inkSoft },
      { label: v.rightLabel, body: v.rightText, tone: positive.test(v.rightLabel) ? style.good : style.accent },
    ];
    cards.forEach((card, i) => {
      const bt = fitText(card.body, { maxSize: Math.round(58 * s), minSize: 34, weight: 700, maxWidth: z.w - 88, maxLines: 4 });
      if (bt.overflow) overflow.push(`${i ? 'right' : 'left'} text`);
      const p = pill({ label: truncate(card.label, 24), x: z.x + 44, y: y + pad, size: 30, bg: card.tone, fg: '#FFFFFF' });
      const bodyT = text({ lines: bt.lines, size: bt.size, weight: 700, color: style.ink, x: z.x + 44, y: y + pad + p.height + Math.round(26 * s) });
      const cardH = pad + p.height + Math.round(26 * s) + bodyT.height + Math.round(44 * s);
      if (r >= i + 1) {
        parts.push(style.panelSvg({ x: z.x, y, w: z.w, h: cardH, r: 34, u: s }));
        parts.push(p.svg, bodyT.svg);
      }
      y += cardH;
      if (i === 0) {
        const gap = Math.round(76 * s);
        if (r >= 2) parts.push(arrowDisc(style, { cx: z.x + z.w / 2, cy: y + gap / 2, r: Math.round(26 * s) }));
        y += gap;
      }
    });
    return { svg: parts.join(''), height: y, overflow, headBottom };
  },

  // The number and its label on one panel: the number's gradient is the style's accent, which reads on a panel only.
  stat(v, style, z, s, { r }) {
    const overflow = [];
    const pad = Math.round(44 * s);
    const inner = z.w - pad * 2;
    const val = fitText(v.value, { maxSize: Math.round(270 * s), minSize: 110, weight: 800, maxWidth: inner, maxLines: 1 });
    if (val.overflow) overflow.push('value');
    const vt = text({ lines: val.lines, size: val.size, weight: 800, color: 'url(#statGrad)', x: z.x + pad, y: pad, lh: 1 });
    const lb = fitText(v.label, { maxSize: Math.round(56 * s), minSize: 34, weight: 600, maxWidth: inner, maxLines: 3 });
    if (lb.overflow) overflow.push('label');
    const labelY = pad + vt.height + Math.round(24 * s);
    const lt = text({ lines: lb.lines, size: lb.size, weight: 600, color: style.ink, x: z.x + pad, y: labelY });
    // The panel has its full height from the start, so the label appearing does not move it.
    const height = labelY + lt.height + pad;
    const panel = style.panelSvg({ x: z.x, y: 0, w: z.w, h: height, r: Math.round(36 * s), u: s });
    return { svg: panel + vt.svg + (r >= 2 ? lt.svg : ''), height, overflow };
  },

  flow(v, style, z, s, { r }) {
    const parts = [];
    const overflow = [];
    let y = 0;
    let headBottom = 0;
    const offset = v.heading ? 1 : 0;
    if (v.heading) {
      const hd = fitText(v.heading, { maxSize: Math.round(66 * s), minSize: 40, weight: 800, maxWidth: z.w, maxLines: 2 });
      if (hd.overflow) overflow.push('heading');
      const ht = text({ lines: hd.lines, size: hd.size, weight: 800, color: style.onBackdrop, x: z.x, y });
      parts.push(style.headingFilter ? `<g filter="${style.headingFilter}">${ht.svg}</g>` : ht.svg);
      headBottom = ht.height;
      y += ht.height + Math.round(44 * s);
    }
    const badgeR = Math.round(32 * s);
    const cx0 = z.x + Math.round(62 * s);
    const stepX = z.x + Math.round(120 * s);
    v.steps.forEach((step, i) => {
      const st = fitText(step, { maxSize: Math.round(56 * s), minSize: 32, weight: 700, maxWidth: z.w - Math.round(150 * s), maxLines: 2 });
      if (st.overflow) overflow.push(`step ${i + 1}`);
      const measuredH = text({ lines: st.lines, size: st.size, weight: 700, color: style.ink, x: stepX, y: 0 }).height;
      const boxH = Math.max(Math.round(112 * s), measuredH + Math.round(60 * s));
      const shown = r >= i + 1 + offset;
      if (shown) {
        parts.push(style.panelSvg({ x: z.x, y, w: z.w, h: boxH, r: 28, u: s }));
        parts.push(badgeSvg(style, { cx: cx0, cy: y + boxH / 2, r: badgeR, index: i, u: s }));
        const numSize = Math.round(st.size * 0.65);
        parts.push(`<text font-family="${FAMILY}" font-size="${numSize}" font-weight="800" fill="${badgeInk(style, i)}" x="${cx0}" y="${Math.round(y + boxH / 2 + numSize * 0.36)}" text-anchor="middle">${i + 1}</text>`);
        parts.push(text({ lines: st.lines, size: st.size, weight: 700, color: style.ink, x: stepX, y: y + (boxH - measuredH) / 2 }).svg);
      }
      y += boxH;
      if (i < v.steps.length - 1) {
        const gap = Math.round(64 * s);
        if (r >= i + 2 + offset) parts.push(arrowDisc(style, { cx: cx0, cy: y + gap / 2, r: Math.round(21 * s) }));
        y += gap;
      }
    });
    return { svg: parts.join(''), height: y, overflow, headBottom };
  },

  prompt(v, style, z, s, { r, steps }) {
    const parts = [];
    const overflow = [];
    const p = pill({ label: truncate(v.label, 30), x: z.x, y: 0, size: 32, ...tagPill(style) });
    parts.push(p.svg);
    let y = p.height + 28;
    const bt = promptLines(v, z, s);
    if (bt.overflow) overflow.push('prompt text');
    const visible = r >= steps ? bt.lines.length : Math.ceil((bt.lines.length * r) / steps);
    const full = text({ lines: bt.lines, size: bt.size, weight: bt.isQuote ? 600 : 400, color: style.ink, x: z.x + 48, y: y + 46, lh: 1.28 });
    const shown = text({ lines: bt.lines.slice(0, visible), size: bt.size, weight: bt.isQuote ? 600 : 400, color: style.ink, x: z.x + 48, y: y + 46, lh: 1.28 });
    const boxH = full.height + 92;
    parts.push(style.panelSvg({ x: z.x, y, w: z.w, h: boxH, r: 30, u: s }));
    parts.push(shown.svg);
    if (visible < bt.lines.length) {
      const lastLine = bt.lines[visible - 1] ?? '';
      const caretX = z.x + 48 + measure(lastLine, bt.size, bt.isQuote ? 600 : 400) + 8;
      const caretY = y + 46 + (visible - 1) * bt.size * 1.28;
      parts.push(`<rect x="${Math.round(caretX)}" y="${Math.round(caretY + bt.size * 0.1)}" width="${Math.max(4, Math.round(bt.size * 0.08))}" height="${Math.round(bt.size * 0.85)}" fill="${style.accent}"/>`);
    }
    y += boxH;
    const note = v.note ?? (bt.isQuote ? null : 'Example prompt — fill in the [brackets]');
    if (note) {
      const nc = chip(style, { label: truncate(note, 70), x: z.x, y: y + 20, size: 30, maxWidth: z.w });
      parts.push(nc.svg);
      y += 20 + nc.height;
    }
    return { svg: parts.join(''), height: y, overflow };
  },

  code(v, style, z, s, { r, steps }) {
    const parts = [];
    const overflow = [];
    const p = pill({ label: truncate(v.label ?? 'Terminal', 30), x: z.x, y: 0, size: 32, ...tagPill(style) });
    parts.push(p.svg);
    let y = p.height + 28;
    const pad = 40;
    const bar = 48;
    const longest = Math.max(1, ...v.lines.map((l) => l.length));
    const fits = Math.floor((z.w - 2 * pad) / (longest * MONO_ADVANCE));
    if (fits < CODE_MIN_SIZE) overflow.push('code line too long');
    const size = Math.max(CODE_MIN_SIZE, Math.min(Math.round(44 * s), fits));
    const lh = Math.round(size * 1.5);
    const boxH = bar + 18 + v.lines.length * lh + 22;
    // The terminal box keeps its dark theme — that is the terminal's own design, not the card bg.
    parts.push(`<rect x="${z.x}" y="${y}" width="${z.w}" height="${boxH}" rx="24" fill="${TERMINAL.bg}"/>`);
    TERMINAL.dots.forEach((col, i) => parts.push(`<circle cx="${z.x + 32 + i * 28}" cy="${y + bar / 2}" r="8" fill="${col}"/>`));
    // One more line per step; commands bold, output and comments quieter.
    const visible = r >= steps ? v.lines.length : Math.max(1, Math.ceil((v.lines.length * r) / steps));
    v.lines.slice(0, visible).forEach((line, i) => {
      const baseline = Math.round(y + bar + 18 + i * lh + size * 0.95);
      const cmd = /^(\$|>)\s?(.*)$/.exec(line);
      const body = cmd
        ? `<tspan fill="${style.accent}">${esc(cmd[1])} </tspan><tspan fill="${TERMINAL.command}" font-weight="700">${esc(cmd[2])}</tspan>`
        : `<tspan fill="${line.startsWith('#') ? TERMINAL.comment : TERMINAL.output}">${esc(line)}</tspan>`;
      parts.push(`<text font-family="${MONO}" font-size="${size}" font-weight="400" xml:space="preserve" x="${z.x + pad}" y="${baseline}">${body}</text>`);
    });
    y += boxH;
    if (v.note) {
      const nc = chip(style, { label: truncate(v.note, 70), x: z.x, y: y + 20, size: 30, maxWidth: z.w });
      parts.push(nc.svg);
      y += 20 + nc.height;
    }
    return { svg: parts.join(''), height: y, overflow };
  },

  media(v, style, z, s, { asset }) {
    const parts = [];
    const overflow = [];
    const zoneH = z.bottom - z.top;
    const isReal = /^Real/.test(v.label);
    const label = pill({ label: v.label, x: z.x, y: 0, size: 30, bg: isReal ? style.good : style.highlight, fg: isReal ? '#FFFFFF' : style.ink });
    const frameY = label.height + 20;
    // The caption under the frame sits on a panel (it may land on any part of the backdrop).
    const capPad = Math.round(22 * s);
    const ct = v.caption ? fitText(v.caption, { maxSize: Math.round(42 * s), minSize: 30, weight: 600, maxWidth: z.w - capPad * 2, maxLines: 2 }) : null;
    if (ct?.overflow) overflow.push('caption');
    const captionH = ct ? 24 + capPad * 2 + Math.round(ct.size * 1.17 * (ct.lines.length - 1) + ct.size * 1.05) : 0;
    const image = asset?.kind !== 'screen_recording' && asset?.path && fs.existsSync(asset.path) ? asset.path : null;
    // A still image gets a frame of its own shape, as large as the space allows (no black bars),
    // so a cropped screenshot is as big and readable as possible; recordings keep a fixed frame.
    const aspect = image ? imageAspect(image) : null;
    let frameW = z.w;
    let frameH = Math.round(zoneH * 0.78);
    if (aspect) {
      const room = Math.max(120, zoneH - frameY - captionH);
      frameH = Math.min(room, Math.round((z.w - 8) / aspect) + 8);
      frameW = Math.min(z.w, Math.round((frameH - 8) * aspect) + 8);
    }
    const fx = z.x + Math.round((z.w - frameW) / 2);
    parts.push(`<rect x="${fx}" y="${frameY}" width="${frameW}" height="${frameH}" rx="26" fill="#000000" stroke="${style.inkSoft}" stroke-width="3"/>`);
    let videoRect = null;
    if (asset?.kind === 'screen_recording') {
      videoRect = { x: z.x + 4, y: frameY + 4, w: z.w - 8, h: frameH - 8 };
    } else if (image) {
      const mime = /\.png$/i.test(image) ? 'image/png' : 'image/jpeg';
      const b64 = fs.readFileSync(image).toString('base64');
      parts.push(`<clipPath id="mediaClip"><rect x="${fx + 4}" y="${frameY + 4}" width="${frameW - 8}" height="${frameH - 8}" rx="22"/></clipPath>`);
      parts.push(`<image href="data:${mime};base64,${b64}" x="${fx + 4}" y="${frameY + 4}" width="${frameW - 8}" height="${frameH - 8}" preserveAspectRatio="xMidYMid meet" clip-path="url(#mediaClip)"/>`);
    } else {
      overflow.push('media asset missing');
    }
    parts.push(label.svg);
    let y = frameY + frameH;
    if (ct) {
      const t = text({ lines: ct.lines, size: ct.size, weight: 600, color: style.ink, x: z.x + capPad, y: y + 24 + capPad });
      parts.push(style.panelSvg({ x: z.x, y: y + 24, w: z.w, h: t.height + capPad * 2, r: Math.round(20 * s), u: s }), t.svg);
      y += 24 + t.height + capPad * 2;
    }
    return { svg: parts.join(''), height: y, overflow, videoRect: videoRect ? { ...videoRect, frameY } : null };
  },

  cta(v, style, z, s) {
    const overflow = [];
    const cx = z.x + z.w / 2;
    const hd = fitText(v.headline, { maxSize: Math.round(100 * s), minSize: 54, weight: 800, maxWidth: z.w, maxLines: 4 });
    if (hd.overflow) overflow.push('headline');
    const ht = text({ lines: hd.lines, size: hd.size, weight: 800, color: style.onBackdrop, x: cx, y: 0, anchor: 'middle' });
    let svg = style.headingFilter ? `<g filter="${style.headingFilter}">${ht.svg}</g>` : ht.svg;
    let y = ht.height;
    if (v.sub) {
      // The ask in the accent colour, on a panel as wide as its words (the accent reads on a panel, not the backdrop).
      const pad = Math.round(26 * s);
      const sb = fitText(v.sub, { maxSize: Math.round(46 * s), minSize: 30, weight: 700, maxWidth: z.w - pad * 2, maxLines: 2 });
      const lineW = Math.max(...sb.lines.map((l) => measure(l, sb.size, 700)));
      const pw = Math.min(z.w, Math.round(lineW + pad * 2));
      const st = text({ lines: sb.lines, size: sb.size, weight: 700, color: style.accent, x: cx, y: y + 40 + pad, anchor: 'middle' });
      svg += style.panelSvg({ x: cx - pw / 2, y: y + 40, w: pw, h: st.height + pad * 2, r: Math.round(28 * s), u: s }) + st.svg;
      y += 40 + st.height + pad * 2;
    }
    return { svg, height: y, overflow, headBottom: ht.height };
  },
};

// Filters (noise, blur) cost ~0.8 s per slide in resvg and never change for a given size, so
// each is rendered once per process and reused as an embedded PNG (pixel-identical at 1:1).
const layerCache = new Map();
function cachedLayer(key, svg) {
  if (!layerCache.has(key)) layerCache.set(key, `data:image/png;base64,${svgToPng(svg).toString('base64')}`);
  return layerCache.get(key);
}

/** Fine grain that dithers the soft gradients so 8-bit H.264 does not show banding rings. */
function grainLayer(w, h) {
  return cachedLayer(`grain:${w}x${h}`, `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><filter id="grain" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="7" stitchTiles="stitch"/><feColorMatrix type="saturate" values="0"/></filter><rect width="${w}" height="${h}" filter="url(#grain)"/></svg>`);
}

// How far past a heading's last line Blue's band reaches when the heading sits lower than the usual band.
const BAND_CLEAR = 44;

/** Where the band must reach for a laid-out stack's heading (0 = no heading on the backdrop). */
const bandFor = (result, offsetY) => (result.headBottom ? offsetY + result.headBottom + BAND_CLEAR : 0);

/**
 * Card-style background (slides, covers, carousels): the style's backdrop, its filter defs (a panel's shadow is a
 * filter; an element pointing at a filter that is not defined is not drawn at all) and statGrad. `bandTo`: Blue's band
 * reaches at least there, so a heading laid out lower than the usual band still sits on blue.
 */
function background(style, canvas, bandTo = 0) {
  const { w, h } = canvas;
  return [
    style.backdrop(w, h, 0, 0, { bandTo }),
    styleDefs(style),
    `<defs><linearGradient id="statGrad" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${style.accent}"/><stop offset="1" stop-color="${style.accent2}"/></linearGradient></defs>`,
    `<image href="${grainLayer(w, h)}" x="0" y="0" width="${w}" height="${h}" opacity="0.04"/>`,
  ].join('');
}

function fitInZone(visual, style, zone, ctx) {
  const render = RENDERERS[visual.type];
  if (!render) throw new Error(`Unknown visual type ${visual.type}`);
  let result = null;
  // The short clip half of a split video may need smaller type than a full-screen slide.
  const scales = ctx.compact ? [1, 0.9, 0.8, 0.7, 0.62, 0.55] : [1, 0.9, 0.8, 0.7];
  for (const scale of scales) {
    result = render(visual, style, zone, scale, ctx);
    if (result.height <= zone.bottom - zone.top) break;
  }
  const overflow = [...result.overflow];
  if (result.height > zone.bottom - zone.top) overflow.push('content taller than the safe area');
  return { result, overflow };
}

/** Whether a card fits this clip half with all its parts in, as sceneSvg would lay it out; nothing is drawn for the answer. */
export function cardFits(visual, settings, frame) {
  const steps = revealSteps(visual, settings);
  return fitInZone(visual, styleOfSettings(settings), frame, { asset: null, r: steps, steps, compact: true }).overflow.length === 0;
}

/**
 * Build one scene's SVG at reveal step `reveal` (1-based; omitted = everything visible).
 * Tries progressively smaller type until the stack fits the content zone.
 */
export function sceneSvg({ visual, settings, sourceLine = null, asset = null, reveal = Infinity, frame: given = null }) {
  const style = styleOfSettings(settings);
  const frame = given ?? layoutFrame(settings);
  const canvas = frame.canvas ?? VIDEO_CANVAS;
  const zone = { x: frame.x, w: frame.w, top: frame.top, bottom: frame.bottom };
  const steps = revealSteps(visual, settings);
  const { result, overflow } = fitInZone(visual, style, zone, { asset, r: Math.min(reveal, steps), steps, compact: Boolean(frame.split) });
  const offsetY = Math.max(zone.top, Math.round(zone.top + (zone.bottom - zone.top - result.height) / 2));
  // The source line on a chip whose text sits on the line's old baseline (frame.sourceY).
  const sourceSize = frame.split ? 26 : 30;
  const source = sourceLine ? chip(style, { label: truncate(sourceLine, 80), x: frame.x, y: frame.sourceY - sourceSize, size: sourceSize, weight: 500, maxWidth: frame.w }).svg : '';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${canvas.w}" height="${canvas.h}" viewBox="0 0 ${canvas.w} ${canvas.h}">${background(style, canvas, bandFor(result, offsetY))}${source}<g transform="translate(0 ${offsetY})">${result.svg}</g></svg>`;
  const videoRect = result.videoRect ? { x: result.videoRect.x, y: result.videoRect.y + offsetY, w: result.videoRect.w, h: result.videoRect.h } : null;
  return { svg, overflow, videoRect, steps };
}

/**
 * Cover for a split video: the presenter's face fills the top (cropped at focusY), the cover
 * text sits below — faces and a short promise make the strongest Shorts/Reels thumbnails.
 */
export function coverSplitSvg(pkg, settings, still) {
  const frame = splitFrame(settings);
  const mime = /.png$/i.test(still.file) ? 'image/png' : 'image/jpeg';
  const b64 = fs.readFileSync(still.file).toString('base64');
  // Same placement as the video: fill the presenter area, face centre at 56 % of its height.
  const faceY = pkg.presenter?.focusY ?? settings.presenter.focusY;
  const scale = Math.max(W / still.width, frame.presH / still.height);
  const iw = Math.round(still.width * scale);
  const ih = Math.round(still.height * scale);
  const ix = Math.round((W - iw) / 2);
  const iy = Math.round(Math.min(0, Math.max(frame.presH - ih, frame.presH * 0.56 - faceY * ih)));
  const zone = { x: frame.x, w: frame.w, top: frame.presH + 70, bottom: H - settings.production.safeArea.bottom - 20 };
  const visual = { type: 'title', kicker: truncate(pkg.topic.series, 40), headline: pkg.cover.text, even: true };
  const style = styleOfSettings(settings);
  const { result, overflow } = fitInZone(visual, style, zone, { r: Infinity, steps: 1, compact: true });
  const offsetY = Math.round(zone.top + (zone.bottom - zone.top - result.height) / 2);
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`,
    background(style, VIDEO_CANVAS, bandFor(result, offsetY)),
    `<svg x="0" y="0" width="${W}" height="${frame.presH}"><image href="data:${mime};base64,${b64}" x="${ix}" y="${iy}" width="${iw}" height="${ih}" preserveAspectRatio="none"/></svg>`,
    `<rect x="0" y="${frame.presH - 3}" width="${W}" height="6" fill="${style.divider}"/>`,
    `<g transform="translate(0 ${offsetY})">${result.svg}</g></svg>`,
  ].join('');
  return { svg, overflow };
}

export function coverSvg(pkg, settings) {
  return sceneSvg({ visual: { type: 'title', kicker: truncate(settings.brand.name, 40), headline: pkg.cover.text, even: true, sub: pkg.topic.series }, settings: { ...settings, production: { ...settings.production, motion: 'none' } } });
}

/**
 * Instagram carousel slide (1080×1350): the scene's visual on top, a short standalone line of
 * text underneath (carousels have no narration), page counter and handle at the bottom.
 */
export function carouselSlideSvg({ visual, body = null, settings, index, total, asset = null }) {
  const style = styleOfSettings(settings);
  const { w, h } = CAROUSEL_CANVAS;
  const x = 80;
  const width = w - 160;
  // The line under the visual sits on a panel, the handle and page number on chips: any of them may land on any part
  // of the backdrop.
  const pad = 28;
  const bodyFit = body ? fitText(body, { maxSize: 40, minSize: 30, weight: 400, maxWidth: width - pad * 2, maxLines: 4 }) : null;
  const bodyTextH = bodyFit ? Math.round(bodyFit.size * 1.3 * (bodyFit.lines.length - 1) + bodyFit.size * 1.05) : 0;
  const bodyH = bodyFit ? bodyTextH + pad * 2 + 30 : 0;
  const zone = { x, w: width, top: 90, bottom: h - 120 - bodyH };
  const still = { ...settings, production: { ...settings.production, motion: 'none' } };
  const { result, overflow } = fitInZone(visual, style, zone, { asset, r: Infinity, steps: revealSteps(visual, still) });
  const offsetY = Math.max(zone.top, Math.round(zone.top + (zone.bottom - zone.top - result.height) / 2));
  const parts = [background(style, CAROUSEL_CANVAS, bandFor(result, offsetY)), `<g transform="translate(0 ${offsetY})">${result.svg}</g>`];
  if (bodyFit) {
    const by = zone.bottom + 20;
    parts.push(style.panelSvg({ x, y: by, w: width, h: bodyTextH + pad * 2, r: 24 }));
    parts.push(text({ lines: bodyFit.lines, size: bodyFit.size, weight: 400, color: style.ink, x: x + pad, y: by + pad, lh: 1.3 }).svg);
  }
  const handle = settings.brand.handles.instagram ? `@${settings.brand.handles.instagram.replace(/^@/, '')}` : settings.brand.name;
  parts.push(chip(style, { label: truncate(handle, 40), x, y: h - 78, size: 28, maxWidth: width / 2 }).svg);
  parts.push(chip(style, { label: `${index + 1}/${total}`, x: w - x, y: h - 78, size: 28, weight: 700, anchor: 'end', maxWidth: 200 }).svg);
  if (bodyFit?.overflow) overflow.push('carousel text');
  return { svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${parts.join('')}</svg>`, overflow };
}

const RESVG_OPTIONS = () => ({
  fitTo: { mode: 'original' },
  font: { fontFiles: fontPaths(), loadSystemFonts: false, defaultFontFamily: 'Inter' },
});

export function svgToPng(svg) {
  return new Resvg(svg, RESVG_OPTIONS()).render().asPng();
}

/**
 * The same picture drawn off the app's main thread (resvg's own worker): a big cover with his photo inside takes a
 * second or more, and the dashboard keeps answering meanwhile.
 */
export async function svgToPngAsync(svg) {
  return (await renderAsync(svg, RESVG_OPTIONS())).asPng();
}

// Image posts (src/imageposts/render.js) draw on the same brand background and use the same font stack and escaping.
export { esc as escXml, FAMILY as SLIDE_FONT_FAMILY };
