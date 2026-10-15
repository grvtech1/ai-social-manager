// The chosen parts of his takes joined into one camera clip: an exact seek per part, upright
// 1080×1920 at 30 fps, 12 ms sound fades at every cut, HDR tone-mapped; the joined length is the
// parts' lengths added up, sound and picture together.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { ffmpeg, ffmpegVersion, probe } from '../src/media/ffmpeg.js';
import { JOIN, joinArgs, joinTakes } from '../src/media/assemble.js';
import { lookDiff, measureTakeLook } from '../src/media/take-measure.js';

test('joinArgs: one exact seek per part, fades at both ends, tone-mapping only for an HDR take, silence for a mute one', () => {
  const facts = { 'a.mp4': { hdr: false, audio: true }, 'b.mov': { hdr: true, audio: true }, 'c.mp4': { hdr: false, audio: false } };
  const args = joinArgs([{ file: 'a.mp4', in: 1.5, out: 3 }, { file: 'b.mov', in: 0, out: 2 }, { file: 'c.mp4', in: 4, out: 5 }], facts, 'out.mp4');
  assert.deepEqual(args.slice(0, 6), ['-ss', '1.500', '-t', '1.500', '-i', 'a.mp4']);
  const graph = args[args.indexOf('-filter_complex') + 1];
  assert.equal((graph.match(/zscale=t=linear/g) ?? []).length, 1, 'only the HDR take');
  assert.match(graph, /\[1:v\]setpts=PTS-STARTPTS,zscale=t=linear/);
  assert.match(graph, /afade=t=in:d=0\.012,afade=t=out:st=1\.488:d=0\.012\[a0\]/);
  assert.match(graph, /anullsrc=r=48000:cl=stereo,atrim=0:1\.000\[a2\]/, 'a take without sound gets silence');
  assert.match(graph, /\[v0\]\[a0\]\[v1\]\[a1\]\[v2\]\[a2\]concat=n=3:v=1:a=1\[v\]\[a\]$/);
  assert.equal(args.at(-1), 'out.mp4');
  // A part that is not whole frames long is cut to whole frames, sound and picture alike.
  const odd = joinArgs([{ file: 'a.mp4', in: 1, out: 2.51 }], facts, 'o.mp4');
  assert.equal(odd[3], '1.500');
  assert.match(odd[odd.indexOf('-filter_complex') + 1], /apad=whole_dur=1\.500,atrim=0:1\.500/);
});

async function take(file, color, seconds) {
  await ffmpeg(['-f', 'lavfi', '-i', `color=c=${color}:s=540x960:r=60:d=${seconds}`, '-f', 'lavfi', '-i', `sine=frequency=330:sample_rate=48000:d=${seconds}`, '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-shortest', file]);
}

test('joinTakes: parts of two takes become one upright 30 fps clip as long as the parts, with sound', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  fs.mkdirSync(paths.tmp, { recursive: true });
  const dir = fs.mkdtempSync(path.join(paths.tmp, 'join-test-'));
  try {
    const a = path.join(dir, 'a.mp4');
    const b = path.join(dir, 'b.mp4');
    await take(a, 'red', 4);
    await take(b, 'blue', 3);
    const out = path.join(dir, 'joined.mp4');
    const r = await joinTakes({ segments: [{ file: a, in: 0.5, out: 1.5 }, { file: b, in: 1, out: 2.5 }, { file: a, in: 3, out: 3.5 }], out, preset: 'ultrafast' });
    assert.equal(r.seconds, 3);
    const info = await probe(out);
    const v = info.streams.find((s) => s.codec_type === 'video');
    assert.deepEqual([v.width, v.height, v.r_frame_rate], [JOIN.w, JOIN.h, '30/1']);
    assert.ok(info.streams.some((s) => s.codec_type === 'audio'));
    assert.ok(Math.abs(Number(info.format.duration) - 3) < 0.1, `duration ${info.format.duration}`);
    assert.ok(!fs.existsSync(`${out}.part.mp4`));
    await assert.rejects(joinTakes({ segments: [], out }), /Nothing to join/);
    // Two takes of the same colour look alike; red and blue do not.
    const [la, lb] = [await measureTakeLook(a), await measureTakeLook(b)];
    assert.equal(lookDiff(la.look, la.look), 0);
    assert.ok(lookDiff(la.look, lb.look) > 0.3);
    assert.equal(la.clipped, false);
    assert.equal(lookDiff(null, lb.look), 0.2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
