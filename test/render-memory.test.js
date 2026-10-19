// Renders on the 8 GB laptop ran out of memory (13 Oct: x264 "malloc of size 6904640 failed" with three encodes at
// once): encodes side by side follow the free memory, x264 threads are shared, and an encode that still runs out of
// memory is tried again on its own.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { capX264Threads, encodeSlots, freeCommitMb, resetMemoryCache, retryOnOutOfMemory, withX264Threads, x264Threads } from '../src/media/memory.js';
import { runBinary } from '../src/media/ffmpeg.js';

const ENCODE = ['-i', 'in.mp4', '-c:v', 'libx264', '-preset', 'superfast', 'out.mp4'];
const oom = () => Object.assign(new Error('ffmpeg exited with code 3752568763 (out of memory)'), { outOfMemory: true });

test('encodes side by side follow the free memory: 1 when short, never more than the maximum', async () => {
  assert.equal(await encodeSlots({ freeMb: 800 }), 1, 'less free than the reserve still runs one encode');
  assert.equal(await encodeSlots({ freeMb: 2100 }), 1);
  assert.equal(await encodeSlots({ freeMb: 2700 }), 2);
  assert.equal(await encodeSlots({ freeMb: 9000 }), 3);
  assert.equal(await encodeSlots({ freeMb: 9000, max: 2 }), 2);
});

test('x264 threads are shared between the encodes side by side (at least 2 each)', () => {
  assert.equal(x264Threads(1, 8), 8);
  assert.equal(x264Threads(2, 8), 4);
  assert.equal(x264Threads(3, 8), 2);
  assert.equal(x264Threads(3, 4), 2);
  assert.equal(x264Threads(0, 8), 8);
});

test('the thread cap applies only inside withX264Threads, and follows awaits', async () => {
  assert.deepEqual(capX264Threads(ENCODE), ENCODE, 'no cap outside');
  const capped = await withX264Threads(3, async () => {
    await new Promise((r) => setTimeout(r, 5));
    return capX264Threads(ENCODE);
  });
  assert.deepEqual(capped, ['-i', 'in.mp4', '-c:v', 'libx264', '-threads', '3', '-preset', 'superfast', 'out.mp4']);
  assert.deepEqual(capX264Threads(ENCODE), ENCODE, 'the cap does not leak out');
});

test('out of memory, as FFmpeg says it: a failed malloc, and a decoder or thread that could not start (19 Oct); not other errors', async () => {
  const { isOutOfMemory } = await import('../src/media/ffmpeg.js');
  assert.ok(isOutOfMemory('x264 [error]: malloc of size 6904640 failed'));
  assert.ok(isOutOfMemory('[dec:h264 @ 0000] Error while opening decoder: Resource temporarily unavailable'));
  assert.ok(isOutOfMemory('pthread_create failed: Resource temporarily unavailable'));
  assert.ok(isOutOfMemory('Cannot allocate memory'));
  assert.ok(!isOutOfMemory('a.mp4: Invalid data found when processing input'));
  assert.ok(!isOutOfMemory('Resource temporarily unavailable'), 'a bare EAGAIN (a busy device) is not memory');
});

test('the thread cap leaves set threads, other codecs and copies alone, and covers every x264 output', () => {
  withX264Threads(2, () => {
    const own = ['-i', 'a', '-c:v', 'libx264', '-threads', '6', 'o.mp4'];
    assert.deepEqual(capX264Threads(own), own);
    const copy = ['-i', 'a', '-c', 'copy', 'o.mp4'];
    assert.deepEqual(capX264Threads(copy), copy);
    // A decoder's own -threads (before its -i) is not the encoder's: x264 is still capped.
    const decoders = ['-threads', '2', '-i', 'a', '-threads', '2', '-i', 'b', '-c:v', 'libx264', 'o.mp4'];
    assert.deepEqual(capX264Threads(decoders), ['-threads', '2', '-i', 'a', '-threads', '2', '-i', 'b', '-c:v', 'libx264', '-threads', '2', 'o.mp4']);
    const two = ['-i', 'a', '-map', '0', '-c:v', 'libx264', 'p.mp4', '-map', '1', '-vcodec', 'libx264', 'm.mp4'];
    assert.deepEqual(capX264Threads(two), ['-i', 'a', '-map', '0', '-c:v', 'libx264', '-threads', '2', 'p.mp4', '-map', '1', '-vcodec', 'libx264', '-threads', '2', 'm.mp4']);
  });
});

test('an encode that runs out of memory is tried once more; other failures are not retried', async () => {
  let calls = 0;
  const flaky = retryOnOutOfMemory(async (x) => {
    calls += 1;
    if (calls === 1) throw oom();
    return x * 2;
  }, { waitMs: 1 });
  assert.equal(await flaky(21), 42);
  assert.equal(calls, 2);

  let other = 0;
  const broken = retryOnOutOfMemory(async () => {
    other += 1;
    throw new Error('Invalid argument');
  }, { waitMs: 1 });
  await assert.rejects(broken(1), /Invalid argument/);
  assert.equal(other, 1);

  let always = 0;
  const hopeless = retryOnOutOfMemory(async () => {
    always += 1;
    throw oom();
  }, { waitMs: 1 });
  await assert.rejects(hopeless(1), (err) => err.outOfMemory === true);
  assert.equal(always, 2, 'one retry only');
});

test('encodes that ran out of memory together come back one at a time', async () => {
  let running = 0;
  let most = 0;
  const seen = new Set();
  const logs = [];
  const encode = retryOnOutOfMemory(async (i) => {
    if (!seen.has(i)) {
      seen.add(i);
      throw oom();
    }
    running += 1;
    most = Math.max(most, running);
    await new Promise((r) => setTimeout(r, 10));
    running -= 1;
    return i;
  }, { waitMs: 1, log: (msg, data, level) => logs.push({ msg, level }) });
  assert.deepEqual(await Promise.all([1, 2, 3].map(encode)), [1, 2, 3]);
  assert.equal(most, 1, 'the retries never overlap');
  assert.equal(logs.length, 3);
  assert.ok(logs.every((l) => l.level === 'warn' && /out of memory/.test(l.msg)));
});

test('free memory: Windows commit memory in MB, cached for a few seconds, free RAM when PowerShell fails', async () => {
  resetMemoryCache();
  let asked = 0;
  const run = async () => { asked += 1; return '4194304\r\n'; };
  assert.equal(await freeCommitMb({ run, platform: 'win32', now: 1_000 }), 4096);
  assert.equal(await freeCommitMb({ run, platform: 'win32', now: 5_000 }), 4096);
  assert.equal(asked, 1, 'the reading is cached');
  assert.equal(await freeCommitMb({ run, platform: 'win32', now: 20_000 }), 4096);
  assert.equal(asked, 2, 'and read again later');

  resetMemoryCache();
  const failing = async () => { throw new Error('PowerShell did not finish in time'); };
  const ram = await freeCommitMb({ run: failing, platform: 'win32', now: 1_000 });
  assert.ok(Number.isInteger(ram) && ram > 0, 'falls back to free RAM');

  resetMemoryCache();
  const garbage = async () => 'not a number';
  assert.ok(await freeCommitMb({ run: garbage, platform: 'win32', now: 1_000 }) > 0);

  resetMemoryCache();
  let unused = 0;
  await freeCommitMb({ run: async () => { unused += 1; return '1'; }, platform: 'linux', now: 1_000 });
  assert.equal(unused, 0, 'PowerShell is only asked on Windows');
  resetMemoryCache();
});

const node = (code) => runBinary(process.execPath, ['-e', code], { timeoutMs: 30_000 });

test('an FFmpeg run that ran out of memory says so and may be retried; other failures may not', async () => {
  await assert.rejects(node("process.stderr.write('[libx264 @ 0x1] x264 [error]: malloc of size 6904640 failed\\n' + 'x\\n'.repeat(8)); process.exit(1)"), (err) => {
    assert.equal(err.outOfMemory, true);
    assert.equal(err.retryable, true);
    assert.match(err.message, /out of memory: close other apps or render on Kaggle/);
    return true;
  });
  await assert.rejects(node("process.stderr.write('Invalid argument\\n'); process.exit(1)"), (err) => {
    assert.equal(err.outOfMemory, false);
    assert.equal(err.retryable, false);
    assert.doesNotMatch(err.message, /out of memory/);
    return true;
  });
});

test('ASM_FFMPEG_DEBUG_DIR keeps the full log of a failed run', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-ffdebug-'));
  const before = process.env.ASM_FFMPEG_DEBUG_DIR;
  process.env.ASM_FFMPEG_DEBUG_DIR = dir;
  try {
    await assert.rejects(node("process.stderr.write('first line\\n    location        : +28.6139+077.2090/\\n    com.android.capture.fps: 30\\n' + 'x\\n'.repeat(10)); process.exit(2)"));
    const files = fs.readdirSync(dir);
    assert.equal(files.length, 1);
    const dump = JSON.parse(fs.readFileSync(path.join(dir, files[0]), 'utf8'));
    assert.equal(dump.code, 2);
    assert.match(dump.stderr, /first line/, 'the lines the error message drops are kept');
    assert.doesNotMatch(dump.stderr, /location|\+28\.6139|com\.android/, 'where a recording was made is never kept');
    for (let i = 0; i < 25; i += 1) fs.writeFileSync(path.join(dir, `fail-2000-01-01T00-00-${String(i).padStart(2, '0')}.json`), '{}');
    await assert.rejects(node('process.exit(3)'));
    assert.equal(fs.readdirSync(dir).length, 20, 'only the newest dumps are kept');
  } finally {
    if (before === undefined) delete process.env.ASM_FFMPEG_DEBUG_DIR;
    else process.env.ASM_FFMPEG_DEBUG_DIR = before;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
