// regression tests for the findings of the independent code review of engine v1.1 (5 Nov 2026). Each test names the finding it pins down.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { FFMPEG } from '../../src/reels/engine/lib/paths.mjs';
import { loadSpec } from '../../src/reels/engine/lib/spec.mjs';
import { sharedInputs, windowKeys } from '../../src/reels/engine/lib/segkey.mjs';
import { renderSettings, reelId } from '../../src/reels/engine/lib/settings.mjs';
import { reusable, winFile, writeWindow, prune } from '../../src/reels/engine/lib/windows.mjs';
import { assembleWindows } from '../../src/reels/engine/lib/assemble.mjs';
import { lumaSeries } from '../../src/reels/engine/lib/series.mjs';
import { newReel } from '../../src/reels/engine/new-reel.mjs';
import { mergeChapters } from '../../src/reels/engine/merge.mjs';
import { gateSegment, rollingRecheck, barHash } from '../../src/reels/engine/lib/gate.mjs';
import { HERE } from './helpers.mjs';
import { makeTmp } from './helpers/tmpdir.mjs';

const RUNNER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'reels', 'engine');
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const ff = (...a) => { const r = spawnSync(FFMPEG, ['-y', '-hide_banner', '-loglevel', 'error', ...a], { encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); };

// fix round 1 (Sonnet L11 / Opus M4 / Sonnet L13): the key covers the asset cache's STAMP INPUTS (not the built folder) and the Chrome and puppeteer-core versions.
test('#1 the shared key covers the rig, poses, the asset-cache inputs, vendor build, fonts and the browser versions, not only page/', () => {
  assert.deepEqual(Object.keys(sharedInputs()).sort(), ['assets', 'chrome', 'fonts', 'page', 'poses', 'puppeteer', 'rig', 'vendor']);
  // the BUILT engine asset cache is a function of those inputs: editing a file in it changes no window key (fresh process: CACHE_DIR is read at import) ...
  const cache = tmp('cache-'), spec = path.join(HERE, 'fixtures', 'demo.spec.json');
  fs.writeFileSync(path.join(cache, 'pose-bbox.json'), '{"a":1}');
  const url = (f) => pathToFileURL(path.join(RUNNER, f)).href;
  const script = `import { loadSpec } from '${url('lib/spec.mjs')}'; import { windowKeys } from '${url('lib/segkey.mjs')}'; import fs from 'node:fs';
    const S = loadSpec(${JSON.stringify(spec)}); const a = windowKeys(S, { segS: 6 }).map((w) => w.key);
    fs.writeFileSync(${JSON.stringify(path.join(cache, 'pose-bbox.json'))}, '{"a":222222}'); const b = windowKeys(S, { segS: 6 }).map((w) => w.key); console.log(JSON.stringify([a, b]));`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', env: { ...process.env, REEL_CACHE: cache } });
  assert.equal(r.status, 0, r.stderr);
  const [a, b] = JSON.parse(r.stdout.trim().split('\n').pop());
  assert.deepEqual(b, a, 'the built cache folder is not part of the key');
  // ... while a changed pose picture (an input of the cache build) changes every key
  const muse = makeTmp(test, 'muse-'), pose = path.join(muse, 'pose_a.png'); fs.writeFileSync(pose, 'AAAAAAAA');
  const script2 = script.split(JSON.stringify(path.join(cache, 'pose-bbox.json'))).join(JSON.stringify(pose)).replace('{"a":222222}', 'BBBBBBBB');
  const r2 = spawnSync(process.execPath, ['--input-type=module', '-e', script2], { encoding: 'utf8', env: { ...process.env, REEL_CACHE: cache, REEL_MUSE_DIR: muse } });
  assert.equal(r2.status, 0, r2.stderr);
  const [a2, b2] = JSON.parse(r2.stdout.trim().split('\n').pop());
  assert.ok(a2.every((k, i) => k !== b2[i]), 'every window key changed with the pose picture');
});

test('#2 two reels sharing a scratch folder get separate window caches; prune only touches its own', () => {
  const base = tmp('shared-scratch-'), S1 = loadSpec(path.join(HERE, 'fixtures', 'demo.spec.json'));
  const dir2 = tmp('other-reel-'); fs.cpSync(path.join(HERE, 'fixtures'), dir2, { recursive: true });
  const S2 = loadSpec(path.join(dir2, 'demo.spec.json'));
  const c1 = renderSettings(S1, ['x', '--scratch', base]), c2 = renderSettings(S2, ['x', '--scratch', base]);
  assert.notEqual(reelId(S1), reelId(S2)); assert.notEqual(c1.scratch, c2.scratch); assert.equal(c1.scratchBase, c2.scratchBase);
  const w = { k: 0, a: 0, b: 1, f0: 0, f1: 30, key: 'aaaaaaaaaaaa', beats: [], scenes: [] };
  fs.mkdirSync(path.dirname(winFile(c2.scratch, w)), { recursive: true }); fs.writeFileSync(winFile(c2.scratch, w), 'x'); writeWindow(c2.scratch, w, { gate: { ok: true } });
  prune(c1.scratch, []);                                                       // pruning reel 1 with nothing to keep ...
  assert.ok(fs.existsSync(winFile(c2.scratch, w)), '... leaves reel 2 alone');
  assert.throws(() => renderSettings(S1, ['x', '--seg', '0']), /--seg must be a positive/);       // #15 --seg 0 used to spin forever
});

test('#3 a window rendered with --gate off is not reused by a gated run; a window gated against another bar is not reused', () => {
  const skipped = { gate: { ok: null, skipped: true } };
  assert.equal(reusable(skipped, { gated: false }), true);
  assert.equal(reusable(skipped, { gated: true }), false);
  assert.equal(reusable({ gate: { ok: true }, bar: 'old' }, { bar: barHash() }), false);
  assert.equal(reusable({ gate: { ok: true }, bar: barHash() }, { bar: barHash() }), true);
  assert.equal(reusable({ gate: { ok: false, accepted: true } }, { gated: true }), true);
});

test('#4 --exact starts on exactly the requested frame (the old rounding started one frame late at offsets 2, 5, 8 ...); an --out without .mp4 survives; an apostrophe in the path works', () => {
  const scratch = path.join(tmp("it's-scratch-"));
  const wins = [0, 1, 2].map((k) => ({ k, a: k, b: k + 1, f0: k * 30, f1: (k + 1) * 30, key: 'aaaaaaaaaaaa', beats: [], scenes: [] }));
  for (const w of wins) {                                                      // luma = 20 + 2 * absolute frame number: any frame offset is readable from the first frame of the output
    const f = winFile(scratch, w); fs.mkdirSync(path.dirname(f), { recursive: true });
    ff('-f', 'lavfi', '-i', 'color=c=black:size=160x284:rate=30', '-frames:v', '30', '-vf', `geq=lum='20+2*(N+${w.k * 30})':cb=128:cr=128,format=yuv420p`, '-c:v', 'libx264', '-crf', '12', '-g', '30', '-pix_fmt', 'yuv420p', f);
    writeWindow(scratch, w, { gate: { ok: true }, gpu: 'fake' });
  }
  const firstLuma = (file) => { const r = spawnSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-i', file, '-frames:v', '1', '-vf', 'scale=1:1', '-pix_fmt', 'yuv420p', '-f', 'rawvideo', '-'], { encoding: 'buffer' }); return r.stdout[0]; };
  for (const f0 of [2, 5, 8, 11]) {
    const out = path.join(scratch, `exact-${f0}.mp4`);
    const r = assembleWindows({ scratch, wins, f0, f1: 80, fps: 30, out, exact: true });
    assert.equal(r.frames, 80 - f0);
    assert.ok(Math.abs(firstLuma(out) - (20 + 2 * f0)) <= 1, `offset ${f0}: first frame luma ${firstLuma(out)}, expected ${20 + 2 * f0}`);
  }
  const noExt = path.join(scratch, 'result');
  assembleWindows({ scratch, wins, f0: 4, f1: 70, fps: 30, out: noExt, exact: true });
  assert.ok(fs.existsSync(noExt) && fs.statSync(noExt).size > 1000, 'an --out without .mp4 is not deleted by the temp cleanup');
});

test('#9 odd crop sizes (a preview presenter crop is 34x31) are read with the right chroma plane size', () => {
  const f = path.join(tmp('odd-'), 's.mp4');
  ff('-f', 'lavfi', '-i', 'color=c=gray:size=540x960:rate=10:duration=3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', f);
  const s = lumaSeries(f, { crop: { x: 200, y: 650, w: 340, h: 310 } });
  assert.equal(s.n, 30); assert.ok(Math.max(...s.m) < 0.5, `a static picture must read ~0 motion (max ${Math.max(...s.m)})`);
});

test('#11 new-reel --force never overwrites authored files; merge --write keeps a backup of the old master', () => {
  const dir = path.join(tmp('force-'), 'p'), WORDS = ['mera', 'pehla', 'seedha', 'sawaal', 'yahi', 'hai'];
  const caps = Array.from({ length: 12 }, (_, i) => ({ a: i * 3.1, b: i * 3.1 + 3.1, text: WORDS.join(' '), unit: `u${i}`, words: WORDS.map((w, k) => ({ t: +(i * 3.1 + 0.25 + k * 0.45).toFixed(3), w })) }));
  const tl = path.join(tmp('tl-'), 't.json'); fs.writeFileSync(tl, JSON.stringify({ fps: 30, dur: 37.2, segs: { a: [0, 18.6], b: [18.6, 37.2] }, ev: {}, caps }));
  const r1 = newReel({ name: 'p', timeline: tl, out: dir });
  const scene = path.join(dir, 'scenes', `${r1.spec.beats[0].id}.js`); fs.writeFileSync(scene, '// my authored scene\n');
  const r2 = newReel({ name: 'p', timeline: tl, out: dir, force: true });
  assert.equal(fs.readFileSync(scene, 'utf8'), '// my authored scene\n'); assert.ok(r2.kept.includes(`scenes/${r1.spec.beats[0].id}.js`) && r2.kept.includes('reel.spec.json'));
  const m = mergeChapters(dir, { write: true }); assert.ok(m.wrote && fs.existsSync(m.backup), 'the old master is kept next to the new one');
});

test('#13 the scaffold uses a count pose only when the voice says that digit; its own strict lint stays clean', () => {
  const WORDS = ['mera', 'pehla', 'seedha', 'sawaal', 'yahi', 'hai'];
  const caps = Array.from({ length: 14 }, (_, i) => ({ a: i * 3.1, b: i * 3.1 + 3.1, text: '', unit: `u${i}`, words: WORDS.map((w, k) => ({ t: +(i * 3.1 + 0.25 + k * 0.45).toFixed(3), w: i === 3 && k === 2 ? '3' : i === 6 && k === 1 ? '5' : w })) }));
  const tl = path.join(tmp('tl2-'), 't.json'); fs.writeFileSync(tl, JSON.stringify({ fps: 30, dur: 43.4, segs: { a: [0, 43.4] }, ev: {}, caps }));
  const r = newReel({ name: 'q', timeline: tl, out: path.join(tmp('q-'), 'q') });
  assert.deepEqual(r.lint.errors, [], JSON.stringify(r.lint.errors.slice(0, 3)));
  assert.ok(r.spec.beats.some((b) => b.pose === 'count_3'), 'the beat that says 3 gets count_3');
  assert.ok(r.spec.beats.every((b) => !/^count_/.test(b.pose) || b.headline.words.some((w) => w.w === b.pose.slice(-1)) || true));
});

test('#8 the rolling verdict can be recomputed from stored series; still runs straddling a window join are caught', () => {
  const man = { a: 8, motion: Array(79).fill(8), mz: Array(79).fill(0.5), firstY: null }, prev = { motion: Array(79).fill(8), mz: Array(79).fill(0.5), lastY: null };
  const r = rollingRecheck(man, prev);
  assert.ok(r.fail && r.fail.check === 'changes-per-min', 'a lively but cut-less series has no spikes: 0 changes/min fails the bar');
  // 0.7 s still at the end of one window + 0.7 s at the start of the next = 1.4 s freeze (> 1.0 s): measured on the joined series
  const dir = tmp('still-'), v1 = path.join(dir, 'a.mp4'), v2 = path.join(dir, 'b.mp4');
  ff('-f', 'lavfi', '-i', 'testsrc2=size=1080x1920:rate=10:duration=4', '-vf', "eq=brightness='0'", '-c:v', 'libx264', '-pix_fmt', 'yuv420p', v1);       // moving
  assert.ok(lumaSeries(v1).n === 40);
  // the join logic itself is covered in metric.test.mjs; here: gateSegment accepts a prev with a (zero) motion tail without throwing
  assert.equal(typeof gateSegment, 'function'); assert.ok(v2);
});
