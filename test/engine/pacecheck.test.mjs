// pacecheck.test.mjs - P1.2: the measuring maths (hook frames with the dark-safe spread, loop seam, IG zones, head box), the stage-pace wrapper (a crashed or
// silent tool is an ERROR = a FAIL row, never a pass), parity of the node ports with the pinned Python snapshots (vendor-stage/qc/hook.py, loop.py) on a
// generated video, and pace-check.mjs end to end (a crashing stage-pace -> qc2_flags; a missing or empty video refused).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { W, H, BAND, INK_X, ink, bandStd, hookFrames, loopSeam, splitFrames, runStagePace, paceRows, igHits, headBox, poseHeadBox, inZone } from '../../src/reels/engine/lib/qcv2.mjs';
import { measure, gateRows } from '../../src/reels/engine/pace-check.mjs';
import { decodeRaw } from '../../src/reels/engine/lib/ff.mjs';
import { PY, FFMPEG } from '../../src/reels/engine/lib/paths.mjs';
import { loadFixture } from './helpers.mjs';
import { makeTmp } from './helpers/tmpdir.mjs';
import { run, result, tool, DEMO, RUNNER } from './helpers/v13.mjs';

const frame = (v) => new Uint8Array(W * H).fill(v);
const paint = (fr, v, [x0, y0, x1, y1]) => { const f = fr.slice(); for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) f[y * W + x] = v; return f; };
const PAPER = 234, OBJ = [80, 120, 190, 240];                       // an object in the middle of the band (analysis px)

test('ink: blank paper reads 0, an object in the band reads its share; bandStd is 0 on a flat frame', () => {
  assert.equal(ink(frame(PAPER)), 0);
  const f = paint(frame(PAPER), 30, OBJ);
  const share = ((OBJ[2] - OBJ[0]) * (OBJ[3] - OBJ[1])) / ((INK_X[1] - INK_X[0]) * (BAND[1] - BAND[0]));
  assert.ok(Math.abs(ink(f) - share) < 1e-9);
  assert.equal(bandStd(frame(10)), 0);
  assert.ok(bandStd(paint(frame(10), 200, OBJ)) > 8);
});

test('hookFrames on paper: object in frame 0 + motion by 0.067 s passes; a blank first frame and no motion fail', () => {
  const a = paint(frame(PAPER), 30, OBJ), b = paint(frame(PAPER), 30, [OBJ[0] + 6, OBJ[1], OBJ[2] + 6, OBJ[3]]);
  const ok = hookFrames([a, a, b, b], { fps: 30 });
  assert.deepEqual(ok.ok, { frame0: true, motion: true, never_empty: true }); assert.equal(ok.motion_t, 0.067);
  const bad = hookFrames([frame(PAPER), frame(PAPER), frame(PAPER)], { fps: 30 });
  assert.deepEqual(bad.ok, { frame0: false, motion: false, never_empty: false }); assert.equal(bad.motion_t, null); assert.equal(bad.first_empty_t, 0);
});

test('hookFrames on dark beats uses the luma spread: an empty dark band fails, a lit object passes (ink alone would not tell)', () => {
  const dark = frame(12), lit = paint(frame(12), 210, OBJ), lit2 = paint(frame(12), 210, [OBJ[0] + 8, OBJ[1], OBJ[2] + 8, OBJ[3]]);
  const ok = hookFrames([lit, lit2], { fps: 30, themes: ['dark', 'dark'] });
  assert.equal(ok.theme0, 'dark'); assert.ok(ok.ok.frame0 && ok.ok.never_empty && ok.ok.motion);
  const empty = hookFrames([dark, dark], { fps: 30, themes: ['dark', 'dark'] });
  assert.ok(!empty.ok.frame0 && !empty.ok.never_empty);
});

test('hookFrames refuses fewer than 2 frames and a bad fps', () => {
  assert.throws(() => hookFrames([frame(1)], { fps: 30 }), /fewer than 2/);
  assert.throws(() => hookFrames([], { fps: 30 }), /fewer than 2/);
  assert.throws(() => hookFrames([frame(1), frame(1)], { fps: 0 }), /fps/);
});

test('loopSeam: the same frame is 0 (pass), a moved object fails, a wrong size is refused', () => {
  const a = paint(frame(PAPER), 30, OBJ);
  assert.deepEqual(loopSeam(a, a), { band: 0, full: 0, ok: true });
  const s = loopSeam(a, frame(PAPER));
  assert.ok(s.band > 3 && !s.ok);
  assert.throws(() => loopSeam(a, new Uint8Array(10)), /frames needed/);
  assert.equal(splitFrames(Buffer.alloc(W * H * 2 + 5)).length, 2);
});

/** a stand-in for spawnSync: writes `json` to the --json path (or not) and exits with `status` */
const fakeRun = ({ status = 0, json = null, error = null, raw = null }) => (py, args) => {
  if (error) return { error: new Error(error) };
  const out = args[args.indexOf('--json') + 1];
  if (raw !== null) fs.writeFileSync(out, raw); else if (json) fs.writeFileSync(out, JSON.stringify(json));
  return { status, stdout: 'RESULT x', stderr: '' };
};
const GOOD = { max_stage_gap_s: 0.5, dead_share: 0.05, stage_active_share: 0.9, face_moving_share: 0.85, max_stage_gap_at_s: [1, 1.5] };

test('runStagePace: exit 0 or 1 with a full JSON is a measurement; a crash, no JSON, broken JSON, missing keys or a spawn error is an ERROR', (t) => {
  const tmpDir = makeTmp(t, 'sp-');
  const o = { py: 'py', script: 's.py', tmpDir };
  assert.equal(runStagePace('v.mp4', { ...o, run: fakeRun({ status: 0, json: GOOD }) }).status, 'ok');
  assert.equal(runStagePace('v.mp4', { ...o, run: fakeRun({ status: 1, json: { ...GOOD, max_stage_gap_s: 2 } }) }).status, 'ok');
  for (const bad of [{ status: 2, json: GOOD }, { status: 0 }, { status: 0, raw: '{"max_stage' }, { status: 0, json: { dead_share: 0.1 } }, { error: 'ENOENT' }, { status: null, json: GOOD }]) {
    const r = runStagePace('v.mp4', { ...o, run: fakeRun(bad) });
    assert.equal(r.status, 'error', JSON.stringify(bad)); assert.ok(r.error);
  }
  assert.deepEqual(fs.readdirSync(tmpDir), [], 'the temp JSON is removed');
});

test('paceRows: a tool error gives four FAIL rows (never a pass); numbers are judged against bar-v2', () => {
  const e = paceRows({ status: 'error', error: 'boom' });
  assert.equal(e.length, 4); assert.ok(e.every((r) => r.ok === false && r.value === 'not measured' && r.error === 'boom'));
  const ok = paceRows({ status: 'ok', json: GOOD });
  assert.ok(ok.every((r) => r.ok));
  const bad = paceRows({ status: 'ok', json: { ...GOOD, max_stage_gap_s: 1.1, face_moving_share: 0.676 } });
  assert.deepEqual(bad.map((r) => r.ok), [false, true, true, false]);
  assert.equal(bad[3].value, '67.6%');
});

test('gateRows: a failed hook / loop measurement FAILS, the IG row is a warning only', () => {
  const ig = { chrome: [{ name: 'tracker', zone: 'ig-bottom' }], scene: null, hits: 1 };
  const m = { pace: { status: 'ok', json: GOOD }, hook: { error: 'ffmpeg decode failed' }, loop: { error: 'no frame' }, ig };
  const g = gateRows(m);
  assert.equal(g.pass, false); assert.equal(g.toolErrors, 4);
  const okHook = hookFrames([paint(frame(PAPER), 30, OBJ), paint(frame(PAPER), 30, [OBJ[0] + 6, OBJ[1], OBJ[2] + 6, OBJ[3]])], { fps: 30 });
  const g2 = gateRows({ ...m, hook: okHook, loop: { band: 1, full: 2, ok: true } });
  assert.equal(g2.pass, true, 'the IG warning alone does not fail');
  assert.equal(g2.rows.find((r) => r.name === 'ig zones (text)').ok, false);
});

test('measure(): a throwing stage-pace / decoder becomes FAIL rows; a missing video is refused', (t) => {
  const S = loadFixture(), tmp = makeTmp(t, 'm-'), video = path.join(tmp, 'v.mp4');
  fs.writeFileSync(video, 'x');
  const deps = { probe: () => ({ w: 1080, h: 1920, fps: 30, dur: 12 }), stagePace: () => { throw new Error('python died'); }, decode: () => { throw new Error('ffmpeg decode failed'); }, loud: () => ({ lufs: -14, tp: -2 }) };
  const m = measure(video, S, { deps });
  assert.equal(m.pace.status, 'error'); assert.ok(m.hook.error && m.loop.error);
  assert.equal(gateRows(m).pass, false);
  assert.throws(() => measure(path.join(tmp, 'missing.mp4'), S, { deps }), (e) => e.code === 'usage');
  assert.throws(() => measure(video, S, { deps: { ...deps, probe: () => ({ dur: 0 }) } }), (e) => e.code === 'usage');
});

test('igHits: the demo tracker sits in the IG bottom zone; sampled text boxes count, solid boxes do not; no reports = not measured', () => {
  const S = loadFixture();
  const none = igHits(S);
  assert.deepEqual(none.chrome, [{ name: 'tracker', zone: 'ig-bottom' }]); assert.equal(none.scene, null);
  const r = igHits(S, [{ time: 1, boxes: [{ name: 'cap', kind: 'text', x: 100, y: 1500, w: 300, h: 40 }, { name: 'card', kind: 'solid', x: 0, y: 1500, w: 50, h: 50 }, { name: 'rail', kind: 'text', x: 1000, y: 900, w: 60, h: 30 }, { name: 'ok', kind: 'text', x: 100, y: 400, w: 200, h: 40 }] }]);
  assert.deepEqual(r.scene.map((x) => `${x.name}:${x.zone}`), ['cap:ig-bottom', 'rail:ig-rail']); assert.equal(r.hits, 3);
  const off = igHits({ raw: { ...S.raw, beats: S.raw.beats.map((b) => ({ ...b, tracker: false })) } });
  assert.equal(off.chrome.length, 0);
  assert.equal(inZone({ x: 0, y: 1400, w: 10, h: 79 }), null);
});

test('headBox: the rig face metadata -> frame px through the presenter plan (box maths on a fixture rig)', () => {
  const rig = { canvas: { master_origin: [-300, -131], scale: 0.5, face: [445, 263, 210, 75] }, poses: { rest: { face: { cx: 799.5, cy: 470, s: 1 } } } };
  const table = { rest: [295, 114, 806] };
  const b = poseHeadBox('rest', rig, table);
  // canvas centre (549.75, 300.5); plan s 0.88, left 1078 - 806 * 0.88 = 368.72
  const s = 0.88, left = 1078 - 806 * s, w = 1.25 * 210, h = 1.35 * 210;
  assert.ok(Math.abs(b[0] - (left + (549.75 - w / 2) * s)) < 1e-6 && Math.abs(b[1] - (1934 - (808 - (300.5 - 0.6 * h)) * s)) < 1e-6);
  const u = headBox(['rest', 'rest', 'nope'], rig, table);
  assert.equal(u.length, 4); assert.ok(u[0] > 690 && u[0] < 760 && u[1] > 1300 && u[1] < 1400, u.join(','));
  assert.equal(headBox(['nope'], rig, table), null);
});

// ---- real tools: parity with the pinned Python snapshots, and pace-check.mjs end to end ----
function makeVideo(dir) {
  const f = path.join(dir, 'hook.mp4');
  const r = spawnSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', `color=c=0xEAEAEA:s=${W}x${H}:d=2:r=30`, '-vf',
    "drawbox=x='60+30*t':y=110:w=110:h=100:color=0x202020:t=fill,drawbox=x=40:y=250:w=60:h=40:color=0x303030:t=fill:enable='gte(t,1)'", '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '12', f], { encoding: 'utf8' });
  return r.status === 0 ? f : null;
}
const pyOk = () => fs.existsSync(PY) && spawnSync(PY, ['-c', 'import numpy'], { encoding: 'utf8' }).status === 0;

test('parity: the node ports give the numbers of the pinned hook.py / loop.py on a generated video', (t) => {
  if (!pyOk()) { t.skip(`python with numpy not found (${PY}): parity not checked`); return; }
  const tmp = makeTmp(t, 'par-'), video = makeVideo(tmp);
  assert.ok(video, 'ffmpeg made the test video');
  const py = (script) => { const j = path.join(tmp, `${path.basename(script)}.json`); const r = spawnSync(PY, ['-X', 'utf8', path.join(RUNNER, 'vendor-stage/qc', script), video, '--json', j], { encoding: 'utf8' }); assert.equal(r.status ?? 0, 0, r.stderr); return JSON.parse(fs.readFileSync(j, 'utf8')); };
  const ph = py('hook.py'), pl = py('loop.py');
  const VF = `scale=${W}:${H}:flags=area`;
  const nh = hookFrames(splitFrames(decodeRaw(video, VF, 'gray', ['-t', '3'])), { fps: 30 });
  assert.equal(nh.ink0, ph.ink0); assert.equal(nh.ink_min, ph.ink_min); assert.equal(nh.ink_min_t, ph.ink_min_t); assert.equal(nh.motion_t, ph.motion_t); assert.equal(nh.frames, ph.frames);
  const first = splitFrames(decodeRaw(video, VF, 'gray', ['-t', '0.05']))[0], tail = splitFrames(decodeRaw(video, VF, 'gray', ['-ss', (pl.dur - 0.5).toFixed(3)]));
  const nl = loopSeam(first, tail[tail.length - 1]);
  assert.equal(nl.band, pl.band); assert.equal(nl.full, pl.full);
});

test('pace-check.mjs: a crashing stage-pace is qc2_flags with "not measured" pace rows (never a pass); a missing or empty video is refused', async (t) => {
  if (!pyOk()) { t.skip(`python with numpy not found (${PY})`); return; }
  const tmp = makeTmp(t, 'pc-'), video = makeVideo(tmp), crash = path.join(tmp, 'crash.py');
  fs.writeFileSync(crash, 'import sys\nprint("ERROR: simulated crash")\nsys.exit(3)\n');
  const env = { ...process.env, REEL_STAGE_PACE: crash };
  const out = path.join(tmp, 'qc.json');
  const r = await run(tool('pace-check.mjs'), [video, DEMO, '--out', out], env);
  const R = result(r);
  assert.equal(r.code, 1); assert.equal(R.code, 'qc2_flags'); assert.equal(R.ok, false);
  assert.ok(R.qc.toolErrors >= 4, JSON.stringify(R.qc));
  assert.match(r.out, /FAIL {2}pace: face moving +not measured/);
  const qc = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.equal(qc.pass, false); assert.equal(qc.pace.status, 'error');
  const miss = await run(tool('pace-check.mjs'), [path.join(tmp, 'none.mp4'), DEMO], env);
  assert.equal(result(miss).code, 'usage'); assert.notEqual(miss.code, 0);
  const empty = path.join(tmp, 'empty.mp4'); fs.writeFileSync(empty, '');
  const e = await run(tool('pace-check.mjs'), [empty, DEMO], env);
  assert.equal(result(e).code, 'usage'); assert.notEqual(e.code, 0);
});
