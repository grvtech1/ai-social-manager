// Every light copy has one shape (30 pictures a second, 48 kHz stereo, BT.709, sound as long as the picture), so the
// copies of a video's takes can be joined; and a time on a copy stays the time on its take within half a picture.
// Small made videos only.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { ffmpeg, probe } from '../src/media/ffmpeg.js';
import { PROXY, proxyFile, proxyRoot, requestProxy, removeProxy, resetProxyQueue } from '../src/media/take-proxy.js';

const HALF_PICTURE = 1 / 60 + 0.001;

/** When each picture of a file starts and how bright it is. */
async function pictures(file) {
  const { stdout } = await ffmpeg(['-v', 'error', '-i', file, '-an', '-vf', 'signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=-', '-fps_mode', 'passthrough', '-f', 'null', '-']);
  const times = [...stdout.matchAll(/pts_time:([\d.]+)/g)].map((m) => Number(m[1]));
  const light = [...stdout.matchAll(/YAVG=([\d.]+)/g)].map((m) => Number(m[1]));
  return times.map((t, i) => ({ t, y: light[i] }));
}

async function madeTake(id, args) {
  fs.mkdirSync(paths.uploads, { recursive: true });
  const file = path.join(paths.uploads, `${id}.mp4`);
  await ffmpeg(['-v', 'error', ...args, '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', file]);
  return { id, path: file, seconds: 3 };
}

async function copyOf(take) {
  resetProxyQueue();
  assert.equal(requestProxy(take, { free: () => 50e9 }).state, 'making');
  await requestProxy.idle();
  return proxyFile(take.id);
}

test('a time on the copy is the time on the take within half a picture, when the take\'s pictures come unevenly', async () => {
  // 36 pictures, each its own brightness, 50 to 117 ms apart; mono 44.1 kHz sound.
  const take = await madeTake('ast_shapeuneven1', ['-f', 'lavfi', '-i', "color=c=black:s=64x112:r=12:d=3,geq=lum='40+mod(N*67\\,180)':cb=128:cr=128,settb=1/1000,setpts='(N+0.4*mod(N\\,3))/12/TB'",
    '-f', 'lavfi', '-i', 'sine=frequency=300:sample_rate=44100:duration=3.1', '-fps_mode', 'passthrough', '-enc_time_base', '1/1000', '-c:a', 'aac']);
  try {
    const copy = await copyOf(take);
    const [own, made] = [await pictures(take.path), await pictures(copy)];
    assert.ok(own.length >= 30 && new Set(own.slice(1).map((p, i) => Math.round((p.t - own[i].t) * 1000))).size > 1, 'the take is uneven');
    let from = 0;
    for (const p of own) {
      const at = made.findIndex((m, i) => i >= from && Math.abs(m.y - p.y) < 12);
      assert.ok(at >= 0, `the picture at ${p.t} is in the copy`);
      assert.ok(Math.abs(made[at].t - p.t) <= HALF_PICTURE, `${p.t} in the take, ${made[at].t} in the copy`);
      from = at + 1;
    }
    const streams = (await probe(copy)).streams;
    const picture = streams.find((s) => s.codec_type === 'video');
    const sound = streams.find((s) => s.codec_type === 'audio');
    assert.deepEqual([picture.avg_frame_rate, picture.pix_fmt, picture.color_space, picture.color_transfer, picture.color_primaries], ['30/1', 'yuv420p', 'bt709', 'bt709', 'bt709']);
    assert.deepEqual([sound.sample_rate, sound.channels], ['48000', 2]);
    assert.ok(Math.abs(Number(sound.duration) - Number(picture.duration)) <= 0.025, `sound ${sound.duration} s, picture ${picture.duration} s`);
  } finally {
    removeProxy(take.id);
  }
});

test('colours written another way are converted, not only renamed; a take without sound gets a silent track', async () => {
  // Pure green in BT.601: read as BT.709 without converting it would change its brightness and colour.
  const take = await madeTake('ast_shapecolour1', ['-f', 'lavfi', '-i', 'color=c=0x00ff00:s=64x112:r=30:d=1,scale=out_color_matrix=bt601:out_range=tv,format=yuv420p',
    '-colorspace', 'smpte170m', '-color_primaries', 'smpte170m', '-color_trc', 'smpte170m', '-color_range', 'tv']);
  try {
    const copy = await copyOf(take);
    const [own, made] = [await pictures(take.path), await pictures(copy)];
    assert.ok(Math.abs(made[0].y - own[0].y) > 15, `the same numbers would be only a new label: ${own[0].y} and ${made[0].y}`);
    const sound = (await probe(copy)).streams.find((s) => s.codec_type === 'audio');
    assert.deepEqual([sound?.sample_rate, sound?.channels], ['48000', 2]);
  } finally {
    removeProxy(take.id);
  }
});

test('the copy of an older shape goes once the new one is there', async () => {
  const take = await madeTake('ast_shapeold1', ['-f', 'lavfi', '-i', 'testsrc2=size=64x112:rate=30:duration=1']);
  const old = path.join(proxyRoot(), `${take.id}.mp4`);
  fs.mkdirSync(proxyRoot(), { recursive: true });
  fs.writeFileSync(old, 'old');
  try {
    const copy = await copyOf(take);
    assert.equal(path.basename(copy), `${take.id}.${PROXY.version}.mp4`);
    assert.deepEqual([fs.existsSync(copy), fs.existsSync(old)], [true, false]);
  } finally {
    removeProxy(take.id);
  }
});
