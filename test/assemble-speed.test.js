// Phase 1c: the join plays a part at its own speed (atempo keeps his pitch; the picture is retimed and held to the
// plan's exact frames). A real FFmpeg join of tiny lavfi takes is checked against the plan.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { ffmpeg, ffmpegVersion, probe } from '../src/media/ffmpeg.js';
import { joinArgs, joinTakes } from '../src/media/assemble.js';
import { buildEdit } from '../src/edit/plan.js';
import { FPS } from '../src/edit/cut.js';
import { toSrt, wordTimedCues } from '../src/media/captions.js';

const FACTS = { 'a.mp4': { hdr: false, audio: true } };
const graphOf = (args) => args[args.indexOf('-filter_complex') + 1];

test('joinArgs: a part with its own speed is retimed and tempo-changed alone, the others stay as they were', () => {
  const segs = [
    { file: 'a.mp4', in: 0, out: 1, f0: 0, f1: 30, frames: 30 },
    { file: 'a.mp4', in: 1, out: 2, f0: 30, f1: 60, frames: 25, speed: 1.2 },
  ];
  const graph = graphOf(joinArgs(segs, FACTS, 'o.mp4'));
  const [first, , second] = graph.split(';');
  assert.match(first, /^\[0:v\]setpts=PTS-STARTPTS,scale=/, 'the part at 1x is not retimed');
  assert.match(first, /trim=end_frame=30,/, 'but held to its planned frames');
  assert.match(graphOf(joinArgs([segs[0]], FACTS, 'o.mp4')), /trim=end_frame=30,/, 'a join without sped parts holds its planned frames too');
  assert.doesNotMatch(graphOf(joinArgs([{ file: 'a.mp4', in: 0, out: 1 }], FACTS, 'o.mp4')), /trim=end_frame/, 'a part without planned frames is joined as before');
  assert.doesNotMatch(graph.split(';')[1], /atempo/);
  assert.match(second, /^\[1:v\]setpts=\(PTS-STARTPTS\)\/1\.2,/);
  assert.match(second, /fps=30,tpad=stop_mode=clone:stop=2,trim=end_frame=25,setpts=PTS-STARTPTS/);
  assert.match(graph.split(';')[3], /atempo=1\.2,apad=whole_dur=0\.833,atrim=0:0\.833/);
  assert.doesNotMatch(graph, /asetrate|rubberband|pitch/, 'never a pitch change');
});

test('joinArgs: a part speed replaces the pace (never multiplies); the pace still holds the other parts', () => {
  const segs = [
    { file: 'a.mp4', in: 0, out: 1, f0: 0, f1: 30, frames: 29 },
    { file: 'a.mp4', in: 1, out: 2, f0: 30, f1: 60, frames: 24, speed: 1.25 },
  ];
  const graph = graphOf(joinArgs(segs, FACTS, 'o.mp4', { speed: 1.05 }));
  assert.match(graph, /\[0:v\]setpts=\(PTS-STARTPTS\)\/1\.05,/);
  assert.match(graph, /\[1:v\]setpts=\(PTS-STARTPTS\)\/1\.25,/);
  assert.match(graph, /atempo=1\.25,/);
  assert.doesNotMatch(graph, /1\.3125/);
});

test('joinTakes refuses a part speed that is not 1, 1.15, 1.2 or 1.25 before running FFmpeg', async () => {
  let ran = false;
  const run = async () => { ran = true; };
  await assert.rejects(joinTakes({ segments: [{ file: 'a.mp4', in: 0, out: 1, speed: 1.5 }], out: 'o.mp4', run }), /speed must be 1x, 1.15x, 1.2x or 1.25x/);
  assert.equal(ran, false);
});

// --- a real join: four tone "words", the middle two sped to 1.2x ---

const WORDS = [
  { text: 'one', start: 0.5, end: 1.0 },
  { text: 'two', start: 1.5, end: 2.0 },
  { text: 'three', start: 2.1, end: 2.6 },
  { text: 'four', start: 3.1, end: 3.5 },
];
const SECONDS = 4;
const RATE = 48000;

/** 10 ms levels: -20 dB on each word, the room at -60 dB. */
const levelsOf = () => Float64Array.from({ length: SECONDS * 100 }, (_, i) => (WORDS.some((w) => i / 100 >= w.start && i / 100 < w.end) ? -20 : -60));

async function toneTake(file) {
  const on = WORDS.map((w) => `between(t,${w.start},${w.end})`).join('+');
  await ffmpeg(['-f', 'lavfi', '-i', `color=c=gray:s=180x320:r=30:d=${SECONDS}`, '-f', 'lavfi', '-i', `aevalsrc='0.5*sin(2*PI*440*t)*(${on})':s=${RATE}:d=${SECONDS}`,
    '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '1', '-c:a', 'pcm_s16le', '-shortest', file.replace(/\.mp4$/, '.mov')]);
  return file.replace(/\.mp4$/, '.mov');
}

function planOf(speedRanges) {
  const plan = {
    lines: [{ id: 'l1', sceneId: 's1', status: 'kept', take: 't', start: 0.5, end: 3.5, text: 'one two three four' }],
    pieces: [{ take: 't', start: 0.5, end: 3.5, lineIds: ['l1'], cutouts: [] }],
  };
  return buildEdit({ plan, takes: { t: { words: WORDS, offset: 0, levels: levelsOf() } }, sceneOrder: ['s1'], speedRanges });
}

/** The first moment (s) after `from` where the joined sound gets loud (mono 16-bit samples). */
function onsetAfter(samples, from) {
  for (let i = Math.round(from * RATE); i < samples.length; i += 1) if (Math.abs(samples[i]) > 3000) return i / RATE;
  return null;
}

test('a real join with one part at 1.2x: frames = plan, a later word starts where the plan says, its SRT cue too', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async (t) => {
  fs.mkdirSync(paths.tmp, { recursive: true });
  const dir = fs.mkdtempSync(path.join(paths.tmp, 'join-speed-'));
  try {
    const take = await toneTake(path.join(dir, 't.mp4'));
    const edit = planOf([{ takeId: 't', firstWord: 1, lastWord: 2, from: 1.5, to: 2.6, speed: 1.2 }]);
    assert.ok(edit.segments.some((s) => s.speed === 1.2), 'the plan has a part at 1.2x');
    const out = path.join(dir, 'joined.mp4');
    await joinTakes({ segments: edit.segments.map((s) => ({ file: take, in: s.in, out: s.out, f0: s.f0, f1: s.f1, frames: s.frames, ...(s.speed ? { speed: s.speed } : {}) })), out, preset: 'ultrafast', speed: edit.speed });
    const planFrames = edit.segments.reduce((t, s) => t + s.frames, 0);
    const v = (await probe(out)).streams.find((s) => s.codec_type === 'video');
    const frames = Number(v.nb_frames); // the MP4's own sample count: every frame the join wrote
    assert.equal(frames, planFrames, `joined ${frames} frames, plan ${planFrames}`);
    const raw = path.join(dir, 'joined.raw');
    await ffmpeg(['-i', out, '-map', '0:a:0', '-ac', '1', '-ar', String(RATE), '-f', 's16le', raw]);
    const buf = fs.readFileSync(raw);
    const samples = new Int16Array(buf.buffer, buf.byteOffset, buf.length / 2);
    const four = edit.words.find((w) => w.text === 'four');
    const heard = onsetAfter(samples, four.start - 0.2);
    assert.ok(heard !== null && Math.abs(heard - four.start) <= 1 / FPS, `"four" heard at ${heard} s, plan ${four.start} s`);
    const srt = toSrt(wordTimedCues(edit.words.map((w) => w.text), edit.words, edit.seconds));
    const cue = srt.split('\n\n').find((c) => c.trim().endsWith('four'));
    const [h, m, rest] = cue.split('\n')[1].split(' --> ')[0].split(':');
    const cueStart = Number(h) * 3600 + Number(m) * 60 + Number(rest.replace(',', '.'));
    assert.ok(Math.abs(cueStart - heard) <= 1 / FPS, `SRT cue ${cueStart} s, heard ${heard} s`);
    t.diagnostic(`frames ${frames}/${planFrames}; four plan ${four.start} heard ${heard.toFixed(4)} srt ${cueStart}`);
    const plain = planOf(null);
    assert.ok(four.start < plain.words.find((w) => w.text === 'four').start - 0.1, 'the sped part makes the later word come earlier');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
