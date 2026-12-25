// composeFace with and without a drawn effect part, and the hard edges beside a whip. Made-up numbered pictures only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { colourTags, composeFace, layParts } from '../src/media/split.js';
import { hardEdges, overlayFrames } from '../src/media/footage-effects.js';
import { dir, ff, numbered, planes, worst } from './footage-render-helpers.js';

const FRAMES = 75;
const card = path.join(dir, 'card.png');
const presenter = numbered('presenter.mp4', FRAMES);
const page = path.join(dir, 'page.mp4');
ff(['-f', 'lavfi', '-i', 'color=c=blue:s=270x480:r=30', '-frames:v', '40', '-pix_fmt', 'yuv420p', page]);
ff(['-f', 'lavfi', '-i', 'color=c=red:s=100x50', '-frames:v', '1', card]);
const OVERLAYS = [
  { file: card, x: 10, y: 20, start: 0.5, end: 1, fadeIn: true },
  { file: page, video: true, x: 0, y: 0, start: 1.2, end: 2, fadeIn: true, slide: true },
];

/** composeFace in a folder of its own: { frames, script }. */
async function composed(name, extra = {}) {
  const work = path.join(dir, name);
  fs.mkdirSync(work, { recursive: true });
  fs.copyFileSync(presenter, path.join(work, 'presenter.mp4'));
  fs.copyFileSync(card, path.join(work, 'card.png'));
  for (const f of extra.footage ?? []) fs.copyFileSync(f.file, path.join(work, path.basename(f.file)));
  const out = await composeFace({ dir: work, presenterFile: path.join(work, 'presenter.mp4'), overlays: OVERLAYS, total: FRAMES / 30, ...extra });
  return { out, frames: planes(out), script: fs.readFileSync(path.join(work, 'face_filter.txt'), 'utf8') };
}

// Written by composeFace before the effects were added.
const GOLDEN = String.raw`[0:v]setpts=PTS-STARTPTS[b0];[1:v]format=rgba,loop=loop=14:size=1:start=0,setpts=N/30/TB+0.500/TB,fade=in:st=0.500:d=0.18:alpha=1[o0];[b0][o0]overlay=x=10:y=20:eof_action=pass:repeatlast=0[b1];[2:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1,fps=30,scale=out_range=tv,format=yuva420p,trim=duration=0.800,setpts=PTS-STARTPTS+1.200/TB[o1];[b1][o1]overlay=x=0:y='0+1920*(1-between(t\,1.200\,2.000)*if(lt(clip(min((t-1.200)/0.267\,(2.000-t)/0.267)\,0\,1)\,0.5)\,4*pow(clip(min((t-1.200)/0.267\,(2.000-t)/0.267)\,0\,1)\,3)\,1-pow(2-2*clip(min((t-1.200)/0.267\,(2.000-t)/0.267)\,0\,1)\,3)/2))':eof_action=pass:repeatlast=0[b2];[b2]format=yuv420p[v]`;

test('a video without effects: composeFace writes the same filter script as before', async () => {
  const { script, frames } = await composed('plain');
  assert.equal(script, GOLDEN);
  assert.equal(frames.length, FRAMES);
  const none = await composed('plain-empty', { footage: [] });
  assert.equal(none.script, GOLDEN);
});

const TAGS = 'setparams=range=tv:colorspace=bt709:color_primaries=bt709:color_trc=bt709';
const LOSSLESS = ['-c:v', 'libx264', '-preset', 'veryfast', '-qp', '0', '-pix_fmt', 'yuv420p'];
/** A part as the host writes them (lossless, tagged bt709), from any FFmpeg input. */
function part(name, input, frames, filter = 'null') {
  const file = path.join(dir, name);
  ff([...input, '-vf', `${filter},${TAGS}`, '-frames:v', String(frames), ...LOSSLESS, file]);
  return file;
}
/** Frame k of this part is flat grey of brightness 30 + 4k: it says which frame it is. */
const counting = (name, frames) => part(name, ['-f', 'lavfi', '-i', "color=c=gray:s=270x480:r=30,format=yuv420p,geq=lum='30+4*N':cb=128:cr=128"], frames);
/** Frames first.. of the presenter, unchanged. */
const copyOf = (name, first, frames) => part(name, ['-i', presenter], frames, `select=gte(n\\,${first}),setpts=PTS-STARTPTS`);
const at = (frame, x, y) => frame[y * 270 + x];
const mean = (a, b) => a.reduce((sum, v, i) => sum + Math.abs(v - b[i]), 0) / a.length;
const bluish = (frame) => frame[270 * 480 + 5 * 135 + 5] > 200;

test('a part lies on whole frames: its frame k on video frame start + k, under the cards, nothing else touched', async () => {
  const plain = await composed('under-plain');
  const footage = [{ file: counting('fx-under-22-sw.mp4', 8), startFrame: 22, frames: 8 }, { file: counting('fx-under-61-sw.mp4', 10), startFrame: 61, frames: 10 }];
  const { frames } = await composed('under', { footage });
  assert.equal(frames.length, FRAMES);
  for (let n = 0; n < FRAMES; n += 1) {
    const own = footage.find((f) => n >= f.startFrame && n < f.startFrame + f.frames);
    // crf 12 spends its bits anew around a part, so a frame outside is near, not byte equal
    if (!own) assert.ok(mean(frames[n], plain.frames[n]) <= 1, `frame ${n} is as without effects (${mean(frames[n], plain.frames[n]).toFixed(2)})`);
    else assert.ok(Math.abs(at(frames[n], 200, 300) - (30 + 4 * (n - own.startFrame))) <= 1, `frame ${n} shows part frame ${n - own.startFrame}`);
  }
  assert.ok(Math.abs(at(frames[25], 40, 40) - at(plain.frames[25], 40, 40)) <= 4, 'the card stays on top of the part');
  assert.ok(Math.abs(at(frames[25], 40, 40) - (30 + 4 * 3)) > 20, 'and it is not the part that shows there');
});

test('a part that changes nothing changes no pixel: no colour conversion on the way in', async () => {
  const plain = await composed('copy-plain');
  const { frames } = await composed('copy', { footage: [{ file: copyOf('fx-under-30-sw.mp4', 30, 6), startFrame: 30, frames: 6 }] });
  assert.deepEqual(frames.map((f, n) => worst(f, plain.frames[n])), Array(FRAMES).fill(0));
});

test('the same laying before the colour step of the last pass changes no pixel either', async () => {
  const laid = layParts([{ file: copyOf('fx-over-30-sw.mp4', 30, 6), startFrame: 30, frames: 6 }], '0:v', 1, await colourTags(presenter));
  const NORM = 'scale=out_range=tv:out_color_matrix=bt709,format=yuv420p';
  const run = (name, inputs, graph) => {
    const out = path.join(dir, name);
    ff(['-i', presenter, ...inputs, '-filter_complex', graph, '-map', '[v]', ...LOSSLESS, out]);
    return planes(out);
  };
  const plain = run('over-plain.mp4', [], `[0:v]${NORM}[v]`);
  const over = run('over.mp4', laid.files.flatMap((f) => ['-i', f]), `${laid.chain.join(';')};[${laid.label}]${NORM}[v]`);
  assert.deepEqual(over.map((f, n) => worst(f, plain[n])), Array(FRAMES).fill(0));
  assert.deepEqual(layParts([], '0:v', 2, null), { files: [], chain: [], label: '0:v' });
});

test('beside a whip a page has no slide: full on the frame it arrives, gone on the frame it leaves', async () => {
  const [card0, sliding] = OVERLAYS;
  assert.deepEqual(overlayFrames(sliding), { first: 36, end: 60 });
  const hard = hardEdges(OVERLAYS, [36, 60]);
  assert.equal(hard[0], card0, 'an overlay away from the change is left as it was');
  assert.deepEqual([hard[1].fadeIn, hard[1].hard], [false, { in: 36, out: 60, span: [1.2, 2] }]);
  assert.deepEqual(OVERLAYS[1], sliding, 'the list handed in is not changed');
  assert.equal(sliding.hard, undefined);
  const soft = await composed('soft');
  assert.equal(bluish(soft.frames[36]), false, 'without the hard edge it is still sliding in');
  for (const changes of [[36, 60], [36], [60]]) {
    const { frames } = await composed(`hard-${changes.join('-')}`, { overlays: hardEdges(OVERLAYS, changes) });
    if (changes.includes(36)) assert.deepEqual([bluish(frames[35]), bluish(frames[36])], [false, true]);
    if (changes.includes(60)) assert.deepEqual([bluish(frames[59]), bluish(frames[60])], [true, false]);
    assert.equal(bluish(frames[48]), true);
    // the side with no whip slides as it did, frame for frame
    const kept = changes.length === 2 ? [] : changes.includes(36) ? [50, 52, 54, 56, 58, 59, 60] : [36, 37, 39, 41, 43, 45];
    for (const n of kept) assert.ok(mean(frames[n], soft.frames[n]) <= 1.5, `frame ${n}, changes ${changes}: ${mean(frames[n], soft.frames[n]).toFixed(1)}`);
  }
});

test('a base that carries colour tags keeps its numbers under a part too', async () => {
  for (const space of ['bt709', 'smpte170m']) {
    const base = path.join(dir, `tagged-${space}.mp4`);
    ff(['-i', presenter, '-vf', `setparams=range=tv:colorspace=${space}:color_primaries=${space}:color_trc=${space}`, ...LOSSLESS, base]);
    const laid = layParts([{ file: copyOf('fx-over-30-hw.mp4', 30, 6), startFrame: 30, frames: 6 }], '0:v', 1, await colourTags(base));
    const out = path.join(dir, `over-${space}.mp4`);
    ff(['-i', base, '-i', laid.files[0], '-filter_complex', `${laid.chain.join(';')};[${laid.label}]format=yuv420p[v]`, '-map', '[v]', ...LOSSLESS, out]);
    const was = planes(presenter);
    assert.deepEqual(planes(out).map((f, n) => worst(f, was[n])), Array(FRAMES).fill(0), space);
  }
});
