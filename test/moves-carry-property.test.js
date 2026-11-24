// R5 P6: carryTimeline never throws and keeps its promises on random words and anchors (fixed seed, so it is repeatable).
import test from 'node:test';
import assert from 'node:assert/strict';
import { carryTimeline, countChanges } from '../src/moves/carry.js';
import { normaliseWord } from '../src/moves/normalise.js';
import { canonicalJson } from '../src/core/util.js';

// mulberry32: a small seeded generator, so a failure can be replayed.
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const VOCAB = ['point', 'Point,', 'two', 'say', 'HELLO', 'hello.', 'कीमत।', 'one…', '3', '', ' ', 'x'];
const pick = (r, list) => list[Math.floor(r() * list.length)];
const int = (r, max) => Math.floor(r() * max);

function randomWords(r) {
  const n = int(r, 40);
  return Array.from({ length: n }, (_, i) => {
    const roll = r();
    if (roll < 0.05) return null;
    if (roll < 0.1) return pick(r, VOCAB);
    return { idx: roll < 0.2 ? i + int(r, 3) : i, text: pick(r, VOCAB) };
  });
}

function randomMove(r, i) {
  const roll = r();
  if (roll < 0.05) return null;
  if (roll < 0.1) return { uid: `m${i}` };
  const phrase = Array.from({ length: int(r, 4) }, () => pick(r, VOCAB)).join(' ');
  const wordIdx = roll < 0.2 ? pick(r, [-1, 1.5, '3', null, 10 ** 9]) : int(r, 45);
  return { uid: roll < 0.95 ? `m${i}` : i, move: 'info-card', anchor: { phrase, wordIdx } };
}

function randomCase(r) {
  const status = pick(r, ['approved', 'draft', 'rejected', undefined]);
  const moves = r() < 0.05 ? pick(r, [null, 'x', 7, {}]) : Array.from({ length: int(r, 8) }, (_, i) => randomMove(r, i));
  const timeline = r() < 0.03 ? pick(r, [null, undefined, 4, []]) : { status, moves };
  const ctx = { oldWords: r() < 0.1 ? null : randomWords(r), newWords: r() < 0.3 ? undefined : randomWords(r) };
  if (r() < 0.5) { ctx.oldPackage = { scenes: [{ narration: 'a b' }] }; ctx.newPackage = r() < 0.5 ? ctx.oldPackage : { scenes: [{ narration: 'a b c' }], takePlan: pick(r, [null, {}, 5]) }; }
  return { timeline, ctx };
}

test('2000 random timelines and word lists: never throws, never changes its input, always the same answer', () => {
  const r = rng(20261124);
  for (let i = 0; i < 2000; i += 1) {
    const { timeline, ctx } = randomCase(r);
    const before = canonicalJson({ timeline, ctx });
    const first = carryTimeline(timeline, ctx);
    assert.equal(canonicalJson({ timeline, ctx }), before, `case ${i}: the input changed`);
    assert.equal(canonicalJson(carryTimeline(timeline, ctx)), canonicalJson(first), `case ${i}: not deterministic`);
    const moves = Array.isArray(timeline?.moves) ? timeline.moves : [];
    assert.equal(first.changes.length, moves.length, `case ${i}: one change per move`);
    assert.equal(first.timeline.moves.length, moves.length, `case ${i}: no move lost`);
    assert.ok(['approved', 'draft'].includes(first.status));
    assert.equal(first.status, first.timeline.status);
    const counts = countChanges(first.changes);
    assert.equal(counts.kept + counts.moved + counts.dropped + counts.ambiguous, moves.length);
    if (first.status === 'approved') assert.equal(counts.kept, moves.length, `case ${i}: approved with a move that is not kept`);
    if (first.status === 'approved') assert.equal(timeline.status, 'approved', `case ${i}: approved from nothing`);
    assert.equal(first.recheck, timeline?.status === 'approved' && first.status === 'draft');
  }
});

test('a moved effect always lands on a place where its whole phrase really is, and nothing else changes', () => {
  const r = rng(77);
  let moved = 0;
  for (let i = 0; i < 2000; i += 1) {
    const { timeline, ctx } = randomCase(r);
    if (!Array.isArray(ctx.newWords) || !ctx.newWords.length || !Array.isArray(timeline?.moves)) continue;
    const result = carryTimeline(timeline, ctx);
    result.changes.forEach((change, k) => {
      const original = timeline.moves[k];
      if (change.kind !== 'moved') {
        if (change.kind !== 'kept') assert.equal(canonicalJson(result.timeline.moves[k]), canonicalJson(original), 'a dropped or ambiguous move is left untouched');
        return;
      }
      moved += 1;
      const tokens = String(original.anchor.phrase).split(/\s+/).map(normaliseWord).filter(Boolean);
      const at = result.timeline.moves[k].anchor.wordIdx;
      const list = ctx.newWords.map((w, p) => ({ idx: Number.isInteger(w?.idx) ? w.idx : p, text: normaliseWord(typeof w === 'string' ? w : w?.text) }));
      // (the generator may repeat an idx, so any place that starts at `at` counts)
      const here = list.some((w, p) => w.idx === at && tokens.every((t, j) => list[p + j]?.text === t && list[p + j].idx === at + j));
      assert.ok(here, `case ${i}: the phrase is at ${at}`);
      assert.deepEqual({ ...result.timeline.moves[k], anchor: original.anchor }, original, 'only the anchor index changes');
    });
  }
  assert.ok(moved > 20, `the generator must produce some moved effects (got ${moved})`);
});
