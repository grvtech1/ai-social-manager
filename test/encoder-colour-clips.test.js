// The colours of the clips a video is made of: every one comes out as BT.709 numbers that say so, whatever it was made
// from, and a red stays the same red.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { defaultSettings } from '../src/core/settings.js';
import { makeMaster } from '../src/looks/reuse-media.js';
import { joinTakes } from '../src/media/assemble.js';
import { ffmpeg, probe } from '../src/media/ffmpeg.js';
import { encodeFrames } from '../src/media/frame-encode.js';
import { encodePresenter, encodeStockClip, stackSplit } from '../src/media/split.js';
import { proxyArgs } from '../src/media/take-proxy.js';
import { assertBt709, folder, near, PHONE, RED, redStill, redVideo, shown, skip } from './colour-helpers.js';

/** A presenter track of `take`, as a face-first video makes it. */
const presenterOf = (dir, take) => encodePresenter({
  dir, settings: defaultSettings(), pkg: { presenter: { mode: 'camera', focusY: 0.5 } }, asset: { path: take }, total: 0.3,
  frame: { presH: 1920, order: 'faceTop' },
});

test('a red made from RGB comes through the split screen as the same red, from either half', { skip }, async (t) => {
  const dir = folder(t);
  const [width, height] = [1080, 240];
  const picture = Buffer.alloc(width * height * 4);
  for (let i = 0; i < picture.length; i += 4) picture.set([...RED, 255], i);
  const drawn = path.join(dir, 'drawn.mp4');
  await encodeFrames({ out: drawn, w: width, h: height, count: 6, frameAt: () => picture });
  near(await shown(drawn, { width, height }, 500, 100), 'a drawn clip');

  const clip = await encodeStockClip({ dir, index: 0, asset: { path: drawn }, duration: 0.2, frame: { clipH: height, top: 0 } });
  near(await shown(clip, { width, height }, 500, 100), 'a clip half');

  await stackSplit({ dir, presenterFile: drawn, clipFiles: [clip], settings: {}, frame: { order: 'faceTop', presH: height }, total: 0.2, out: 'video.mp4' });
  const both = path.join(dir, 'video.mp4');
  near(await shown(both, { width, height: 2 * height }, 500, 100), 'the upper half');
  near(await shown(both, { width, height: 2 * height }, 500, height + 100), 'the lower half');
  await assertBt709(both);
});

test('a clip that does not say its colours is taken as BT.709: its red is not moved', { skip }, async (t) => {
  const dir = folder(t);
  const untagged = await redVideo(path.join(dir, 'untagged.mp4'), 'bt709', null, '1080x240');
  const clip = await encodeStockClip({ dir, index: 0, asset: { path: untagged }, duration: 0.2, frame: { clipH: 240, top: 0 } });
  near(await shown(clip, { width: 1080, height: 240 }, 500, 100), 'an untagged clip');
});

test('his presenter track is BT.709, whatever the clip said', { skip }, async (t) => {
  const dir = folder(t);
  const out = await presenterOf(dir, await redVideo(path.join(dir, 'phone.mp4'), 'bt601', 'smpte170m'));
  near(await shown(out, PHONE, 500, 900), 'the presenter');
  await assertBt709(out);
});

test('an HDR clip is brought into BT.709 light as the join brings it, not only renamed', { skip }, async (t) => {
  const dir = folder(t);
  const hdr = path.join(dir, 'hdr.mp4');
  await ffmpeg(['-f', 'lavfi', '-i', 'color=c=0xE0C0A0:s=1080x1920:r=30:d=0.4', '-vf', 'format=yuv420p,setparams=range=tv:colorspace=bt2020nc:color_primaries=bt2020:color_trc=arib-std-b67',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-qp', '0', hdr]);
  const joined = path.join(dir, 'joined.mp4');
  await joinTakes({ segments: [{ file: hdr, in: 0, out: 0.3 }], out: joined, preset: 'ultrafast' });
  const wanted = await shown(joined, PHONE, 500, 900);
  near(await shown(await presenterOf(dir, hdr), PHONE, 500, 900), 'the presenter', wanted, 4);
  const clip = await encodeStockClip({ dir, index: 0, asset: { path: hdr }, duration: 0.2, frame: { clipH: 1920, top: 0 } });
  near(await shown(clip, PHONE, 500, 900), 'a clip', wanted, 4);
});

test('a picked drawing becomes a clip that says BT.709 and keeps its colour', { skip }, async (t) => {
  const dir = folder(t);
  const out = path.join(dir, 'master.mp4');
  await makeMaster({ picture: true, path: await redStill(path.join(dir, 'picked.png')) }, out, { seconds: 0.3 });
  near(await shown(out, PHONE, 500, 900), 'the master');
  await assertBt709(out);
});

test('an HDR file that names only its transfer is tone-mapped as BT.2020: in the join, the presenter and a clip', { skip }, async (t) => {
  const dir = folder(t);
  const hlg = async (name, says) => {
    const file = path.join(dir, name);
    await ffmpeg(['-f', 'lavfi', '-i', 'color=c=0xE0C0A0:s=1080x1920:r=30:d=0.4', '-vf', `format=yuv420p,setparams=range=tv:${says}:color_trc=arib-std-b67`,
      '-c:v', 'libx264', '-preset', 'ultrafast', '-qp', '0', file]);
    return file;
  };
  const full = await hlg('full.mp4', 'colorspace=bt2020nc:color_primaries=bt2020');
  const bare = await hlg('bare.mp4', 'colorspace=unknown:color_primaries=unknown');
  const said = (await probe(bare)).streams[0];
  assert.deepEqual([said.color_transfer, said.color_space ?? 'unknown', said.color_primaries ?? 'unknown'], ['arib-std-b67', 'unknown', 'unknown']);
  const joined = async (take, name) => {
    const out = path.join(dir, name);
    await joinTakes({ segments: [{ file: take, in: 0, out: 0.3 }], out, preset: 'ultrafast' });
    return shown(out, PHONE, 500, 900);
  };
  const wanted = await joined(full, 'full-joined.mp4');
  near(await joined(bare, 'bare-joined.mp4'), 'the join', wanted, 4);
  near(await shown(await presenterOf(dir, bare), PHONE, 500, 900), 'the presenter', wanted, 4);
  const clip = await encodeStockClip({ dir, index: 0, asset: { path: bare }, duration: 0.2, frame: { clipH: 1920, top: 0 } });
  near(await shown(clip, PHONE, 500, 900), 'a clip', wanted, 4);
  // and the editor's copy of such a take asks for the same
  assert.match(proxyArgs(bare, path.join(dir, 'proxy.mp4'), { video: said }).join(' '), /setparams=colorspace=bt2020nc:color_primaries=bt2020,zscale=t=linear/);
});
