// Editor v2, cutting on his voice (src/edit/cut.js): synthetic 10 ms sound levels with words on them. A piece starts
// 30 ms before his first sound and keeps his last word's decay; pauses are shortened per layout (face over 0.8 s to
// 0.3 s, B-roll over 0.36 s to 0.22 s); sound in a gap nobody transcribed, or hidden in a stretched word, is cut; a
// slip is cut at the quietest moments around it and never let back in when the cuts go onto frames.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MARKED_WHY } from '../src/edit/choose.js';
import { FPS, cutPiece, onFrames, speechGate, stretched } from '../src/edit/cut.js';

const FLOOR = -70;
const GATE = -50;

/** Levels for `seconds`: the room's floor, then each [t0, t1, dB] or [t0, t1, dBfrom, dBto] (a ramp) painted on. */
function levelsOf(seconds, spans) {
  const lv = new Float64Array(Math.round(seconds * 100)).fill(FLOOR);
  for (const [t0, t1, d0, d1 = d0] of spans) {
    const i0 = Math.round(t0 * 100);
    const i1 = Math.round(t1 * 100);
    for (let i = i0; i < i1; i += 1) lv[i] = d0 + ((d1 - d0) * (i - i0)) / Math.max(1, i1 - i0);
  }
  return lv;
}
const w = (text, s, e) => ({ text, s, e });
const piece = (words, cutouts = []) => ({ start: words[0].s, end: words[words.length - 1].e, cutouts });
const kept = (segs) => segs.reduce((t, x) => t + (x.out - x.in), 0);
const covers = (segs, t0, t1) => segs.some((x) => x.in < t1 && x.out > t0);
const gapsOf = (segs) => segs.slice(1).map((x, k) => [segs[k].out, x.in]);

test('cut: the gate sits 22 dB under his voice and over the room\'s quiet; long words are spotted', () => {
  const lv = levelsOf(10, [[1, 9, -20]]);
  assert.equal(speechGate(lv), -42);
  const padded = Float64Array.from([...new Float64Array(200).fill(-180), ...lv]);
  assert.equal(speechGate(padded), -42, 'digital silence at the start does not drag the gate down');
  assert.equal(speechGate(levelsOf(10, [[1, 9, -20], [0, 1, -45], [9, 10, -45]])), -35, 'a noisy room lifts it');
  assert.equal(stretched(w('hua', 7.2, 10.03)), true, 'WhisperX\'s "hua?" over a 3 s pause');
  assert.equal(stretched(w('hua', 7.2, 7.5)), false);
  assert.equal(stretched(w('Philadelphia', 3.0, 3.8)), false, 'a long word said at its pace');
});

test('cut: 30 ms before his first sound, and his last word\'s decay is kept even where the transcript ends early', () => {
  const words = [w('AI', 1.0, 1.2), w('ne', 1.25, 1.4), w('police', 1.45, 1.8)];
  // He goes on sounding to 1.90 (the transcript says 1.80), then decays to the floor by 2.10.
  const lv = levelsOf(4, [[1.0, 1.9, -20], [1.9, 2.1, -20, -60]]);
  const r = cutPiece(piece(words), words, lv, { gate: GATE, lines: [{ id: 'l1', start: 1.0 }] });
  assert.equal(r.segments.length, 1);
  const [seg] = r.segments;
  assert.ok(Math.abs(seg.in - 0.97) < 0.011, `starts 30 ms before his sound: ${seg.in}`);
  assert.ok(seg.out >= 2.09, `the decay above the gate is kept: ends ${seg.out}`);
  assert.ok(r.tail >= 0.06 && r.tail <= 0.25, `tail ${r.tail}`);
  assert.equal(seg.lineId, 'l1');
  assert.ok(r.room > 0.5, `quiet after it: ${r.room}`);
});

test('cut: a face pause over 0.8 s keeps 0.3 s; a B-roll pause over 0.36 s keeps 0.22 s; shorter ones are his', () => {
  const words = [w('pehla', 1.0, 1.5), w('doosra', 2.7, 3.2)];
  const lv = levelsOf(5, [[1.0, 1.5, -20], [2.7, 3.2, -20]]);
  const face = cutPiece(piece(words), words, lv, { gate: GATE, modeOf: () => 'face' });
  assert.equal(face.segments.length, 2);
  assert.equal(face.pauses, 1);
  const [[a, b]] = gapsOf(face.segments);
  assert.ok(Math.abs((a - 1.5) + (2.7 - b) - 0.3) < 0.021, `0.3 s of the 1.2 s pause kept: ${a}..${b}`);
  const broll = cutPiece(piece(words), words, lv, { gate: GATE, modeOf: () => 'broll' });
  const [[c, d]] = gapsOf(broll.segments);
  assert.ok(Math.abs((c - 1.5) + (2.7 - d) - 0.22) < 0.021, `0.22 s kept over B-roll: ${c}..${d}`);
  // A 0.6 s pause: his own over his face, too long over B-roll.
  const words2 = [w('pehla', 1.0, 1.5), w('doosra', 2.1, 2.6)];
  const lv2 = levelsOf(4, [[1.0, 1.5, -20], [2.1, 2.6, -20]]);
  assert.equal(cutPiece(piece(words2), words2, lv2, { gate: GATE, modeOf: () => 'face' }).segments.length, 1);
  assert.equal(cutPiece(piece(words2), words2, lv2, { gate: GATE, modeOf: () => 'broll' }).segments.length, 2);
});

test('cut: sound in a gap nobody transcribed is a hesitation and goes, even in a pause short enough to keep', () => {
  // "system ... ne usko": 1.1 s between the words, an "aaa" in the middle.
  const words = [w('system', 1.0, 1.5), w('ne', 2.6, 2.8), w('usko', 2.85, 3.2)];
  const lv = levelsOf(5, [[1.0, 1.5, -20], [1.8, 2.2, -25], [2.6, 3.2, -20]]);
  const r = cutPiece(piece(words), words, lv, { gate: GATE, modeOf: () => 'face' });
  assert.equal(r.hesitations, 1);
  assert.ok(!covers(r.segments, 1.8, 2.2), JSON.stringify(r.segments));
  // Over B-roll a 0.35 s gap with a blip in it (104: "tip form [.] bhi"): shortened to 0.22 s, the blip gone.
  const words2 = [w('form', 1.0, 1.4), w('bhi', 1.75, 1.9), w('hota', 1.95, 2.2)];
  const lv2 = levelsOf(4, [[1.0, 1.4, -20], [1.53, 1.61, -30], [1.75, 2.2, -20]]);
  const r2 = cutPiece(piece(words2), words2, lv2, { gate: GATE, modeOf: () => 'broll' });
  assert.equal(r2.hesitations, 1);
  assert.ok(!covers(r2.segments, 1.53, 1.61), JSON.stringify(r2.segments));
});

test('cut: a word he draws out ("ki…", 104) is his word, never chopped; a filler held on past it still goes (19 Oct)', () => {
  // "rules ye the, ki… [1.5 s] account": the transcript gives "ki" 40 ms; his voice holds it 0.42 s, then fades.
  const words = [w('rules', 0.5, 0.9), w('ki', 1.0, 1.04), w('account', 3.05, 3.35), w('nahi', 3.4, 3.6)];
  const lv = levelsOf(5, [[0.5, 0.9, -22], [1.0, 1.42, -26], [1.42, 1.5, -30, -60], [3.05, 3.6, -22]]);
  const r = cutPiece(piece(words), words, lv, { gate: GATE, modeOf: () => 'broll' });
  const kiEnds = r.segments.find((s) => s.in <= 1.0 && s.out > 1.0)?.out;
  assert.ok(kiEnds >= 1.44, `"ki…" kept as he said it, to its fade: ${JSON.stringify(r.segments)}`);
  assert.equal(r.hesitations, 0, 'no hesitation in it');
  assert.ok(r.segments.at(-1).in > 2.6, `the 1.5 s silence after it is still shortened: ${JSON.stringify(r.segments)}`);
  // Held on far past the word (1.2 s of "kiiiii"): that is a hesitation, and goes.
  const held = levelsOf(5, [[0.5, 0.9, -22], [1.0, 2.25, -26], [3.05, 3.6, -22]]);
  const h = cutPiece(piece(words), words, held, { gate: GATE, modeOf: () => 'broll' });
  assert.ok(h.hesitations >= 1 && !covers(h.segments, 1.8, 2.2), JSON.stringify(h.segments));
});

test('cut: a word stretched over a hesitation keeps only its own sound, inside, first or last in the piece', () => {
  // Inside: "hua" 1.0–3.8 per the transcript; he said it at 1.0–1.3, an "mmm" at 2.0–2.4, "to" from 3.85.
  const words = [w('kyun', 0.6, 0.95), w('hua', 1.0, 3.8), w('to', 3.85, 4.0), w('ab', 4.05, 4.3)];
  const lv = levelsOf(6, [[0.6, 1.3, -20], [2.0, 2.4, -24], [3.85, 4.3, -20]]);
  const lines = [{ id: 'l1', start: 0.6, end: 3.8 }, { id: 'l2', start: 3.85, end: 4.3 }];
  const r = cutPiece(piece(words), words, lv, { gate: GATE, lines, modeOf: () => 'face' });
  assert.ok(r.hesitations >= 1);
  assert.ok(!covers(r.segments, 2.05, 2.35), JSON.stringify(r.segments));
  // First: "Wahan" 0.5–2.0 holds an "aaa" (0.5–0.9) before the word itself (1.6–2.0).
  const first = [w('Wahan', 0.5, 2.0), w('pe', 2.05, 2.2), w('ek', 2.25, 2.4)];
  const lvf = levelsOf(4, [[0.5, 0.9, -22], [1.6, 2.4, -20]]);
  const rf = cutPiece(piece(first), first, lvf, { gate: GATE });
  assert.ok(Math.abs(rf.segments[0].in - 1.57) < 0.011, `starts at the word, not the "aaa": ${rf.segments[0].in}`);
  // Last: "hua" 1.0–3.5 at the end: his word is 1.0–1.3; a sound at 2.5 is not it.
  const last = [w('aisa', 0.5, 0.95), w('hua', 1.0, 3.5)];
  const lvl = levelsOf(5, [[0.5, 1.3, -20], [2.5, 2.7, -30]]);
  const rl = cutPiece(piece(last), last, lvl, { gate: GATE });
  assert.ok(rl.segments.at(-1).out < 1.6, `ends after the word: ${rl.segments.at(-1).out}`);
});

test('cut: where a line starts, a false start inside its first word goes; the word itself stays', () => {
  // 104: "Anthropic" was transcribed over a false start "Anthro-" and 0.8 s of silence before the real word.
  const words = [w('hai', 1.0, 1.6), w('Anthropic', 3.0, 4.6), w('apne', 4.65, 5.0)];
  const lv = levelsOf(6, [[1.0, 1.6, -20], [2.8, 3.25, -22], [4.1, 5.0, -20]]);
  const lines = [{ id: 'l1', start: 1.0, end: 1.6 }, { id: 'l2', start: 3.0, end: 5.0 }];
  const r = cutPiece(piece(words), words, lv, { gate: GATE, lines, modeOf: () => 'broll' });
  assert.ok(!covers(r.segments, 2.85, 3.2), `the false start is out: ${JSON.stringify(r.segments)}`);
  assert.ok(covers(r.segments, 4.15, 4.6), 'the real word is in');
});

test('cut: inside a line, a long sound in a stretched word goes, a word-sized one stays (it may be the word)', () => {
  // 104 "system [1.1 s aaa] ne usko": the word's sound is at its start, a long hesitation after it, "ne" close behind.
  const words = [w('unke', 0.5, 0.95), w('system', 1.0, 2.4), w('ne', 2.88, 3.0), w('usko', 3.05, 3.4)];
  const lv = levelsOf(5, [[0.5, 1.42, -20], [1.54, 2.65, -24], [2.73, 3.4, -20]]);
  const lines = [{ id: 'l', start: 0.5, end: 3.4 }];
  const r = cutPiece(piece(words), words, lv, { gate: GATE, lines, modeOf: () => 'broll' });
  assert.ok(!covers(r.segments, 1.6, 2.6), `the hesitation is out: ${JSON.stringify(r.segments)}`);
  assert.ok(covers(r.segments, 2.75, 3.0) && covers(r.segments, 1.0, 1.4), '"system" and "ne" are whole');
  // 104 "unko [0.6 s] inform [0.4 s] kiya": the recogniser started "inform" in the silence after "unko"; the
  // word-sized sound later in its span is the word itself and stays.
  const words2 = [w('unko', 0.5, 0.98), w('inform', 1.0, 2.84), w('kiya', 2.94, 3.4)];
  const lv2 = levelsOf(5, [[0.5, 1.07, -20], [1.67, 2.12, -34], [2.52, 2.63, -34], [2.71, 3.15, -20]]);
  const r2 = cutPiece(piece(words2), words2, lv2, { gate: GATE, lines: [{ id: 'l', start: 0.5, end: 3.4 }], modeOf: () => 'broll' });
  assert.ok(covers(r2.segments, 1.7, 2.1), `"inform" stays: ${JSON.stringify(r2.segments)}`);
  // 104 "tip form [.] bhi": a 0.1 s blip in the silence after "form", apart from "bhi": out.
  const words3 = [w('tip', 0.5, 0.92), w('form', 1.0, 2.24), w('bhi', 2.32, 2.4), w('hota', 2.42, 2.7)];
  const lv3 = levelsOf(4, [[0.5, 0.78, -20], [0.85, 1.04, -32], [1.82, 1.93, -24], [2.09, 2.7, -20]]);
  const r3 = cutPiece(piece(words3), words3, lv3, { gate: GATE, lines: [{ id: 'l', start: 0.5, end: 2.7 }], modeOf: () => 'broll' });
  assert.ok(!covers(r3.segments, 1.83, 1.92), `the blip is out: ${JSON.stringify(r3.segments)}`);
});

test('cut: a slip\'s short first word goes with it; a piece never ends inside the next line\'s first sound', () => {
  // 104 "chala, [ki kya hua ... hai.] Ye abhi": "ki" is 40 ms; the cut goes in the quiet before it.
  const words = [w('chala', 1.0, 1.4), w('ki', 1.6, 1.65), w('kya', 1.75, 1.9), w('hua', 1.95, 2.2), w('hai', 3.0, 3.1), w('ye', 3.2, 3.4), w('abhi', 3.45, 3.7)];
  const lv = levelsOf(5, [[1.0, 1.4, -20], [1.6, 1.64, -22], [1.75, 2.2, -20], [3.0, 3.07, -24], [3.14, 3.7, -20]]);
  const r = cutPiece(piece(words, [{ start: 1.6, end: 3.1 }]), words, lv, { gate: GATE, modeOf: () => 'face' });
  const framed = onFrames(r.segments, { levels: lv, gate: GATE });
  assert.ok(!covers(framed, 1.6, 1.64) && !covers(framed, 1.76, 2.19) && !covers(framed, 3.01, 3.06), JSON.stringify(framed));
  assert.ok(covers(framed, 1.0, 1.4) && covers(framed, 3.15, 3.7), 'the words either side are whole');
  // 104 "deta hai. [2.3 s] Ab problem": "hai." stretched to where "Ab" begins, and "Ab" starts before the
  // transcript says.
  const words2 = [w('deta', 1.0, 1.3), w('hai', 1.32, 3.4), w('ab', 3.42, 3.5), w('problem', 3.52, 3.9)];
  const lv2 = levelsOf(5, [[1.0, 1.45, -20], [3.25, 3.9, -20]]);
  const r2 = cutPiece({ start: 1.0, end: 3.4, cutouts: [] }, words2, lv2, { gate: GATE });
  assert.ok(r2.segments.at(-1).out < 1.8, `ends after "hai": ${JSON.stringify(r2.segments)}`);
});

test('cut: where his word still sounds at the next word\'s transcribed start, its sound decides (104 "AI ko. Chalo", 19 Oct)', () => {
  // The transcript ends "ko" at 1.18 and starts "chalo" at 1.20 (stretched over a second of quiet); "ko" rings on to
  // 1.30, decays below the gate by 1.33, quiet to 1.36, then a quick "chalo", silence, "thank you".
  const words = [w('hai', 0.6, 0.8), w('AI', 0.85, 1.0), w('ko', 1.06, 1.18), w('chalo', 1.2, 2.34), w('thank', 2.45, 2.6), w('you', 2.62, 2.75)];
  const lv = levelsOf(4, [[0.6, 1.3, -22], [1.3, 1.34, -30, -62], [1.36, 1.5, -24], [2.6, 2.75, -22]]);
  const r = cutPiece({ start: 0.6, end: 1.18, cutouts: [] }, words, lv, { gate: GATE });
  const end = r.segments.at(-1).out;
  assert.ok(end >= 1.32 && end < 1.36, `"ko" whole with its decay, "chalo" out: ends ${end}`);
  const [framed] = onFrames(r.segments, { levels: lv, gate: GATE }).slice(-1);
  assert.ok(framed.out < 1.37, `on frames, still not into "chalo": ${framed.out}`);
  // Said in one breath (no quiet within the time "ko" needs): the transcript's edge stands.
  const tight = cutPiece({ start: 0.6, end: 1.18, cutouts: [] }, words, levelsOf(4, [[0.6, 1.5, -22], [2.6, 2.75, -22]]), { gate: GATE });
  assert.ok(tight.segments.at(-1).out <= 1.2, `no quiet to find: cut at the transcript's edge (${tight.segments.at(-1).out})`);
  // "ko" stopped inside its own span and the next word began early: the sound at the edge is that word's.
  const early = cutPiece({ start: 0.6, end: 1.18, cutouts: [] }, words, levelsOf(4, [[0.6, 1.12, -22], [1.17, 1.5, -24]]), { gate: GATE });
  assert.ok(early.segments.at(-1).out <= 1.19, `the next word is never followed into (${early.segments.at(-1).out})`);
  // The same at a piece's start: the word before, as transcribed, ends inside his first word's sound.
  const first = [w('chalo', 0.2, 1.06), w('AI', 1.1, 1.3), w('ko', 1.35, 1.5)];
  const s = cutPiece({ start: 1.1, end: 1.5, cutouts: [] }, first, levelsOf(3, [[0.2, 0.4, -24], [0.98, 1.5, -22]]), { gate: GATE });
  assert.ok(s.segments[0].in <= 0.98 && s.segments[0].in >= 0.9, `"AI" from its own first sound: starts ${s.segments[0].in}`);
});

test('cut: a breath after his last word is not the word', () => {
  const words = [w('usko', 0.5, 0.95), w('ko', 1.0, 1.2)];
  const lv = levelsOf(3, [[0.5, 1.25, -20], [1.45, 1.55, -40]]);
  const r = cutPiece(piece(words), words, lv, { gate: GATE });
  assert.ok(r.segments.at(-1).out < 1.4, `ends with the word's decay, not the breath: ${r.segments.at(-1).out}`);
});

test('cut: a slip goes from the quietest moment before it to the quietest after, and stays out on frames', () => {
  // "unresolved murder case [ka case] rehta hai": continuous speech with a dip before "ka" and one before "rehta".
  const words = [w('murder', 0.5, 0.95), w('case', 1.0, 1.3), w('ka', 1.36, 1.46), w('case', 1.5, 1.8), w('rehta', 1.9, 2.2), w('hai', 2.25, 2.4)];
  const lv = levelsOf(4, [[0.5, 2.4, -20], [1.33, 1.34, -60], [1.86, 1.87, -62]]);
  const r = cutPiece(piece(words, [{ start: 1.36, end: 1.8 }]), words, lv, { gate: GATE, modeOf: () => 'broll' });
  assert.equal(r.cutouts, 1);
  assert.equal(r.segments.length, 2);
  assert.equal(r.segments[0].out, 1.33);
  assert.equal(r.segments[1].in, 1.86);
  assert.ok(r.segments[0].outCut && r.segments[1].inCut);
  const framed = onFrames(r.segments, { levels: lv, gate: GATE });
  for (const s of framed) {
    assert.ok(Math.abs(s.in * FPS - Math.round(s.in * FPS)) < 1e-6 && Math.abs(s.out * FPS - Math.round(s.out * FPS)) < 1e-6, 'on frames');
  }
  assert.ok(!covers(framed, 1.34, 1.86), `nothing of "ka case" comes back: ${JSON.stringify(framed)}`);
  assert.ok(framed[1].in < 1.9, '"rehta" is whole');
});

test('cut: lines in one piece each get their own pause rule and segments name their line', () => {
  // A face line (pause 0.6 s kept), then a B-roll line (same 0.6 s pause shortened).
  const words = [w('to', 1.0, 1.2), w('kya', 1.8, 2.1), w('karta', 2.15, 2.5), w('wo', 3.1, 3.3), w('bhar', 3.9, 4.2), w('deta', 4.25, 4.6)];
  const lv = levelsOf(6, [[1.0, 1.2, -20], [1.8, 2.5, -20], [3.1, 3.3, -20], [3.9, 4.6, -20]]);
  const lines = [{ id: 'face:1', start: 1.0 }, { id: 'broll:1', start: 3.1 }];
  const r = cutPiece(piece(words), words, lv, { gate: GATE, lines, modeOf: (id) => (id.startsWith('face') ? 'face' : 'broll') });
  const gaps = gapsOf(r.segments);
  assert.ok(!gaps.some(([a]) => a < 1.8), 'the face line\'s 0.6 s pause is his');
  assert.ok(gaps.some(([a, b]) => a >= 3.3 && b <= 3.9), 'the B-roll line\'s 0.6 s pause is shortened');
  assert.equal(r.segments[0].lineId, 'face:1');
  assert.equal(r.segments.at(-1).lineId, 'broll:1');
  assert.ok(kept(r.segments) < 4.0, `kept ${kept(r.segments)}`);
});

test('cut: words around the piece are never reached into; frames never cut into his sound', () => {
  // A false start ends 0.12 s before the piece's first word; a retake starts 0.15 s after its last.
  const words = [w('AI', 0.3, 0.5), w('ne', 0.55, 0.88), w('AI', 1.0, 1.2), w('ne', 1.25, 1.5), w('AI', 1.65, 1.85)];
  const lv = levelsOf(3, [[0.3, 0.88, -20], [1.0, 1.5, -20], [1.65, 1.85, -20]]);
  const r = cutPiece({ start: 1.0, end: 1.5, cutouts: [] }, words, lv, { gate: GATE });
  const [seg] = onFrames(r.segments, { levels: lv, gate: GATE });
  assert.ok(seg.in >= 0.88, `not into the false start: ${seg.in}`);
  assert.ok(seg.out <= 1.65, `not into the retake: ${seg.out}`);
  assert.ok(seg.in <= 1.0 && seg.out >= 1.5, 'the words themselves are whole');
  assert.ok(r.room < 0.2, 'little quiet before the retake');
});

test('cut: no words or no sound in the piece: kept as found, with a note', () => {
  const r = cutPiece({ start: 5, end: 6, cutouts: [] }, [w('x', 1, 1.2)], levelsOf(8, []), { gate: GATE });
  assert.deepEqual(r.segments.map((s) => [s.in, s.out]), [[5, 6]]);
  assert.match(r.note, /no words/);
  const silent = cutPiece({ start: 1, end: 1.5, cutouts: [] }, [w('x', 1, 1.5)], levelsOf(3, []), { gate: GATE });
  assert.match(silent.note, /no clear speech/);
});

test('cut: a part he marked "do not use" is taken out whole, onto frames too, though it is silent in the levels', () => {
  // The words touch each other and the marked one is silent in the levels (takeLevels silences what he left out): a cut
  // searched by sound stops inside it.
  const words = [w('ek', 1.0, 1.31), w('bakwas', 1.31, 1.79), w('do', 1.79, 2.1)];
  const lv = levelsOf(4, [[1.0, 1.31, -20], [1.79, 2.1, -20]]);
  const marked = { start: 1.31, end: 1.79, text: 'bakwas', why: MARKED_WHY };
  const r = cutPiece(piece(words, [marked]), words, lv, { gate: GATE, lines: [{ id: 'l1', start: 1.0 }] });
  assert.equal(covers(r.segments, 1.31, 1.79), false, JSON.stringify(r.segments));
  assert.equal(covers(onFrames(r.segments, { levels: lv, gate: GATE }), 1.31, 1.79), false);
  assert.ok(covers(r.segments, 1.1, 1.2) && covers(r.segments, 1.9, 2.0), 'the words around it stay');
  assert.deepEqual(r.cuts.map((c) => [c.text, c.why]), [['bakwas', MARKED_WHY]]);
});

test('cut: a marked part stays out of a piece that is kept as found', () => {
  const words = [w('ek', 1.0, 1.31), w('bakwas', 1.31, 1.79), w('do', 1.79, 2.1)];
  const r = cutPiece(piece(words, [{ start: 1.31, end: 1.79, text: 'bakwas', why: MARKED_WHY }]), words, levelsOf(4, []), { gate: GATE });
  assert.match(r.note, /kept as the words say/);
  assert.equal(covers(r.segments, 1.31, 1.79), false, JSON.stringify(r.segments));
  assert.equal(covers(onFrames(r.segments), 1.31, 1.79), false);
});

test('cut: what nobody understood plays whole: no pause in it is shortened and its long sound is no hesitation', () => {
  // He speaks from 2.0 to 9.0 with a rest of 1 s in it; the transcript has one entry there (src/edit/unheard.js).
  const words = [w('phir', 1.0, 1.4), { ...w('(not understood)', 2.0, 9.0), unheard: true }, w('dekho', 9.2, 9.6)];
  const lv = levelsOf(12, [[1.0, 1.4, -20], [2.0, 5.0, -20], [6.0, 9.0, -20], [9.2, 9.6, -20]]);
  const lines = words.map((x, i) => ({ id: `l${i}`, start: x.s, end: x.e }));
  const whole = (r) => r.segments.some((s) => s.in <= 2.0 && s.out >= 9.0);
  const cut = (list, opts = {}) => cutPiece(piece(list), words, lv, { gate: GATE, lines, modeOf: () => 'broll', ...opts });
  const r = cut(words);
  assert.ok(whole(r), JSON.stringify(r.segments));
  assert.equal(r.segments.length, 2, 'the pause before it is a pause like any other');
  const alone = cut([words[1]]);
  assert.ok(alone.segments.length === 1 && whole(alone) && alone.segments[0].in > 1.7 && alone.segments[0].out < 9.2, JSON.stringify(alone.segments));
  assert.ok(whole(cut(words.slice(0, 2))) && whole(cut(words.slice(1))), 'first or last in its piece too');
  const asWord = cutPiece(piece(words), words.map(({ unheard: _u, ...x }) => x), lv, { gate: GATE, lines, modeOf: () => 'broll' });
  assert.ok(!whole(asWord), 'the same as a plain word would lose its middle');
});
