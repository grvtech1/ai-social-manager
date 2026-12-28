// The joined clip, planned (review 104's edit as the app's): each piece of the story (choose.js) cut on his voice
// (cut.js), the pieces in the script's order with a pause between them taken from his own room — the quiet after one
// piece, then the quiet before the next (never digital silence, never a frozen frame) — and everything the render
// needs to know about the result: where each point starts (its marker), where each line and word lands, where the
// picture cuts. Optional speed (1.00–1.05) scales it all. Pure: the takes' words and sound levels in, the plan out.
import { FPS, RULES, cutPiece, onFrames, scaledRules, speechGate } from './cut.js';
import { rangeFramesOf, splitBySpeed } from './speed-ranges.js';
import { outTime } from './timeline-map.js';

export const GAP = Object.freeze({ inPoint: 0.24, newPoint: 0.3 });
export const SPEED = Object.freeze({ min: 1, max: 1.05 });

/** Output frames of a part at a speed (the join makes exactly this many). */
export const partFrames = (f0, f1, speed = 1) => Math.max(1, Math.round((f1 - f0) / speed));
const r3 = (x) => Math.round(x * 1000) / 1000;

/** Each piece cut on his voice: [{ pc, res, words, off }] (file clock). */
function cutPieces(plan, takes, lineById, modeOfScene, gates, rules) {
  return plan.pieces.map((pc) => {
    const t = takes[pc.take];
    if (!t) throw new Error(`No sound or words for take ${pc.take}`);
    const off = t.offset ?? 0;
    const words = t.words.map((w, i) => ({ text: w.text, s: w.start + off, e: w.end + off, i, ...(w.unheard ? { unheard: true } : {}) }));
    const shift = (c) => ({ ...c, start: c.start + off, end: c.end + off });
    const res = cutPiece({ start: pc.start + off, end: pc.end + off, cutouts: (pc.cutouts ?? []).map((c) => ({ ...shift(c), ...(c.alt ? { alt: shift(c.alt) } : {}) })) }, words, t.levels, {
      lines: pc.lineIds.map((id) => ({ id, start: lineById.get(id).start + off, end: lineById.get(id).end + off })),
      modeOf: (id) => modeOfScene(lineById.get(id)?.sceneId),
      gate: gates[pc.take],
      rules,
    });
    return { pc, res, words, off };
  });
}

/**
 * The pause after each piece, from its room and the next piece's: each piece's segments with the edges moved.
 * scaleOf(sceneId): his pause scale for the layout the piece ends on (the pause is seen there).
 */
function withGaps(cut, lineById, gap, pointGap, scaleOf) {
  const sceneOf = (id) => lineById.get(id)?.sceneId;
  const after = cut.map((c, k) => {
    const next = cut[k + 1];
    if (!next) return { mine: 0, theirs: 0 };
    const last = sceneOf(c.pc.lineIds.at(-1));
    const want = (last === sceneOf(next.pc.lineIds[0]) ? gap : pointGap) * scaleOf(last);
    const mine = Math.min(want, c.res.room);
    return { mine, theirs: Math.min(want - mine, next.res.roomBefore ?? 0) };
  });
  return cut.map((c, k) => {
    const lead = k ? after[k - 1].theirs : 0;
    const tail = after[k].mine;
    const segs = c.res.segments.map((s, i, all) => ({
      ...s,
      ...(i === 0 && lead ? { in: Math.max(0, s.in - lead) } : {}),
      ...(i === all.length - 1 && tail ? { out: s.out + tail } : {}),
    }));
    return { ...c, segs, gapAfter: r3(after[k].mine + after[k].theirs) };
  });
}

/** The part where moment t ends up when the parts after `seg` carry straight on at another speed (speed seams). */
function seamEnd(parts, seg, t) {
  let k = parts.indexOf(seg);
  while (parts[k + 1]?.speedSeam && t > parts[k + 1].in) k += 1;
  return parts[k];
}

/** A piece's parts on whole frames, split where a speed range starts or ends, each with its planned frames and start frame. */
function partsOf(c, { takes, gates, ranges, pace, lineById }, firstFrame) {
  let frame = firstFrame;
  return onFrames(c.segs, { levels: takes[c.pc.take].levels, gate: gates[c.pc.take] }).flatMap((s) => splitBySpeed(s, ranges[c.pc.take] ?? [])).map((s) => {
    const frames = partFrames(s.f0, s.f1, s.speed ?? pace);
    const own = { ...(s.speed ? { speed: s.speed } : {}), ...(s.speedSeam ? { speedSeam: true } : {}) };
    const seg = { takeId: c.pc.take, in: s.in, out: s.out, f0: s.f0, f1: s.f1, frames, lineId: s.lineId, sceneId: lineById.get(s.lineId)?.sceneId ?? null, ...own, startFrame: frame };
    frame += frames;
    return seg;
  });
}

/**
 * His words in a piece, minus what was cut out, each where it lands in the joined clip (a word whose start fell in a
 * removed pause lands at the start of the next part). `mine`: the piece's parts; `pace`: the speed of a part with none of its own.
 */
function placeWords(c, mine, pace) {
  const at = (seg, t) => outTime(seg, t, seg.speed ?? pace);
  const inPiece = c.words.filter((w) => w.s >= c.pc.start + c.off - 0.05 && w.s < c.pc.end + c.off - 0.01);
  const cutOut = (w) => c.res.cuts.some((x) => (w.s + w.e) / 2 >= x.start && (w.s + w.e) / 2 <= x.end);
  return inPiece.filter((w) => !cutOut(w)).map((w) => {
    const seg = mine.find((s) => w.s >= s.in - 1e-6 && w.s < s.out) ?? mine.find((s) => s.out > w.s) ?? mine.at(-1);
    const start = at(seg, Math.max(w.s, seg.in));
    const last = seamEnd(mine, seg, w.e);
    return { text: w.text, start: r3(start), end: r3(Math.max(start, at(last, Math.min(w.e, last.out)))), s: w.s, i: w.i, unheard: w.unheard };
  });
}

/** The lines of a piece on the joined clip's clock, from the words placed in it. */
function placeLines(c, placed, lineById) {
  return c.pc.lineIds.flatMap((id) => {
    const l = lineById.get(id);
    const own = placed.filter((w) => w.s >= l.start + c.off - 0.01 && w.s <= l.end + c.off + 0.01);
    return own.length ? [{ id, sceneId: l.sceneId, text: String(l.text ?? '').slice(0, 400), start: own[0].start, end: own.at(-1).end }] : [];
  });
}

/** Where each point after the first starts: at its first piece's start when a piece opens it, else in the pause before its first word. */
function markersOf(order, { lines, cut, segments, words }) {
  return order.slice(1).map((sceneId) => {
    const first = lines.find((l) => l.sceneId === sceneId);
    if (!first) return null;
    const opens = cut.find((c) => c.pc.lineIds[0] === first.id);
    const seg = opens ? segments.find((s) => s.takeId === opens.pc.take && s.lineId === first.id) : null;
    if (seg) return r3(seg.startFrame / FPS);
    const prev = words.filter((w) => w.end <= first.start).at(-1);
    return r3(prev ? Math.max((prev.end + first.start) / 2, first.start - 0.15) : first.start);
  }).filter((m) => m !== null);
}

/**
 * plan: { lines: [{ id, sceneId, status, take, start, end }], pieces: [{ take, start, end, lineIds, cutouts }] } on
 * the transcripts' clocks (choose.js); takes: { [takeId]: { words: [{ text, start, end }] (transcript clock), offset
 * (s from the transcript's clock to the file's), levels (10 ms dB, file clock) } }; modeOfScene(sceneId): 'face' |
 * 'broll'; sceneOrder: the script's scene ids in order; pauseScale: his learned pauses, one number or { face, broll }
 * (cut.js scaledRules), on pauseRules (RULES or TIGHT_RULES); speedRanges: parts he chose to play faster ([{ takeId, from, to, speed }], transcript clock,
 * speed-ranges.js): their parts play at their own speed instead of the pace. Returns { segments: [{ takeId, in, out,
 * f0, f1, frames, lineId, sceneId, speed?, speedSeam? }] (file clock), words: [{ text, start, end }] (not what nobody
 * understood, src/edit/unheard.js: that is only a line), places: [{ takeId, word, start, end }] (every one of the words by its number in the take), lines: [{ id,
 * sceneId, text, start, end }], markers (where each point after the first starts), cuts (where the picture cuts: never
 * at a speed seam), seconds, speed, pieces: [what each piece's cutting did] } — times on the joined clip's clock.
 */
export function buildEdit({ plan, takes, modeOfScene = () => 'face', sceneOrder = null, gap = GAP.inPoint, pointGap = GAP.newPoint, speed = 1, pauseScale = 1, pauseRules = RULES, speedRanges = null }) {
  const pace = Math.min(SPEED.max, Math.max(SPEED.min, Number(speed) || 1));
  const rules = scaledRules(pauseScale, pauseRules);
  // Each layout's scale as clamped: the pauses between pieces follow the layout a piece ends on.
  const scaleOf = (sceneId) => {
    const mode = modeOfScene(sceneId) === 'broll' ? 'broll' : 'face';
    return rules[mode].keep / pauseRules[mode].keep;
  };
  const lineById = new Map(plan.lines.map((l) => [l.id, l]));
  const gates = Object.fromEntries(Object.entries(takes).map(([id, t]) => [id, speechGate(t.levels)]));
  const cut = withGaps(cutPieces(plan, takes, lineById, modeOfScene, gates, rules), lineById, gap, pointGap, scaleOf);
  const ctx = { takes, gates, ranges: rangeFramesOf(speedRanges, takes), pace, lineById };
  const segments = [];
  const words = [];
  const places = [];
  const lines = [];
  let frame = 0;
  for (const c of cut) {
    const mine = partsOf(c, ctx, frame);
    frame = mine.length ? mine.at(-1).startFrame + mine.at(-1).frames : frame;
    const placed = placeWords(c, mine, pace);
    segments.push(...mine);
    words.push(...placed);
    places.push(...placed.map(({ i, start, end }) => ({ takeId: c.pc.take, word: i, start, end })));
    lines.push(...placeLines(c, placed, lineById));
  }
  const order = sceneOrder ?? [...new Set(lines.map((l) => l.sceneId))];
  return {
    segments: segments.map(({ startFrame: _s, ...s }) => s),
    words: words.filter((w) => !w.unheard).map(({ s: _s, i: _i, unheard: _u, ...w }) => w),
    places,
    lines,
    markers: markersOf(order, { lines, cut, segments, words }),
    cuts: segments.slice(1).filter((s) => !s.speedSeam).map((s) => r3(s.startFrame / FPS)),
    seconds: r3(frame / FPS),
    speed: pace,
    pieces: cut.map((c) => ({ take: c.pc.take, lineIds: c.pc.lineIds, parts: c.segs.length, pauses: c.res.pauses, hesitations: c.res.hesitations, cuts: c.res.cuts.map((x) => ({ text: x.text, why: x.why })), gapAfter: c.gapAfter, ...(c.res.note ? { note: c.res.note } : {}) })),
  };
}
