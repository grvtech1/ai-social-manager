// The colours through the join of takes and through one scene's clip: takes and recordings that say different things
// about their colours each keep their own red.
import './helpers.js';
import test from 'node:test';
import path from 'node:path';
import { defaultSettings } from '../src/core/settings.js';
import { joinTakes } from '../src/media/assemble.js';
import { encodeScene } from '../src/media/render.js';
import { assertBt709, folder, near, PHONE, redStill, redVideo, shown, skip } from './colour-helpers.js';

test('a take tagged BT.601 is converted by the join, not only renamed', { skip }, async (t) => {
  const dir = folder(t);
  const take = await redVideo(path.join(dir, 'take.mp4'), 'bt601', 'smpte170m');
  const out = path.join(dir, 'joined.mp4');
  await joinTakes({ segments: [{ file: take, in: 0, out: 0.3 }], out, preset: 'ultrafast' });
  near(await shown(out, PHONE, 500, 900), 'the joined take');
  await assertBt709(out);
});

test('takes that say different colours each keep their own in one join', { skip }, async (t) => {
  const dir = folder(t);
  const old = await redVideo(path.join(dir, 'old.mp4'), 'bt601', 'smpte170m');
  const silent = await redVideo(path.join(dir, 'silent.mp4'), 'bt601'); // says nothing: the join reads it as BT.601
  const usual = await redVideo(path.join(dir, 'usual.mp4'), 'bt709', 'bt709');
  for (const [name, first] of [['old', old], ['silent', silent]]) {
    const out = path.join(dir, `${name}-joined.mp4`);
    await joinTakes({ segments: [{ file: first, in: 0, out: 0.3 }, { file: usual, in: 0, out: 0.3 }], out, preset: 'ultrafast' });
    near(await shown(out, PHONE, 500, 900, 3), `the first take (${name})`);
    near(await shown(out, PHONE, 500, 900, 13), `the BT.709 take after it (${name})`);
  }
});

test('a still and a screen recording of one scene come out in their own colours', { skip }, async (t) => {
  const dir = folder(t);
  const png = await redStill(path.join(dir, 'still.png'));
  const settings = (motion) => ({ ...defaultSettings(), production: { ...defaultSettings().production, motion } });
  for (const motion of ['none', 'dynamic']) {
    const still = await encodeScene({ dir, index: 0, steps: [{ file: png, start: 0 }], duration: 0.2, settings: settings(motion), prefix: motion });
    near(await shown(still, PHONE, 500, 100), `a still, motion ${motion}`);
  }
  const recording = await redVideo(path.join(dir, 'screen.mp4'), 'bt709', null, '640x360');
  const made = await encodeScene({
    dir, index: 1, steps: [{ file: png }], duration: 0.2, settings: settings('none'),
    asset: { kind: 'screen_recording', path: recording }, videoRect: { x: 40, y: 600, w: 1000, h: 564 }, prefix: 'screen',
  });
  near(await shown(made, PHONE, 500, 100), 'the still behind');
  near(await shown(made, PHONE, 540, 880), 'the recording');
});
