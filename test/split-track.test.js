// The clip track of a face-first video with split points: blank clips for the face points and
// the demo / AI clips between them. Clips with different colour tags (an untagged blank, a Veo
// clip tagged smpte170m) must still play at their own times, never sped up or cut short.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ffmpeg, ffmpegVersion, probe } from '../src/media/ffmpeg.js';
import { encodeGapClip, encodeStockClip, stackSplit } from '../src/media/split.js';

async function lumaAt(file, t, x, y) {
  const raw = path.join(path.dirname(file), `px-${t}.raw`);
  await ffmpeg(['-ss', t.toFixed(2), '-i', file, '-frames:v', '1', '-vf', `crop=16:16:${x}:${y},format=gray`, '-f', 'rawvideo', raw]);
  const b = fs.readFileSync(raw);
  return b.reduce((a, v) => a + v, 0) / b.length;
}

test('clips with different colour tags keep their place on the clip track', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-track-'));
  try {
    const frame = { presH: 820, clipH: 1100, top: 60 };
    // A Veo-like clip: bright yellow, tagged smpte170m (as Flow's downloads are).
    const veo = path.join(dir, 'veo.mp4');
    await ffmpeg(['-f', 'lavfi', '-i', 'color=c=0xeeee22:s=1280x720:r=24:d=3', '-pix_fmt', 'yuv420p', '-color_range', 'tv', '-colorspace', 'smpte170m', '-color_primaries', 'bt709', '-color_trc', 'iec61966-2-1', veo]);
    const strip = path.join(dir, 'strip.mp4');
    await ffmpeg(['-f', 'lavfi', '-i', 'color=c=0x445566:s=1080x820:r=30:d=7', '-pix_fmt', 'yuv420p', strip]);
    const clips = [
      await encodeGapClip({ dir, index: 0, duration: 2, frame }),
      await encodeStockClip({ dir, index: 1, asset: { path: veo }, duration: 3, frame, fit: true }),
      await encodeGapClip({ dir, index: 2, duration: 2, frame }),
    ];
    const out = await stackSplit({ dir, presenterFile: strip, clipFiles: clips, settings: {}, frame, total: 7, out: 'split.mp4' });
    const duration = Number((await probe(out)).format.duration);
    assert.ok(Math.abs(duration - 7) < 0.15, `the track lasts the whole video (${duration.toFixed(2)} s)`);
    const y = frame.presH + 550;
    assert.ok(await lumaAt(out, 1, 540, y) < 40, 'a blank first');
    assert.ok(await lumaAt(out, 3.5, 540, y) > 170, 'the AI clip in the middle, on time');
    assert.ok(await lumaAt(out, 6, 540, y) < 40, 'a blank after it');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
