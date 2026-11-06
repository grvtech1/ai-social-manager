// gate-segment must catch a deliberately frozen segment and a deliberately dark one, and print the first bad timecode.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { FFMPEG } from '../../src/reels/engine/lib/paths.mjs';
import { pageSpec } from '../../src/reels/engine/lib/spec.mjs';
import { gateSegment } from '../../src/reels/engine/lib/gate.mjs';
import { HERE, FIXTURE, loadFixture } from './helpers.mjs';

const TMP = 'C:/tmp/reel-engine-test';
fs.mkdirSync(TMP, { recursive: true });
function clip(name, src) {
  const f = path.join(TMP, name);
  const r = spawnSync(FFMPEG, ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', src, '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '20', '-pix_fmt', 'yuv420p', f]);
  assert.equal(r.status, 0, String(r.stderr));
  return f;
}
const ps = pageSpec(loadFixture());

test('a frozen paper segment fails: frozen run, motion, presenter, with the first timecode', () => {
  const f = clip('frozen.mp4', 'color=c=0xECE8DF:s=1080x1920:r=30:d=6');
  const g = gateSegment({ file: f, from: 0, ps, dur: 6 });
  const checks = g.failures.map((x) => x.check);
  assert.equal(g.ok, false);
  for (const c of ['still-run', 'motion-mean', 'presenter-row', 'presenter-frozen']) assert.ok(checks.includes(c), `${c} missing in ${checks}`);
  const still = g.failures.find((x) => x.check === 'still-run');
  assert.ok(still.t <= 0.2 && /frozen for/.test(still.msg), JSON.stringify(still));
});

test('a black / dark segment fails: black frame at 0.0 s and background luma outside the theme range', () => {
  const f = clip('dark.mp4', 'color=c=black:s=1080x1920:r=30:d=6');
  const g = gateSegment({ file: f, from: 0, ps, dur: 6 });
  const blank = g.failures.find((x) => x.check === 'blank-frame'), luma = g.failures.find((x) => x.check === 'luma');
  assert.ok(blank && blank.t === 0 && /black/.test(blank.msg), JSON.stringify(g.failures));
  assert.ok(luma && luma.t === 0 && /outside 0\.82-0\.95/.test(luma.msg), JSON.stringify(g.failures));
});

test('a paper beat lit in the dark range is caught per beat, not just on the whole clip', () => {
  const f = clip('dim.mp4', 'color=c=0x1a1a22:s=1080x1920:r=30:d=3');
  const g = gateSegment({ file: f, from: 0, ps, dur: 3 });
  assert.ok(g.failures.some((x) => x.check === 'luma' && /b1 \(paper\)/.test(x.msg)), JSON.stringify(g.failures));
});

test('text boxes outside the safe zones / overflowing / too small fail with the report time', () => {
  const f = clip('ok-ish.mp4', 'color=c=0xECE8DF:s=1080x1920:r=30:d=2');
  const rep = { time: 1.2, headlineLines: [['a', 'b', 'c'], ['d', 'e', 'f'], ['g']], pose: 'rest', presenter: { ok: true, s: 0.88 },
    boxes: [{ name: 'label-x', kind: 'text', x: 1000, y: 500, w: 120, h: 30, font: 18, vis: true, ovf: true }, { name: 'headline', kind: 'text', x: 56, y: 112, w: 968, h: 240, font: 68, vis: true }] };
  const g = gateSegment({ file: f, from: 0, ps, dur: 2, reports: [rep] });
  const msgs = g.failures.filter((x) => x.t === 1.2).map((x) => x.check);
  for (const c of ['headline-lines', 'headline-orphan', 'text-overflow', 'text-size', 'safe-zone']) assert.ok(msgs.includes(c), `${c} missing in ${msgs}`);
});

test('the CLI exits 1 and prints the first bad timecode', () => {
  const r = spawnSync(process.execPath, [path.join(HERE, '..', '..', 'src', 'reels', 'engine', 'gate-segment.mjs'), path.join(TMP, 'frozen.mp4'), '--spec', FIXTURE, '--from', '12'], { encoding: 'utf8' });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /GATE FAIL: first bad timecode \d+(\.\d+)? s/);
  fs.rmSync(TMP, { recursive: true, force: true });
});
