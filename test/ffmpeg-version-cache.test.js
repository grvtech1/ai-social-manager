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

test('ffmpegVersion does not remember an empty answer (asks again next time)', () => {
  const { run, calls } = runner('');
  assert.equal(ffmpegVersion({ run, locate }), '');
  assert.equal(ffmpegVersion({ run, locate }), '');
  assert.equal(calls.length, 2);
});

test('ffmpegVersion is null while FFmpeg is missing, and finds it once it is installed', () => {
  const missing = () => { throw new Error('FFmpeg was not found'); };
  const { run, calls } = runner('ffmpeg version 8.0\n');
  assert.equal(ffmpegVersion({ run, locate: missing }), null);
  assert.equal(calls.length, 0);
  assert.equal(ffmpegVersion({ run, locate }), 'ffmpeg version 8.0');
  assert.equal(calls.length, 1);
});
