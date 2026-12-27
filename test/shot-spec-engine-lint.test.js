// P06 shot profile, app side: the one-shot spec the app writes (spec-from-line.js + write-spec.js) must be a shot the vendored engine accepts, and the numbers the two sides copy
// from each other (fps, size, seconds, hero letters) must not drift. Light: no browser, no FFmpeg. The engine modules are imported inside the tests (they read their settings at import).
import './helpers.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { SHOT_SECONDS, specFromLine } from '../src/reels/spec-from-line.js';
import { writeShotSpec } from '../src/reels/write-spec.js';

const plain = (v) => JSON.parse(JSON.stringify(v));
const make = (narration, seconds, brand) => specFromLine({ line: { lineId: 's1', narration }, timing: { seconds }, ...(brand ? { brand } : {}) });
const sandbox = () => fs.mkdtempSync(path.join(process.env.ASM_TEST_RUN_DIR || os.tmpdir(), 'shot-lint-'));

/** write the shot the way the app does, then load it with the engine */
async function written(root, narration, seconds, n) {
  const { loadSpec } = await import('../src/reels/engine/lib/spec.mjs');
  const { spec, files } = make(narration, seconds);
  const { specFile } = writeShotSpec({ root, contentId: 'c1', lineId: `s${n}`, specName: 'shot.spec.json', spec, files });
  return { S: loadSpec(specFile), spec };
}

test('the numbers the app writes are the numbers of the engine shot profile (bar-shot.mjs)', async () => {
  const { SHOT_BAR } = await import('../src/reels/engine/bar-shot.mjs');
  const { spec } = make('The biggest UPI saving is hidden in plain sight.', 6.04);
  assert.equal(spec.fps, SHOT_BAR.fps);
  assert.deepEqual(plain(spec.size), plain(SHOT_BAR.size));
  assert.deepEqual([SHOT_SECONDS.min, SHOT_SECONDS.max], [SHOT_BAR.minDurS, SHOT_BAR.maxDurS]);
  assert.equal(spec.beats.length, 1);
  assert.equal(spec.beats[0].theme, 'paper');
});

test('a shot of every kind of length the app can write is written, recognised and linted as a shot by the engine, with no error (with and without the 8 s window range)', async () => {
  const { lintSpec } = await import('../src/reels/engine/lib/lint.mjs');
  const { isShotSpec, renderProfile } = await import('../src/reels/engine/lib/shot-profile.mjs');
  const root = sandbox();
  try {
    let n = 0;
    // 1 and 15 s = the limits; 8.0333 / 8.1 s = a 1-4 frame tail window after the first 8 s window; 6.04 = the usual case
    for (const seconds of [0.2, 1, 3.5, 6.04, 8, 8.0333, 8.1, 8.15, 14.99, 15]) {
      const { S, spec } = await written(root, 'The biggest UPI saving is hidden in plain sight.', seconds, ++n);
      assert.equal(isShotSpec(S.raw), true, `${seconds} s: not recognised as a shot`);
      assert.equal(renderProfile(S.raw).profile, 'shot', `${seconds} s`);
      assert.deepEqual(lintSpec(S).errors, [], `${seconds} s (duration ${spec.duration})`);
      assert.deepEqual(lintSpec(S, { range: [0, Math.min(8, spec.duration)] }).errors, [], `${seconds} s, range`);
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ---- P07 C3: the repair3d spec the app writes (action 'repair') must lint clean for any contact time (SHOT-SEAT: on the frame grid, a rendered frame) ----

/** a repair shot written the way the app does, then loaded by the engine */
async function writtenRepair(root, seconds, n, extra = {}) {
  const { loadSpec } = await import('../src/reels/engine/lib/spec.mjs');
  const { spec, files } = specFromLine({ line: { lineId: `s${n}`, narration: 'The biggest saving is hidden in plain sight.' }, timing: { seconds }, action: 'repair', ...extra });
  const { specFile } = writeShotSpec({ root, contentId: 'c1', lineId: `s${n}`, specName: 'shot.spec.json', spec, files });
  return { S: loadSpec(specFile), spec };
}

test('a repair3d shot with any contact time the app can be given (off the frame grid, at the edges, out of the shot) is recognised and linted as a shot with no error', async () => {
  const { lintSpec } = await import('../src/reels/engine/lib/lint.mjs');
  const { isShotSpec, renderProfile, matchesShotTemplate } = await import('../src/reels/engine/lib/shot-profile.mjs');
  const root = sandbox();
  try {
    let n = 0;
    for (const seatT of [2.11, 2.5, 8.99, 1 / 3, 0.0001, 0, -4, 9, 9.5, 1000, 4.016666, undefined]) {
      const { S, spec } = await writtenRepair(root, 9, ++n, seatT === undefined ? {} : { seatT });
      const seat = spec.beats[0].params.seatT;
      assert.equal(isShotSpec(S.raw), true, `${seatT}: not recognised as a shot`);
      assert.equal(renderProfile(S.raw).profile, 'shot', `${seatT}`);
      assert.equal(matchesShotTemplate(fs.readFileSync(path.join(S.dir, 'scenes', 'repair.js'), 'utf8')), 'repair3d', `${seatT}: the scene is the repair3d template`);
      assert.deepEqual(lintSpec(S).errors, [], `${seatT} -> ${seat}`);
      assert.deepEqual(lintSpec(S, { range: [0, 8] }).errors, [], `${seatT} -> ${seat}, range`);
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a repair3d shot of every length the app can write lints clean, with the default and with a late contact time', async () => {
  const { lintSpec } = await import('../src/reels/engine/lib/lint.mjs');
  const root = sandbox();
  try {
    let n = 0;
    for (const seconds of [0.2, 1, 3.5, 6.04, 8, 8.0333, 8.1, 14.99, 15]) {
      for (const extra of [{}, { seatT: seconds - 0.001 }, { seatT: seconds / 2 + 0.013 }]) {
        const { S, spec } = await writtenRepair(root, seconds, ++n, extra);
        assert.equal(typeof spec.beats[0].params.seatT, 'number', `${seconds} s: a repair has its contact time`);
        assert.deepEqual(lintSpec(S).errors, [], `${seconds} s ${JSON.stringify(extra)} (duration ${spec.duration}, seat ${spec.beats[0].params.seatT})`);
      }
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('whatever the line says, the hero word the app picks (1-8 Latin letters, never a number) and the colour pass the engine shot lint', async () => {
  const { lintSpec } = await import('../src/reels/engine/lib/lint.mjs');
  const root = sandbox();
  try {
    let n = 0;
    for (const narration of ['Extraordinarily significant WhatsApp improvements', '10x faster with UPI in 2026', 'GPT aaya hai', 'ab CD', 'Naya YouTube feature aaya hai, ₹500 bachao', 'Unbelievable iPhone', 'Tool 5 of Gemini']) {
      const { S, spec } = await written(root, narration, 5, ++n);
      assert.match(spec.beats[0].params.hero, /^[A-Z]{1,8}$/, narration);
      assert.deepEqual(lintSpec(S).errors, [], narration);
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('the scene the app writes is the engine hero3d template (the shot lint compares them), whatever its line endings', async () => {
  const { matchesShotTemplate } = await import('../src/reels/engine/lib/shot-profile.mjs');
  const root = sandbox();
  try {
    const { S } = await written(root, 'The biggest UPI saving.', 5, 1);
    const text = fs.readFileSync(path.join(S.dir, 'scenes', 'shot.js'), 'utf8');
    assert.equal(matchesShotTemplate(text), 'hero3d');
    assert.equal(matchesShotTemplate(text.replace(/\r?\n/g, '\r\n')), 'hero3d');
    assert.equal(matchesShotTemplate(text.replace(/\r?\n/g, '\n') + '// changed\n'), null);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('an object shot the app writes is the engine model3d template as it ships, and lints clean for every object of the engine list', async () => {
  const { lintSpec } = await import('../src/reels/engine/lib/lint.mjs');
  const { matchesShotTemplate, isShotSpec } = await import('../src/reels/engine/lib/shot-profile.mjs');
  const { OBJECT_IDS } = await import('../src/reels/engine/lib/object-pick.mjs');
  const { loadSpec } = await import('../src/reels/engine/lib/spec.mjs');
  const root = sandbox();
  try {
    let n = 0;
    for (const model of OBJECT_IDS) {
      const { spec, files } = specFromLine({ line: { lineId: `s${++n}`, narration: 'Aaj deadline hai.' }, timing: { seconds: 5 }, action: 'object', model });
      const { specFile } = writeShotSpec({ root, contentId: 'c1', lineId: `s${n}`, specName: 'shot.spec.json', spec, files });
      const S = loadSpec(specFile);
      assert.equal(matchesShotTemplate(fs.readFileSync(path.join(S.dir, 'scenes', 'object.js'), 'utf8')), 'model3d');
      assert.equal(isShotSpec(S.raw), true, model);
      assert.deepEqual(lintSpec(S).errors, [], model);
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
