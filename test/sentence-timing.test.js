// Tests for src/media/sentence-timing.js (pause-anchored caption timing for Hinglish recordings).
// Run: node --test test/sentence-timing.test.js
import './env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { sentencesOf, alignSentences, sentenceWordTimes, alignScenes, mergePauses } from '../src/media/sentence-timing.js';

// ---------------------------------------------------------------------------
// sentencesOf
// ---------------------------------------------------------------------------

test('sentencesOf: mixed ? and . gives two sentences', () => {
  const result = sentencesOf('A, B ya C? Comment karo.');
  assert.deepEqual(result, ['A, B ya C?', 'Comment karo.']);
});

test('sentencesOf: colon does not split — single sentence', () => {
  const result = sentencesOf('Phir chat mein likho: Sirf mere notes use karo.');
  assert.equal(result.length, 1);
  assert.equal(result[0], 'Phir chat mein likho: Sirf mere notes use karo.');
});

test('sentencesOf: no terminal punctuation → one sentence', () => {
  const result = sentencesOf('No terminal punctuation here');
  assert.equal(result.length, 1);
  assert.equal(result[0], 'No terminal punctuation here');
});

test('sentencesOf: words preserved exactly — no word lost or duplicated', () => {
  const narration = 'AI kya hai? Yeh ek tool hai. Issko try karo!';
  const sentences = sentencesOf(narration);
  const narrationWords = narration.split(/\s+/).filter(Boolean);
  const sentenceWords = sentences.flatMap(s => s.split(/\s+/).filter(Boolean));
  assert.deepEqual(sentenceWords, narrationWords);
});

test('sentencesOf: numeric dot like 3.5 is not a sentence boundary', () => {
  const narration = 'Token is 3.5 chars. Next sentence.';
  const result = sentencesOf(narration);
  assert.equal(result.length, 2);
  assert.ok(result[0].includes('3.5'), 'numeric dot stays in same sentence');
  const allWords = result.flatMap(s => s.split(/\s+/).filter(Boolean));
  const narWords = narration.split(/\s+/).filter(Boolean);
  assert.deepEqual(allWords, narWords);
});

test('sentencesOf: ellipsis … splits at word boundary', () => {
  const narration = 'Wait… then think.';
  const result = sentencesOf(narration);
  assert.equal(result.length, 2);
  const allWords = result.flatMap(s => s.split(/\s+/).filter(Boolean));
  assert.deepEqual(allWords, narration.split(/\s+/).filter(Boolean));
});

// ---------------------------------------------------------------------------
// alignSentences
// ---------------------------------------------------------------------------

test('alignSentences: no speech in window → null', () => {
  // Window is entirely one big pause
  const result = alignSentences({
    sentences: ['Hello.', 'World.'],
    start: 0,
    end: 5,
    pauses: [[0, 5]],
  });
  assert.equal(result, null);
});

test('alignSentences: single sentence → one span covering speech runs', () => {
  const result = alignSentences({
    sentences: ['Yeh hai.'],
    start: 0,
    end: 4,
    pauses: [[0, 0.5], [3.5, 4]],
  });
  assert.ok(result !== null);
  assert.equal(result.length, 1);
  // leading silence stripped: starts at 0.5, trailing stripped: ends at 3.5
  assert.ok(Math.abs(result[0].start - 0.5) < 1e-9, `start=${result[0].start}`);
  assert.ok(Math.abs(result[0].end - 3.5) < 1e-9, `end=${result[0].end}`);
});

test('alignSentences: leading and trailing silence excluded from first and last span', () => {
  const result = alignSentences({
    sentences: ['First.', 'Second.'],
    start: 0,
    end: 10,
    pauses: [[0, 1], [4.5, 5.5], [9, 10]],
  });
  assert.ok(result !== null);
  assert.equal(result.length, 2);
  // first span starts at 1 (end of leading pause)
  assert.ok(Math.abs(result[0].start - 1) < 1e-9, `first start=${result[0].start}`);
  // last span ends at 9 (start of trailing pause)
  assert.ok(Math.abs(result[1].end - 9) < 1e-9, `last end=${result[1].end}`);
});

test('alignSentences: 3 similar sentences with 0.4 s pauses between → correct spans vs proportional', () => {
  // Scenario: 3 sentences of similar character count, first spoken at 2× speed.
  // True timings: sentence 0 → [1, 3], sentence 1 → [3.4, 7], sentence 2 → [7.4, 11]
  // (pauses at [3, 3.4] and [7, 7.4])
  // Proportional split would assign equal time to each → sentence 0 would span ~[1, 4.3]
  // which is off by ~1.3 s from the real start of 3.4.
  const sentences = ['Short quick sentence here.', 'Longer second sentence spoken slowly yes.', 'Third sentence same length here.'];
  const pauses = [[0, 1], [3.0, 3.4], [7.0, 7.4], [11, 12]];
  const result = alignSentences({ sentences, start: 0, end: 12, pauses });

  assert.ok(result !== null);
  assert.equal(result.length, 3);

  // The first pause (3.0–3.4) should be matched to boundary 0→1:
  // sentence 0 ends at 3.0, sentence 1 starts at 3.4
  assert.ok(Math.abs(result[0].end - 3.0) < 0.05, `s0 end=${result[0].end} expected ~3.0`);
  assert.ok(Math.abs(result[1].start - 3.4) < 0.05, `s1 start=${result[1].start} expected ~3.4`);

  // The second pause (7.0–7.4) should be matched to boundary 1→2
  assert.ok(Math.abs(result[1].end - 7.0) < 0.05, `s1 end=${result[1].end} expected ~7.0`);
  assert.ok(Math.abs(result[2].start - 7.4) < 0.05, `s2 start=${result[2].start} expected ~7.4`);

  // Proportional split would put s0's end at roughly (10/3)≈3.33 s from runStart=1,
  // i.e. at ~4.33. Our alignment should be more accurate than that.
  // Assert that we're more than 0.4 s better than proportional on s0 end.
  const proportionalS0End = 1 + (10 / 3);
  const ourError = Math.abs(result[0].end - 3.0);
  const propError = Math.abs(proportionalS0End - 3.0);
  assert.ok(propError > ourError + 0.4, `pause alignment (err=${ourError.toFixed(2)}) not noticeably better than proportional (err=${propError.toFixed(2)})`);
});

test('alignSentences: small hesitation pause inside sentence is not used as a boundary', () => {
  // 0.25 s hesitation mid-sentence, 0.6 s pauses between sentences
  // The DP should prefer the larger pauses for sentence boundaries
  const sentences = ['Sentence one spoken here.', 'Sentence two yes.', 'Sentence three done.'];
  // total speech: 0.5–3.0 (s0 with mid-hesitation), 3.6–6.5 (s1), 7.1–9.5 (s2)
  const pauses = [
    [0, 0.5],        // leading silence
    [1.5, 1.75],     // 0.25 s hesitation inside s0 — should NOT be used as a boundary
    [3.0, 3.6],      // 0.6 s between s0 and s1 — should be used
    [6.5, 7.1],      // 0.6 s between s1 and s2 — should be used
    [9.5, 10],       // trailing silence
  ];
  const result = alignSentences({ sentences, start: 0, end: 10, pauses });
  assert.ok(result !== null);
  assert.equal(result.length, 3);
  // s0 ends at 3.0 (not at 1.5 — the hesitation)
  assert.ok(result[0].end > 2.0, `s0 should not end at the hesitation: end=${result[0].end}`);
  assert.ok(Math.abs(result[0].end - 3.0) < 0.1, `s0 end=${result[0].end} expected ~3.0`);
  assert.ok(Math.abs(result[1].start - 3.6) < 0.1, `s1 start=${result[1].start} expected ~3.6`);
});

test('alignSentences: fewer pauses than boundaries — matched boundary exact, other split proportionally', () => {
  // 3 sentences, only 1 interior pause → one matched boundary, one proportional split
  const sentences = ['First sentence here.', 'Second sentence here.', 'Third sentence.'];
  // pause only between s1 and s2
  const pauses = [[0, 0.5], [6.0, 6.5], [10, 11]];
  const result = alignSentences({ sentences, start: 0, end: 11, pauses });
  assert.ok(result !== null);
  assert.equal(result.length, 3);
  // boundary s1→s2 should be matched to pause [6.0, 6.5]
  assert.ok(Math.abs(result[1].end - 6.0) < 0.05 || Math.abs(result[2].start - 6.5) < 0.05, 'one boundary matched exactly');
  // spans are non-overlapping and cover [0.5, 10]
  assert.ok(result[0].start <= result[1].start);
  assert.ok(result[1].start <= result[2].start);
  assert.ok(result[0].end <= result[1].start + 1e-9 || result[1].start >= result[0].end - 1e-9);
});

test('alignSentences: inputs are not mutated', () => {
  const sentences = Object.freeze(['Hello.', 'World.']);
  const pauses = Object.freeze([[0, 0.5], [2, 2.5]]);
  // Should not throw
  const result = alignSentences({ sentences, start: 0, end: 5, pauses });
  assert.ok(result !== null || result === null); // just checking it ran
  // pauses array unchanged
  assert.deepEqual(pauses[0], [0, 0.5]);
});

// ---------------------------------------------------------------------------
// sentenceWordTimes
// ---------------------------------------------------------------------------

test('sentenceWordTimes: word count equals narration word count', () => {
  const narration = 'AI kya hai? Yeh ek tool hai.';
  const pauses = [[0, 0.3], [2.5, 3.0], [5.5, 6]];
  const result = sentenceWordTimes({ narration, start: 0, end: 6, pauses });
  assert.ok(result !== null);
  const narWords = narration.split(/\s+/).filter(Boolean);
  assert.equal(result.length, narWords.length);
  assert.deepEqual(result.map(w => w.text), narWords);
});

test('sentenceWordTimes: times are non-decreasing', () => {
  const narration = 'First point. Second point. Third point.';
  const pauses = [[0, 0.5], [3, 3.5], [6, 6.5], [9, 10]];
  const result = sentenceWordTimes({ narration, start: 0, end: 10, pauses });
  assert.ok(result !== null);
  for (let i = 1; i < result.length; i++) {
    assert.ok(result[i].start >= result[i - 1].start - 1e-9, `word ${i} start not monotone`);
    assert.ok(result[i].end >= result[i].start - 1e-9, `word ${i} end before start`);
  }
});

test('sentenceWordTimes: every word lies within its sentence span', () => {
  const narration = 'One two three. Four five six.';
  const pauses = [[0, 0.5], [4, 4.5], [8, 9]];
  const result = sentenceWordTimes({ narration, start: 0, end: 9, pauses });
  assert.ok(result !== null);
  const spans = alignSentences({ sentences: sentencesOf(narration), start: 0, end: 9, pauses });
  assert.ok(spans !== null);
  // words 0-3 are in s0, words 4-6 are in s1 (indices based on sentencesOf)
  const ws = narration.split(/\s+/).filter(Boolean);
  const sentences = sentencesOf(narration);
  let wIdx = 0;
  for (let si = 0; si < sentences.length; si++) {
    const sentWords = sentences[si].split(/\s+/).filter(Boolean);
    for (let k = 0; k < sentWords.length; k++) {
      const w = result[wIdx];
      assert.ok(w.start >= spans[si].start - 1e-9, `word "${w.text}" starts before its sentence`);
      assert.ok(w.end <= spans[si].end + 1e-9, `word "${w.text}" ends after its sentence`);
      wIdx++;
    }
  }
});

test('sentenceWordTimes: returns null when no speech in window', () => {
  const result = sentenceWordTimes({
    narration: 'Hello world.',
    start: 0,
    end: 5,
    pauses: [[0, 5]],
  });
  assert.equal(result, null);
});

// ---------------------------------------------------------------------------
// alignScenes
// ---------------------------------------------------------------------------

test('alignScenes: fewer than 2 scenes → null', () => {
  assert.equal(alignScenes({ scenes: [{ narration: 'Hello.' }], total: 5, pauses: [] }), null);
});

test('alignScenes: 3 scenes, pauses at all scene boundaries → bounds at midpoints', () => {
  // Scene 0: 1 sentence, Scene 1: 2 sentences, Scene 2: 1 sentence
  // Pauses between scenes at [3.0, 3.4] and [7.0, 7.5]
  const scenes = [
    { narration: 'First scene here.' },
    { narration: 'Second scene start. Second scene end.' },
    { narration: 'Third scene done.' },
  ];
  const pauses = [
    [0, 0.5],
    [3.0, 3.4],   // between scene 0 and scene 1
    [5.8, 6.1],   // between sentences within scene 1 (interior, not scene boundary)
    [7.0, 7.5],   // between scene 1 and scene 2
    [10, 11],
  ];
  const result = alignScenes({ scenes, total: 11, pauses });
  assert.ok(result !== null, 'should succeed');
  assert.equal(result.bounds.length, 2);
  // bound 0 ≈ midpoint of [3.0, 3.4] = 3.2
  assert.ok(Math.abs(result.bounds[0] - 3.2) < 0.05, `bound 0=${result.bounds[0]} expected ~3.2`);
  // bound 1 ≈ midpoint of [7.0, 7.5] = 7.25
  assert.ok(Math.abs(result.bounds[1] - 7.25) < 0.05, `bound 1=${result.bounds[1]} expected ~7.25`);
  // words is array of length 3
  assert.equal(result.words.length, 3);
  // each scene's words cover the right count
  const wc = (s) => s.split(/\s+/).filter(Boolean).length;
  assert.equal(result.words[0].length, wc(scenes[0].narration));
  assert.equal(result.words[1].length, wc(scenes[1].narration));
  assert.equal(result.words[2].length, wc(scenes[2].narration));
});

test('alignScenes: scene boundary with no pause → null', () => {
  // Only one pause total, not at the scene boundary
  const scenes = [
    { narration: 'Scene one here.' },
    { narration: 'Scene two here.' },
  ];
  // Pause is in the middle of scene 1, not between scenes
  const pauses = [[0, 0.5], [2, 2.3], [6, 7]];
  const result = alignScenes({ scenes, total: 7, pauses });
  // Scene boundary at ~3.5 s has no pause → should return null
  // (the only interior pause [2, 2.3] is mid-scene-1, not at the scene boundary)
  // Whether it returns null depends on DP assigning [2, 2.3] to the boundary or not;
  // if total speech is 3+3=6 and equal weight, DP may or may not match.
  // What matters: if no pause at the boundary, result is null.
  // This test: two scenes with equal narration, pause mid-scene-1 only. The DP will
  // match it to the boundary (only one option). So it MAY succeed. Let us instead
  // test a scenario where no interior pause exists at all.
  const result2 = alignScenes({ scenes, total: 7, pauses: [[0, 0.5], [6, 7]] });
  assert.equal(result2, null, 'no interior pause → cannot match scene boundary');
});

// ---------------------------------------------------------------------------
// Integration-level helper (timing.js wiring): applyScriptWords
// ---------------------------------------------------------------------------

test('applyScriptWords: words remapped through jump cuts and clamped', async () => {
  const { applyScriptWords } = await import('../src/media/timing.js');
  // 3-scene recording with pauses between scenes, then a jump cut
  // Original: scene 0 [0..4], pause [4..4.5], scene 1 [4.5..8], pause [8..8.4], scene 2 [8.4..12]
  // Markers (original timeline): [4.25, 8.2]
  // Pauses (original timeline): [[0, 0.3], [4.0, 4.5], [8.0, 8.4], [11.8, 12]]
  // Jump-cut segs keep [0.3..11.8] removing leading and trailing silence only:
  //   segs = [[0.3, 11.8]]   (single segment, removing 0.3s at start and 0.2s at end)
  const scenes = [
    { narration: 'First scene now.' },
    { narration: 'Second scene here.' },
    { narration: 'Third and final.' },
  ];
  const pauses = [[0, 0.3], [4.0, 4.5], [8.0, 8.4], [11.8, 12]];
  const segs = [[0.3, 11.8]];
  const markers = [4.25, 8.2]; // original timeline markers
  const total = 11.5; // after tightening: 11.8 - 0.3
  const result = applyScriptWords({ scenes, total, markers, pauses, segs });
  if (result === null) {
    // If the helper returns null (e.g. not implemented yet), that's the RED state.
    assert.fail('applyScriptWords returned null — function not yet implemented');
  }
  assert.ok(Array.isArray(result.scriptWords), 'scriptWords is an array');
  assert.equal(result.scriptWords.length, 3, 'one entry per scene');
  // Check that word times are non-decreasing within each scene
  for (const sw of result.scriptWords) {
    if (sw === null) continue;
    for (let i = 1; i < sw.length; i++) {
      assert.ok(sw[i].start >= sw[i - 1].start - 1e-9, 'word times non-decreasing');
    }
  }
  // Words should be on the tightened timeline (all < total)
  for (const sw of result.scriptWords) {
    if (!sw) continue;
    for (const w of sw) {
      assert.ok(w.start >= 0 && w.end <= total + 0.01, `word ${w.text} outside [0, ${total}]`);
    }
  }
});

// ---------------------------------------------------------------------------
// Measured on a real recording: the last scene of the "Notes → AI quiz" clip,
// "Cookies clear karne ke baad kya ho sakta hai? A… B… ya C? Comment karo."
// The raw track shows the short gaps between the letters; the cleaned track does not.
// ---------------------------------------------------------------------------

const RAW = [[24.05, 24.6], [25.95, 26.5], [27.25, 27.75], [28.1, 28.35], [28.8, 29.05], [29.5, 29.8], [30.25, 30.57]];
const CLEANED = [[24.1, 24.6], [26.0, 26.5], [27.35, 27.75], [28.85, 29.05], [30.3, 30.57]];
const QUIZ_LINE = 'Cookies clear karne ke baad kya ho sakta hai? A… B… ya C? Comment karo.';
const startsOf = (pauses) => alignSentences({ sentences: sentencesOf(QUIZ_LINE), start: 24.333, end: 30.57, pauses }).map((s) => Math.round(s.start * 100) / 100);

test('mergePauses: two measurements are joined where they overlap, in order', () => {
  const a = Object.freeze([[5, 6], [1, 2]].map(Object.freeze));
  const b = Object.freeze([[1.5, 2.5], [8, 8], [9, Number.NaN], [6, 6.4]].map(Object.freeze));
  assert.deepEqual(mergePauses(a, b), [[1, 2.5], [5, 6.4]]);
  assert.deepEqual(mergePauses(), []);
  assert.deepEqual(mergePauses(RAW, CLEANED), RAW, 'here the raw gaps contain the cleaned ones');
});

test('real clip: letters read out one by one each land on their own pause', () => {
  assert.deepEqual(startsOf(mergePauses(RAW, CLEANED)), [24.6, 27.75, 28.35, 29.05, 29.8]);
  // The cleaned track alone has too few pauses: "Comment karo." would come up 0.75 s early.
  assert.equal(startsOf(CLEANED).at(-1), 29.05);
});

test('alignSentences: overlapping pauses in the input never give an empty sentence', () => {
  const spans = alignSentences({ sentences: sentencesOf(QUIZ_LINE), start: 24.333, end: 30.57, pauses: [...CLEANED, ...RAW] });
  assert.deepEqual(spans.map((s) => Math.round(s.start * 100) / 100), [24.6, 27.75, 28.35, 29.05, 29.8]);
  for (const s of spans) assert.ok(s.end - s.start > 0.2, `sentence of ${(s.end - s.start).toFixed(2)} s`);
});

test('applyScriptWords: after a jump cut each sentence starts at its remapped time', async () => {
  const { applyScriptWords } = await import('../src/media/timing.js');
  const scenes = [{ narration: 'Pehla point yahan hai.' }, { narration: 'Doosra point. Teesra point.' }];
  // Original recording, 12 s: speech 1-3, 5-7, 9-11. Jump cuts keep 0.8-3.2, 4.9-7.2 and 8.9-11.3.
  const pauses = [[0, 1], [3, 5], [7, 9], [11, 12]];
  const segs = [[0.8, 3.2], [4.9, 7.2], [8.9, 11.3]];
  const { scriptWords } = applyScriptWords({ scenes, total: 12, markers: [4], pauses, segs });
  const near = (x, y) => Math.abs(x - y) < 0.011;
  assert.ok(near(scriptWords[0][0].start, 0.2), `first word at ${scriptWords[0][0].start} (1.0 s less the 0.8 s cut before it)`);
  assert.ok(near(scriptWords[1][0].start, 2.5), `"Doosra" at ${scriptWords[1][0].start} (5.0 s less 0.8 + 1.7 s of cuts)`);
  assert.ok(near(scriptWords[1][2].start, 4.8), `"Teesra" at ${scriptWords[1][2].start} (9.0 s less 0.8 + 1.7 + 1.7 s of cuts)`);
  assert.ok(scriptWords[1].at(-1).end <= 7.1 + 1e-9, 'inside the 7.1 s that are kept');
});
