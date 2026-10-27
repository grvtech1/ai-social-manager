// Motion cards: animated B-roll for a point that shows no web page (the 15 Oct video's stage): a big
// date or number, the rules with the one that was missing, a timeline of dates, what people hand an
// AI agent, the closing question. Each item comes in on a word he says (else spread over the
// point), with a pop (a buzz for what is missing or risky). Drawn as SVG per frame (motion-svg.js,
// resvg; no browser) and encoded like a page clip, so it plays in the clip half of a split point, as
// a full-screen cutaway, or in a video without a presenter, the same on the laptop and in the cloud.
import path from 'node:path';
import { wordClock } from './page-text.js';
import { draw, over } from './page-pixels.js';
import { encodeFrames, FPS } from './frame-encode.js';
import { locateFfmpeg, runBinary } from './ffmpeg.js';
import { accessSvg, backgroundSvg, bigSvg, chipSvgMotion, defsSvg, endSvg, headBottomOf, quoteSvg, rulesSvg, timelineSvg } from './motion-svg.js';
import { styleDefs } from './card-style.js';
import { AppError } from '../core/errors.js';
import { controlledMotionSvg, motionControlAt } from './editor-motion.js';

// Change when a card's look or timing changes, so renders made the old way are not reused.
export const MOTION_VERSION = 'motion-cards-v3';
const DRAW = { big: bigSvg, rules: rulesSvg, timeline: timelineSvg, access: accessSvg, end: endSvg, quote: quoteSvg };
// The quote card's highlighter: about this many letters a second, within these bounds.
const SWEEP = { cps: 14, min: 0.8, max: 2.6 };

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

/** Times for items: their words when said, else spread over the point after the one before. */
function spread(times, { start, end, gap }) {
  const span = Math.max(0.5, end - start);
  return times.reduce((acc, at, i) => {
    if (at !== null) return [...acc, at];
    const even = start + (i * span) / Math.max(1, times.length);
    return [...acc, i > 0 ? Math.max(even, acc[i - 1] + gap) : even];
  }, []);
}

/**
 * When each part of a card comes in, on the point's clock (seconds). spec: a motion spec (see
 * package-schema.js motionSchema); sceneWords: [{ text, startRel }] or null.
 * Returns { at, items: [{ at, tagAt, hotAt }], events: [{ at }], gapAt, warnAt, sweepAt, sweep (quote only), sounds }.
 */
export function motionTimes({ spec, sceneWords = null, duration }) {
  const said = wordClock(sceneWords);
  const when = (word) => said(word, { anywhere: true });
  const last = Math.max(0.4, duration - 0.3);
  const fit = (t) => (t === null ? null : clamp(t, 0.15, last));
  const sounds = [];
  const pop = (t, kind = 'pop') => {
    if (t !== null) sounds.push({ t, kind });
  };
  const out = { at: 0.3, items: [], events: [], gapAt: null, warnAt: null, sounds };
  const opts = { start: 0.5, end: duration * 0.85, gap: 0.45 };
  if (spec.type === 'big' || spec.type === 'end' || spec.type === 'quote') {
    out.at = fit(when(spec.word) ?? (spec.type === 'end' ? 0.2 : 0.3));
    pop(out.at);
    if (spec.type === 'quote') {
      // The highlighter starts as the words settle and is done before the point ends (a short
      // point gets a quicker sweep, never a cut-off one).
      const end = Math.max(out.at + 0.2, last);
      out.sweepAt = Math.min(out.at + 0.45, end - 0.15);
      out.sweep = Math.max(0.15, Math.min(end - out.sweepAt, clamp(spec.text.length / SWEEP.cps, SWEEP.min, SWEEP.max)));
    }
  } else if (spec.type === 'rules') {
    const ats = spread(spec.items.map((it) => fit(when(it.word))), opts).map(fit);
    out.items = spec.items.map((it, i) => {
      const tagAt = it.tag ? fit(when(it.tagWord) ?? ats[i] + 0.9) : null;
      pop(ats[i]);
      if (tagAt !== null) pop(tagAt, 'buzz');
      return { at: ats[i], tagAt, hotAt: null };
    });
  } else if (spec.type === 'timeline') {
    const ats = spread(spec.events.map((e, i) => fit(when(e.word) ?? (i === 0 ? 0.3 : null))), opts).map(fit);
    out.events = ats.map((at) => ({ at }));
    ats.forEach((t) => pop(t));
    if (spec.gap) {
      out.gapAt = fit(when(spec.gap.word) ?? Math.max(0, ...ats) + 0.8);
      pop(out.gapAt, 'buzz');
    }
  } else if (spec.type === 'access') {
    const ats = spread(spec.items.map((it) => fit(when(it.word))), opts).map(fit);
    out.items = spec.items.map((it, i) => {
      const hotAt = it.hot ? fit(when(it.hotWord) ?? ats[i] + 0.5) : null;
      pop(ats[i]);
      if (hotAt !== null) pop(hotAt, 'buzz');
      return { at: ats[i], tagAt: null, hotAt };
    });
    if (spec.warn) {
      out.warnAt = fit(when(spec.warn.word) ?? Math.max(0, ...ats) + 0.8);
      pop(out.warnAt, 'buzz');
    }
  }
  out.sounds = [...sounds].sort((x, y) => x.t - y.t);
  return out;
}

/**
 * Everything to draw a card at any time t. frame: { w, h, safe, bottom? } (page-motion.js
 * pageFrameFor), style: from card-style.js cardStyle(), sources: the line the end card names.
 * cardSeed: the card's position in the video (scene index) so Neo-Pop's four papers rotate.
 * Returns { frameAt(t) → RGBA Buffer, svgAt(t), times, notes: [what did not fit] }.
 */
export function createMotionCard({ spec, sceneWords = null, duration, frame, style, cardSeed = 0, sources = null, control = null }) {
  if(control)motionControlAt(control,0,duration);
  const drawType = DRAW[spec.type];
  if (!drawType) throw new AppError('invalid', `Unknown motion card "${spec.type}"`);
  const W = frame.w;
  const H = frame.h;
  const sf = W / 1080;
  const bottom = frame.bottom ?? frame.safe.y + frame.safe.h;
  const chip = spec.chip ? chipSvgMotion(style, spec.chip, sf) : null;
  // The source chip sits at the bottom of the content area; the card keeps clear of it.
  const chipRoom = chip ? chip.h + 24 * sf : 0;
  const area = { x: frame.safe.x, y: frame.safe.y, w: frame.safe.w, h: Math.max(200, bottom - frame.safe.y - chipRoom) };
  // Sizes follow the width (text stays readable on a phone); each card fits its own height.
  const u = clamp(area.w / 940, 0.5, 1.25);
  const times = motionTimes({ spec, sceneWords, duration });
  const card = { area, u, style, spec, sources };
  // A heading on the backdrop (rules, access) keeps Blue's band under it wherever the layout puts it.
  const head = headBottomOf(card);
  const bandTo = head ? head + 44 * sf : 0;
  const noteSet = new Set();
  // The card over the background (the background is most of the drawing: it moves every 0.25 s).
  const svgAt = (t) => {
    const body = controlledMotionSvg(drawType(card, times, t, noteSet),control,t,duration,area);
    const chipLayer = chip ? `<g opacity="${clamp((t - 0.3) / 0.4, 0, 1).toFixed(2)}"><svg x="${Math.round(area.x + area.w / 2 - chip.w / 2)}" y="${Math.round(area.y + area.h + 12 * sf)}" width="${chip.w}" height="${chip.h}">${chip.svg.replace(/^<svg[^>]*>/, '').replace(/<\/svg>$/, '')}</svg></g>` : '';
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${defsSvg(style)}${styleDefs(style)}${body}${chipLayer}</svg>`;
  };
  let behind = { step: null, rgba: null };
  const backgroundAt = (t) => {
    const step = Math.round(t * 4);
    if (behind.step !== step) behind = { step, rgba: draw(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${backgroundSvg(style, W, H, step / 4, cardSeed, { bandTo })}</svg>`).rgba };
    return behind.rgba;
  };
  const frameAt = (t) => {
    const out = Buffer.from(backgroundAt(t));
    const fg = draw(svgAt(t));
    over(out, W, H, fg.rgba, fg.w, fg.h, 0, 0);
    return out;
  };
  // What does not fit shows once the card has drawn everything.
  svgAt(Math.max(0, duration - 0.05));
  return { frameAt, svgAt, times, area,notes: [...noteSet] };
}

/**
 * A motion card clip: `motion_<index>.mp4` in `dir`, frame.w×frame.h, `duration` seconds at 30 fps.
 * Returns { file, frames, sounds: [{ t, kind: 'pop'|'buzz' }], notes }.
 */
export async function renderMotionClip({ dir, index, spec, sceneWords = null, duration, frame, style, sources = null, control = null }) {
  if (frame.w % 2 || frame.h % 2) throw new AppError('invalid', 'A motion card needs an even width and height');
  const card = createMotionCard({ spec, sceneWords, duration, frame, style, cardSeed: index, sources, control });
  const count = Math.max(1, Math.round(duration * FPS));
  const file = path.join(dir, `motion_${index}.mp4`);
  await encodeFrames({ out: file, w: frame.w, h: frame.h, count, frameAt: card.frameAt });
  return { file, frames: count, sounds: card.times.sounds, notes: card.notes };
}

/** Still frames of a card (`<prefix>_<k>.png` in `dir`) at `times`, for a look before it is saved. */
export async function renderMotionStills({ dir, prefix, spec, sceneWords = null, duration, frame, style, cardSeed = 0, sources = null, control = null, times }) {
  // cardSeed: the point's scene index, as the render passes it, so a Neo-Pop preview shows the paper the video will.
  const card = createMotionCard({ spec, sceneWords, duration, frame, style, cardSeed, sources, control });
  const files = [];
  for (const [k, t] of times.entries()) {
    const file = path.join(dir, `${prefix}_${k}.png`);
    await runBinary(locateFfmpeg().ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${frame.w}x${frame.h}`, '-i', '-', '-frames:v', '1', file], { input: card.frameAt(clamp(t, 0, duration)), timeoutMs: 60_000 });
    files.push(file);
  }
  return { files, notes: card.notes };
}
