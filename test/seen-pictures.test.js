// The small pictures of a repeat finding, made with FFmpeg from two tiny generated clips: the right moment of the right video,
// 270x480, made once. Each clip is black for its first point (8 s) and another grey for its second.
import { freshDb } from './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ffmpeg, probe, locateFfmpeg } from '../src/media/ffmpeg.js';
import { paths } from '../src/config.js';
import { seenWithPictures } from '../src/content/seen-videos.js';
import { addVideo, addAsset, packageOf, dayOf } from './seen-seed.mjs';

const skip = !locateFfmpeg().ffmpeg ? 'no FFmpeg' : false;

async function clip(id, second) {
  const file = path.join(paths.media, id, `rnd_${id}`, 'final.mp4');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  await ffmpeg(['-v', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=108x192:r=5:d=8', '-f', 'lavfi', '-i', `color=c=${second}:s=108x192:r=5:d=8`,
    '-filter_complex', 'concat=n=2:v=1:a=0', '-pix_fmt', 'yuv420p', file]);
  return file;
}

const onDisk = (url) => path.join(paths.data, ...url.slice('/files/'.length).split('/').map(decodeURIComponent));

/** The mean grey of a picture, 0 black to 255 white. */
async function grey(file) {
  const raw = `${file}.gray`;
  await ffmpeg(['-v', 'error', '-i', file, '-vf', 'scale=1:1:flags=area,format=gray', '-f', 'rawvideo', raw]);
  const [value] = fs.readFileSync(raw);
  fs.rmSync(raw);
  return value;
}

test('a card finding gets one picture of each video at the card time, made once', { skip }, async () => {
  const db = freshDb('pic');
  addAsset(db, 'clip-a', 'same-sha');
  const stock = { kind: 'stock', assetId: 'clip-a' };
  addVideo(db, 'pic-old', { posted: dayOf(12), video: await clip('pic-old', 'gray'), pkg: packageOf({ first: 'purani baat alag thi', line: 'old line', points: [stock] }) });
  addVideo(db, 'pic-me', { video: await clip('pic-me', 'white'), pkg: packageOf({ first: 'nayi kahani shuru karte', line: 'new words', points: [stock] }) });

  const out = await seenWithPictures(db, 'pic-me');
  assert.equal(out.findings.length, 1);
  const [f] = out.findings;
  assert.deepEqual([f.here.picture.state, f.there.picture.state], ['ready', 'ready']);
  const mine = onDisk(f.here.picture.url);
  const theirs = onDisk(f.there.picture.url);
  const size = (await probe(mine)).streams[0];
  assert.deepEqual([size.width, size.height], [270, 480]);
  assert.ok(await grey(mine) > 230, 'this video at 8.6 s is white');
  const old = await grey(theirs);
  assert.ok(old > 90 && old < 170, `the older video at 8.6 s is grey: ${old}`);

  const before = fs.statSync(mine).mtimeMs;
  await seenWithPictures(db, 'pic-me');
  assert.equal(fs.statSync(mine).mtimeMs, before);
  assert.deepEqual(fs.readdirSync(path.dirname(mine)), [path.basename(mine)], 'no half made file is left');
});

test('two videos with the same first words give one finding with two opening pictures', { skip }, async () => {
  const db = freshDb('open');
  const words = 'ye setting abhi band karo';
  addVideo(db, 'open-old', { posted: dayOf(12), video: await clip('open-old', 'gray'), pkg: packageOf({ first: words, line: 'old line here' }) });
  addVideo(db, 'open-me', { video: await clip('open-me', 'white'), pkg: packageOf({ first: words, line: 'something new' }) });
  const [f, ...rest] = (await seenWithPictures(db, 'open-me')).findings;
  assert.equal(rest.length, 0);
  assert.deepEqual([f.kind, f.here.picture.state, f.there.picture.state], ['start', 'ready', 'ready']);
  assert.match(f.here.picture.url, /seen\/0\.jpg$/);
});

test('a video that cannot be read says so and leaves nothing behind', { skip }, async () => {
  const db = freshDb('bad');
  const words = 'ye setting abhi band karo';
  addVideo(db, 'bad-old', { posted: dayOf(12), pkg: packageOf({ first: words }) });
  addVideo(db, 'bad-me', { pkg: packageOf({ first: words, line: 'something new' }) });
  const warned = [];
  const [f] = (await seenWithPictures(db, 'bad-me', { log: { warn: (m) => warned.push(m) } })).findings;
  assert.equal(f.here.picture.state, 'failed');
  assert.equal(warned.length, 2);
  assert.deepEqual(fs.readdirSync(path.join(paths.media, 'bad-me', 'rnd_bad-me', 'seen')), []);
});
