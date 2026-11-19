// mouthguard.test.mjs - P1.4: the mouth guard catches an empty / wrong cue file and a closed mouth while he talks; it is OFF unless asked (gateFrames without
// `guard` returns exactly the v1.2 fields), and a silent or missing voice is refused, never passed.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mouthGuard, gateFrames, framesFromJson, buildRuns, runsToFrames } from '../../src/reels/engine/lib/mouth.mjs';
import { envelope } from '../../src/reels/engine/lib/ff.mjs';
import { WORK } from '../../src/reels/engine/lib/paths.mjs';
import { RUNNER } from './helpers/v13.mjs';

const FPS = 30;
/** a voice level per 10 ms: talking 0.5-3.5 s and 4.0-6.0 s (syllable pulses), silence elsewhere */
function env(secs = 7) {
  const e = new Float32Array(secs * 100);
  for (let i = 0; i < e.length; i++) { const t = i / 100; if ((t >= 0.5 && t < 3.5) || (t >= 4 && t < 6)) e[i] = 0.05 + 0.2 * Math.abs(Math.sin(Math.PI * 4 * t)); }
  return e;
}
/** a mouth that opens with the voice */
const follows = (e) => Array.from({ length: Math.floor(e.length / (100 / FPS)) }, (_, f) => { const v = e[Math.floor(f * 100 / FPS)]; return v > 0.15 ? 4 : v > 0.01 ? 2 : 0; });
const talkCues = (n) => Array.from({ length: n }, (_, i) => ({ start: 0.5 + i * 0.2, end: 0.7 + i * 0.2, value: 'B' }));

test('a mouth that follows the voice with enough cues passes (no error, no warning)', () => {
  const e = env(), g = mouthGuard(follows(e), { fps: FPS, env: e, cues: talkCues(20) });
  assert.equal(g.ok, true, g.errors.join('; ')); assert.deepEqual(g.warnings, []);
  assert.ok(g.voicedOpen > 0.9 && g.corr > 0.15 && g.cuesPerVoicedS >= 0.5);
});

test('an empty cue list and a closed mouth FAIL (open share and cue count), with a correlation warning', () => {
  const e = env(), fr = new Array(follows(e).length).fill(0);
  const g = mouthGuard(fr, { fps: FPS, env: e, cues: [] });
  assert.equal(g.ok, false);
  assert.ok(g.errors.some((m) => /open mouth/.test(m)) && g.errors.some((m) => /mouth cue/.test(m)));
  assert.ok(g.warnings.some((m) => /correlate/.test(m)));
});

test('too few cues for the voiced time FAIL even when the mouth moves (a cue file of another, shorter voice)', () => {
  const e = env(), g = mouthGuard(follows(e), { fps: FPS, env: e, cues: talkCues(1) });
  assert.equal(g.ok, false); assert.ok(g.errors.some((m) => /mouth cue/.test(m)));
});

test('a mouth frozen half-open (open in pauses too) only WARNS on correlation: open share and cues are fine', () => {
  const e = env(), fr = new Array(follows(e).length).fill(2);
  const g = mouthGuard(fr, { fps: FPS, env: e, cues: talkCues(20) });
  assert.equal(g.ok, true); assert.equal(g.voicedOpen, 1); assert.equal(g.corr, 0);
  assert.equal(g.warnings.length, 1); assert.match(g.warnings[0], /correlate 0.00/);
});

test('a silent or missing voice is refused (FAIL), never a pass', () => {
  const silent = mouthGuard([0, 0, 0, 0], { fps: FPS, env: new Float32Array(400), cues: [] });
  assert.equal(silent.ok, false); assert.match(silent.errors[0], /silent voice/);
  for (const bad of [null, new Float32Array(0)]) { const g = mouthGuard([0, 2], { fps: FPS, env: bad }); assert.equal(g.ok, false); assert.match(g.errors[0], /no voice level/); }
});

test('gateFrames is unchanged without the guard (same keys as v1.2); with it, guard errors join the gate', () => {
  const cues = talkCues(20), fr = runsToFrames(buildRuns(cues, { fps: FPS, nFrames: 210 }));
  const plain = gateFrames(fr, { fps: FPS, cues });
  assert.deepEqual(Object.keys(plain), ['ok', 'errors', 'frames', 'runs', 'minRunS', 'maxChangesPerS', 'wideClosedJumps', 'stateFrames', 'ooRuns', 'ooOnNonOoCue', 'pauseClosedPct']);
  const guarded = gateFrames(new Array(210).fill(0), { fps: FPS, cues: [], guard: { env: env() } });
  assert.equal(guarded.ok, false); assert.ok(guarded.guard && guarded.errors.some((m) => m.startsWith('guard: ')));
});

test('Bijli: its Rhubarb mouth passes the guard (when the reel is on this machine)', (t) => {
  const dir = path.join(WORK, 'reels/ai-bijli'), vo = path.join(dir, 'voice/vo/vo.wav'), mouth = path.join(dir, 'mouth.json'), cues = path.join(RUNNER, 'out/rhubarb-cues.json');
  if (![vo, mouth, cues].every((f) => fs.existsSync(f))) { t.skip('Bijli voice / mouth / cues not here'); return; }
  const g = mouthGuard(framesFromJson(JSON.parse(fs.readFileSync(mouth, 'utf8'))), { fps: FPS, env: envelope(vo), cues: JSON.parse(fs.readFileSync(cues, 'utf8')).mouthCues });
  assert.equal(g.ok, true, g.errors.join('; '));
  assert.ok(g.voicedOpen > 0.9 && g.cuesPerVoicedS > 5);
});
