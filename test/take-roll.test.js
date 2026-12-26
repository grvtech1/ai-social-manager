// One roll: the light copies of a video's takes joined without a new encode. Where each take stands is read from the
// joined file; a roll with a picture missing, a take's sound away from its picture or two picture sizes is not used.
// Small made videos only.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { ffmpeg, locateFfmpeg, runBinary } from '../src/media/ffmpeg.js';
import { proxyFile, proxyRoot, removeProxy, requestProxy, resetProxyQueue } from '../src/media/take-proxy.js';
import { placesIn, requestRoll, resetRollQueue, rollName } from '../src/media/take-roll.js';

const roomy = () => 50e9;

async function madeTake(id, { size = '64x112', seconds = 1, rate = 30, sound = true } = {}) {
  fs.mkdirSync(paths.uploads, { recursive: true });
  const file = path.join(paths.uploads, `${id}.mp4`);
  const audio = sound ? ['-f', 'lavfi', '-i', `sine=frequency=300:sample_rate=44100:duration=${seconds}`] : [];
  await ffmpeg(['-v', 'error', '-f', 'lavfi', '-i', `testsrc2=size=${size}:rate=${rate}:duration=${seconds}`, ...audio, '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', file]);
  return { id, path: file, seconds };
}
const countPictures = async (file) => (await runBinary(locateFfmpeg().ffprobe, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'packet=pts_time', '-of', 'csv=p=0', file])).stdout.trim().split('\n').length;
const rolls = () => fs.readdirSync(proxyRoot()).filter((n) => n.startsWith('roll-')).sort();

async function rollOf(contentId, takes, opts = {}) {
  const first = requestRoll(contentId, takes, { free: roomy, ...opts });
  if (first.state !== 'making') return first;
  await requestProxy.idle();
  return requestRoll(contentId, takes, { free: roomy, ...opts });
}

test('placesIn reads where each take stands, and refuses a missing picture or sound away from its picture', () => {
  const own = (n) => ({ pictures: Array.from({ length: n }, (_, i) => i / 30), sound: [-0.021, 0, 0.021] });
  const roll = { pictures: [0.021, 0.054, 0.087, 0.121, 0.154], sound: [0, 0.021, 0.042, 0.1, 0.121, 0.142] };
  assert.deepEqual(placesIn(roll, [own(3), own(2)]), [{ from: 0.021, seconds: 0.1 }, { from: 0.121, seconds: 0.067 }]);
  assert.throws(() => placesIn({ ...roll, pictures: roll.pictures.slice(1) }, [own(3), own(2)]), /4 pictures, its takes 5/);
  assert.throws(() => placesIn({ ...roll, sound: [0, 0.021, 0.042, 0.13, 0.151, 0.172] }, [own(3), own(2)]), /ms from its picture/);
});

test('the takes of a video are joined in order: every picture, each take\'s own place, and one that is new goes to the end', async () => {
  resetProxyQueue();
  resetRollQueue();
  const takes = [await madeTake('ast_rollone1', { seconds: 1 }), await madeTake('ast_rolltwo1', { seconds: 2, rate: 24, sound: false })];
  const third = await madeTake('ast_rollthree1', { seconds: 1 });
  try {
    const two = await rollOf('cnt_rolltest1', takes);
    assert.equal(two.state, 'ready');
    assert.deepEqual(two.takes.map((t) => [t.id, t.seconds]), [['ast_rollone1', 1], ['ast_rolltwo1', 2]]);
    assert.equal(two.takes[0].from < 0.05, true);
    assert.ok(Math.abs(two.takes[1].from - two.takes[0].from - 1) < 0.05, `second take at ${two.takes[1].from}`);
    assert.equal(await countPictures(two.file), await countPictures(proxyFile('ast_rollone1')) + await countPictures(proxyFile('ast_rolltwo1')));
    assert.equal(two.key, rollName('cnt_rolltest1', takes));

    const three = await rollOf('cnt_rolltest1', [...takes, third]);
    assert.equal(three.state, 'ready');
    assert.deepEqual(three.takes.slice(0, 2), two.takes, 'the places before it stay');
    assert.deepEqual(rolls(), [`${three.key}.json`, `${three.key}.mp4`], 'a video has one roll');

    removeProxy('ast_rolltwo1');
    assert.deepEqual(rolls(), [], 'a removed take leaves no roll that shows it');
  } finally {
    for (const t of [...takes, third]) removeProxy(t.id);
  }
});

test('takes of two picture sizes, or a disk without room, make no roll', async () => {
  resetProxyQueue();
  resetRollQueue();
  const takes = [await madeTake('ast_rollsize1'), await madeTake('ast_rollsize2', { size: '112x64' })];
  try {
    assert.equal(requestRoll('cnt_rolltest2', takes, { free: () => 0 }).state, 'skipped');
    assert.equal((await rollOf('cnt_rolltest2', takes)).state, 'failed');
    assert.deepEqual(rolls(), []);
  } finally {
    for (const t of takes) removeProxy(t.id);
  }
});
