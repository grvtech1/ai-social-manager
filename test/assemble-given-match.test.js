// Editor 2c: a section of the joined clip is matched like the whole join (src/media/assemble.js). matchFor() measures
// the nudges for a set of parts; joinTakes({ match }) uses given nudges instead of measuring its own parts. Without
// `match` a join measures exactly as before.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { ffmpeg, ffmpegVersion } from '../src/media/ffmpeg.js';
import { joinTakes, matchFor } from '../src/media/assemble.js';

async function take(file, colour, seconds, volume = '0dB') {
  await ffmpeg(['-v', 'error', '-f', 'lavfi', '-i', `color=c=${colour}:s=180x320:r=30:d=${seconds}`, '-f', 'lavfi', '-i', `sine=frequency=330:sample_rate=48000:d=${seconds}`, '-af', `volume=${volume}`, '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-shortest', file], { timeoutMs: 60_000 });
}

/** A stand-in FFmpeg for the join itself: it keeps the arguments and writes the output file. */
function recorder() {
  const calls = [];
  const run = async (args) => { calls.push(args); fs.writeFileSync(args.at(-1), 'joined'); return { stdout: '', stderr: '' }; };
  return { calls, run };
}

test('joinTakes with a given match uses it; matchFor measures what a join of those parts would', { skip: !ffmpegVersion() && 'FFmpeg not installed', timeout: 120_000 }, async () => {
  fs.mkdirSync(paths.tmp, { recursive: true });
  const dir = fs.mkdtempSync(path.join(paths.tmp, 'given-match-'));
  try {
    const a = path.join(dir, 'a.mp4');
    const b = path.join(dir, 'b.mp4');
    await take(a, '0x808080', 4);
    await take(b, '0x8c8a83', 3, '-6dB');
    const levels = { [a]: -20, [b]: -26 };
    // The whole join shows take A most: B is nudged towards it.
    const whole = [{ file: a, in: 0.5, out: 3.5 }, { file: b, in: 1, out: 2 }];
    const measured = await matchFor({ segments: whole, levels });
    assert.ok(measured[b].gain < 1 && measured[b].db > 4, JSON.stringify(measured));
    assert.deepEqual(measured[a], { gain: 1, du: 0, dv: 0, db: 0 });
    // A section that shows take B most would make B the main take on its own; with the whole join's match it does not.
    const section = [{ file: a, in: 3, out: 3.3 }, { file: b, in: 0.2, out: 2.8 }];
    const own = recorder();
    const alone = await joinTakes({ segments: section, out: path.join(dir, 'alone.mp4'), preset: 'ultrafast', levels, run: own.run });
    assert.deepEqual(alone.matched[b], { gain: 1, du: 0, dv: 0, db: 0 }, 'measured on its own parts, B is the main take');
    const given = recorder();
    const r = await joinTakes({ segments: section, out: path.join(dir, 'given.mp4'), preset: 'ultrafast', levels, match: measured, run: given.run });
    assert.deepEqual(r.matched, measured);
    const graph = given.calls[0][given.calls[0].indexOf('-filter_complex') + 1];
    assert.match(graph, new RegExp(`lutyuv=y='clip\\(16\\+\\(val-16\\)\\*${measured[b].gain}`), 'B nudged as in the whole join');
    assert.match(graph, new RegExp(`volume=${measured[b].db}dB`));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
