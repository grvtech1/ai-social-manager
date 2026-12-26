// The effects render host on made-up pictures (no person): the part has exactly its frames, an untouched frame comes back
// as it was, held frames are held and the planned parts meet the video they lie on.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { renderFootagePart, renderFootageParts } from '../src/media/footage-render.js';
import { planFootage } from '../src/footage-fx/index.js';
import { probe } from '../src/media/ffmpeg.js';
import { launchBrowser } from '../src/media/cdp.js';
import { clip, WORDS, zoom, whip } from './footage-fx-helpers.js';
import { dir, files, noBrowser as skip, planes, ROOMY, still, video, worst } from './footage-render-helpers.js';

test('footage render: an untouched part has exactly its frames, each the frame it replaces', { skip }, async () => {
  const progress = [];
  const done = await renderFootagePart({ ...ROOMY, part: still(), files: files(), dir, onProgress: (p) => progress.push(p.frame) });
  assert.equal(done.failed, undefined, done.failed);
  assert.equal(path.basename(done.file), `fx-under-5-${done.software ? 'sw' : 'gpu'}.mp4`);
  const stream = (await probe(done.file)).streams[0];
  assert.equal(Number(stream.nb_frames), 6);
  assert.deepEqual([stream.color_space, stream.color_range], ['bt709', 'tv']);
  planes(done.file).forEach((picture, k) => {
    assert.ok(worst(picture, video().frames[5 + k]) <= 1, `frame ${k} differs by ${worst(picture, video().frames[5 + k])}`);
    assert.ok(worst(picture, video().frames[6 + k]) > 1, `frame ${k} is not the next one`);
  });
  assert.deepEqual(progress, [1, 2, 3, 4, 5, 6]);
  assert.ok(done.timing.drawMs >= 0 && done.timing.totalMs > 0);
});

test('footage render: past its real frames an input is held, also without a graphics chip', { skip }, async () => {
  const done = await renderFootagePart({ ...ROOMY, part: still({ startFrame: 20, frames: 6, count: 3 }), files: files(), dir, forceSoftware: true });
  assert.equal(done.software, true);
  assert.match(path.basename(done.file), /-sw\.mp4$/);
  const got = planes(done.file);
  for (const [k, n] of [[0, 20], [1, 21], [2, 22], [3, 22], [4, 22], [5, 22]]) assert.ok(worst(got[k], video().frames[n]) <= 1, `part frame ${k} shows video frame ${n}`);
});

test('footage render: the planned zoom and whip start and end on the frames they replace, in one browser', { skip }, async () => {
  const { parts } = planFootage({ clip: clip(), words: WORDS, effects: [zoom('fx1', 10), whip('fx2', 33)] });
  assert.deepEqual(parts.map((p) => p.hook), ['under', 'over']);
  let launches = 0;
  const made = await renderFootageParts({ ...ROOMY, parts, files: files(), dir, launch: (o) => { launches += 1; return launchBrowser(o); } });
  assert.equal(launches, 1, 'one browser serves all the parts of a call');
  for (const [i, part] of parts.entries()) {
    const done = made[i];
    assert.equal(done.failed, undefined, done.failed);
    const got = planes(done.file);
    assert.equal(got.length, part.frames);
    assert.ok(worst(got[0], video().frames[part.startFrame]) <= 2, `${part.id} first frame: ${worst(got[0], video().frames[part.startFrame])}`);
    const last = part.startFrame + part.frames - 1;
    assert.ok(worst(got.at(-1), video().frames[last]) <= 2, `${part.id} last frame: ${worst(got.at(-1), video().frames[last])}`);
    const middle = Math.floor(part.frames / 2) - 1;
    assert.ok(worst(got[middle], video().frames[part.startFrame + middle]) > 3, `${part.id} moves in the middle`);
  }
});
