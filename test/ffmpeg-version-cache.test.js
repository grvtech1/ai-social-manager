// 5 Dec perf: /api/overview asked ffmpegVersion() on every call, and each call ran `ffmpeg -version` with spawnSync
// (~70 ms of a blocked event loop per Today load). The version is now read once per server run, like the ffmpeg path.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { ffmpegVersion, resetFfmpegVersionCache } from '../src/media/ffmpeg.js';

const locate = () => ({ ffmpeg: 'C:/tools/ffmpeg.exe', ffprobe: 'C:/tools/ffprobe.exe' });
const runner = (stdout) => {
  const calls = [];
  const run = (bin, args) => { calls.push([bin, args]); return { status: 0, stdout }; };
  return { run, calls };
};

beforeEach(() => resetFfmpegVersionCache());

test('ffmpegVersion runs ffmpeg once, then answers from memory', () => {
  const { run, calls } = runner('ffmpeg version 7.1-essentials_build\nbuilt with gcc\n');
  assert.equal(ffmpegVersion({ run, locate }), 'ffmpeg version 7.1-essentials_build');
  assert.equal(ffmpegVersion({ run, locate }), 'ffmpeg version 7.1-essentials_build');
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], ['C:/tools/ffmpeg.exe', ['-hide_banner', '-version']]);
});

// 9 Dec review: an empty answer re-ran spawnSync on every preflight load; it is now held for 60 s like a missing FFmpeg.
test('ffmpegVersion holds an empty answer for 60 s, then asks again', () => {
  const { run, calls } = runner('');
  let clock = 0;
  const now = () => clock;
  assert.equal(ffmpegVersion({ run, locate, now }), null);
  clock += 59_000;
  assert.equal(ffmpegVersion({ run, locate, now }), null);
  assert.equal(calls.length, 1, 'the second ask inside 60 s did not run ffmpeg again');
  clock += 2_000;
  assert.equal(ffmpegVersion({ run, locate, now }), null);
  assert.equal(calls.length, 2);
});

test('ffmpegVersion is null while FFmpeg is missing, and finds it once it is installed', () => {
  const missing = () => { throw new Error('FFmpeg was not found'); };
  const { run, calls } = runner('ffmpeg version 8.0\n');
  let clock = 0; // a missing FFmpeg is remembered for 60 s, so the clock moves on before it is installed
  const now = () => clock;
  assert.equal(ffmpegVersion({ run, locate: missing, now }), null);
  assert.equal(calls.length, 0);
  clock += 61_000;
  assert.equal(ffmpegVersion({ run, locate, now }), 'ffmpeg version 8.0');
  assert.equal(calls.length, 1);
});

test('ffmpegVersion remembers a missing FFmpeg for 60 s, then looks again', () => {
  let located = 0;
  const missing = () => { located += 1; throw new Error('FFmpeg was not found'); };
  const { run } = runner('ffmpeg version 8.0\n');
  let clock = 1_000_000;
  const now = () => clock;
  assert.equal(ffmpegVersion({ run, locate: missing, now }), null);
  clock += 59_000;
  assert.equal(ffmpegVersion({ run, locate: missing, now }), null);
  assert.equal(located, 1, 'the second ask inside 60 s did not look again');
  clock += 2_000;
  assert.equal(ffmpegVersion({ run, locate, now }), 'ffmpeg version 8.0', 'after 60 s it finds a fresh install');
});

test('ffmpegVersion: a successful answer is still kept for good, whatever the clock says', () => {
  const { run, calls } = runner('ffmpeg version 7.1\n');
  let clock = 0;
  const now = () => clock;
  assert.equal(ffmpegVersion({ run, locate, now }), 'ffmpeg version 7.1');
  clock += 10 * 60_000;
  assert.equal(ffmpegVersion({ run, locate, now }), 'ffmpeg version 7.1');
  assert.equal(calls.length, 1);
});
