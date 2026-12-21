// shot-gate.test.mjs - P06 "shot profile": R5 the measured gate with profile 'shot' (synthetic ffmpeg clips, 1080x1920, a few seconds: no browser), R6 how render.mjs
// wires the profile (the pure decision, a --dry-run, and the call sites). The shot numbers are read from bar-shot.mjs (frozen 21 Dec from the first measured render),
// so a later change of those numbers does not break these tests: they test the mechanism, not the values (only the two guard asserts in the "never stricter" test pin their ranges).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { FFMPEG } from '../../src/reels/engine/lib/paths.mjs';
import { loadSpec, pageSpec } from '../../src/reels/engine/lib/spec.mjs';
import { gateSegment, barHash } from '../../src/reels/engine/lib/gate.mjs';
import { BAR } from '../../src/reels/engine/bar.mjs';
import { run, tool, arena, RUNNER, DEMO } from './helpers/v13.mjs';
import { makeTmp } from './helpers/tmpdir.mjs';
import { APP_SPEC, appRaw, shotCopy } from './helpers/shot.mjs';

const TMP = makeTmp(test, 'shot-gate-');
const PAPER = 'color=c=0xECE8DF:s=1080x1920:r=30';
// a dark box sweeping left-right through the hero band only: margins stay paper, the bottom-right (presenter zone) never moves
const MOVING = (d) => `${PAPER}:d=${d}[bg];color=c=0x202020:s=400x600:r=30:d=${d}[box];[bg][box]overlay=x='60+abs(mod(t*800,800)-400)':y=450`;
// a small box drifting slowly under temporal noise: the quiet-but-living level of a hero3d shot (measured 21 Dec: grain alone 0.45-0.64, the hero3d render 0.77); measures 0.5 here
const QUIET = (d) => `${PAPER}:d=${d}[bg];color=c=0x202020:s=100x100:r=30:d=${d}[box];[bg][box]overlay=x='500+t*40':y=900,noise=alls=10:allf=t`;
const made = new Map();
function clip(name, graph) {
  if (!made.has(name)) {
    const f = path.join(TMP, name);
    const r = spawnSync(FFMPEG, ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', graph, '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '20', '-pix_fmt', 'yuv420p', f]);
    assert.equal(r.status, 0, String(r.stderr));
    made.set(name, f);
  }
  return made.get(name);
}
const ps = pageSpec(loadSpec(APP_SPEC));
const gate = (file, dur, extra = {}) => gateSegment({ file, from: 0, ps, dur, ...extra });
const checks = (g) => g.failures.map((f) => f.check);
const shotBar = async () => (await import('../../src/reels/engine/bar-shot.mjs')).SHOT_BAR;

test('R5 a moving paper clip with nothing at the bottom right passes the shot gate; the reel gate fails it on presenter-frozen and presenter-row', () => {
  const f = clip('moving3.mp4', MOVING(3));
  const s = gate(f, 3, { profile: 'shot' });
  assert.deepEqual(s.failures, [], `shot gate: ${JSON.stringify(s.failures)}`);
  const reel = checks(gate(f, 3));
  for (const c of ['presenter-frozen', 'presenter-row']) assert.ok(reel.includes(c), `${c} missing in the reel gate [${reel}]`);
});

test('R5 a frozen clip fails the shot gate on motion-mean and still-run, with the SHOT floors, and never on a presenter check', async () => {
  const g = gate(clip('frozen3.mp4', `${PAPER}:d=3`), 3, { profile: 'shot' });
  const c = checks(g);
  for (const k of ['motion-mean', 'still-run']) assert.ok(c.includes(k), `${k} missing in [${c}]`);
  assert.deepEqual(c.filter((k) => /^presenter/.test(k)), [], 'a shot has no presenter');
  const B = await shotBar();
  assert.match(g.failures.find((f) => f.check === 'still-run').msg, new RegExp(`\\(max ${B.stillRunMaxS} s\\)`));
  assert.match(g.failures.find((f) => f.check === 'motion-mean').msg, new RegExp(`< ${B.motionMean}$`));
});

test('R5 a quiet but living clip (motion about 0.5, grain level) passes the shot gate and fails the reel gate on motion-mean', () => {
  const f = clip('quiet3.mp4', QUIET(3));
  const s = gate(f, 3, { profile: 'shot' });
  assert.deepEqual(s.failures, [], `shot gate: ${JSON.stringify(s.failures)}`);
  assert.ok(s.metrics.motionMean > 0.3 && s.metrics.motionMean < 1, `the clip must sit at the grain level, got ${s.metrics.motionMean}`);
  assert.ok(checks(gate(f, 3)).includes('motion-mean'), 'the reel gate must still fail it');
});

test('R5 a window of 1-4 frames (the tail of a shot of 8.03-8.13 s) has no motion steps: it is not failed on motion-mean, alone or joined to the 8 s window before it', () => {
  const first = gate(clip('quiet8a.mp4', QUIET(3)), 3, { profile: 'shot' });
  for (const n of [1, 2, 3, 4]) {
    const f = clip(`tail${n}.mp4`, QUIET(n / 30));
    for (const extra of [{ from: 8 }, { from: 3, prev: first }]) {
      const g = gate(f, n / 30, { profile: 'shot', ...extra });
      assert.deepEqual(g.failures, [], `${n} frame tail ${JSON.stringify(Object.keys(extra))}: ${JSON.stringify(g.failures)}`);
    }
  }
});

test('R5 the by-hand gate CLI judges a shot spec with the shot profile: a moving clip passes (exit 0), no presenter check fires', async () => {
  const r = await run(tool('gate-segment.mjs'), [clip('moving3.mp4', MOVING(3)), '--spec', APP_SPEC]);
  assert.equal(r.code, 0, r.out + r.err);
  assert.doesNotMatch(r.out, /FAIL presenter/);
  assert.match(r.out, /GATE OK/);
});

test('R5 a 14.5 s clip without cuts passes the shot gate (no rolling changes/min) and fails the reel gate on changes-per-min; the shot metrics are still recorded', () => {
  const f = clip('moving14.mp4', MOVING(14.5));
  const s = gate(f, 14.5, { profile: 'shot' });
  assert.deepEqual(s.failures, [], `shot gate: ${JSON.stringify(s.failures)}`);
  for (const k of ['motionMean', 'motionLow2s', 'longestStillS']) assert.equal(typeof s.metrics[k], 'number', `metrics.${k}`);
  assert.ok(checks(gate(f, 14.5)).includes('changes-per-min'), 'the reel gate must still fail this clip on changes/min');
});

test('R5 a black clip fails the shot gate: black frame at 0 s and background luma outside the paper range', () => {
  const g = gate(clip('black3.mp4', 'color=c=black:s=1080x1920:r=30:d=3'), 3, { profile: 'shot' });
  assert.deepEqual(checks(g).filter((k) => /^presenter/.test(k)), [], 'a shot has no presenter');
  const blank = g.failures.find((f) => f.check === 'blank-frame'), luma = g.failures.find((f) => f.check === 'luma');
  assert.ok(blank && blank.t === 0 && /black/.test(blank.msg), JSON.stringify(g.failures));
  assert.ok(luma && /outside 0\.82-0\.95/.test(luma.msg), JSON.stringify(g.failures));
});

test('R5 text boxes of a shot: headline-lines, headline-orphan and presenter-scale are not checked; an overflowing text still fails', () => {
  const rep = { time: 1.2, headlineLines: [['a', 'b', 'c'], ['d', 'e', 'f'], ['g']], pose: 'rest', presenter: { ok: false, s: 0.5 },
    boxes: [{ name: 'label-x', kind: 'text', x: 100, y: 500, w: 120, h: 30, font: 30, vis: true, ovf: true }] };
  const f = clip('moving3.mp4', MOVING(3)), at = (g) => g.failures.filter((x) => x.t === 1.2).map((x) => x.check).sort();
  assert.deepEqual(at(gate(f, 3, { profile: 'shot', reports: [rep] })), ['text-overflow']);
  assert.deepEqual(at(gate(f, 3, { reports: [rep] })), ['headline-lines', 'headline-orphan', 'presenter-scale', 'text-overflow']);
});

test('R5 the shot floors are never stricter than the reel ones (a lighter check set), and barHash(profile) is the old value without a profile', async () => {
  const B = await shotBar();
  assert.ok(B.motionMean <= BAR.motionMean && B.stillRunMaxS >= BAR.stillRunMaxS, JSON.stringify(B));
  assert.ok(B.motionMean > 0 && B.motionMean < 0.45, `the shot motion floor ${B.motionMean} must stay under the measured grain-only level (0.45), or a living shot fails its gate`);
  assert.ok(B.stillRunMaxS > 0.5, `the shot still-run limit ${B.stillRunMaxS} s must stay above the measured hero3d longest still run (0.5 s)`);
  assert.equal(barHash(null), barHash());
  assert.notEqual(barHash('shot'), barHash());
  assert.equal(barHash('shot'), barHash('shot'));
});

// ---- M1 (P06 Codex review): short windows (--seg 0.5) must not hide a frozen shot: the still run is carried from window to window ----
// a dark box that never moves on paper: not blank (std well above the blank floor), no motion at all (no grain here, so nothing but the picture is measured)
const FROZEN = (d) => `${PAPER}:d=${d}[bg];color=c=0x202020:s=400x600:r=30:d=${d}[box];[bg][box]overlay=x=300:y=450`;
/** n consecutive windows of windowS seconds of one clip, each gated with the previous window's series as render.mjs hands it over (prevSeries: motion, mz, last, and the carried still run) */
function chain(file, n, windowS) {
  const out = []; let prev = null;
  for (let k = 0; k < n; k++) {
    const g = gate(file, windowS, { profile: 'shot', from: k * windowS, prev });
    out.push(g); prev = { motion: g.motion, mz: g.mz, last: g.last, stillIn: g.stillIn };
  }
  return out;
}

test('M1 a frozen, non-blank shot cut into 0.5 s (or 0.3 s) windows fails on still-run as soon as the total frozen length passes the shot limit; the first window alone does not', async () => {
  const B = await shotBar();
  for (const windowS of [0.5, 0.3]) {
    const gs = chain(clip(`frozen-w${windowS}.mp4`, FROZEN(windowS)), 12, windowS), first = gs.findIndex((g) => checks(g).includes('still-run'));
    assert.deepEqual(gs.flatMap((g) => g.failures.filter((f) => f.check !== 'still-run')), [], `window ${windowS}: only the still run may fail (the clip is not blank, the short windows skip the motion mean)`);
    assert.ok(first > 0, `window ${windowS}: the first window is only ${windowS} s of freeze, it must pass (first failing window ${first})`);
    assert.ok((first + 1) * windowS >= B.stillRunMaxS && (first + 1) * windowS <= B.stillRunMaxS + windowS + 0.2, `window ${windowS}: failed at window ${first} = ${(first + 1) * windowS} s of freeze, the limit is ${B.stillRunMaxS} s`);
    assert.ok(gs.slice(first).every((g) => checks(g).includes('still-run')), 'once frozen for longer than the limit, every later window fails too');
  }
});

test('M1 the same frozen clip in one window fails too (any window size), and a moving clip cut into 0.5 s windows never fails the still run', () => {
  assert.ok(checks(gate(clip('frozen-box3.mp4', FROZEN(3)), 3, { profile: 'shot' })).includes('still-run'));
  const moving = chain(clip('moving-w0.5.mp4', MOVING(0.5)), 8, 0.5);
  assert.deepEqual(moving.flatMap((g) => g.failures), [], 'a living shot is never failed by the carried run');
});

test('M1 a window gated alone (no previous window) is judged as before: the carried still run starts at 0', () => {
  const g = gate(clip('frozen-w0.5.mp4', FROZEN(0.5)), 0.5, { profile: 'shot' });
  assert.equal(g.stillIn, 0);
  assert.deepEqual(checks(g), []);
});

test('M1 render.mjs hands the carried still run on from window to window and stores it in the manifest of a shot window only', () => {
  const src = fs.readFileSync(path.join(RUNNER, 'render.mjs'), 'utf8');
  assert.match(src, /stillIn: p\.man\.stillIn/, 'prevSeries passes the carried run');
  assert.match(src, /\.\.\.\(profile \? \{ stillIn: g\.stillIn \} : \{\}\)/, 'the manifest of a shot window stores it; a reel window is unchanged');
});

// ---- M2 (P06 Codex review): a KNOWN LIMIT, pinned. An empty paper gradient whose brightness alternates by a few RGB levels (no object, no camera, no grain) has motion above the shot floor ----
// because the motion measure counts a whole-frame brightness change as movement. A brightness-invariant measure was tried (subtract each frame's mean luma before differencing, and the content
// series mz of lib/series.mjs): on synthetic clips it did NOT separate the flicker (mean-subtracted motion 0.14-0.26 after H.264, mz 0.057) from the grain-level living clip with any margin
// (0.51 and 0.044, floor 0.3), and no real hero3d / repair3d render was available to prove the real numbers stay above a floor with margin. So the gate is NOT changed (barHash and the reel numbers
// stay as they are); this test records today's behaviour so that a later gate change has to update it and BAR.md together. See BAR.md, shot profile, "known limits".
const GRADIENT = (d) => `gradients=s=1080x1920:c0=0xF2EEE5:c1=0xDDD8CF:x0=0:y0=0:x1=0:y1=1920:r=30:d=${d}:seed=1:speed=0`;           // seed + speed 0: ffmpeg's default gradient is random and drifts, the same clip every run is the point
const FLICKER = (d) => `${GRADIENT(d)},eq=brightness='0.0078*mod(floor(t*10),2)':eval=frame`;

test('M2 KNOWN LIMIT (pinned): an empty paper gradient that only flickers in brightness passes the shot gate today (documented in BAR.md); the same gradient without the flicker is still frozen and fails', async () => {
  const B = await shotBar();
  const g = gate(clip('flicker8.mp4', FLICKER(8)), 8, { profile: 'shot' });
  assert.deepEqual(g.failures, [], `if this fails the gate has changed: update BAR.md (shot, known limits) and this test together. ${JSON.stringify(g.failures)}`);
  assert.ok(g.metrics.motionMean >= B.motionMean, `brightness alone reads as motion ${g.metrics.motionMean} (floor ${B.motionMean})`);
  const still = gate(clip('gradient8.mp4', GRADIENT(8)), 8, { profile: 'shot' });
  assert.ok(checks(still).includes('motion-mean') && checks(still).includes('still-run'), `the unflickered gradient must fail: ${checks(still)}`);
});

// ---- R6: render.mjs wiring (no browser: render.mjs cannot be imported, it runs on load) ----
const json = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));

test('R6 renderProfile: a shot gets profile shot and the hide list; a reel gets none; every hide key exists in page/engine.js', async () => {
  const { renderProfile, SHOT_HIDE } = await import('../../src/reels/engine/lib/shot-profile.mjs');
  assert.deepEqual(renderProfile(appRaw()), { profile: 'shot', hide: SHOT_HIDE });
  assert.equal(SHOT_HIDE, (await shotBar()).hide, 'the hide list is a shot-bar number: barHash("shot") covers it, a changed list never reuses old windows');
  assert.deepEqual(renderProfile(json(DEMO)), { profile: null, hide: '' });
  const css = /const HIDE_CSS = \{([^}]*)\}/.exec(fs.readFileSync(path.join(RUNNER, 'page', 'engine.js'), 'utf8'))[1];
  for (const k of SHOT_HIDE.split(',')) assert.match(css, new RegExp(`\\b${k}: '`), `hide key ${k}`);
  for (const k of ['pres', 'head', 'strip']) assert.ok(SHOT_HIDE.split(',').includes(k), `${k} must be hidden`);
  assert.ok(!SHOT_HIDE.split(',').includes('grain'), 'the grain overlay stays (part of the look)');
});

test('R6 render.mjs --dry-run names the shot profile for a shot spec and says nothing for a reel', async (t) => {
  const a = arena(t), S = shotCopy(t);
  const shotRun = await run(tool('render.mjs'), [S.file, '--dry-run', '--scratch', a.scratch], a.env);
  assert.equal(shotRun.code, 0, shotRun.out + shotRun.err);
  assert.match(shotRun.out, /SHOT profile/);
  const reelRun = await run(tool('render.mjs'), [DEMO, '--dry-run', '--scratch', a.scratch], a.env);
  assert.equal(reelRun.code, 0, reelRun.out + reelRun.err);
  assert.doesNotMatch(reelRun.out, /SHOT profile/);
});

test('R6 render.mjs passes the profile to the bar hash, the session (hide) and the gate, and skips the rolling recheck for a shot', () => {
  const src = fs.readFileSync(path.join(RUNNER, 'render.mjs'), 'utf8');
  assert.match(src, /renderProfile\(/);
  assert.match(src, /barHash\(profile\)/);
  assert.match(src, /withSession\(S, \{[^}]*?\bhide\b/);
  assert.match(src, /gateSegment\(\{[^}]*?\bprofile\b/);
  assert.match(src, /gateMode === 'on' && !profile/);
});
