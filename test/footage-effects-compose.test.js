// composeFace with and without a drawn effect part, and the hard edges beside a whip. Made-up numbered pictures only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { composeFace } from '../src/media/split.js';
import { dir, ff, numbered, planes, worst } from './footage-render-helpers.js';

const FRAMES = 75;
const card = path.join(dir, 'card.png');
const presenter = numbered('presenter.mp4', FRAMES);
const page = numbered('page.mp4', 40);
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
