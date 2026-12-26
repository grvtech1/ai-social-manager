// Page B-roll: a real web page (a still captured by page-capture.js) in a browser card, with a
// camera that frames each highlighted line as it is said, a marker sweeping under the words,
// stamps ("Spam folder", "Unacceptable") and the source named on screen. Optionally a re-creation
// of what a source says was done on the page (page-typing.js): text typed into a form field and a
// button pressed, with the cursor, key ticks and a "Re-creation" tag.
//
// Drawn frame by frame in this process, no browser: the still is decoded once, the camera samples
// it (bilinear, from a half-size copy when zoomed out so small text never shimmers), the card,
// the address bar, the stamps and the source chip are drawn with resvg, and the frames go
// straight to FFmpeg. The same code runs on the laptop and in the cloud render, and the same
// inputs always give the same frames.
//
// Coordinates: the page in CSS px of the captured region (the still has `scale` pixels per CSS
// px); the camera { cx, cy, z } puts page point (cx, cy) at the view's focus point, z screen
// pixels per CSS px. A point shows at focus + (p - c) · z inside the card's view.
import path from 'node:path';
import { measure } from './fonts.js';
import { escXml, layoutFrame, splitFrame } from './slides.js';
import { chipSvgMotion } from './motion-svg.js';
import { findPhrase, wordClock } from './page-text.js';
import { cursorAt, cursorSvg, fieldSvg, planInteraction, pressedAt, ripplesAt, rippleSvg, tagSvg, typedAt } from './page-typing.js';
import { locateFfmpeg, runBinary } from './ffmpeg.js';
import { cornerInsets, cover, decodeRgba, draw, drawPage, halfSize, hasPicture, marker, mosaic, over, pngSize, unmosaic } from './page-pixels.js';
import { encodeFrames, FPS } from './frame-encode.js';
import { AppError } from '../core/errors.js';

// Change when the look or the camera changes, so renders made the old way are not reused.
// v3 (18 Oct): the view stays on the page sideways too, a short page gets a card of its own height, the card
// arrives opaque and holds ~1 s before the camera's first move.
// v4 (24 Oct): light card styles from card-style.js (Blue & White, Pink Vivid, Neo-Pop) replace the dark theme.
export const PAGE_MOTION_VERSION = 'page-motion-v5';
const AMBER = '#F59E0B'; // "missing / was not there" indicator, same semantic as in motion-svg.js
const ZMAX = 2.4;
const ZMIN = 0.3;
const EDGE = 24; // screen px kept clear around a framed line
const READ_PX = 30; // a line of text at least this tall on screen, when its column allows
const ENTER = 0.32; // the card settles into place (opaque from its first frame)
const FILL_MAX = 3.0; // the highest zoom used to make a small page fill the view
const ARRIVE_EARLY = 0.12; // the camera settles just before the marker starts
// A new card holds its first framing this long before the camera's first real move: a zoom while a card
// arrives cropped a wide headline before anyone could read it (PLAYBOOK §20, review 104).
const HOLD_FIRST = 1.0;
const MIN_TRAVEL = 0.35; // the quickest camera move (s)
const TRAVEL = 0.55; // a normal move takes at least this long (s)

const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const lerp = (a, b, k) => a + (b - a) * k;
const easeInOut = (x) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2);
const easeOutBack = (x) => {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * (x - 1) ** 3 + c1 * (x - 1) ** 2;
};
const union = (rects) => {
  const x0 = Math.min(...rects.map((r) => r[0]));
  const y0 = Math.min(...rects.map((r) => r[1]));
  const x1 = Math.max(...rects.map((r) => r[0] + r[2]));
  const y1 = Math.max(...rects.map((r) => r[1] + r[3]));
  return [x0, y0, x1 - x0, y1 - y0];
};

/** Where a page point shows inside the view: [x, y] in view pixels. */
export function toScreen(cam, focus, px, py) {
  return [focus.x + (px - cam.cx) * cam.z, focus.y + (py - cam.cy) * cam.z];
}

/**
 * The card for a frame of w×h: it fills the frame inside its margins (a split video's clip half,
 * or the full frame), from just above the safe area down to `bottom` (default: the frame's
 * bottom margin). The focus point (where a highlighted line is framed) sits in the safe area —
 * clear of the caption above it and of the platform's buttons below and at the side.
 * safe: { x, y, w, h } in frame pixels.
 */
export function pageGeometry({ w, h, safe, bottom = null }) {
  const sf = w / 1080;
  const side = Math.round(clamp(36 * sf, 12, 36));
  const top = Math.max(side, Math.round(safe.y - 8 * sf));
  const cardBottom = Math.min(h - side, bottom ?? h - side);
  const card = { x: side, y: top, w: w - 2 * side, h: Math.max(80, cardBottom - top), bar: Math.round(clamp(46 * sf, 22, 46)), r: Math.round(clamp(26 * sf, 8, 26)) };
  const view = { x: card.x, y: card.y + card.bar, w: card.w, h: card.h - card.bar };
  const focus = {
    x: Math.round(clamp(safe.x + safe.w / 2 - view.x, view.w * 0.3, view.w * 0.7)),
    y: Math.round(clamp(safe.y + safe.h * 0.42 - view.y, 40 * sf, view.h - 40 * sf)),
  };
  // The source chip: inside the card, at the bottom of the safe area.
  const chipY = Math.round(Math.min(safe.y + safe.h - 30 * sf, card.y + card.h - 34 * sf));
  return { w, h, sf, card, view, focus, chipY, chipX: Math.round(safe.x + safe.w / 2) };
}

/**
 * The card for one page: a page shorter than the card's view (at the zoom where it fills the width) gets a
 * card of its own height, centred where the card was, so no white band shows under it and nothing is cut
 * by zooming in to fill the height (17 Oct: the Fox Business card was half empty). Returns a new geometry.
 */
export function fitCardToPage(g, page) {
  const fillW = g.view.w / Math.max(1, page.w);
  const need = Math.round(page.h * Math.min(fillW, FILL_MAX));
  const minH = Math.round(120 * g.sf);
  if (need >= g.view.h - 1) return g;
  const viewH = Math.max(minH, need);
  const shrink = g.view.h - viewH;
  const card = { ...g.card, y: g.card.y + Math.round(shrink / 2), h: g.card.h - shrink };
  const view = { ...g.view, y: card.y + card.bar, h: viewH };
  const focus = { x: g.focus.x, y: Math.round(clamp((g.focus.y * viewH) / g.view.h, Math.min(40 * g.sf, viewH / 2), Math.max(viewH / 2, viewH - 40 * g.sf))) };
  return { ...g, card, view, focus, chipY: Math.round(Math.max(card.y + card.bar, Math.min(g.chipY, card.y + card.h - 34 * g.sf))) };
}

/**
 * Where a page clip goes in a video: the whole frame (full: a cutaway, or no presenter), its
 * card above the captions; or the clip half of a split point (the split frame given, else the
 * standard one). The same for the render and the Studio preview.
 */
export function pageFrameFor(settings, { full, splitF = null, order = null }) {
  if (full) {
    const lf = layoutFrame(settings);
    return { w: 1080, h: 1920, safe: { x: lf.x, y: lf.top, w: lf.w, h: lf.bottom - lf.top }, bottom: lf.captionTop - 20 };
  }
  // The clip half's clear band depends on which half it is (order: the video's split order, else Setup's).
  const f = splitF ?? splitFrame(settings, order ?? undefined);
  return { w: 1080, h: f.clipH, safe: { x: f.x, y: f.top, w: f.w, h: f.bottom - f.top } };
}

/** The camera framing one highlight: its whole column when that fits, never cutting the line itself. */
function frameMark(m, { page, view, focus, readZ }) {
  const u = union(m.rects);
  const col = m.block ? union([m.block, u]) : u;
  const room = view.w - 2 * EDGE;
  const zMark = Math.min(room / Math.max(1, u[2]), (view.h - 2 * EDGE) / Math.max(1, u[3]));
  const zCol = room / Math.max(1, col[2]);
  let z = Math.min(ZMAX, Math.max(zCol, Math.min(readZ, zMark)));
  z = clamp(Math.min(z, zMark), ZMIN, ZMAX);
  // Across: the column centred on the focus point when it fits, else the line; then nudged so that
  // span keeps EDGE px clear of both sides of the view (the focus point sits left of the view's
  // middle in a real clip, clear of the platform's buttons: centring alone cut the column, 15 Oct).
  const span = col[2] * z <= room ? col : u;
  let cx = span[0] + span[2] / 2;
  const left = (c) => focus.x + (span[0] - c) * z;
  const right = (c) => focus.x + (span[0] + span[2] - c) * z;
  if (left(cx) < EDGE) cx -= (EDGE - left(cx)) / z;
  if (right(cx) > view.w - EDGE) cx += (right(cx) - (view.w - EDGE)) / z;
  // Down: the line centred on the focus point; a tall one starts EDGE px from the top of the view.
  let sTop = focus.y - (u[3] * z) / 2;
  if (sTop < EDGE) sTop = EDGE;
  if (sTop + u[3] * z > view.h - EDGE) sTop = Math.max(EDGE, view.h - EDGE - u[3] * z);
  const cy = u[1] - (sTop - focus.y) / z;
  return clampToPage({ cx, cy, z }, { page, view, focus });
}

/**
 * Keeps the view on the page on every side. A view wider than the page at this zoom showed a white band
 * beside it (17 Oct, review 102), so the zoom is first raised until the page fills the view's width (up to
 * FILL_MAX); a page shorter than the view starts at its top (its card is fitted to it: fitCardToPage).
 * Between two kept framings the eased camera stays on the page too: each edge is a convex/concave
 * function of the shared ease parameter, so its extremes are at the keys.
 */
function clampToPage(cam, { page, view, focus }) {
  // The width always fills (a short page gets a card of its own height: fitCardToPage); filling the height
  // by zooming would cut a wide field or headline off at the sides.
  const z = Math.max(cam.z, Math.min(view.w / Math.max(1, page.w), FILL_MAX));
  const lx = focus.x / z;
  const hx = page.w - (view.w - focus.x) / z;
  const ly = focus.y / z;
  const hy = page.h - (view.h - focus.y) / z;
  return { cx: hx < lx ? (lx + hx) / 2 : clamp(cam.cx, lx, hx), cy: hy < ly ? ly : clamp(cam.cy, ly, hy), z };
}

/**
 * How a card arrives at time t (s) into its clip: opaque from the first frame, rising `dy` px into place
 * and settled by ENTER. A card that faded in from transparent left the first frames after a cut empty or
 * see-through (15–17 Oct).
 */
export function cardEntry(t, sf) {
  const e = clamp(t / ENTER);
  return { alpha: 1, dy: e >= 1 ? 0 : Math.round((1 - easeOutBack(e)) * 64 * sf) };
}

/** The camera after holding a framing for `seconds`: a slow push in (alive, never static), at most 3 %. */
function drift(cam, seconds) {
  return { ...cam, z: cam.z * (1 + Math.min(0.03, 0.008 * seconds)) };
}

/**
 * Camera keyframes [{ t, cx, cy, z }] for a clip of `duration` seconds. With highlights: opening a
 * little wider on the first one, arriving on each just before its marker starts (the move takes
 * 0.55–1.1 s, longer for longer moves), holding with a slow push in between. The card holds its
 * first framing HOLD_FIRST s before the first real move; a first highlight due sooner than that
 * opens the card on its own framing. Without highlights: a hold, then a slow move down from the
 * top of the page.
 * marks: [{ rects: [[x, y, w, h], ...], block, at }] (CSS px, seconds).
 */
export function planCamera({ page, view, focus, marks, duration, lineH = 20 }) {
  const readZ = clamp(READ_PX / Math.max(8, lineH), ZMIN, ZMAX);
  const ctx = { page, view, focus, readZ };
  if (!marks.length) {
    const z0 = clamp(view.w / Math.max(1, page.w), ZMIN, ZMAX);
    const cx = page.w / 2 - (view.w / 2 - focus.x) / z0;
    const start = clampToPage({ cx, cy: focus.y / z0, z: z0 }, ctx);
    const z1 = z0 * 1.04;
    const end = clampToPage({ cx: page.w / 2 - (view.w / 2 - focus.x) / z1, cy: start.cy + Math.min(page.h * 0.06, 120), z: z1 }, ctx);
    const hold = Math.min(HOLD_FIRST, duration * 0.4);
    return hold > 0.05 ? [{ t: 0, ...start }, { t: hold, ...start }, { t: duration, ...end }] : [{ t: 0, ...start }, { t: duration, ...end }];
  }
  // A line just highlighted stays in the picture with the next one when both fit at nearly the same
  // zoom (a headline and the line under it): a highlight half cut off looked careless (15 Oct).
  const targets = marks.map((m, i) => {
    const alone = frameMark(m, ctx);
    if (i === 0) return alone;
    const prev = marks[i - 1];
    const span = union([...prev.rects, ...m.rects]);
    // Only lines close together: two far apart would be squeezed into one small picture.
    if (span[3] * alone.z > view.h * 0.6) return alone;
    const both = { rects: [...prev.rects, ...m.rects], block: prev.block && m.block ? union([prev.block, m.block]) : null };
    const together = frameMark(both, ctx);
    return together.z >= alone.z * 0.8 ? together : alone;
  });
  const roomToMove = marks[0].at - ARRIVE_EARLY - TRAVEL >= HOLD_FIRST;
  const open = roomToMove ? clampToPage({ ...targets[0], z: clamp(targets[0].z * 0.86, ZMIN, ZMAX) }, ctx) : targets[0];
  const keys = [{ t: 0, ...open }];
  let prev = open;
  let tPrev = 0;
  marks.forEach((m, i) => {
    const tg = targets[i];
    const arrive = Math.min(duration - 0.05, Math.max(tPrev + MIN_TRAVEL, m.at - ARRIVE_EARLY));
    if (arrive <= tPrev + 0.05) return;
    const dist = Math.hypot((tg.cx - prev.cx) * tg.z, (tg.cy - prev.cy) * tg.z) + Math.abs(Math.log(tg.z / prev.z)) * 400;
    const travel = clamp(TRAVEL + dist / 1600, TRAVEL, 1.1);
    // No real move before the card has held HOLD_FIRST, unless its highlight is due sooner (then as late as it can).
    const depart = Math.max(arrive - travel, Math.min(HOLD_FIRST, arrive - MIN_TRAVEL));
    if (depart > tPrev + 0.05) keys.push({ t: depart, ...clampToPage(drift(prev, depart - tPrev), ctx) });
    keys.push({ t: arrive, ...tg });
    prev = tg;
    tPrev = arrive;
  });
  if (duration > tPrev + 0.05) keys.push({ t: duration, ...clampToPage(drift(prev, duration - tPrev), ctx) });
  else keys[keys.length - 1] = { ...keys[keys.length - 1], t: duration };
  return keys;
}

/**
 * What the critic needs about a page clip's camera, measured on every frame: how far (screen px) the view
 * ever leaves the page (a blank band beside, above or below it; 0 = never) and when, and when the first
 * real move starts (a zoom over 1.5 % or a pan over 4 px from the opening framing; null = never).
 */
export function cameraFacts(keys, { page, view, focus }, duration) {
  const count = Math.max(1, Math.round(duration * FPS));
  const c0 = camAt(keys, 0);
  let offPagePx = 0;
  let offPageAt = null;
  let firstMoveAt = null;
  for (let f = 0; f < count; f += 1) {
    const t = f / FPS;
    const cam = camAt(keys, t);
    const band = Math.max(
      focus.x - cam.cx * cam.z, // left of the page
      (cam.cx - page.w) * cam.z + (view.w - focus.x), // right of it
      focus.y - cam.cy * cam.z, // above it
      (cam.cy - page.h) * cam.z + (view.h - focus.y), // below it
    );
    if (band > offPagePx + 1e-9) {
      offPagePx = band;
      offPageAt = t;
    }
    const moved = Math.abs(Math.log(cam.z / c0.z)) > 0.015 || Math.hypot((cam.cx - c0.cx) * cam.z, (cam.cy - c0.cy) * cam.z) > 4;
    if (firstMoveAt === null && moved) firstMoveAt = t;
  }
  const r2 = (x) => Math.round(x * 100) / 100;
  return { offPagePx: r2(offPagePx), offPageAt: offPageAt === null ? null : r2(offPageAt), firstMoveAt: firstMoveAt === null ? null : r2(firstMoveAt) };
}

/** The camera at time t: eased between keys (zoom on a log scale), held before the first and after the last. */
export function camAt(keys, t) {
  if (t <= keys[0].t) return { cx: keys[0].cx, cy: keys[0].cy, z: keys[0].z };
  const last = keys[keys.length - 1];
  if (t >= last.t) return { cx: last.cx, cy: last.cy, z: last.z };
  let i = 0;
  while (keys[i + 1].t < t) i += 1;
  const a = keys[i];
  const b = keys[i + 1];
  const k = easeInOut((t - a.t) / Math.max(1e-6, b.t - a.t));
  return { cx: lerp(a.cx, b.cx, k), cy: lerp(a.cy, b.cy, k), z: Math.exp(lerp(Math.log(a.z), Math.log(b.z), k)) };
}

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : 20;
};

/** When a phrase's marker sweeps: about 32 characters a second, 0.6–2.2 s. */
const sweepSeconds = (text) => clamp(String(text).length / 32, 0.6, 2.2);

/**
 * A scene's page B-roll worked out against its capture: each highlight found on the page with its
 * line boxes and column, timed on its spoken word (else spread over the scene); stamps after their
 * highlight; what to blur (emails, phone numbers, photos of people) and to cover (form fields the
 * live page filled in, such as today's date).
 * spec: { marks: [{ text, word?, near? }], stamps: [{ text, kind, word?, mark? }], type?: { field, text, word? },
 *   click?: { text, word?, stamp? }, blurImages?, coverFields?, blur?: [text], chip? }
 * The typing and the click come after the highlights (or on their words); the camera frames the
 * field and the button in turn (cameraMarks), and a button's stamp lands beside it.
 * sceneWords: [{ text, startRel }] (seconds from the start of the scene) or null.
 */
export function resolvePageSpec({ meta, spec, sceneWords = null, duration }) {
  const words = meta.words ?? [];
  const found = [];
  const missing = [];
  for (const m of spec.marks ?? []) {
    const hit = findPhrase(words, m.text, { near: Number.isFinite(m.near) ? m.near : null, blocks: meta.blocks ?? null });
    if (hit) found.push({ text: m.text, word: m.word ?? null, rects: hit.rects, block: hit.block, start: hit.start, style: m.style ?? 'marker' });
    else missing.push(m.text);
  }
  // A stamp or the typing he names before the highlight's word is looked for anywhere in the point.
  const wordTime = wordClock(sceneWords);
  const spokenAt = found.map((m) => wordTime(m.word));
  // Untimed highlights: after the one before (or from 0.6 s), spread over the first 85 % of the scene.
  const span = Math.max(0.6, duration * 0.85 - 0.6);
  const starts = spokenAt.reduce((acc, at, i) => {
    if (at !== null) return [...acc, at];
    const even = 0.6 + (i * span) / Math.max(1, found.length);
    return [...acc, i > 0 ? Math.max(even, acc[i - 1] + sweepSeconds(found[i - 1].text) + 0.3) : even];
  }, []);
  // Each sweep ends before the next highlight starts.
  const timed = found.map((m, i) => {
    const at = starts[i];
    const next = starts[i + 1];
    const sweep = next === undefined ? sweepSeconds(m.text) : Math.min(sweepSeconds(m.text), Math.max(0.4, next - at - 0.15));
    return { ...m, at, dur: Math.max(0.3, Math.min(sweep, duration - 0.2 - at)) };
  });
  const marks = timed.filter((m) => m.at < duration - 0.3);
  const stamps = (spec.stamps ?? []).map((s) => {
    const anchorMark = marks[Number.isInteger(s.mark) ? s.mark : marks.length - 1] ?? null;
    const at = wordTime(s.word, { anywhere: true }) ?? (anchorMark ? anchorMark.at + anchorMark.dur + 0.3 : duration * 0.6);
    return { text: s.text, kind: s.kind ?? 'ok', at: Math.min(at, Math.max(0.4, duration - 0.6)), anchor: anchorMark ? anchorMark.rects.at(-1) : null };
  });
  const lastEnd = marks.reduce((a, m) => Math.max(a, m.at + m.dur), 0);
  const interaction = planInteraction({ meta, spec, wordTime: (w) => wordTime(w, { anywhere: true }), after: lastEnd, duration });
  const allStamps = interaction.click?.stamp ? [...stamps, interaction.click.stamp] : stamps;
  const cameraMarks = [...marks, ...interaction.cameraMarks].sort((a, b) => a.at - b.at);
  const phraseBlur = (spec.blur ?? []).flatMap((t) => (findPhrase(words, t)?.rects ?? []).map((r) => [...r, 'text']));
  const blur = [
    ...(meta.pii ?? []).map((b) => [b[0], b[1], b[2], b[3], b[4] ?? 'pii']),
    ...(spec.blurImages === false ? [] : (meta.images ?? []).map((b) => [b[0], b[1], b[2], b[3], 'image'])),
    ...phraseBlur,
  ];
  const covers = spec.coverFields === false ? [] : (meta.fields ?? []).filter((f) => f[5]).map((f) => [f[0], f[1], f[2], f[3]]);
  let url = '';
  try {
    url = new URL(meta.finalUrl || meta.url).hostname.replace(/^www\./, '');
  } catch {
    url = '';
  }
  return { marks, missing: [...missing, ...interaction.missing], stamps: allStamps, blur, covers, url, chip: spec.chip ?? null, lineH: median(words.map((w) => w[4])), interaction, cameraMarks };
}

function backgroundSvg(style, w, h) {
  // Static backdrop (t=0, seed=0): page clips do not animate the backdrop frame by frame.
  return style.backdrop(w, h, 0, 0);
}

function chromeSvg(g, url) {
  const { card, sf, w, h } = g;
  const dot = (i, color) => `<circle cx="${card.x + (18 + i * 22) * sf}" cy="${card.y + card.bar / 2}" r="${6.5 * sf}" fill="${color}"/>`;
  const pillX = card.x + 92 * sf;
  const pillH = card.bar * 0.64;
  const pillW = Math.min(card.w - 110 * sf, measure(url, 19 * sf, 600) + 64 * sf);
  const lockX = pillX + 14 * sf;
  const midY = card.y + card.bar / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><defs>`
    + `<filter id="sh" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="${18 * sf}"/></filter>`
    + `<clipPath id="cc"><rect x="${card.x}" y="${card.y}" width="${card.w}" height="${card.h}" rx="${card.r}"/></clipPath></defs>`
    + `<rect x="${card.x}" y="${card.y + 14 * sf}" width="${card.w}" height="${card.h}" rx="${card.r}" fill="#000" fill-opacity="0.5" filter="url(#sh)"/>`
    + `<g clip-path="url(#cc)"><rect x="${card.x}" y="${card.y}" width="${card.w}" height="${card.h}" fill="#fff"/>`
    + `<rect x="${card.x}" y="${card.y}" width="${card.w}" height="${card.bar}" fill="#F1F3F4"/>`
    + `<rect x="${card.x}" y="${card.y + card.bar - 1}" width="${card.w}" height="1" fill="#E2E4E7"/></g>`
    + dot(0, '#FF5F57') + dot(1, '#FEBC2E') + dot(2, '#28C840')
    + `<rect x="${pillX}" y="${midY - pillH / 2}" width="${pillW}" height="${pillH}" rx="${pillH / 2}" fill="#fff"/>`
    + `<g transform="translate(${lockX} ${midY - 8 * sf}) scale(${sf})"><rect x="1" y="7" width="11" height="9" rx="2" fill="#5F6368"/><path d="M3.5 7V5a3 3 0 016 0v2" stroke="#5F6368" stroke-width="1.7" fill="none"/></g>`
    + `<text x="${lockX + 22 * sf}" y="${midY + 6.5 * sf}" font-family="Inter" font-weight="600" font-size="${19 * sf}" fill="#3C4043">${escXml(url)}</text>`
    + `<rect x="${card.x + 0.5}" y="${card.y + 0.5}" width="${card.w - 1}" height="${card.h - 1}" rx="${card.r}" fill="none" stroke="#fff" stroke-opacity="0.10"/></svg>`;
}

const STAMP_COLORS = (s) => ({ ok: s.good, no: s.danger, warn: AMBER });

/** A stamp (a check or a cross in a disc, and its label) at `scale`, its mark drawn to `progress`. */
function stampSvg(s, sf, style, scale, progress) {
  const r = 26 * sf;
  const size = 26 * sf;
  const labelW = measure(s.text, size, 800) + 34 * sf;
  const gap = 10 * sf;
  const w = Math.ceil(2 * r + gap + labelW + 4);
  const h = Math.ceil(2 * r + 4);
  const color = STAMP_COLORS(style)[s.kind] ?? style.good;
  const cy = h / 2;
  // The check (two strokes), cross (two strokes) or "!" (a stroke and its dot), drawn as the stamp lands.
  const lines = s.kind === 'ok'
    ? [[r - 11 * sf, cy + 1 * sf, r - 3 * sf, cy + 9 * sf], [r - 3 * sf, cy + 9 * sf, r + 12 * sf, cy - 8 * sf]]
    : s.kind === 'warn'
      ? [[r + 2, cy - 12 * sf, r + 2, cy + 3 * sf], [r + 2, cy + 10 * sf, r + 2, cy + 10.5 * sf]]
      : [[r - 9 * sf, cy - 9 * sf, r + 9 * sf, cy + 9 * sf], [r + 9 * sf, cy - 9 * sf, r - 9 * sf, cy + 9 * sf]];
  const strokes = lines.map(([x1, y1, x2, y2], i) => {
    const part = clamp(progress * 2 - i);
    return part > 0 ? `<line x1="${x1}" y1="${y1}" x2="${lerp(x1, x2, part)}" y2="${lerp(y1, y2, part)}" stroke="#fff" stroke-width="${4.2 * sf}" stroke-linecap="round"/>` : '';
  }).join('');
  const body = `<circle cx="${r + 2}" cy="${cy}" r="${r}" fill="${color}"/>${strokes}`
    + `<rect x="${2 * r + gap}" y="${cy - 22 * sf}" width="${labelW}" height="${44 * sf}" rx="${12 * sf}" fill="${color}"/>`
    + `<text x="${2 * r + gap + 17 * sf}" y="${cy + 9 * sf}" font-family="Inter" font-weight="800" font-size="${size}" fill="#fff">${escXml(s.text)}</text>`;
  return { svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><g transform="translate(0 ${cy}) scale(${scale}) translate(0 ${-cy})">${body}</g></svg>`, w, h };
}

/** The glowing box round a w×h screen box, at `scale` (it lands a little big), with `alpha`. */
function boxSvg(w, h, sf, style, scale, alpha) {
  const pad = 9 * sf;
  const glow = 22 * sf;
  const W = Math.ceil((w + 2 * pad) * scale + 2 * glow);
  const H = Math.ceil((h + 2 * pad) * scale + 2 * glow);
  const bw = (w + 2 * pad) * scale;
  const bh = (h + 2 * pad) * scale;
  const x = (W - bw) / 2;
  const y = (H - bh) / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><g opacity="${alpha.toFixed(3)}">`
    + `<rect x="${x}" y="${y}" width="${bw}" height="${bh}" rx="${12 * sf}" fill="none" stroke="${style.accent}" stroke-opacity="0.35" stroke-width="${14 * sf}"/>`
    + `<rect x="${x}" y="${y}" width="${bw}" height="${bh}" rx="${12 * sf}" fill="none" stroke="${style.accent}" stroke-width="${4.5 * sf}"/></g></svg>`;
}

/** A page clip's source chip: the same chip as the motion cards' (on Pink the tag's white cap would not show). */
export const chipSvg = (text, sf, style) => chipSvgMotion(style, text, sf);

/**
 * The captured still with what must not be seen taken out. "Hide the photos on the page" (the 'image' boxes) hides
 * pictures only: a box that is flat behind its words is left as it is, and the lines he marked and the field or
 * button of a typing or click stay readable over a photo. Private details and phrases he chose to blur are hidden
 * last, whatever lies under them; filled-in fields are emptied.
 */
function hiddenStill(still, meta, resolved, scale) {
  const rgba = Buffer.from(still.rgba);
  const px = (b, pad = 0) => [(b[0] - pad) * scale, (b[1] - pad) * scale, (b[2] + 2 * pad) * scale, (b[3] + 2 * pad) * scale];
  const cell = Math.max(6, Math.round(9 * scale));
  const words = (meta.words ?? []).map((w) => px(w.slice(1, 5), 4));
  const photos = resolved.blur.filter((b) => b[4] === 'image').map((b) => px(b)).filter((box) => hasPicture(still.rgba, still.w, still.h, box, words, 2 * cell));
  const { type, click } = resolved.interaction ?? {};
  const keeps = [...resolved.marks.flatMap((m) => m.rects), ...[type?.rect, click?.rect].filter(Boolean)].map((r) => px(r, 2));
  for (const box of photos) mosaic(rgba, still.w, still.h, box, cell);
  for (const box of photos) unmosaic(rgba, still.rgba, still.w, still.h, box, cell, keeps);
  for (const b of resolved.blur) if (b[4] !== 'image') mosaic(rgba, still.w, still.h, px(b), cell);
  for (const c of resolved.covers) cover(rgba, still.w, still.h, px(c), 2 * scale);
  return rgba;
}

/**
 * Everything needed to draw one frame at any time t. `still`: { rgba, w, h } decoded, `meta` its
 * capture data. Returns { frameAt(t) → Buffer (RGBA), cameraAt(t), geometry, sounds }.
 */
export function createPageScene({ still, meta, resolved, frame, duration, style }) {
  const scale = still.w / Math.max(1, meta.css?.w ?? still.w);
  const page = { w: still.w / scale, h: still.h / scale };
  const g = fitCardToPage(pageGeometry(frame), page);
  const W = g.w;
  const H = g.h;
  // Private details, photos and filled-in fields are dealt with once, in the still itself.
  const rgba = hiddenStill(still, meta, resolved, scale);
  const full = { rgba, w: still.w, h: still.h };
  const half = still.w > 64 && still.h > 64 ? halfSize(rgba, still.w, still.h) : null;
  const keys = planCamera({ page, view: g.view, focus: g.focus, marks: resolved.cameraMarks ?? resolved.marks, duration, lineH: resolved.lineH });
  // Typing and a click (a re-creation): the field as typed, the pointer, its click rings, the tag.
  const act = resolved.interaction ?? { type: null, click: null, cursor: [], clicks: [], sounds: [] };
  const acting = Boolean(act.type || act.click);
  const tag = acting ? draw(tagSvg(g.sf, style, g.card.bar).svg) : null;
  const pointer = acting ? [draw(cursorSvg(g.sf).svg), draw(cursorSvg(g.sf, true).svg)] : null;
  const rings = new Map();
  // The field changes letter by letter: the last drawing is kept for the frames that look the same.
  let fieldLast = { key: null, sp: null };
  const insets = cornerInsets(g.card.r);
  const bg = draw(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${backgroundSvg(style, W, H)}</svg>`).rgba;
  const chrome = draw(chromeSvg(g, resolved.url || 'source'));
  // The steady picture under the page: background with the card on it.
  const steady = Buffer.from(bg);
  over(steady, W, H, chrome.rgba, chrome.w, chrome.h, 0, 0);
  const chip = resolved.chip ? draw(chipSvg(resolved.chip, g.sf, style).svg) : null;
  const stampCache = new Map();
  const viewClip = (dy) => [g.view.x, Math.max(0, g.view.y + dy), g.view.x + g.view.w, Math.min(H, g.view.y + g.view.h + dy)];

  const frameAt = (t) => {
    const { alpha, dy } = cardEntry(t, g.sf);
    const cam = camAt(keys, t);
    const out = Buffer.from(alpha >= 1 && dy === 0 ? steady : bg);
    if (!(alpha >= 1 && dy === 0)) over(out, W, H, chrome.rgba, chrome.w, chrome.h, 0, dy, alpha);
    drawPage(out, W, H, { full, half, scale }, cam, g, dy, alpha, insets);
    const clip = viewClip(dy);
    for (const m of resolved.marks) {
      const p = clamp((t - m.at) / m.dur);
      if (p <= 0) continue;
      if (m.style === 'box') {
        // A glowing box round a button or link ("Submit a Tip"): it lands a little big, then settles.
        const k = clamp((t - m.at) / 0.5);
        const [x0, y0] = toScreen(cam, g.focus, Math.min(...m.rects.map((r) => r[0])), Math.min(...m.rects.map((r) => r[1])));
        const [x1, y1] = toScreen(cam, g.focus, Math.max(...m.rects.map((r) => r[0] + r[2])), Math.max(...m.rects.map((r) => r[1] + r[3])));
        const sp = draw(boxSvg(x1 - x0, y1 - y0, g.sf, style, lerp(1.25, 1, 1 - (1 - k) ** 3), Math.min(1, k * 2)));
        over(out, W, H, sp.rgba, sp.w, sp.h, Math.round(g.view.x + (x0 + x1) / 2 - sp.w / 2), Math.round(g.view.y + (y0 + y1) / 2 - sp.h / 2 + dy), 1, clip);
        continue;
      }
      const total = m.rects.reduce((s, r) => s + r[2], 0);
      let left = easeInOut(p) * total;
      for (const r of m.rects) {
        if (left <= 0) break;
        const part = Math.min(r[2], left);
        left -= part;
        const [sx0, sy0] = toScreen(cam, g.focus, r[0] - 3, r[1] - 2);
        const [sx1, sy1] = toScreen(cam, g.focus, r[0] + part + (part >= r[2] ? 3 : 0), r[1] + r[3] + 2);
        marker(out, W, H, g.view.x + sx0, g.view.y + sy0 + dy, g.view.x + sx1, g.view.y + sy1 + dy, clip);
      }
    }
    if (act.type && t >= act.type.at - 0.15) {
      const focused = !act.click || t < act.click.at;
      const key = `${typedAt(act.type, t)}|${Math.floor(Math.max(0, t - act.type.end) / 0.53)}|${focused}|${Math.round(cam.z * 500)}`;
      if (fieldLast.key !== key) {
        const fs0 = fieldSvg(act.type, t, cam.z, { focused, clickAt: act.click?.at ?? Infinity });
        fieldLast = { key, sp: { ...draw(fs0.svg), ox: fs0.ox, oy: fs0.oy } };
      }
      const sp = fieldLast.sp;
      const [fx, fy] = toScreen(cam, g.focus, act.type.rect[0] + sp.ox, act.type.rect[1] + sp.oy);
      over(out, W, H, sp.rgba, sp.w, sp.h, Math.round(g.view.x + fx), Math.round(g.view.y + fy + dy), 1, clip);
    }
    for (const s of resolved.stamps) {
      const k = clamp((t - s.at) / 0.45);
      if (k <= 0) continue;
      const progress = clamp((t - s.at - 0.12) / 0.3);
      const scaleK = 0.4 + 0.6 * easeOutBack(k);
      const key = `${s.text}|${k >= 1 ? 1 : scaleK.toFixed(3)}|${progress.toFixed(2)}`;
      let sp = stampCache.get(key);
      if (!sp) {
        const svg = stampSvg(s, g.sf, style, k >= 1 ? 1 : scaleK, progress);
        sp = draw(svg.svg);
        if (k >= 1 && progress >= 1) stampCache.set(key, sp);
      }
      const a = s.anchor ?? [page.w / 2 - 50, page.h / 2, 100, 20];
      const [ax, ayBottom] = toScreen(cam, g.focus, a[0], a[1] + a[3]);
      const [, ayTop] = toScreen(cam, g.focus, a[0], a[1]);
      let sx;
      let sy;
      if (s.side === 'right') {
        // Beside a button it was pressed on (the stamp says what happened: "Submitted").
        const [ar] = toScreen(cam, g.focus, a[0] + a[2], a[1]);
        sx = g.view.x + ar + 14 * g.sf;
        sy = g.view.y + (ayTop + ayBottom) / 2 - sp.h / 2;
        if (sx + sp.w > g.view.x + g.view.w - 10 * g.sf) sy = g.view.y + ayBottom + 10 * g.sf;
      } else {
        sy = g.view.y + ayBottom + 10 * g.sf;
        if (sy + sp.h > g.view.y + g.view.h - 10 * g.sf) sy = g.view.y + ayTop - sp.h - 10 * g.sf;
        sx = g.view.x + ax;
      }
      sx = clamp(sx, g.view.x + 10 * g.sf, g.view.x + g.view.w - sp.w - 10 * g.sf);
      over(out, W, H, sp.rgba, sp.w, sp.h, Math.round(sx), Math.round(sy + dy), 1, clip);
    }
    const cur = acting ? cursorAt(act.cursor, t) : null;
    if (cur && cur.alpha > 0) {
      for (const r of ripplesAt(act.clicks, t)) {
        const k = Math.round(r.k * 20) / 20;
        if (!rings.has(k)) rings.set(k, draw(rippleSvg(g.sf, k).svg));
        const ring = rings.get(k);
        const [rx, ry] = toScreen(cam, g.focus, r.x, r.y);
        over(out, W, H, ring.rgba, ring.w, ring.h, Math.round(g.view.x + rx - ring.w / 2), Math.round(g.view.y + ry - ring.h / 2 + dy), 1, clip);
      }
      const sp = pointer[pressedAt(act.clicks, t) ? 1 : 0];
      const [px, py] = toScreen(cam, g.focus, cur.x, cur.y);
      over(out, W, H, sp.rgba, sp.w, sp.h, Math.round(g.view.x + px - 2), Math.round(g.view.y + py - 2 + dy), cur.alpha, clip);
    }
    // In the browser bar, at its right end (it slides in with the card).
    if (tag) over(out, W, H, tag.rgba, tag.w, tag.h, Math.round(g.card.x + g.card.w - tag.w - 14 * g.sf), Math.round(g.card.y + (g.card.bar - tag.h) / 2 + dy), alpha);
    if (chip) {
      const ca = clamp((t - 0.3) / 0.4);
      if (ca > 0) over(out, W, H, chip.rgba, chip.w, chip.h, Math.round(g.chipX - chip.w / 2), Math.round(g.chipY - chip.h / 2 + dy), ca);
    }
    return out;
  };
  // Stamps and boxed highlights pop (a pressed button's stamp too); the typing ticks and the clicks come from the plan.
  const sounds = [{ t: 0, kind: 'whoosh' }, ...resolved.stamps.map((s) => ({ t: s.at, kind: 'pop' })), ...resolved.marks.filter((m) => m.style === 'box').map((m) => ({ t: m.at, kind: 'pop' })), ...act.sounds.filter((x) => x.kind !== 'pop')].sort((a, b) => a.t - b.t);
  const facts = { ...cameraFacts(keys, { page, view: g.view, focus: g.focus }, duration), opaqueEntry: cardEntry(0, g.sf).alpha >= 1 };
  return { frameAt, cameraAt: (t) => camAt(keys, t), geometry: g, sounds, facts };
}

/**
 * A page B-roll clip: `page_<index>.mp4` in `dir`, w×h (frame: { w, h, safe, bottom? }), `duration`
 * seconds at 30 fps. still: { file (PNG), meta (the capture's data) }. Returns { file, frames,
 * sounds: [{ t, kind }], missing: [phrases not on the page], marks, geometry, cameraAt, facts }
 * (facts: cameraFacts plus opaqueEntry, for the critic).
 */
export async function renderPageClip({ dir, index, still, spec, sceneWords = null, duration, frame, style }) {
  const size = pngSize(still.file);
  const rgba = await decodeRgba(still.file, size);
  const resolved = resolvePageSpec({ meta: still.meta, spec, sceneWords, duration });
  const scene = createPageScene({ still: { rgba, ...size }, meta: still.meta, resolved, frame, duration, style });
  const w = frame.w - (frame.w % 2);
  const h = frame.h - (frame.h % 2);
  if (w !== frame.w || h !== frame.h) throw new AppError('invalid', 'A page clip needs an even width and height');
  const count = Math.max(1, Math.round(duration * FPS));
  const file = path.join(dir, `page_${index}.mp4`);
  await encodeFrames({ out: file, w, h, count, frameAt: scene.frameAt });
  return { file, frames: count, sounds: scene.sounds, missing: resolved.missing, marks: resolved.marks, geometry: scene.geometry, cameraAt: scene.cameraAt, facts: scene.facts };
}

/**
 * Still frames of a page clip (PNG files `<prefix>_<k>.png` in `dir`) at `times`, for a look before
 * it is saved: the same drawing as the clip itself. Returns { files, missing, marks }.
 */
export async function renderPageStills({ dir, prefix, still, spec, sceneWords = null, duration, frame, style, times }) {
  const size = pngSize(still.file);
  const rgba = await decodeRgba(still.file, size);
  const resolved = resolvePageSpec({ meta: still.meta, spec, sceneWords, duration });
  const scene = createPageScene({ still: { rgba, ...size }, meta: still.meta, resolved, frame, duration, style });
  const files = [];
  for (const [k, t] of times.entries()) {
    const file = path.join(dir, `${prefix}_${k}.png`);
    await runBinary(locateFfmpeg().ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${frame.w}x${frame.h}`, '-i', '-', '-frames:v', '1', file], { input: scene.frameAt(clamp(t, 0, duration)), timeoutMs: 60_000 });
    files.push(file);
  }
  return { files, missing: resolved.missing, marks: resolved.marks };
}
