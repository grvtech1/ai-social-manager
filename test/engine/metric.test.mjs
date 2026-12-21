// the changes/min metric: same series as muse-eval, the boundary step is not lost, and a global dim / flash cannot count as a change.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { FFMPEG } from '../../src/reels/engine/lib/paths.mjs';
import { lumaSeries, step } from '../../src/reels/engine/lib/series.mjs';
import { changeSpikes, joinSeries } from '../../src/reels/engine/lib/gate.mjs';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'metric-'));
function clip(name, src, vf = 'null') {
  const f = path.join(tmp, name + '.mp4');
  const r = spawnSync(FFMPEG, ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', src, '-vf', `${vf},format=yuv420p`, '-c:v', 'libx264', '-crf', '14', '-preset', 'veryfast', f], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return f;
}
const SRC_A = 'testsrc2=size=360x640:rate=10:duration=3', SRC_B = 'rgbtestsrc=size=360x640:rate=10:duration=3';

test('step(): identical = 0; a contrast change of the whole frame moves m but not mz; new content moves both', () => {
  const a = Uint8Array.from({ length: 1000 }, (_, i) => (i * 37) % 200 + 20);
  assert.deepEqual(step(a, a), { m: 0, mz: 0 });
  const dim = a.map((v) => Math.round(128 + (v - 128) * 0.3));
  const s = step(a, dim);
  assert.ok(s.m > 20 && s.mz < 0.05, JSON.stringify(s));
  const other = Uint8Array.from({ length: 1000 }, (_, i) => (i * 91) % 220 + 10);
  const o = step(a, other);
  assert.ok(o.m > 20 && o.mz > 0.3, JSON.stringify(o));
});

test('changeSpikes: a spike with content counts; a brightness-only spike (m / mz > 300) does not; no mz = old behaviour', () => {
  const m = new Float32Array(40).fill(1); m[10] = 40; m[25] = 40;
  const mz = new Float32Array(40).fill(0.05); mz[10] = 0.8; mz[25] = 0.03;       // 25: 40 / 0.03 = 1333 -> only light changed
  assert.deepEqual(changeSpikes(m, mz), [1.1]);
  assert.deepEqual(changeSpikes(m), [1.1, 2.6]);
});

test('a cut that lands exactly on a segment boundary is counted once the boundary step is joined (and was lost before)', () => {
  const A = lumaSeries(clip('a', SRC_A)), B = lumaSeries(clip('b', SRC_B));
  assert.equal(changeSpikes(A.m, A.mz).length + changeSpikes(B.m, B.mz).length, 0, 'neither half has a cut inside it');
  const lost = joinSeries({ motion: A.m, mz: A.mz }, B);                                   // old behaviour: no last frame of the previous segment
  assert.equal(changeSpikes(lost.motion, lost.mz).length, 0);
  const joined = joinSeries({ motion: A.m, mz: A.mz, last: A.last }, B);
  assert.equal(joined.motion.length, A.m.length + 1 + B.m.length);
  assert.equal(changeSpikes(joined.motion, joined.mz).length, 1, 'the A -> B cut is now a change');
});

test('a grey dip over unchanged content is not a change; the same moment as a real cut is', () => {
  const dip = lumaSeries(clip('dip', SRC_A, "eq=contrast='1-0.85*between(t,1.0,1.1)':eval=frame"));
  const raw = changeSpikes(dip.m), real = changeSpikes(dip.m, dip.mz);
  assert.ok(raw.length >= 1, 'the dip is a big pixel spike for the old detector');
  assert.equal(real.length, 0, `with the content rule it is ignored (${raw} -> ${real})`);
});

const V4 = process.env.REEL_METRIC_V4 || '', ME = process.env.REEL_METRIC_ME || '';           // the finished reel and its muse-eval motion.txt: private review files, named by the caller
test('parity with muse-eval on the finished Bijli v4: identical motion series and the same cuts (skipped when the files are absent)', { skip: !(V4 && ME && fs.existsSync(V4) && fs.existsSync(ME)) && 'set REEL_METRIC_V4 (the finished reel) and REEL_METRIC_ME (its muse-eval motion.txt) to run this parity check' }, () => {
  const s = lumaSeries(V4), me = [...fs.readFileSync(ME, 'utf8').matchAll(/YAVG=([0-9.]+)/g)].map((x) => +x[1]);
  assert.equal(s.m.length, me.length);
  const maxDiff = s.m.reduce((d, v, i) => Math.max(d, Math.abs(v - me[i])), 0);
  assert.ok(maxDiff < 1e-3, `max |engine - muse-eval| = ${maxDiff}`);
  const plain = changeSpikes(s.m), content = changeSpikes(s.m, s.mz);
  assert.equal(plain.length, 71);                                           // exactly what muse-eval reported for v4 (71 cuts = 52.4/min; the old upper-middle median gave 70)
  assert.equal(content.length, plain.length, 'the content rule must not drop a genuine cut of the approved reel');
});
