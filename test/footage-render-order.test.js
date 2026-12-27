// The effects host has two pictures on their way at once: each lands on its own frame, none is lost or comes from another
// part, a page asks for no camera picture, and a cancel leaves no process and no file. Numbered pictures only.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { renderFootageParts } from '../src/media/footage-render.js';
import { planFootage } from '../src/footage-fx/index.js';
import { ON_PAGE, WORDS, anchor, clip } from './footage-fx-helpers.js';
import { dir, ff, files, noBrowser as skip, nothingLeft, planes, ROOMY, still, video, worst } from './footage-render-helpers.js';

const pagePicture = path.join(dir, 'report.png');
const bars = ON_PAGE.box.words.map((b) => `drawbox=x=${b.x}:y=${b.y}:w=${b.w}:h=${b.h}:color=black:t=fill`).join(',');
ff(['-f', 'lavfi', '-i', `color=c=white:s=1800x1800,format=rgb24,${bars}`, '-frames:v', '1', pagePicture]);
const closeUp = planFootage({
  clip: clip({ cuts: [] }),
  words: WORDS,
  effects: [{ id: 'fx1', effect: 'page', v: 1, anchor: anchor(10, 20), params: {}, by: 'owner', ...ON_PAGE }],
}).parts[0].scene.page;

/** A part that moves nothing, with a page close-up on its frames `at` .. `at + covered - 1`. */
function paged({ startFrame, frames, at, covered }) {
  const part = still({ startFrame, frames });
  return { ...part, scene: { ...part.scene, page: { ...closeUp, at, frames: covered } }, inputs: { ...part.inputs, page: { ref: 'report' } } };
}
const under = (part, k) => Boolean(part.scene.page) && k >= part.scene.page.at && k < part.scene.page.at + part.scene.page.frames;
const draw = (parts, more) => renderFootageParts({ ...ROOMY, parts, files: { ...files(120), pages: { report: pagePicture } }, dir, ...more });

test('two pictures on their way: every frame of every part is its own, also past the real frames', { skip, timeout: 120_000 }, async () => {
  const parts = [still({ startFrame: 10, frames: 40, count: 30 }), still({ startFrame: 60, frames: 7 })];
  const made = await draw(parts);
  const source = video(120).frames;
  parts.forEach((part, i) => {
    assert.equal(made[i].failed, undefined, made[i].failed);
    const got = planes(made[i].file);
    assert.equal(got.length, part.frames);
    const last = part.inputs.a.first + part.inputs.a.count - 1;
    got.forEach((picture, k) => {
      const n = Math.min(last, part.startFrame + k);
      assert.ok(worst(picture, source[n]) <= 1, `part ${i} frame ${k} is not video frame ${n}`);
      assert.ok(worst(picture, source[n + 1]) > 1, `part ${i} frame ${k} is the next one`);
    });
  });
});

test('a page asks for no camera picture, and the pictures before and after it are the right ones', { skip, timeout: 160_000 }, async () => {
  const parts = [
    paged({ startFrame: 20, frames: 14, at: 4, covered: 6 }), // in the middle
    paged({ startFrame: 40, frames: 10, at: 0, covered: 5 }), // from its first picture
    paged({ startFrame: 60, frames: 10, at: 6, covered: 4 }), // to its last
    paged({ startFrame: 80, frames: 8, at: 0, covered: 8 }), // all of it
  ];
  const asked = parts.map(() => []);
  const made = await draw(parts, { beforeFrame: ({ part, k, wants }) => { asked[parts.findIndex((p) => p.startFrame === part.startFrame)][k] = wants; } });
  const source = video(120).frames;
  parts.forEach((part, i) => {
    assert.equal(made[i].failed, undefined, made[i].failed);
    assert.deepEqual(asked[i], Array.from({ length: part.frames }, (_, k) => (under(part, k) ? {} : { a: part.startFrame + k })), `part ${i}`);
    const got = planes(made[i].file);
    assert.equal(got.length, part.frames);
    got.forEach((picture, k) => {
      const far = worst(picture, source[part.startFrame + k]);
      assert.ok(under(part, k) ? far > 60 : far <= 1, `part ${i} frame ${k} differs by ${far}`);
    });
  });
});

/** No FFmpeg and no browser of this process is left (one that was just ended may take a moment to be gone). */
async function noChildren() {
  const running = () => process.getActiveResourcesInfo().filter((kind) => kind === 'ProcessWrap').length;
  for (let tries = 0; running() && tries < 100; tries += 1) await sleep(50);
  assert.equal(running(), 0, 'a process is still running');
}

test('a cancel while two pictures are on their way leaves no process and no file', { skip, timeout: 120_000 }, async () => {
  const part = paged({ startFrame: 90, frames: 12, at: 3, covered: 4 });
  for (const when of [1, 4, 11]) { // before the page, under it, and on the last picture
    const stop = new AbortController();
    const reason = new Error(`stopped by the owner at ${when}`);
    const job = draw([part], { signal: stop.signal, beforeFrame: ({ k }) => { if (k === when) setTimeout(() => stop.abort(reason), 1); } });
    await assert.rejects(job, reason);
    nothingLeft('fx-under-90-');
    await noChildren();
  }
});
