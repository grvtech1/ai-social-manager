// mouthrule.test.mjs - F7 mouth rule (R3 phase 0, package B): Rhubarb re-runs only when there is no mouth file, a scaffold placeholder meets a real voice, or the voice
// CONTENT (sha256, stored as voSha) changed. File times never decide. A legacy mouth file without voSha is adopted through a sidecar and never rewritten.
// No browser, no real Rhubarb: a counter stands in for it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { FFMPEG } from '../../src/reels/engine/lib/paths.mjs';
import { loadSpec, mouthPath, specDuration, specFps } from '../../src/reels/engine/lib/spec.mjs';
import { sha256File } from '../../src/reels/engine/lib/fsx.mjs';
import { ensureMouth } from '../../src/reels/engine/lib/mouthfile.mjs';
import { buildMouthJson } from '../../src/reels/engine/mouth-schedule.mjs';
import { HERE } from './helpers.mjs';
import { makeTmp } from './helpers/tmpdir.mjs';
import { shotCopy } from './helpers/shot.mjs';

const FIX = path.join(HERE, 'fixtures');
const tmp = (p) => makeTmp(test, p);
const sine = (file, hz) => { const r = spawnSync(FFMPEG, ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', `sine=frequency=${hz}:duration=1`, '-ar', '16000', file], { encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); };
const past = new Date('2020-01-01'), future = () => new Date(Date.now() + 3600e3);

/** a stand-in for Rhubarb: counts its runs, writes calm cues (0.5 s shapes) that pass the mouth gate */
function fakeRhubarb() {
  const f = { count: 0, voShas: [] };
  f.run = (vo, cuesFile) => {
    f.count++; f.voShas.push(sha256File(vo));
    const seq = ['X', 'B', 'D', 'C', 'B', 'X'], cues = [];
    for (let i = 0, t = 0; i < 28; i++, t += 0.5) cues.push({ start: t, end: t + 0.5, value: seq[i % 6] });
    fs.writeFileSync(cuesFile, JSON.stringify({ mouthCues: cues }));
  };
  return f;
}

/** a copy of the demo fixture whose spec has a voice file; mouth.json is the fixture's LEGACY schedule (no voSha) */
function project() {
  const dir = tmp('mr-'); fs.cpSync(FIX, dir, { recursive: true });
  const specFile = path.join(dir, 'demo.spec.json'), raw = JSON.parse(fs.readFileSync(specFile, 'utf8'));
  raw.audio = { voice: 'vo.wav' }; fs.writeFileSync(specFile, JSON.stringify(raw));
  const vo = path.join(dir, 'vo.wav'); sine(vo, 440);
  const p = { dir, vo, mouth: path.join(dir, 'mouth.json'), out: tmp('mr-out-'), state: tmp('mr-state-'), rh: fakeRhubarb(), logs: [] };
  p.go = () => ensureMouth(loadSpec(specFile), { outDir: p.out, stateDir: p.state, log: (...a) => p.logs.push(a.join(' ')), rhubarb: p.rh.run });
  p.json = () => JSON.parse(fs.readFileSync(p.mouth, 'utf8'));
  p.warns = () => p.logs.filter((l) => /WARN/.test(l)).length;
  p.reruns = () => p.logs.filter((l) => /running rhubarb/.test(l)).length;
  return p;
}
const changeVoice = (p, hz) => { sine(p.vo, hz); fs.utimesSync(p.vo, past, past); };           // other content, and an OLDER time: only the content can tell

test('a new mouth file carries voSha, the sha256 of the voice (mouth-schedule.mjs writes it too)', () => {
  const p = project(); fs.rmSync(p.mouth);
  assert.equal(p.go(), p.mouth);
  assert.equal(p.rh.count, 1); assert.equal(p.json().voSha, sha256File(p.vo)); assert.ok(p.json().runs.length > 0);
  const S = loadSpec(path.join(p.dir, 'demo.spec.json')), cues = JSON.parse(fs.readFileSync(path.join(p.out, `rhubarb-cues-${sha256File(p.vo).slice(0, 12)}.json`), 'utf8')).mouthCues;
  assert.equal(buildMouthJson(S, { cues, vo: p.vo }).json.voSha, sha256File(p.vo));
});

test('voice newer by mtime, same content -> no re-run', () => {
  const p = project(); fs.rmSync(p.mouth); p.go();
  const bytes = fs.readFileSync(p.mouth), at = fs.statSync(p.mouth).mtimeMs;
  fs.utimesSync(p.vo, future(), future());
  p.go();
  assert.equal(p.rh.count, 1); assert.equal(p.reruns(), 1, 'only the first build ran'); assert.deepEqual(fs.readFileSync(p.mouth), bytes); assert.equal(fs.statSync(p.mouth).mtimeMs, at);
});

test('voice content changed -> re-run (even when the new voice file looks older)', () => {
  const p = project(); fs.rmSync(p.mouth); p.go();
  changeVoice(p, 880);
  p.go();
  assert.equal(p.rh.count, 2); assert.equal(p.rh.voShas[1], sha256File(p.vo), 'Rhubarb really ran on the new voice');
  assert.equal(p.json().voSha, sha256File(p.vo));
});

test('legacy file -> adopted, file bytes unchanged, sidecar written, one WARN', () => {
  const p = project(), bytes = fs.readFileSync(p.mouth), at = fs.statSync(p.mouth).mtimeMs;
  assert.equal(p.json().voSha, undefined, 'the fixture is a legacy file');
  fs.utimesSync(p.vo, future(), future());                                      // the voice is "newer": the v1.1 rule would have re-run Rhubarb and rewritten the file
  p.go();
  assert.equal(p.rh.count, 0); assert.deepEqual(fs.readFileSync(p.mouth), bytes); assert.equal(fs.statSync(p.mouth).mtimeMs, at);
  const side = fs.readdirSync(path.join(p.state, 'mouth-src'));
  assert.equal(side.length, 1); assert.match(side[0], /^[0-9a-f]{40}\.json$/);
  const rec = JSON.parse(fs.readFileSync(path.join(p.state, 'mouth-src', side[0]), 'utf8'));
  assert.equal(rec.voSha, sha256File(p.vo)); assert.equal(rec.mouthSha, sha256File(p.mouth));
  assert.equal(p.warns(), 1);
  p.go(); assert.equal(p.warns(), 1, 'adopted once: the second run is silent'); assert.equal(p.rh.count, 0);
});

test('an adopted legacy file is rebuilt when the voice content changes later', () => {
  const p = project(); p.go();
  changeVoice(p, 660);
  p.go();
  assert.equal(p.rh.count, 1); assert.equal(p.json().voSha, sha256File(p.vo));
});

test('a legacy file replaced after the adoption is adopted again, not trusted blindly', () => {
  const p = project(); p.go();
  fs.writeFileSync(p.mouth, fs.readFileSync(p.mouth, 'utf8').replace('"policy":"fixture"', '"policy":"fixture2"'));
  p.go();
  assert.equal(p.rh.count, 0); assert.equal(p.warns(), 2);
  const side = fs.readdirSync(path.join(p.state, 'mouth-src')); assert.equal(side.length, 1);
  assert.equal(JSON.parse(fs.readFileSync(path.join(p.state, 'mouth-src', side[0]), 'utf8')).mouthSha, sha256File(p.mouth));
});

test('a scaffold placeholder meets a real voice -> Rhubarb runs; with no voice file nothing runs', () => {
  const p = project();
  fs.writeFileSync(p.mouth, JSON.stringify({ version: 1, fps: 30, frames: 390, policy: 'scaffold: closed mouth', runs: [[0, 390, 0]] }));
  fs.rmSync(p.vo); p.go(); assert.equal(p.rh.count, 0, 'no voice yet: the placeholder stays');
  sine(p.vo, 440); p.go();
  assert.equal(p.rh.count, 1); assert.doesNotMatch(p.json().policy, /^scaffold/); assert.equal(p.json().voSha, sha256File(p.vo));
});

test('an unreadable mouth file is rebuilt', () => {
  const p = project(); fs.writeFileSync(p.mouth, '{"runs": [');
  p.go();
  assert.equal(p.rh.count, 1); assert.equal(p.json().voSha, sha256File(p.vo));
});

test('a SHOT (one-beat b-roll, no voice) with no mouth file gets a closed-mouth placeholder in its own file; Rhubarb never runs on a missing voice (P06 S5b)', () => {
  const S = shotCopy(test, (r) => ({ ...r, duration: 9, beats: [{ ...r.beats[0], b: 9 }] }));
  const out = tmp('mr-out-'), state = tmp('mr-state-'), rh = fakeRhubarb(), logs = [];
  const go = () => ensureMouth(S, { outDir: out, stateDir: state, log: (...a) => logs.push(a.join(' ')), rhubarb: rh.run });
  const file = go();
  assert.equal(file, path.join(out, 'mouth-shot.json'), 'a shot never shares the default mouth file of the reels');
  assert.equal(fs.existsSync(path.join(out, 'mouth.json')), false);
  assert.equal(rh.count, 0);
  const m = JSON.parse(fs.readFileSync(file, 'utf8')), frames = Math.round(specDuration(S) * specFps(S));
  assert.match(m.policy, /^scaffold/, 'a scaffold policy: a later spec WITH a voice rebuilds it instead of adopting a closed mouth');
  assert.deepEqual([m.fps, m.frames, m.runs], [30, 270, [[0, 270, 0]]]);
  assert.equal(m.frames, frames);
  go(); assert.equal(rh.count, 0, 'the placeholder is current while no voice is named');
});

test('a REEL that names no voice still fails loudly with a clear message and writes no mouth file (the placeholder is for shots only)', () => {
  const p = project();
  const specFile = path.join(p.dir, 'demo.spec.json'), raw = JSON.parse(fs.readFileSync(specFile, 'utf8'));
  delete raw.audio; delete raw.mouth; fs.writeFileSync(specFile, JSON.stringify(raw));
  const S = loadSpec(specFile);
  assert.throws(() => ensureMouth(S, { outDir: p.out, stateDir: p.state, log: () => {}, rhubarb: p.rh.run }), /names no voice/);
  assert.equal(fs.existsSync(path.join(p.out, 'mouth.json')), false);
  assert.equal(p.rh.count, 0);
});

test('mouthPath: a shot without mouth.schedule gets mouth-shot.json beside the default; a reel keeps the default; an explicit schedule always wins', () => {
  const shot = shotCopy(test), fallback = path.join(path.sep, 'x', 'out', 'mouth.json');
  assert.equal(mouthPath(shot, fallback), path.join(path.sep, 'x', 'out', 'mouth-shot.json'));
  const dir = tmp('mr-mp-'); fs.cpSync(FIX, dir, { recursive: true });                    // the fixture reel names its own mouth.schedule: drop it to reach the default
  const reelSpec = path.join(dir, 'demo.spec.json'), raw = JSON.parse(fs.readFileSync(reelSpec, 'utf8')); delete raw.mouth; fs.writeFileSync(reelSpec, JSON.stringify(raw));
  assert.equal(mouthPath(loadSpec(reelSpec), fallback), fallback);
  const withFile = shotCopy(test, (r) => ({ ...r, mouth: { schedule: 'my-mouth.json' } }));
  assert.equal(mouthPath(withFile, fallback), path.join(withFile.dir, 'my-mouth.json'));
});
