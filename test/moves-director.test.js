// Tests for the baseline director (no AI): Hinglish number detection, step/list/chain detection,
// drop rule, overlap rule, spacing rule, and a golden run on a real past script excerpt.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { proposeInstances, checkDropRule, _fillTotals } from '../src/moves/director/rules.js';

// ── fixture helpers ────────────────────────────────────────────────────────────
// Build a transcript word list from a simple array of [text, start, end].
function words(pairs) {
  return pairs.map(([text, start, end], idx) => ({ text, start, end, idx }));
}

// A minimal scene for testing.
function scene(text, words_) {
  return { text, words: words_ };
}

// ── number → count-up ─────────────────────────────────────────────────────────
test('director: "40 hazaar" spoken → count-up with to=40000', () => {
  const transcript = words([
    ['isme', 0.0, 0.3],
    ['40', 0.4, 0.6],
    ['hazaar', 0.7, 1.0],
    ['log', 1.1, 1.3],
  ]);
  const result = proposeInstances([scene('isme 40 hazaar log', transcript)], transcript);
  const cu = result.find((r) => r.move === 'count-up');
  assert.ok(cu, 'should propose a count-up for "40 hazaar"');
  assert.equal(cu.params.to, 40000);
  assert.ok(cu.anchor.wordIdx >= 1 && cu.anchor.wordIdx <= 2, `anchor wordIdx=${cu.anchor.wordIdx}`);
});

test('director: "1.2 lakh" spoken → count-up with to=120000', () => {
  const transcript = words([
    ['yahan', 0.0, 0.3],
    ['1.2', 0.4, 0.7],
    ['lakh', 0.8, 1.1],
    ['views', 1.2, 1.4],
  ]);
  const result = proposeInstances([scene('yahan 1.2 lakh views', transcript)], transcript);
  const cu = result.find((r) => r.move === 'count-up');
  assert.ok(cu, 'should propose count-up for "1.2 lakh"');
  assert.equal(cu.params.to, 120000);
});

test('director: Devanagari digits → count-up', () => {
  const transcript = words([
    ['इसमें', 0.0, 0.4],
    ['४०,०००', 0.5, 0.9],
    ['हैं', 1.0, 1.2],
  ]);
  const result = proposeInstances([scene('इसमें ४०,००० हैं', transcript)], transcript);
  const cu = result.find((r) => r.move === 'count-up');
  assert.ok(cu, 'should propose count-up for Devanagari digits');
  assert.equal(cu.params.to, 40000);
});

// ── drop rule ─────────────────────────────────────────────────────────────────
test('director: drop rule — spoken 40 hazaar but a prior proposed 50000 is dropped with note', () => {
  const transcript = words([
    ['sirf', 0.0, 0.3],
    ['40', 0.4, 0.6],
    ['hazaar', 0.7, 1.0],
  ]);
  // Simulate: we call proposeInstances and check the returned instance has 40000, not 50000.
  const result = proposeInstances([scene('sirf 40 hazaar', transcript)], transcript);
  const cu = result.find((r) => r.move === 'count-up');
  assert.ok(cu, 'should propose count-up');
  assert.notEqual(cu?.params?.to, 50000, 'params.to must match spoken number, not an arbitrary one');
  assert.equal(cu?.params?.to, 40000);
});

test('director: drop rule — if params.to does not match any spoken number, the move is dropped', () => {
  const transcript = words([
    ['40', 0.4, 0.6],
    ['hazaar', 0.7, 1.0],
  ]);
  const instance = { move: 'count-up', anchor: { wordIdx: 0, phrase: '40 hazaar' }, params: { to: 50000 } };
  const { keep, note } = checkDropRule(instance, transcript);
  assert.ok(!keep, 'instance with mismatched number should be dropped');
  assert.ok(note && note.length > 0, 'should include a note explaining the drop');
});

// ── step / progress detection ──────────────────────────────────────────────────
test('director: "step 2" → step-card + progress-chip', () => {
  const transcript = words([
    ['ab', 0.0, 0.2],
    ['step', 0.3, 0.5],
    ['2', 0.6, 0.8],
    ['mein', 0.9, 1.1],
    ['prompt', 1.2, 1.5],
    ['likho', 1.6, 1.9],
  ]);
  const result = proposeInstances([scene('ab step 2 mein prompt likho', transcript)], transcript);
  const sc = result.find((r) => r.move === 'step-card');
  const pc = result.find((r) => r.move === 'progress-chip');
  assert.ok(sc, 'should propose step-card');
  assert.ok(pc, 'should propose progress-chip');
  assert.equal(sc.params.step, 2);
});

test('director: "doosra step" → step-card with step=2', () => {
  const transcript = words([
    ['doosra', 0.0, 0.4],
    ['step', 0.5, 0.7],
    ['hai', 0.8, 1.0],
  ]);
  const result = proposeInstances([scene('doosra step hai', transcript)], transcript);
  const sc = result.find((r) => r.move === 'step-card');
  assert.ok(sc, 'should propose step-card for "doosra step"');
  assert.equal(sc.params.step, 2);
});

test('director: "pehla" → step-card with step=1', () => {
  const transcript = words([
    ['pehla', 0.0, 0.4],
    ['kaam', 0.5, 0.8],
  ]);
  const result = proposeInstances([scene('pehla kaam', transcript)], transcript);
  const sc = result.find((r) => r.move === 'step-card');
  assert.ok(sc, 'should propose step-card for "pehla"');
  assert.equal(sc.params.step, 1);
});

// ── list → checklist ──────────────────────────────────────────────────────────
test('director: spoken list items → checklist', () => {
  const transcript = words([
    ['teen', 0.0, 0.3],
    ['kaam', 0.4, 0.6],
    ['hain', 0.7, 0.9],
    ['pehla', 1.0, 1.3],
    ['login', 1.4, 1.7],
    ['doosra', 2.0, 2.3],
    ['account', 2.4, 2.7],
    ['teesra', 3.0, 3.3],
    ['verify', 3.4, 3.7],
  ]);
  const scenes = [
    scene('teen kaam hain', transcript.slice(0, 3)),
    scene('pehla login doosra account teesra verify', transcript.slice(3)),
  ];
  const result = proposeInstances(scenes, transcript);
  const cl = result.find((r) => r.move === 'checklist');
  assert.ok(cl, 'should propose checklist for a spoken list');
  assert.ok(cl.params.items.length >= 2, 'checklist must have at least 2 items');
});

// ── chain → workflow-card ─────────────────────────────────────────────────────
test('director: "phir" chain → workflow-card', () => {
  const transcript = words([
    ['pehle', 0.0, 0.3],
    ['record', 0.4, 0.7],
    ['karo', 0.8, 1.0],
    ['phir', 1.1, 1.3],
    ['upload', 1.4, 1.7],
    ['karo', 1.8, 2.0],
    ['phir', 2.1, 2.3],
    ['publish', 2.4, 2.7],
  ]);
  const result = proposeInstances([scene('pehle record karo phir upload karo phir publish', transcript)], transcript);
  const wf = result.find((r) => r.move === 'workflow-card');
  assert.ok(wf, 'should propose workflow-card for "phir" chain');
  assert.ok(wf.params.steps.length >= 2, 'workflow-card must have at least 2 steps');
});

test('director: "uske baad" chain → workflow-card', () => {
  const transcript = words([
    ['script', 0.0, 0.4],
    ['likho', 0.5, 0.8],
    ['uske', 1.0, 1.2],
    ['baad', 1.3, 1.5],
    ['record', 1.6, 1.9],
    ['karo', 2.0, 2.3],
  ]);
  const result = proposeInstances([scene('script likho uske baad record karo', transcript)], transcript);
  const wf = result.find((r) => r.move === 'workflow-card');
  assert.ok(wf, 'should propose workflow-card for "uske baad"');
});

// ── overlap rule ──────────────────────────────────────────────────────────────
test('director: at most 2 distinct overlay anchors at any time', () => {
  // Build a long transcript with many numbers said at once
  const transcript = words([
    ['pehle', 0.0, 0.3],
    ['40', 0.4, 0.7],
    ['hazaar', 0.8, 1.1],
    ['phir', 1.2, 1.4],
    ['step', 1.5, 1.7],
    ['1', 1.8, 2.0],
    ['aur', 2.1, 2.3],
    ['2', 2.4, 2.6],
    ['crore', 2.7, 3.0],
  ]);
  const result = proposeInstances([scene('pehle 40 hazaar phir step 1 aur 2 crore', transcript)], transcript);
  // Count distinct anchor wordIdxs overlapping at each sample time.
  // Co-anchored moves (step-card + progress-chip) count as 1 visual slot.
  const timeSamples = [0.5, 1.0, 1.5, 2.0, 2.5, 3.0];
  for (const t of timeSamples) {
    const activeIdxs = new Set(
      result
        .filter((r) => {
          const start = transcript[r.anchor.wordIdx]?.start ?? 0;
          const dur = r.duration ?? 2.0;
          return t >= start && t < start + dur;
        })
        .map((r) => r.anchor.wordIdx),
    );
    assert.ok(activeIdxs.size <= 2, `at t=${t} found ${activeIdxs.size} distinct overlay anchors (max 2)`);
  }
});

// ── spacing rule ──────────────────────────────────────────────────────────────
test('director: distinct start times are at least 0.35 s apart (co-anchored pairs allowed)', () => {
  const tw = words([
    ['pehle', 0.0, 0.3],
    ['40', 0.4, 0.6],
    ['hazaar', 0.7, 1.0],
    ['phir', 1.1, 1.3],
    ['step', 1.4, 1.6],
    ['1', 1.7, 1.9],
    ['dedh', 2.0, 2.3],
    ['lakh', 2.4, 2.6],
    ['hazaar', 2.7, 2.9],
    ['view', 3.0, 3.2],
  ]);
  const result = proposeInstances([scene('pehle 40 hazaar phir step 1 dedh lakh hazaar view', tw)], tw);
  // Collect unique start times (co-anchored moves share a timing slot — only one slot per wordIdx).
  const seenWordIdxs = new Set();
  const uniqueStarts = [];
  for (const r of result) {
    if (!seenWordIdxs.has(r.anchor.wordIdx)) {
      seenWordIdxs.add(r.anchor.wordIdx);
      uniqueStarts.push(tw[r.anchor.wordIdx]?.start ?? 0);
    }
  }
  uniqueStarts.sort((a, b) => a - b);
  for (let i = 1; i < uniqueStarts.length; i += 1) {
    assert.ok(uniqueStarts[i] - uniqueStarts[i - 1] >= 0.35 - 0.001,
      `unique starts too close: ${uniqueStarts[i - 1]} and ${uniqueStarts[i]}`);
  }
});

// ── anchor rule: never before the word is spoken ──────────────────────────────
test('director: instances are never anchored before their spoken word', () => {
  const transcript = words([
    ['kuch', 0.0, 0.3],
    ['40', 0.5, 0.8],
    ['hazaar', 0.9, 1.2],
  ]);
  const result = proposeInstances([scene('kuch 40 hazaar', transcript)], transcript);
  for (const r of result) {
    const wordStart = transcript[r.anchor.wordIdx]?.start;
    assert.ok(wordStart !== undefined, `wordIdx ${r.anchor.wordIdx} not in transcript`);
    assert.ok(wordStart >= 0, `anchor word starts at ${wordStart}`);
  }
});

// ── chapter-dots detection ────────────────────────────────────────────────────
test('director: "chapter 2 mein karo" → chapter-dots with current=2', () => {
  // "chapter N" is the canonical trigger: the literal word "chapter" followed by a digit.
  const transcript = words([
    ['chapter', 0.0, 0.35],
    ['2',       0.4, 0.6 ],
    ['mein',    0.7, 0.9 ],
    ['karo',    1.0, 1.2 ],
  ]);
  const result = proposeInstances([scene('chapter 2 mein karo', transcript)], transcript);
  const cd = result.find((r) => r.move === 'chapter-dots');
  assert.ok(cd, `director must propose chapter-dots for "chapter 2"; got [${result.map((r) => r.move).join(', ')}]`);
  assert.strictEqual(cd.params.current, 2, `chapter-dots params.current must be 2; got ${cd.params.current}`);
  assert.ok(cd.params.total >= 1, 'chapter-dots params.total must be >= 1');
});

test('director: "pehla chapter hai" → chapter-dots with current=1', () => {
  // "ordinal + chapter" triggers chapter-dots (e.g., "pehla chapter", "doosra chapter").
  const transcript = words([
    ['pehla',   0.0, 0.35],
    ['chapter', 0.4, 0.7 ],
    ['hai',     0.8, 1.0 ],
  ]);
  const result = proposeInstances([scene('pehla chapter hai', transcript)], transcript);
  const cd = result.find((r) => r.move === 'chapter-dots');
  assert.ok(cd, `director must propose chapter-dots for "pehla chapter"; got [${result.map((r) => r.move).join(', ')}]`);
  assert.strictEqual(cd.params.current, 1, `chapter-dots params.current must be 1; got ${cd.params.current}`);
});

test('director: two-scene "chapter 1" + "chapter 2" → chapter-dots with total filled to 2', () => {
  // Pass 5 (fill totals) should set chapter-dots total to the max chapter seen.
  const t1 = words([['chapter', 0.0, 0.3], ['1', 0.4, 0.6], ['mein', 0.7, 0.9]]);
  const t2 = words([['chapter', 2.0, 2.3], ['2', 2.4, 2.6], ['mein', 2.7, 2.9]]).map((w) => ({ ...w, idx: w.idx + 3 }));
  const transcript = [...t1, ...t2];
  const scenes = [
    scene('chapter 1 mein', t1),
    scene('chapter 2 mein', t2),
  ];
  const result = proposeInstances(scenes, transcript);
  const chips = result.filter((r) => r.move === 'chapter-dots');
  assert.ok(chips.length >= 2, `must propose >= 2 chapter-dots; got ${chips.length}`);
  const maxTotal = Math.max(...chips.map((c) => c.params.total));
  assert.strictEqual(maxTotal, 2, `max chapter-dots total after pass-5 fill must be 2; got ${maxTotal}`);
});

// ── golden test ───────────────────────────────────────────────────────────────
const __dir = path.dirname(fileURLToPath(import.meta.url));

test('director: golden run on plus-video script excerpt', () => {
  const fixture = JSON.parse(readFileSync(path.join(__dir, 'fixtures', 'moves-script.json'), 'utf8'));
  const result = proposeInstances(fixture.scenes, fixture.transcript);
  // The golden fixture has specific expected move types and counts.
  const expected = fixture.expectedMoves;
  for (const { move: moveId, minCount } of expected) {
    const count = result.filter((r) => r.move === moveId).length;
    assert.ok(count >= minCount, `expected at least ${minCount} ${moveId} instances, got ${count}`);
  }
  // All instances must have a valid anchor word index
  for (const r of result) {
    assert.ok(Number.isInteger(r.anchor.wordIdx), `missing anchor.wordIdx in ${JSON.stringify(r)}`);
    assert.ok(typeof r.params === 'object', `missing params in ${JSON.stringify(r)}`);
  }
  // No two DISTINCT start times within 0.35 s (co-anchored pairs share a slot).
  const seenIdxs = new Set();
  const uniqueStarts = [];
  for (const r of result) {
    if (!seenIdxs.has(r.anchor.wordIdx)) {
      seenIdxs.add(r.anchor.wordIdx);
      uniqueStarts.push(fixture.transcript[r.anchor.wordIdx]?.start ?? -1);
    }
  }
  uniqueStarts.sort((a, b) => a - b);
  for (let i = 1; i < uniqueStarts.length; i += 1) {
    assert.ok(uniqueStarts[i] - uniqueStarts[i - 1] >= 0.35 - 0.001,
      `spacing violation at index ${i}: ${uniqueStarts[i - 1]} → ${uniqueStarts[i]}`);
  }
});

// ── M2: findChapter Pattern 1 — strict number check ──────────────────────────
test('director M2: "chapter 1st place" must NOT propose chapter-dots', () => {
  // parseInt("1st") = 1 (stops at 's') — the bug. After fix, parseHinglish("1st") = null.
  const transcript = words([
    ['chapter', 0.0, 0.35],
    ['1st',     0.4, 0.6 ],
    ['place',   0.7, 0.9 ],
  ]);
  const result = proposeInstances([scene('chapter 1st place', transcript)], transcript);
  const cd = result.find((r) => r.move === 'chapter-dots');
  assert.strictEqual(cd, undefined,
    '"chapter 1st place" must NOT propose chapter-dots — "1st" is not a pure integer token');
});

test('director M2: "chapter 3" still proposes chapter-dots with current=3', () => {
  const transcript = words([
    ['chapter', 0.0, 0.35],
    ['3',       0.4, 0.6 ],
  ]);
  const result = proposeInstances([scene('chapter 3', transcript)], transcript);
  const cd = result.find((r) => r.move === 'chapter-dots');
  assert.ok(cd, '"chapter 3" must propose chapter-dots');
  assert.strictEqual(cd.params.current, 3, `current must be 3; got ${cd?.params?.current}`);
});

// ── M4: pass-5 is immutable — input proposal objects must not be mutated ──────
test('director M4: _fillTotals does not mutate input proposal objects (step-card + progress-chip)', () => {
  assert.strictEqual(typeof _fillTotals, 'function',
    '_fillTotals must be exported from rules.js for mutation testing');
  const input = [
    Object.freeze({ move: 'step-card',     anchor: { wordIdx: 0, phrase: 'step 1' }, params: Object.freeze({ step: 1, total: null, label: '' }),     duration: 2.5 }),
    Object.freeze({ move: 'progress-chip', anchor: { wordIdx: 0, phrase: 'step 1' }, params: Object.freeze({ current: 1, total: 1, label: 'Step' }), duration: 2.5 }),
    Object.freeze({ move: 'step-card',     anchor: { wordIdx: 2, phrase: 'step 2' }, params: Object.freeze({ step: 2, total: null, label: '' }),     duration: 2.5 }),
    Object.freeze({ move: 'progress-chip', anchor: { wordIdx: 2, phrase: 'step 2' }, params: Object.freeze({ current: 2, total: 2, label: 'Step' }), duration: 2.5 }),
  ];
  // _fillTotals with frozen objects must not throw TypeError on mutation attempt
  const output = _fillTotals(input);
  // Input params objects are unchanged
  assert.deepStrictEqual(input[0].params, { step: 1, total: null, label: '' });
  assert.deepStrictEqual(input[2].params, { step: 2, total: null, label: '' });
  // Output has totals filled to maxStep=2
  const sc1 = output.find((p) => p.move === 'step-card'     && p.params.step    === 1);
  const pc1 = output.find((p) => p.move === 'progress-chip' && p.params.current === 1);
  assert.strictEqual(sc1?.params.total, 2, 'step-card 1 total must be filled to 2');
  assert.strictEqual(pc1?.params.total, 2, 'progress-chip 1 total must be filled to 2');
});

test('director M4: _fillTotals does not mutate chapter-dots input objects', () => {
  assert.strictEqual(typeof _fillTotals, 'function', '_fillTotals must be exported');
  const input = [
    Object.freeze({ move: 'chapter-dots', anchor: { wordIdx: 0, phrase: 'chapter 1' }, params: Object.freeze({ current: 1, total: 1 }), duration: 2.5 }),
    Object.freeze({ move: 'chapter-dots', anchor: { wordIdx: 2, phrase: 'chapter 3' }, params: Object.freeze({ current: 3, total: 3 }), duration: 2.5 }),
  ];
  const output = _fillTotals(input);
  // Input params unchanged
  assert.deepStrictEqual(input[0].params, { current: 1, total: 1 });
  assert.deepStrictEqual(input[1].params, { current: 3, total: 3 });
  // Output totals filled to max=3
  assert.strictEqual(output[0].params.total, 3, 'chapter-dots total must be filled to 3');
  assert.strictEqual(output[1].params.total, 3, 'chapter-dots total must be filled to 3');
});

// ── L1: ordinals 7–10 in Roman Hinglish and Devanagari ────────────────────────
test('director L1: "saatva chapter" → chapter-dots current=7', () => {
  const transcript = words([['saatva', 0.0, 0.4], ['chapter', 0.5, 0.8]]);
  const result = proposeInstances([scene('saatva chapter', transcript)], transcript);
  const cd = result.find((r) => r.move === 'chapter-dots');
  assert.ok(cd, '"saatva chapter" must propose chapter-dots');
  assert.strictEqual(cd.params.current, 7, `current must be 7; got ${cd?.params?.current}`);
});

test('director L1: "aathva chapter" → chapter-dots current=8', () => {
  const transcript = words([['aathva', 0.0, 0.4], ['chapter', 0.5, 0.8]]);
  const result = proposeInstances([scene('aathva chapter', transcript)], transcript);
  const cd = result.find((r) => r.move === 'chapter-dots');
  assert.ok(cd, '"aathva chapter" must propose chapter-dots');
  assert.strictEqual(cd.params.current, 8, `current must be 8; got ${cd?.params?.current}`);
});

test('director L1: Devanagari "सातवाँ chapter" → chapter-dots current=7', () => {
  const transcript = words([['सातवाँ', 0.0, 0.4], ['chapter', 0.5, 0.8]]);
  const result = proposeInstances([scene('सातवाँ chapter', transcript)], transcript);
  const cd = result.find((r) => r.move === 'chapter-dots');
  assert.ok(cd, '"सातवाँ chapter" must propose chapter-dots');
  assert.strictEqual(cd.params.current, 7, `current must be 7; got ${cd?.params?.current}`);
});

test('director L1: Devanagari "नौवाँ chapter" → chapter-dots current=9', () => {
  const transcript = words([['नौवाँ', 0.0, 0.4], ['chapter', 0.5, 0.8]]);
  const result = proposeInstances([scene('नौवाँ chapter', transcript)], transcript);
  const cd = result.find((r) => r.move === 'chapter-dots');
  assert.ok(cd, '"नौवाँ chapter" must propose chapter-dots');
  assert.strictEqual(cd.params.current, 9, `current must be 9; got ${cd?.params?.current}`);
});

// ── L2: Devanagari digits in "chapter N" (chapter ७ → current=7) ─────────────
test('director L2: "chapter ७" → chapter-dots current=7', () => {
  // parseInt("७") = NaN; parseHinglish("७") uses devaToLatin and returns 7.
  const transcript = words([['chapter', 0.0, 0.35], ['७', 0.4, 0.6]]);
  const result = proposeInstances([scene('chapter ७', transcript)], transcript);
  const cd = result.find((r) => r.move === 'chapter-dots');
  assert.ok(cd, '"chapter ७" must propose chapter-dots (Devanagari digit 7)');
  assert.strictEqual(cd.params.current, 7, `current must be 7 from Devanagari ७; got ${cd?.params?.current}`);
});
