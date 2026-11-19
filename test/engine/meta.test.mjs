// meta.test.mjs - P1.5: reel-meta.json of an R3 render has every column of the Stage META_VERSION 1 row (vendor-stage/core/meta.js) plus engine "r3",
// hero3d_first and fps, and Stage's own scoreboard (vendor-stage/qc/scoreboard.mjs buildBoard) turns it into a row with the pace numbers filled in.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { metaFromR3, META_VERSION } from '../../src/reels/engine/lib/meta.mjs';
import { metaFrom, META_VERSION as STAGE_VERSION } from '../../src/reels/engine/vendor-stage/core/meta.js';
import { paceRows } from '../../src/reels/engine/lib/qcv2.mjs';
import { lintV2 } from '../../src/reels/engine/lib/lint-v2.mjs';
import { loadFixture, variant } from './helpers.mjs';
import { makeTmp } from './helpers/tmpdir.mjs';
import { RUNNER } from './helpers/v13.mjs';

const QC = { pass: false, info: { w: 1080, h: 1920 }, pace: { status: 'ok', json: { max_stage_gap_s: 1.1, dead_share: 0.052, stage_active_share: 0.886, face_moving_share: 0.676 } },
  rows: paceRows({ status: 'ok', json: { max_stage_gap_s: 1.1, dead_share: 0.052, stage_active_share: 0.886, face_moving_share: 0.676 } }), loop: { band: 144.86, full: 155.61, ok: false },
  loudness: { lufs: -14, tp: -3.3 } };

test('the R3 meta has every key of the Stage meta row, the same version, and the R3 extras', () => {
  const S = loadFixture();
  const m = metaFromR3(S, { reelId: 'demo', date: '2026-11-18', qc: QC, lintV2: lintV2(S) });
  assert.equal(META_VERSION, STAGE_VERSION); assert.equal(m.v, 1);
  const stageKeys = Object.keys(metaFrom({ id: 'x', dur: 1, fps: 30 }));
  for (const k of stageKeys) assert.ok(k in m, `missing ${k}`);
  assert.equal(m.engine, 'r3'); assert.equal(m.fps, 30); assert.equal(m.hero3d_first, false);
  assert.equal(m.first_move, 'card'); assert.equal(m.shots, 8); assert.equal(m.stage_gap, 1.1);
  assert.equal(m.gates.rows['pace: dead frames'].value, '5.2%'); assert.equal(m.loudness.ok, true);
  assert.equal(m.hook.ok, false); assert.ok('HOOK-HERO' in m.hook.rows);
});

test('hero3d_first follows beat 0 hero; no qc gives null gates (never a fake pass)', () => {
  const m = metaFromR3(variant((raw) => { raw.beats[0].hero = true; }), { reelId: 'demo' });
  assert.equal(m.hero3d_first, true); assert.deepEqual(m.hero, [{ move: 'card', t: 0 }]);
  assert.equal(m.gates, null); assert.equal(m.loudness, null); assert.equal(m.stage_gap, null);
});

test("Stage's scoreboard (pinned snapshot) reads the R3 row: reel id, dead frames and stage active filled", async (t) => {
  // the snapshot imports ../render/lib.mjs (not copied); load it without that one line, in a temp module
  const src = fs.readFileSync(path.join(RUNNER, 'vendor-stage/qc/scoreboard.mjs'), 'utf8').replace(/^import \{ args \} from '\.\.\/render\/lib\.mjs';\r?\n/m, 'const args = () => ({});\n');
  assert.ok(!src.includes('render/lib.mjs'));
  const f = path.join(makeTmp(t, 'sb-'), 'scoreboard.mjs'); fs.writeFileSync(f, src);
  const { buildBoard } = await import(pathToFileURL(f).href);
  const m = metaFromR3(loadFixture(), { reelId: 'r3-demo', date: '2026-11-18', qc: QC });
  const board = buildBoard([m], [{ reel_id: 'r3-demo', ig_views: '242', ig_skip_rate: '46' }]);
  assert.equal(board.rows.length, 1);
  const row = board.rows[0];
  assert.equal(row.reel_id, 'r3-demo'); assert.equal(row.dead_frames, '5.2%'); assert.equal(row.stage_active, '88.6%');
  assert.equal(row.ig_views, '242'); assert.equal(row.gates_pass, 'FAIL'); assert.equal(row.lufs, -14);
});
