// The critic (src/critic): checks of the finished video, measured. Synthetic media with known defects: a crossfade
// is a double exposure while a cut, a pan, a zoom and a card's quick fade are not; an empty frame after a cut is
// found; speech cut at a cut or stopping dead is found while speech that dies away is not; a page card's white
// band fails; loudness 2.6 LU over target fails (the 17 Oct stereo copy); a half-closed eye on the cover warns.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ffmpeg, ffmpegVersion } from '../src/media/ffmpeg.js';
import { detectCuts, doubleExposures, emptyFramesOnCuts, greyFrames } from '../src/critic/frames.js';
import { balance, cutWords, frameLevels } from '../src/critic/audio.js';
import { brollFindings } from '../src/critic/broll.js';
import { criticChecks } from '../src/critic/index.js';
import { criticConfig } from '../src/critic/config.js';

const noFfmpeg = !ffmpegVersion() && 'FFmpeg not installed';
const cfg = criticConfig();
const ENC = ['-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-r', '30', '-crf', '18'];
const A = 'testsrc2=s=360x640:r=30:d=2';
const B = 'smptehdbars=s=360x640:r=30:d=2';

async function clip(dir, name, args) {
  const out = path.join(dir, `${name}.mp4`);
  await ffmpeg(['-y', '-v', 'error', ...args, ...ENC, '-t', '2', out]);
  return out;
}

test('frames: a crossfade is a double exposure; a cut, a pan, a zoom and a card\'s 0.18 s fade are not; an empty frame after a cut is found', { skip: noFfmpeg, timeout: 180_000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-critic-f-'));
  try {
    const cases = {
      cut: ['-f', 'lavfi', '-i', A, '-f', 'lavfi', '-i', B, '-filter_complex', '[0:v]trim=0:1[a];[1:v]trim=0:1,setpts=PTS-STARTPTS[b];[a][b]concat=n=2:v=1[v]', '-map', '[v]'],
      crossfade: ['-f', 'lavfi', '-i', A, '-f', 'lavfi', '-i', B, '-filter_complex', '[0:v][1:v]xfade=transition=fade:duration=0.5:offset=0.75[v]', '-map', '[v]'],
      pan: ['-f', 'lavfi', '-i', 'testsrc2=s=720x640:r=30:d=2', '-vf', "crop=360:640:x='min(360,t*180)':y=0"],
      zoom: ['-f', 'lavfi', '-i', 'testsrc2=s=360x640:r=30:d=2', '-vf', "zoompan=z='1+0.008*on':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=1:s=360x640:fps=30"],
      cardfade: ['-f', 'lavfi', '-i', A, '-f', 'lavfi', '-i', B, '-filter_complex', '[1:v]scale=180:180,format=rgba,fade=in:st=1:d=0.18:alpha=1[c];[0:v][c]overlay=90:230:enable=gte(t\\,1)[v]', '-map', '[v]'],
      empty: ['-f', 'lavfi', '-i', A, '-f', 'lavfi', '-i', 'color=c=0x101420:s=360x640:r=30:d=0.0334', '-f', 'lavfi', '-i', B, '-filter_complex', '[0:v]trim=0:1[a];[1:v]setpts=PTS-STARTPTS[e];[2:v]trim=0:1,setpts=PTS-STARTPTS[b];[a][e][b]concat=n=3:v=1[v]', '-map', '[v]'],
    };
    const got = {};
    for (const [name, args] of Object.entries(cases)) {
      const d = await greyFrames(await clip(dir, name, args));
      const cuts = detectCuts(d).map((k) => k / 30);
      got[name] = { blends: doubleExposures(d, cfg.transitions), cuts, empty: emptyFramesOnCuts(d, cuts, cfg.transitions) };
    }
    assert.equal(got.crossfade.blends.length, 1, JSON.stringify(got.crossfade));
    assert.ok(got.crossfade.blends[0].start <= 0.8 && got.crossfade.blends[0].end >= 1.2, 'the stretch covers the crossfade (0.75 to 1.25 s)');
    for (const name of ['cut', 'pan', 'zoom', 'cardfade', 'empty']) assert.deepEqual(got[name].blends, [], `${name}: no double exposure`);
    assert.deepEqual(got.cut.cuts, [1], 'the cut is found where it is');
    assert.deepEqual(got.cut.empty, []);
    assert.ok(got.empty.empty.some((e) => e.t === 1), `the empty frame at 1 s (${JSON.stringify(got.empty.empty)})`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// 10 ms levels (dBFS): room tone at -60, speech at -20.
const levelsOf = (parts) => Float64Array.from(parts.flatMap(([ms, db]) => Array.from({ length: ms / 10 }, () => db)));

test('cutWords: speech up to a cut and speech stopping dead are found; speech dying away into the room is not', () => {
  const opts = { ...cfg.wordEnds };
  // Speech that dies away (30 ms steps down to the room) before a pause: nothing.
  const fine = levelsOf([[300, -60], [400, -20], [10, -30], [10, -40], [10, -50], [300, -60], [400, -20], [300, -60]]);
  assert.deepEqual(cutWords(fine, opts).deadStops, []);
  // Speech that stops dead into digital silence (a word clipped before a pad): found, with the speech before it.
  const dead = levelsOf([[300, -60], [400, -20], [300, -120], [400, -20], [300, -60]]);
  assert.deepEqual(cutWords(dead, opts).deadStops, [{ t: 0.7, ms: 400 }]);
  // A cut in the voice while speech is still going (the next piece starts loud): found only at the known cut.
  const joined = levelsOf([[300, -60], [800, -20], [300, -60]]);
  assert.deepEqual(cutWords(joined, { ...opts, cuts: [0.7] }).atCuts, [{ t: 0.7, ms: 400 }]);
  assert.deepEqual(cutWords(joined, { ...opts, cuts: [1.3] }).atCuts, [], 'a cut in the quiet is fine');
  // Speech running into the very end of the file was cut off.
  const end = levelsOf([[300, -60], [400, -20]]);
  assert.deepEqual(cutWords(end, opts).deadStops, [{ t: 0.7, ms: 400 }]);
});

test('frameLevels and balance: levels per 10 ms window; a side 6 dB down is measured', () => {
  const rate = 16000;
  const tone = (n, a) => Float32Array.from({ length: n }, (_, i) => a * Math.sin((2 * Math.PI * 440 * i) / rate));
  const lv = frameLevels(tone(1600, 0.5), rate, 10);
  assert.equal(lv.length, 10);
  assert.ok(Math.abs(lv[3] - 20 * Math.log10(0.5 / Math.SQRT2)) < 0.2, `level ${lv[3]}`);
  const b = balance([tone(16000, 0.5), tone(16000, 0.25)]);
  assert.ok(Math.abs(b.diffDb - 6) < 0.1, `difference ${b.diffDb}`);
  assert.equal(balance([tone(1000, 0.3), tone(1000, 0.3)]).diffDb, 0);
});

test('brollFindings: a white band beyond 2 px fails, an early first move warns, from the render\'s page facts', () => {
  const timings = {
    scenes: [
      { sceneId: 's1', clip: 'face' },
      { sceneId: 's2', clip: 'page', pageFacts: { offPagePx: 30, offPageAt: 1.2, firstMoveAt: 1.4 } },
      { sceneId: 's3', clip: 'page', pageFacts: { offPagePx: 0, offPageAt: null, firstMoveAt: 0.4 } },
      { sceneId: 's4', clip: 'page', pageFacts: { offPagePx: 1, offPageAt: 2, firstMoveAt: null } },
    ],
  };
  const f = brollFindings(timings, cfg.broll);
  assert.equal(f.checked, 3);
  assert.deepEqual(f.bands, [{ sceneId: 's2', point: 2, px: 30, at: 1.2 }]);
  assert.deepEqual(f.early, [{ sceneId: 's3', point: 3, at: 0.4 }]);
  assert.deepEqual(brollFindings({ scenes: [{ sceneId: 'x', clip: 'face' }] }, cfg.broll), { checked: 0, bands: [], early: [] });
});

test('criticChecks: statuses and words from measured facts; a tool that cannot run makes its check manual', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-critic-i-'));
  try {
    const video = path.join(dir, 'final.mp4');
    const cover = path.join(dir, 'cover.png');
    fs.writeFileSync(video, 'x');
    fs.writeFileSync(cover, 'x');
    const quiet = new Float32Array(16000);
    const frames = Buffer.alloc(72 * 128 * 60, 128);
    const tools = (over = {}) => ({
      levels: async () => ({ lufs: -14.2, truePeak: -1.8, balance: { leftDb: -16.9, rightDb: -16.9, diffDb: 0 } }),
      decodePcm: async () => [quiet],
      greyFrames: async () => frames,
      coverEyes: async () => ({ faces: 1, eyes_open: 0.31, gaze: 0.02 }),
      ...over,
    });
    const render = { video_path: video, dir, cover_path: cover };
    const timings = { cutTimes: [], scenes: [{ sceneId: 's1', clip: 'page', pageFacts: { offPagePx: 0, offPageAt: null, firstMoveAt: 1.1 } }] };
    const ok = await criticChecks({ render, timings, tools: tools() });
    assert.deepEqual(ok.map((c) => [c.id, c.status]), [['critic.loudness', 'pass'], ['critic.word_ends', 'pass'], ['critic.transitions', 'pass'], ['critic.broll', 'pass'], ['critic.cover', 'pass']]);
    assert.ok(ok.every((c) => c.group === 'Critic' && c.label && c.detail));
    // The 17 Oct stereo copy: a full-level voice in both sides measured -11.4 LUFS.
    const loud = await criticChecks({ render, timings, tools: tools({ levels: async () => ({ lufs: -11.4, truePeak: -1.8, balance: { leftDb: -13.8, rightDb: -13.8, diffDb: 0 } }) }) });
    const l = loud.find((c) => c.id === 'critic.loudness');
    assert.equal(l.status, 'fail');
    assert.match(l.detail, /2\.6 LU louder/);
    const blinked = await criticChecks({ render, timings, tools: tools({ coverEyes: async () => ({ faces: 1, eyes_open: 0.11, gaze: 0.1 }) }) });
    assert.equal(blinked.find((c) => c.id === 'critic.cover').status, 'warn');
    const noPython = await criticChecks({ render, timings, tools: tools({ coverEyes: async () => { throw new Error('Covers need Python with MediaPipe on this PC'); } }) });
    const m = noPython.find((c) => c.id === 'critic.cover');
    assert.equal(m.status, 'manual');
    assert.match(m.detail, /Python/);
    assert.match(m.fix, /eyes open/);
    const banded = await criticChecks({ render, timings: { scenes: [{ sceneId: 's1', clip: 'page', pageFacts: { offPagePx: 12.5, offPageAt: 0.8, firstMoveAt: 1.2 } }] }, tools: tools() });
    assert.equal(banded.find((c) => c.id === 'critic.broll').status, 'fail');
    const missing = await criticChecks({ render: { video_path: path.join(dir, 'gone.mp4') }, tools: tools() });
    assert.deepEqual(missing.map((c) => c.status), ['manual']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('criticChecks on a real file: a crossfade warns, speech stopping dead warns, the level is measured', { skip: noFfmpeg, timeout: 180_000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-critic-e-'));
  try {
    // Picture: two patterns crossfading at 0.75–1.25 s. Sound: a tone (speech) that stops dead at 1.5 s into silence.
    const video = path.join(dir, 'final.mp4');
    await ffmpeg(['-y', '-v', 'error', '-f', 'lavfi', '-i', A, '-f', 'lavfi', '-i', B, '-f', 'lavfi', '-i', 'sine=frequency=220:sample_rate=48000:d=2',
      '-filter_complex', "[0:v][1:v]xfade=transition=fade:duration=0.5:offset=0.75[v];[2:a]volume='if(lt(t,0.4),0.003,if(lt(t,1.5),4,0))':eval=frame,aformat=channel_layouts=stereo[a]",
      '-map', '[v]', '-map', '[a]', ...ENC, '-c:a', 'aac', '-b:a', '192k', '-t', '2', video]);
    const checks = await criticChecks({ render: { video_path: video, dir: null, cover_path: null }, timings: {} });
    const by = Object.fromEntries(checks.map((c) => [c.id, c]));
    assert.equal(by['critic.transitions'].status, 'warn', by['critic.transitions'].detail);
    assert.match(by['critic.transitions'].detail, /double exposure/);
    assert.equal(by['critic.word_ends'].status, 'warn', by['critic.word_ends'].detail);
    assert.match(by['critic.word_ends'].detail, /stops dead at 1\.5/);
    assert.ok(['pass', 'warn', 'fail'].includes(by['critic.loudness'].status));
    assert.equal(by['critic.cover'], undefined, 'no cover chosen: no cover check');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('critic.story: a script line not in the clip and not left out by him fails; a kept line with little voice warns', async () => {
  const { storyFindings } = await import('../src/critic/story.js');
  const scenes = [{ id: 'hook', narration: 'AI ne tip di. Kisi ko pata nahi chala.' }, { id: 'cta', narration: 'Comment mein batao.' }];
  const joined = { engine: 'lines', lines: [{ id: 'hook:1', sceneId: 'hook', text: 'AI ne tip di.', start: 0, end: 1 }, { id: 'hook:2', sceneId: 'hook', text: 'Kisi ko pata nahi chala.', start: 1.2, end: 2.4 }] };
  // His voice on for 0–1 s, then 1.2–1.4 s only.
  const speech = Float64Array.from({ length: 300 }, (_, i) => (i < 100 || (i >= 120 && i < 140) ? -20 : -70));
  const f = storyFindings({ scenes, joined, decisions: {}, speech, gate: -45 });
  assert.deepEqual(f.missing.map((m) => [m.id, m.why]), [['cta:1', 'not in the video']]);
  assert.deepEqual(f.silent.map((s) => s.id), ['hook:2']);
  assert.deepEqual(storyFindings({ scenes, joined, decisions: { 'cta:1': 'leave' } }).missing, [], 'he left it out: fine');
  const without2 = { ...joined, lines: joined.lines.slice(0, 1) };
  assert.deepEqual(storyFindings({ scenes, joined: without2, decisions: { 'hook:2': 'drop', 'cta:1': 'leave' } }).missing, [], 'a line in a take he dropped: fine');
  assert.deepEqual(storyFindings({ scenes, joined: without2, decisions: { 'cta:1': 'leave', 'hook:2': 'keep' } }).missing.map((m) => m.id), ['hook:2'], 'anything but his leave/drop: still a gap');
  const edited = [{ id: 'hook', narration: 'AI ne police ko tip di. Kisi ko pata nahi chala.' }, scenes[1]];
  assert.deepEqual(storyFindings({ scenes: edited, joined, decisions: { 'cta:1': 'leave' } }).missing.map((m) => m.why), ['changed in the script after the join']);
  // Through criticChecks (voice measured from the render's voice track).
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-critic-s-'));
  try {
    const video = path.join(dir, 'final.mp4');
    fs.writeFileSync(video, 'x');
    const voice = new Float32Array(16000 * 3).map((_, i) => (i < 16000 * 2.4 ? 0.3 * Math.sin(i / 3) : 0));
    const tools = { levels: async () => ({ lufs: -14, truePeak: -2, balance: { leftDb: -17, rightDb: -17, diffDb: 0 } }), decodePcm: async () => [voice], greyFrames: async () => Buffer.alloc(72 * 128 * 60, 128) };
    const render = { video_path: video, dir };
    const fail = await criticChecks({ render, timings: { cutTimes: [] }, story: { scenes, joined, decisions: {} }, tools });
    assert.equal(fail.find((c) => c.id === 'critic.story').status, 'fail');
    const pass = await criticChecks({ render, timings: { cutTimes: [] }, story: { scenes, joined, decisions: { 'cta:1': 'leave' } }, tools });
    assert.equal(pass.find((c) => c.id === 'critic.story').status, 'pass');
    const none = await criticChecks({ render, timings: { cutTimes: [] }, tools });
    assert.ok(!none.some((c) => c.id === 'critic.story'), 'only a clip joined line by line is checked this way');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('critic re-hearing: each script line looked for in what the finished video says; a word not heard at a cut is flagged; the sound tells unclear from missing', async () => {
  const { heardStory } = await import('../src/critic/heard.js');
  const scenes = [{ id: 'hook', narration: 'AI ne police ko jhoothi tip di. Kisi ko pata nahi chala.' }, { id: 'cta', narration: 'Comment mein batao.' }];
  const said = (text, t0) => text.split(' ').map((w, i) => ({ text: w, start: t0 + i * 0.4, end: t0 + i * 0.4 + 0.3 }));
  // "chala" was clipped at the cut at 4.95 s; the closing ask was left out by him.
  const words = [...said('AI ne police ko jhuthi tip di', 0), ...said('kisi ko pata nahi', 3.2)];
  const r = heardStory({ scenes, words, cuts: [4.95], leftOut: ['cta:1'] });
  assert.deepEqual(r.lines.map((l) => [l.id, l.status]), [['hook:1', 'heard'], ['hook:2', 'partly'], ['cta:1', 'left_out']]);
  const clipped = r.lines[1].missing;
  assert.deepEqual(clipped.map((m) => m.word), ['chala']);
  assert.equal(clipped[0].nearCut, 4.95, 'not heard right at a cut: maybe clipped there');
  assert.deepEqual(r.summary, { lines: 3, heard: 1, partly: 1, unclear: 0, missing: 0, notHeard: 0, leftOut: 1, nearCut: 1 });
  // A line the recogniser could not read: his voice is there (unclear, check by ear) or there is silence (missing).
  const two = [{ id: 'a', narration: 'Pehli line yahan hai. Doosri line bhi hai. Teesri line yahan hai.' }];
  const heard = [...said('pehli line yahan hai', 0), ...said('teesri line yahan hai', 4)];
  const voiced = Float64Array.from({ length: 600 }, () => -20);
  const silentMiddle = Float64Array.from({ length: 600 }, (_, i) => (i > 160 && i < 390 ? -80 : -20));
  assert.equal(heardStory({ scenes: two, words: heard, levels: voiced, gate: -45 }).lines[1].status, 'unclear');
  assert.equal(heardStory({ scenes: two, words: heard, levels: silentMiddle, gate: -45 }).lines[1].status, 'missing');
  assert.equal(heardStory({ scenes: two, words: heard }).lines[1].status, 'not_heard', 'no levels: cannot tell');
});
