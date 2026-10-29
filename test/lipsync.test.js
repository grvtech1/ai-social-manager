// Lipsync: fuseMouth (Rhubarb + Hindi aligner fusion) and getMouthCues orchestration.
// Port of AI-PopUp-work/presenter/lipsync/fuse.test.mjs + Rhubarb missing / determinism cases.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fuseMouth, getMouthCues } from '../src/presenter/lipsync.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = path.join(here, 'fixtures', 'rhubarb-breach-v3-1.json');

const FPS = 30;
const word = (chars) => ({ units: [{ id: 'u', start: 0, end: 3, score: 0.8, chars }] });
const at = (shapes, t) => shapes[Math.floor(t * FPS)];
const loud = (n) => new Array(n).fill(-20);
const rhubarbAll = (value) => [{ start: 0, end: 3, value }];

// ---------------------------------------------------------------------------
// fuseMouth — four cases ported from fuse.test.mjs
// ---------------------------------------------------------------------------

test('fuseMouth: aligner decides shape; consonants, vowels and f/v come out right', () => {
  const align = word([
    { i: 0, c: 'म', start: 1.0, end: 1.1, score: 0.9 },
    { i: 1, c: 'ा', start: 1.1, end: 1.3, score: 0.9 },
    { i: 2, c: 'फ़', start: 1.3, end: 1.45, score: 0.9 },
    { i: 4, c: 'ी', start: 1.45, end: 1.6, score: 0.9 },
  ]);
  const { shapes } = fuseMouth({ align, rhubarb: rhubarbAll('C'), levels: loud(90), fps: FPS, nFrames: 90 });
  assert.equal(at(shapes, 1.02), 'A');  // म closes the lips
  assert.equal(at(shapes, 1.2), 'D');   // ा wide
  assert.equal(at(shapes, 1.35), 'G');  // फ़ teeth on lip
  assert.equal(at(shapes, 1.5), 'B');   // ी spread
  assert.equal(at(shapes, 0.5), 'C');   // outside the word: Rhubarb fills in
});

test('fuseMouth: bare consonant inside word carries "a"; at word end it does not', () => {
  const align = word([
    { i: 0, c: 'क', start: 1.0, end: 1.2, score: 0.9 },
    { i: 1, c: 'म', start: 1.2, end: 1.4, score: 0.9 },
  ]);
  const { shapes } = fuseMouth({ align, rhubarb: rhubarbAll('X'), levels: loud(90), fps: FPS, nFrames: 90 });
  assert.equal(at(shapes, 1.03), 'B');
  assert.equal(at(shapes, 1.15), 'C');
  assert.equal(at(shapes, 1.3), 'A');
});

test('fuseMouth: silence rests the mouth, quiet open vowel closes one step, lip contacts ≥ 2 frames, H tongue ≤ 2 frames', () => {
  const align = word([
    { i: 0, c: 'आ', start: 1.0, end: 1.3, score: 0.9 },
    { i: 1, c: 'ल', start: 1.3, end: 1.6, score: 0.9 },   // 9 frames of H → capped to 2
    { i: 3, c: 'ब', start: 2.0, end: 2.02, score: 0.9 },  // 1-frame closure → 2 frames
  ]);
  const levels = loud(90);
  for (let f = 30; f < 34; f++) levels[f] = -40;          // quiet start of the vowel
  for (let f = 75; f < 90; f++) levels[f] = -60;          // real silence after 2.5 s
  const { shapes } = fuseMouth({
    align,
    rhubarb: [{ start: 0, end: 2.5, value: 'C' }, { start: 2.5, end: 3, value: 'X' }],
    levels,
    fps: FPS,
    nFrames: 90,
  });
  assert.equal(at(shapes, 1.05), 'C');                    // quiet "aa": D → C
  assert.equal(at(shapes, 1.2), 'D');                     // loud again: wide
  assert.deepEqual(shapes.slice(39, 42), ['H', 'H', 'C']); // H capped after 2 frames
  assert.deepEqual(shapes.slice(60, 62), ['A', 'A']);       // closure extended to 2 frames
  assert.equal(at(shapes, 2.8), 'X');                     // silence
});

test('fuseMouth: low-score characters are ignored but a lip contact (closures ≥ 287 regression) is always kept', () => {
  // closures ≥ 287: even with score < minScore, A (lip closure) is never discarded
  const align = word([
    { i: 0, c: 'आ', start: 1.0, end: 1.3, score: 0.01 },
    { i: 2, c: 'म', start: 2.0, end: 2.1, score: 0.01 },
  ]);
  const { shapes } = fuseMouth({ align, rhubarb: rhubarbAll('E'), levels: loud(90), fps: FPS, nFrames: 90 });
  assert.equal(at(shapes, 1.1), 'E');   // low-score vowel ignored → Rhubarb 'E'
  assert.equal(at(shapes, 2.05), 'A');  // low-score closure KEPT (the regression)
});

// ---------------------------------------------------------------------------
// Rhubarb fixture: full breach v3.1 cues at 30 fps — minimum 287 A/G closures
// ---------------------------------------------------------------------------

test('fuseMouth: rhubarb-only on breach v3.1 fixture produces ≥ 287 A/G closure frames', () => {
  const fixtureRaw = JSON.parse(fs.readFileSync(FIXTURE, 'utf8'));
  const cues = fixtureRaw.mouthCues;
  const dur = fixtureRaw.metadata.duration;
  const nFrames = Math.ceil(dur * FPS);
  const levels = new Array(nFrames).fill(-20);
  const align = { units: [] };
  const { shapes } = fuseMouth({ align, rhubarb: cues, levels, fps: FPS, nFrames });
  const closures = shapes.filter((s) => s === 'A' || s === 'G').length;
  assert.ok(closures >= 287, `expected ≥ 287 A/G closure frames, got ${closures}`);
});

test('fuseMouth: breach v3.1 fixture — 5 sampled frames match expected shapes after H-cap and contact rules', () => {
  const fixtureRaw = JSON.parse(fs.readFileSync(FIXTURE, 'utf8'));
  const cues = fixtureRaw.mouthCues;
  const dur = fixtureRaw.metadata.duration;
  const nFrames = Math.ceil(dur * FPS);
  const levels = new Array(nFrames).fill(-20);
  const align = { units: [] };
  const { shapes } = fuseMouth({ align, rhubarb: cues, levels, fps: FPS, nFrames });
  // Pre-computed values (H capped at 2 frames, contact rules applied):
  assert.equal(shapes[0], 'B');    // t≈0.03 s
  assert.equal(shapes[15], 'F');   // t≈0.5 s
  assert.equal(shapes[30], 'C');   // t≈1.0 s (H at raw Rhubarb, capped to C)
  assert.equal(shapes[105], 'E');  // t≈3.5 s
  assert.equal(shapes[150], 'B');  // t≈5.0 s
});

// ---------------------------------------------------------------------------
// getMouthCues orchestration
// ---------------------------------------------------------------------------

test('getMouthCues: missing Rhubarb path → all X (neutral), no crash, warns', async () => {
  const nFrames = 90;
  const warnings = [];
  const { shapes, source } = await getMouthCues({
    voiceFile: '/nonexistent/voice.wav',
    rhubarbPath: '',   // empty = feature off
    align: { units: [] },
    levels: loud(nFrames),
    fps: FPS,
    nFrames,
    log: (msg) => warnings.push(msg),
  });
  assert.equal(shapes.length, nFrames);
  assert.ok(shapes.every((s) => s === 'X'), 'all shapes are neutral X');
  assert.equal(source, 'neutral');
  assert.ok(warnings.some((w) => /rhubarb/i.test(w)), 'a warning mentions Rhubarb');
});

test('getMouthCues: non-existent Rhubarb exe → neutral mouth without crashing', async () => {
  const nFrames = 60;
  const { shapes } = await getMouthCues({
    voiceFile: '/nonexistent/voice.wav',
    rhubarbPath: '/nonexistent/rhubarb',
    align: { units: [] },
    levels: loud(nFrames),
    fps: FPS,
    nFrames,
    log: () => {},
  });
  assert.equal(shapes.length, nFrames);
  assert.ok(shapes.every((s) => s === 'X'));
});

test('getMouthCues: deterministic — two calls with same inputs produce identical shapes', async () => {
  const nFrames = 90;
  const opts = {
    voiceFile: '/nonexistent/voice.wav',
    rhubarbPath: '',
    align: { units: [] },
    levels: loud(nFrames),
    fps: FPS,
    nFrames,
    log: () => {},
  };
  const a = await getMouthCues(opts);
  const b = await getMouthCues(opts);
  assert.deepEqual(a.shapes, b.shapes);
});
