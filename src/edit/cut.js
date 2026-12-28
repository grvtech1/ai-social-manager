// Where to cut, decided by his voice (review 104's method, made the app's): the transcript says which words a piece
// holds, the sound says where they really start and stop. A piece starts 30 ms before his first sound and ends when
// his last word has died away (60–250 ms of its own decay: no clipped "ko"); a pause inside a piece longer than its
// layout allows is shortened (his face: over 0.8 s to 0.3 s; over B-roll: over 0.36 s to 0.22 s); sound in a gap
// between two words nobody transcribed is a hesitation and is cut; a slip or an added sentence is cut out between two
// real quiet moments; and a word the recogniser stretched keeps only its own sound: the recogniser drops "aaa" and
// false starts from the text and stretches a neighbouring word over them (104: "hua?" over 2.8 s, "system" over a
// 1.1 s "aaa", "Anthropic" back over a false start). Where a line starts, extra sound sits before the word; where a
// line ends, after it; inside a line only a long or clearly separate sound is cut — a word is never lost for a blip.
// Pure: 10 ms sound levels and words in, segments out. Words and levels must be on one clock (the take file's).

import { MARKED_WHY } from './choose.js';

export const HOP = 0.01;
export const FPS = 30;
export const RULES = Object.freeze({
  face: Object.freeze({ long: 0.8, keep: 0.3, fillGap: 0.8 }),
  broll: Object.freeze({ long: 0.36, keep: 0.22, fillGap: 0.3 }),
});
/** The short pauses over his face too: a video made from his recording (src/content/pause-rule.js). */
export const TIGHT_RULES = Object.freeze({ face: RULES.broll, broll: RULES.broll });
const LEAD = 0.03;
const TAIL_MIN = 0.06;
const TAIL_MAX = 0.25;
const HOLE = 6; // windows: quiet shorter than 60 ms inside speech is a stop consonant, not a pause
const ROOM_MAX = 1.0; // s: how far the quiet after a piece is measured
const APART = 10; // windows: extra sound this far from a word's own sound is not part of it
const LONG_EXTRA = 0.5; // s: inside a line, extra sound this long is cut even when it runs into the next word

/**
 * The pause rules with the kept pauses (and what counts as long) scaled (0.6–1.4): his learned pauses. `k` is one
 * number for both layouts, or { face, broll } each on its own (a layout not named stays at 1); `base`: RULES or TIGHT_RULES.
 */
export function scaledRules(k = 1, base = RULES) {
  const clamp = (x) => Math.min(1.4, Math.max(0.6, Number(x) || 1));
  const scaleOf = (mode) => clamp(k !== null && typeof k === 'object' ? k[mode] : k);
  return Object.fromEntries(Object.entries(base).map(([mode, r]) => {
    const s = scaleOf(mode);
    return [mode, { long: r.long * s, keep: r.keep * s, fillGap: r.fillGap }];
  }));
}

/** The level above which a 10 ms window is speech: 22 dB under his voice (104: −46 dB), and over the room's quiet. */
export function speechGate(levels) {
  const s = Float64Array.from(levels).sort();
  if (!s.length) return -50;
  const floor = s[Math.floor(0.1 * s.length)];
  const voice = s[Math.min(s.length - 1, Math.floor(0.9 * s.length))];
  return Math.max(floor + 10, voice - 22);
}

/** How long a word takes at his pace (s): 0.1 s plus 75 ms a letter, at most 0.9 s. */
export function expectedOf(word) {
  const letters = String(word.text ?? word.w ?? '').replace(/[^\p{L}\p{M}\p{N}]/gu, '').length || 4;
  return Math.min(0.9, 0.1 + 0.075 * letters);
}

/** A word that lasts far longer than its letters need: the recogniser stretched it over a pause or a hesitation. */
export function stretched(word) {
  return word.e - word.s > Math.max(0.6, 2.2 * expectedOf(word));
}

/** Runs [i0, i1) (window indexes) where a mask is set, between two indexes. */
function runsOf(mask, a, b) {
  const runs = [];
  let start = -1;
  for (let i = a; i < b; i += 1) {
    if (mask[i] && start < 0) start = i;
    if (!mask[i] && start >= 0) { runs.push([start, i]); start = -1; }
  }
  if (start >= 0) runs.push([start, b]);
  return runs;
}

/** Runs [i0, i1) where a mask is NOT set, between two indexes (no copy of the mask is made). */
function quietRunsOf(mask, a, b) {
  const runs = [];
  let start = -1;
  for (let i = a; i < b; i += 1) {
    if (!mask[i] && start < 0) start = i;
    if (mask[i] && start >= 0) { runs.push([start, i]); start = -1; }
  }
  if (start >= 0) runs.push([start, b]);
  return runs;
}

/** The quietest window between two indexes (the first of equals). */
function quietestIn(levels, i0, i1) {
  let best = Math.max(0, Math.min(levels.length - 1, i0));
  for (let i = best; i <= Math.min(levels.length - 1, i1); i += 1) if (levels[i] < levels[best]) best = i;
  return best;
}

const idx = (t) => Math.round(t / HOP);
const round3 = (x) => Math.round(x * 1000) / 1000;

const DIP = 3; // windows: quiet this long after (before) his word is where its own sound ends (starts)
const DRAWL = 0.6; // s: how long past its transcribed end a word's own sound may ring on unbroken (a drawn-out "ki…")
const SLACK = 0.1; // s: beyond the time a word needs (expectedOf), its own sound is not followed

/** Whether the levels run unbroken (no quiet of 2 windows or more) between two indexes. */
function unbroken(levels, gate, i0, i1) {
  let quiet = 0;
  for (let i = Math.max(0, i0); i < Math.min(levels.length, i1); i += 1) {
    quiet = levels[i] < gate ? quiet + 1 : 0;
    if (quiet >= 2) return false;
  }
  return true;
}

/**
 * Where his last word's own sound ends when the next word, as transcribed, starts while it is still sounding: the
 * recogniser often puts a boundary early (104: "AI ko. Chalo" — "chalo" written into the vowel of "ko", which rang on
 * to a 60 ms quiet; cut at the transcript, "ko" lost its end as review 102's did). From `wall` his sound is followed
 * while it runs on (never past `reach`, the time the word itself needs); after the first quiet of DIP windows the piece
 * may run on to just before the next sound, never into it. `from`: the middle of his word (its start may be a stop
 * consonant's quiet). null: no change — quiet already at the wall, a gap between the middle of his word and the wall
 * (the sound there is the next word), or no quiet in reach (the words run together).
 */
function soundEndAfter(levels, gate, from, wall, reach) {
  const w = idx(wall);
  const stop = Math.min(levels.length, idx(reach));
  if (w >= stop || !(levels[w] >= gate) || !unbroken(levels, gate, idx(from), w)) return null;
  let i = w;
  while (i < stop && levels[i] >= gate) i += 1;
  let q = 0;
  while (i + q < levels.length && q < ROOM_MAX / HOP && levels[i + q] < gate) q += 1;
  return i < stop && q >= DIP ? (i + q) * HOP : null;
}

/** The same at a piece's start: where his first word's own sound starts when the word before, as transcribed, ends inside it. */
function soundStartBefore(levels, gate, from, wall, reach) {
  const w = idx(wall);
  const stop = Math.max(0, idx(reach));
  if (w <= stop || !(levels[w] >= gate) || !unbroken(levels, gate, w, idx(from))) return null;
  let i = w;
  while (i > stop && levels[i - 1] >= gate) i -= 1;
  let q = 0;
  while (i - q - 1 >= 0 && q < ROOM_MAX / HOP && levels[i - q - 1] < gate) q += 1;
  return i > stop && q >= DIP ? i * HOP : null;
}
const overlap = (r, t0, t1) => Math.max(0, Math.min(r[1] * HOP, t1) - Math.max(r[0] * HOP, t0));
/** The sound run that is a word's (the most of its span), or null. */
const runOfWord = (runs, w) => (w ? runs.reduce((best, r) => (overlap(r, w.s, w.e) > (best ? overlap(best, w.s, w.e) : 0) ? r : best), null) : null);

/**
 * The extra sound a word holds that the recogniser stretched: runs of `speech` to cut. role: 'initial' (first word
 * of a line: extra sound comes before it), 'final' (last word: after it), 'inner'. The word's own sound is looked for
 * from the side the role says (inside a line: its start when his sound is there, else its end; there the other side
 * is tried too): runs from that edge adding up to 40 % of what the word needs, counted in its span and 0.15 s beyond
 * that edge (the recogniser is often late or early by that much); a run shared with the neighbour on that side counts,
 * the neighbour's run on the far side never does. Not found: nothing is cut. Beyond the word's sound (0.1 s apart) it
 * is extra: at a line's edge all of it goes; inside a line, each stretch of touching sound goes when it is long
 * (0.5 s) or short and apart from the next word's sound — a word-sized sound may be the word itself.
 */
export function extraInWord(speech, w, { p, q, role, a, b }) {
  const runs = runsOf(speech, Math.max(a, idx(w.s - 0.4)), Math.min(b, idx(q ? q.e : w.e + 0.4)));
  const pRun = runOfWord(runs, p);
  const qRun = runOfWord(runs, q);
  const covers = (r, t) => r[0] * HOP <= t + 0.03 && r[1] * HOP >= t - 0.03;
  const budget = Math.round((0.4 * expectedOf(w)) / HOP);
  const maxGap = role === 'inner' ? 100 : 30;
  const coreFrom = (side) => {
    const fromEnd = side === 'end';
    const far = fromEnd ? pRun : qRun;
    const [ws, we] = fromEnd ? [idx(w.s), idx(w.e) + 15] : [idx(w.s) - 15, idx(w.e)];
    const inSpan = (r) => Math.max(0, Math.min(r[1], we) - Math.max(r[0], ws));
    const mine = runs.filter((r) => overlap(r, w.s - 0.03, w.e + 0.03) > 0 && r !== far);
    const order = fromEnd ? [...mine].reverse() : mine;
    const from = order.findIndex((r) => covers(r, fromEnd ? w.e : w.s) || (fromEnd ? r[1] * HOP >= w.e - 0.3 : r[0] * HOP <= w.s + 0.3));
    if (from < 0) return null;
    const seq = order.slice(from);
    const gapOf = (x, y) => (fromEnd ? x[0] - y[1] : y[0] - x[1]);
    let k = 1;
    let got = inSpan(seq[0]);
    while (k < seq.length && got < budget && gapOf(seq[k - 1], seq[k]) <= maxGap) { got += inSpan(seq[k]); k += 1; }
    if (got < budget) return null;
    while (k < seq.length && gapOf(seq[k - 1], seq[k]) < APART) k += 1;
    // A tiny sound far from the rest of the word's sound and apart from what follows is a blip, not the word.
    const core = seq.slice(0, k);
    const rest = seq.slice(k);
    const blips = core.slice(1).filter((r, i) => {
      const after = core[i + 2] ?? rest[0] ?? far;
      return r[1] - r[0] <= 15 && gapOf(core[i], r) >= 30 && (!after || gapOf(r, after) >= 12);
    });
    return { rest: [...blips, ...rest].sort((x, y) => x[0] - y[0]), far };
  };
  const preferStart = role === 'final' || (role === 'inner' && runs.some((r) => covers(r, w.s) && r !== qRun));
  const sides = preferStart ? ['start', 'end'] : ['end', 'start'];
  const found = coreFrom(sides[0]) ?? (role === 'inner' ? coreFrom(sides[1]) : null);
  if (!found || !found.rest.length) return [];
  if (role !== 'inner') return found.rest;
  // Inside a line, stretch by stretch.
  const blocks = [];
  for (const r of found.rest) {
    const last = blocks[blocks.length - 1];
    if (last && r[0] - last[last.length - 1][1] < APART) last.push(r);
    else blocks.push([r]);
  }
  const { far } = found;
  return blocks.filter((bl) => {
    const sound = bl.reduce((t, r) => t + r[1] - r[0], 0) * HOP;
    if (sound >= LONG_EXTRA) return true;
    if (sound >= 0.25) return false;
    const [b0, b1] = [bl[0][0], bl[bl.length - 1][1]];
    return !far || Math.min(Math.abs(far[0] - b1), Math.abs(b0 - far[1])) >= 12;
  }).flat();
}

/** The frame times just outside a span: [at or before its start, at or after its end]. */
const framesRound = ({ start, end }) => [Math.floor(start * FPS + 1e-6) / FPS, Math.ceil(end * FPS - 1e-6) / FPS];

/** A piece kept as found, still without the parts he marked "do not use". */
function outsideMarks(piece, lineId) {
  const marks = (piece.cutouts ?? []).filter((c) => c.why === MARKED_WHY).sort((x, y) => x.start - y.start);
  const edges = [piece.start, ...marks.flatMap(framesRound), piece.end];
  return Array.from({ length: edges.length / 2 }, (_, k) => ({ in: edges[2 * k], out: edges[2 * k + 1], lineId })).filter((s) => s.out > s.in);
}

/**
 * Where to cut a slip out: between real quiet moments before and after it — the last quiet stretch that ends before
 * its first word starts (104: before the short "ki" of "ki kya hua hai", not after it), and the first after its last
 * word's start; stretches of 30 ms or more are preferred over a dip between syllables. Without real quiet on a side:
 * the quietest moments close to the words. A repeat ("case ka case") can be cut either way (`alt`): the way with
 * real quiet at both ends wins, the quieter of the two when both have it.
 */
function placeCutout(c, words, raw, levels, a, b) {
  // His "do not use" mark is taken out whole, out to the frames round it: a cut searched by sound can stop inside it (a
  // marked part is silent in the levels), and a frame laid over the cut would play a moment of it.
  if (c.why === MARKED_WHY) {
    const [from, to] = framesRound(c);
    const q0 = Math.max(a, Math.floor(from / HOP + 1e-6));
    const q1 = Math.min(b, Math.ceil(to / HOP - 1e-6));
    return q1 > q0 ? { q0, q1, alt: false } : null;
  }
  // Quiet is known only inside the piece's window [a, b).
  const quietIn = (t0, t1) => quietRunsOf(raw, Math.max(a, idx(t0)), Math.min(b, idx(t1)));
  const option = (start, end) => {
    const c0 = words.findIndex((w) => w.s >= start - 1e-6);
    const c1 = words.findLastIndex((w) => w.e <= end + 1e-6);
    if (c0 < 0 || c1 < c0) return null;
    const prev = words[c0 - 1];
    const next = words[c1 + 1];
    const real = (runs) => { const long = runs.filter(([x, y]) => y - x >= 3); return long.length ? long : runs; };
    const beforeRuns = real(quietIn(Math.max(prev ? prev.s + 0.05 : start - 0.4, start - 0.4), start + 0.1));
    const before = beforeRuns.filter(([, y]) => y * HOP <= start + 0.03).pop() ?? beforeRuns.pop();
    const after = real(quietIn(words[c1].s + 0.05, next ? next.s + 0.1 : end + 0.3))[0];
    if (!before || !after || after[0] <= before[1]) return null;
    return { q0: quietestIn(levels, before[0], before[1] - 1), q1: quietestIn(levels, after[0], after[1] - 1), alt: start !== c.start };
  };
  const base = option(c.start, c.end);
  const alt = c.alt ? option(c.alt.start, c.alt.end) : null;
  if (base && alt) return levels[alt.q0] + levels[alt.q1] < levels[base.q0] + levels[base.q1] ? alt : base;
  if (base || alt) return base ?? alt;
  const lo = words.findLast((w) => w.e <= c.start + 0.01);
  const hi = words.find((w) => w.s >= c.end - 0.01);
  const q0 = quietestIn(levels, Math.max(a, idx(Math.max(c.start - 0.15, lo ? lo.e - 0.03 : 0))), idx(c.start + 0.02));
  const q1 = quietestIn(levels, idx(c.end - 0.02), Math.min(b - 1, idx(Math.min(c.end + 0.15, hi ? hi.s + 0.03 : c.end + 0.15))));
  return q1 > q0 ? { q0, q1, alt: false } : null;
}

/**
 * One piece cut on his sound. piece: { start, end, cutouts: [{ start, end, alt? }] } (choose.js); words: the take's
 * words [{ s, e, text? }] in time order; levels: the take's 10 ms levels (dB); lines: [{ id, start, end }] of the
 * piece's lines (their first and last words' times); modeOf(lineId): 'face' | 'broll' (which pause rule); rules: the
 * pause rules (default RULES; scaledRules() for his learned pauses). A word that is `unheard` (nobody understood what he
 * says there, src/edit/unheard.js) plays whole.
 * Returns { segments: [{ in, out, lineId, inCut?, outCut? }] (seconds; inCut/outCut: that edge is a cut-out's),
 * pauses, hesitations, cutouts, cuts: [{ start, end, text, why }] (where each cut-out went), tail (s of decay kept),
 * room / roomBefore (s of quiet after the end / before the start, before any other sound), note? }.
 */
export function cutPiece(piece, words, levels, { lines = [], modeOf = () => 'face', gate = speechGate(levels), rules = RULES } = {}) {
  const n = levels.length;
  const sorted = [...lines].sort((x, y) => x.start - y.start);
  const lineAt = (t) => sorted.filter((l) => t >= l.start - 0.05).pop() ?? sorted[0] ?? { id: null };
  const ruleAt = (t) => rules[modeOf(lineAt(t).id)] ?? rules.face ?? RULES.face;
  const asFound = (note) => ({ segments: outsideMarks(piece, sorted[0]?.id ?? null), pauses: 0, hesitations: 0, cutouts: 0, cuts: [], tail: 0, room: 0, roomBefore: 0, note });
  const k0 = words.findIndex((w) => w.s >= piece.start - 0.05 && w.s < piece.end - 0.01);
  if (k0 < 0) return asFound('no words in the piece: kept as found');
  let k1 = k0;
  while (k1 + 1 < words.length && words[k1 + 1].s < piece.end - 0.01) k1 += 1;
  const inPiece = words.slice(k0, k1 + 1);
  const first = inPiece[0];
  const last = inPiece[inPiece.length - 1];
  // Never reach into the words around the piece (a false start just before, a retake just after) — but where his own
  // word still sounds at their transcribed edge, its sound decides (soundEndAfter / soundStartBefore).
  const before = words[k0 - 1];
  const after = words[k1 + 1];
  const wallStart = before ? Math.min(before.e + 0.05, (before.e + first.s) / 2) : 0;
  const wallEnd = after ? Math.max(after.s - 0.05, (last.e + after.s) / 2) : Infinity;
  const startsAt = before ? soundStartBefore(levels, gate, (first.s + first.e) / 2, wallStart, Math.max(before.s, Math.min(wallStart, first.e - expectedOf(first) - SLACK))) : null;
  const endsAt = after ? soundEndAfter(levels, gate, (last.s + last.e) / 2, wallEnd, Math.min(after.e, Math.max(wallEnd, last.s + expectedOf(last) + SLACK))) : null;
  const a = Math.max(0, Math.floor(Math.max(piece.start - 0.4, startsAt !== null ? Math.min(wallStart, startsAt - HOP) : wallStart) / HOP));
  const limit = endsAt !== null ? Math.max(wallEnd, endsAt - HOP) : wallEnd;
  const b = Math.min(n, Math.ceil(Math.min(piece.end + 0.6, limit) / HOP));
  if (b - a < 2) return asFound('the piece is too short to measure: kept as found');
  const raw = new Uint8Array(n);
  for (let i = a; i < b; i += 1) raw[i] = levels[i] >= gate ? 1 : 0;
  const speech = Uint8Array.from(raw);
  for (const [r0, r1] of quietRunsOf(speech, a, b)) if (r1 - r0 < HOLE && r0 > a && r1 < b) speech.fill(1, r0, r1);
  for (const w of inPiece) if (w.unheard) speech.fill(1, Math.max(a, idx(w.s)), Math.min(b, idx(w.e)));
  const hesitant = []; // [i0, i1): sound taken out as a hesitation; the pause there is always shortened
  const drop = (r0, r1) => { if (r1 > r0) { speech.fill(0, r0, r1); hesitant.push([r0, r1]); } };
  // A gap between two of his words that still has sound in it: a hesitation nobody wrote. It starts where the word
  // before really stops (the recogniser often ends a word early, and he draws some out: 104's "ki…" rang 0.42 s past
  // its 40 ms of transcript — his word, kept whole as in the edit he approved, never chopped mid-sound) and ends
  // where the next really starts. Sound held on longer than DRAWL past the word is a hesitation.
  const runsAll = runsOf(speech, a, b);
  let hesitations = 0;
  for (let k = 1; k < inPiece.length; k += 1) {
    const p = inPiece[k - 1];
    const q = inPiece[k];
    if (q.s - p.e < ruleAt(p.e).fillGap) continue;
    const pr = runsAll.find((r) => r[0] * HOP <= p.e && r[1] * HOP > p.e && r[1] * HOP <= p.e + DRAWL);
    const qr = runsAll.find((r) => r[0] * HOP < q.s && r[1] * HOP >= q.s && r[0] * HOP >= q.s - 0.25);
    const i0 = Math.max(idx(p.e + 0.03), pr ? pr[1] : 0);
    const i1 = Math.min(idx(q.s - 0.03), qr ? qr[0] : Infinity);
    if (i1 <= i0) continue;
    // Only the sound itself is dropped (and marked): the quiet round it stays a pause like any other.
    const sounds = runsOf(speech, i0, i1);
    if (sounds.length) hesitations += 1;
    for (const [r0, r1] of sounds) drop(r0, r1);
  }
  // Stretched words keep only their own sound.
  const startsLine = (w) => sorted.some((l) => Math.abs(l.start - w.s) < 1e-6);
  const endsLine = (w) => sorted.some((l) => Number.isFinite(l.end) && Math.abs(l.end - w.e) < 1e-6);
  const quietInside = (w) => quietRunsOf(speech, Math.max(a, idx(w.s)), Math.min(b, idx(w.e))).some(([x, y]) => y - x >= 30);
  inPiece.forEach((w, k) => {
    if (w.unheard || (!stretched(w) && !quietInside(w))) return;
    const role = k === 0 || startsLine(w) ? 'initial' : k === inPiece.length - 1 || endsLine(w) ? 'final' : 'inner';
    const extra = extraInWord(speech, w, { p: words[k0 + k - 1], q: words[k0 + k + 1], role, a, b });
    if (extra.length) hesitations += 1;
    for (const [r0, r1] of extra) drop(r0, r1);
  });
  // Cut-outs (a slip, an added sentence).
  const breaks = [];
  const cuts = [];
  for (const c of piece.cutouts ?? []) {
    const at = placeCutout(c, words, raw, levels, a, b);
    if (!at) continue;
    speech.fill(0, at.q0, at.q1);
    breaks.push([at.q0, at.q1]);
    cuts.push({ start: round3(at.q0 * HOP), end: round3(at.q1 * HOP), text: at.alt ? c.alt.text ?? c.text : c.text, why: c.why });
  }
  // Start: his first sound; end: his last word's own sound (a later breath or click is not the word), then its decay.
  const s0 = runsOf(speech, startsAt !== null ? a : Math.max(a, idx(first.s - 0.25)), b)[0]?.[0];
  const intoNext = ([, r1]) => after && r1 >= b && after.s - r1 * HOP < 0.35;
  const near = runsOf(speech, Math.max(a, idx(last.s - 0.05)), Math.min(b, idx(last.e + 0.3))).filter(([r0]) => r0 * HOP <= last.e + 0.1);
  const own = near.length > 1 ? near.filter((r) => !intoNext(r)) : near;
  const e0 = own[own.length - 1]?.[1];
  if (s0 === undefined || e0 === undefined || e0 <= s0) return { ...asFound('no clear speech found: kept as the words say'), hesitations };
  let tail = 0;
  while (e0 + tail < b && tail < TAIL_MAX / HOP && levels[e0 + tail] >= gate - 8) tail += 1;
  tail = Math.max(tail, Math.round(TAIL_MIN / HOP));
  const endIdx = Math.min(b, e0 + tail);
  const walked = walkPauses({ speech, s0, e0, endIdx, breaks, hesitant, ruleAt });
  const firstIn = Math.max(a * HOP, s0 * HOP - LEAD);
  // A segment belongs to the line of its first sound (one starting in the pause before a line is that line's).
  const lineOf = (x, y) => { let i = x; while (i < y && !speech[i]) i += 1; return lineAt(i * HOP + 0.06).id; };
  const segments = walked.spans.filter(([x, y]) => y > x).map(([x, y, inCut, outCut], k) => ({
    in: round3(k === 0 ? Math.min(x * HOP, firstIn) : x * HOP),
    out: round3(y * HOP),
    lineId: lineOf(x, y),
    ...(inCut ? { inCut: true } : {}),
    ...(outCut ? { outCut: true } : {}),
  }));
  // The quiet after the end, before any other sound or word: what a gap after the piece can show of the room.
  let room = 0;
  const roomLimit = Math.min(n, Number.isFinite(limit) ? Math.floor(limit / HOP) : n, endIdx + Math.round(ROOM_MAX / HOP));
  while (endIdx + room < roomLimit && levels[endIdx + room] < gate) room += 1;
  // And before the start, back to the word before (a gap before the piece can show that much of it too).
  let roomBefore = 0;
  const startIdx = Math.round(segments[0].in / HOP);
  while (startIdx - roomBefore - 1 >= a && levels[startIdx - roomBefore - 1] < gate) roomBefore += 1;
  return { segments, pauses: walked.pauses, hesitations, cutouts: walked.cutouts, cuts, tail: round3(tail * HOP), room: round3(room * HOP), roomBefore: round3(roomBefore * HOP) };
}

/**
 * The kept spans [x, y, inCut, outCut] of a piece: long pauses shortened (half the kept pause either side), cut-outs
 * dropped with the pause left around them shortened the same way; a quiet stretch that held a hesitation is
 * shortened whatever its length.
 */
function walkPauses({ speech, s0, e0, endIdx, breaks, hesitant, ruleAt }) {
  const spans = [];
  let segStart = s0;
  let startCut = false;
  let pauses = 0;
  let cutouts = 0;
  let quiet = 0;
  for (let i = s0; i < e0; i += 1) {
    if (!speech[i]) { quiet += 1; continue; }
    if (quiet) {
      const q0 = i - quiet;
      const rule = ruleAt(q0 * HOP);
      const half = Math.round(rule.keep / 2 / HOP);
      const held = hesitant.filter(([h0, h1]) => h0 < i && h1 > q0);
      // The pause kept round a hesitation that was taken out never reaches back into it (30 ms at least by a word).
      const endAt = (x) => (held.length ? Math.max(q0 + 3, Math.min(x, Math.min(...held.map(([h0]) => h0)))) : x);
      const startAt = (x) => (held.length ? Math.min(i - 3, Math.max(x, Math.max(...held.map(([, h1]) => h1)))) : x);
      const inside = breaks.filter(([x, y]) => x >= q0 - 1 && y <= i + 1);
      if (inside.length) {
        const c0 = Math.min(...inside.map(([x]) => x));
        const c1 = Math.max(...inside.map(([, y]) => y));
        const left = (c0 - q0) + (i - c1);
        // Already a cut: the pause left round it is held to the layout's kept pause.
        const shorten = left * HOP > rule.keep;
        spans.push([segStart, shorten ? Math.min(c0, endAt(q0 + half)) : c0, startCut, !shorten || endAt(q0 + half) >= c0]);
        segStart = shorten ? Math.max(c1, startAt(i - half)) : c1;
        startCut = !shorten || startAt(i - half) <= c1;
        cutouts += inside.length;
        if (shorten) pauses += 1;
      } else if (quiet * HOP > rule.long || (held.length > 0 && quiet * HOP > rule.keep)) {
        spans.push([segStart, endAt(q0 + half), startCut, false]);
        segStart = startAt(i - half);
        startCut = false;
        pauses += 1;
      }
    }
    quiet = 0;
  }
  spans.push([segStart, endIdx, startCut, false]);
  return { spans, pauses, cutouts };
}

/**
 * Segment edges on whole frames. An edge at a pause or a piece's end never cuts into his sound (starts move earlier,
 * ends later). An edge at a cut-out moves into the cut-out only over quiet, else into what is kept only over quiet,
 * else to the quieter side: a slip's first or last sound is never let back in for a frame's sake.
 */
export function onFrames(segments, { levels = null, gate = -50 } = {}) {
  const loud = (t0, t1) => {
    if (!levels) return -Infinity;
    let top = -Infinity;
    for (let i = Math.max(0, Math.floor(t0 / HOP + 1e-6)); i < Math.min(levels.length, Math.ceil(t1 / HOP - 1e-6)); i += 1) top = Math.max(top, levels[i]);
    return top;
  };
  const snap = (t, cut, isStart) => {
    const lo = Math.floor(t * FPS + 1e-6) / FPS;
    const hi = Math.ceil(t * FPS - 1e-6) / FPS;
    if (!cut || !levels || lo === hi) return isStart ? lo : hi;
    // For a start, earlier (lo) reaches into the cut-out; for an end, later (hi) does.
    const [into, keep] = isStart ? [[lo, t], [t, hi]] : [[t, hi], [lo, t]];
    const intoLoud = loud(...into);
    const keepLoud = loud(...keep);
    if (intoLoud < gate) return isStart ? lo : hi;
    if (keepLoud < gate) return isStart ? hi : lo;
    return intoLoud <= keepLoud ? (isStart ? lo : hi) : (isStart ? hi : lo);
  };
  // Exact frame times (k / FPS) and the frame numbers themselves: a join of many parts never drifts. Parts of one
  // piece (in time order) never share a frame: one that would start inside the one before starts where it ends, and
  // one left with nothing joins the one before.
  const framed = segments.map((s) => {
    const f0 = Math.round(snap(s.in, s.inCut, true) * FPS);
    const f1 = Math.max(f0 + 1, Math.round(snap(s.out, s.outCut, false) * FPS));
    return { ...s, f0, f1 };
  });
  const out = [];
  for (const s of framed) {
    const prev = out[out.length - 1];
    if (prev && s.f0 < prev.f1) {
      if (s.f1 <= prev.f1) continue;
      if (s.f1 - prev.f1 < 1) { out[out.length - 1] = { ...prev, f1: s.f1 }; continue; }
      out.push({ ...s, f0: prev.f1 });
    } else out.push(s);
  }
  return out.map((s) => ({ ...s, in: s.f0 / FPS, out: s.f1 / FPS }));
}
