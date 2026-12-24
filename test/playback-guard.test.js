// v2.2 P05 Performance rule: the start-up checks of scripts/acceptance/playback-measure.mjs. The script runs its OWN app copy:
// it must refuse the live port 8787 (and its share port 8788) and any data folder that is, holds or sits inside the live
// one, and it takes its options from a short, strict command line. Nothing here starts a server or a browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { LIVE_PORTS, launchRefusal, parseArgs, freePort, fixtureOf, lowDisk } from '../scripts/acceptance/playback-guard.mjs';

const fake = { appData: path.resolve('/zz-app/data'), mainData: path.resolve('/zz-main/data'), platform: 'linux', realpath: (p) => p };
const scratch = path.resolve('/zz-scratch/run/asm-playback-1');

test('the live port and its share port are refused, in any spelling', () => {
  assert.deepEqual([...LIVE_PORTS], [8787, 8788]);
  for (const port of [8787, 8788, '8787', 8787.0]) assert.match(launchRefusal({ port, scratch, ...fake }) ?? '', /8787|8788|live/i);
  assert.equal(launchRefusal({ port: 24000, scratch, ...fake }), null);
});

test('a port that is not a usable number is refused, and so is a share port that would be the live one', () => {
  for (const port of [undefined, null, 'abc', 0, -5, 80, 70000, 1.5]) assert.ok(launchRefusal({ port, scratch, ...fake }), `refused: ${port}`);
  assert.match(launchRefusal({ port: 8786, scratch, ...fake }) ?? '', /8787/); // port + 1 is the live port
});

test('a data folder that is the live one, inside it, or holds it is refused', () => {
  assert.ok(launchRefusal({ port: 24000, scratch: fake.mainData, ...fake }));
  assert.ok(launchRefusal({ port: 24000, scratch: path.join(fake.mainData, 'tmp', 'x'), ...fake }));
  assert.ok(launchRefusal({ port: 24000, scratch: fake.appData, ...fake }));
  assert.ok(launchRefusal({ port: 24000, scratch: path.resolve('/zz-main'), ...fake }));
  assert.ok(launchRefusal({ port: 24000, scratch: '', ...fake }));
  assert.ok(launchRefusal({ port: 24000, scratch: undefined, ...fake }));
});

test('parseArgs: defaults are 50 seeks, 3 sections of 10 s, seed 1, a full-size phone fixture, no output file', () => {
  const o = parseArgs([]);
  assert.deepEqual([o.seeks, o.sections, o.sectionSeconds, o.seed], [50, 3, 10, 1]);
  assert.deepEqual(o.fixture, { width: 1080, height: 1920, fps: 30, seconds: 60 });
  assert.equal(o.out, null);
});

test('parseArgs: --out, --seed, --small and counts are read; unknown or incomplete options are refused in plain words', () => {
  const o = parseArgs(['--out', 'r.json', '--seed', '9', '--small', '--seeks', '10']);
  assert.equal(o.out, path.resolve('r.json'));
  assert.equal(o.seed, 9);
  assert.equal(o.seeks, 10);
  assert.deepEqual(o.fixture, { width: 360, height: 640, fps: 15, seconds: 60 });
  assert.throws(() => parseArgs(['--port', '8787']), /Unknown option/);
  assert.throws(() => parseArgs(['--out']), /needs a value/);
  assert.throws(() => parseArgs(['--seeks', 'many']), /whole number/);
  assert.throws(() => parseArgs(['--seeks', '0']), /whole number/);
  assert.throws(() => parseArgs(['stray']), /Unknown option/);
});

test('fixtureOf gives ffmpeg arguments for a synthetic take with sound, of the asked size and length', () => {
  const args = fixtureOf({ width: 360, height: 640, fps: 15, seconds: 12 }, 'out.mp4');
  const text = args.join(' ');
  assert.match(text, /testsrc2=s=360x640:r=15:d=12/);
  assert.match(text, /sine=frequency=220:sample_rate=16000:d=12/);
  assert.equal(args.at(-1), 'out.mp4');
  assert.ok(args.includes('libx264'));
  assert.ok(Object.isFrozen(args) || Array.isArray(args));
});

test('freePort gives a port (and the one after it) nobody listens on, never a live one', async () => {
  const port = await freePort();
  assert.ok(port >= 1024 && !LIVE_PORTS.includes(port) && !LIVE_PORTS.includes(port + 1));
  await new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(port, '127.0.0.1', () => s.close(resolve));
  });
});

test('freePort skips a port that is taken', async () => {
  const taken = net.createServer();
  const port = await new Promise((resolve) => taken.listen(0, '127.0.0.1', () => resolve(taken.address().port)));
  try {
    for (let i = 0; i < 5; i += 1) assert.notEqual(await freePort(), port);
  } finally {
    taken.close();
  }
});

test('lowDisk: refuses under the floor, accepts above it, and says so when the system cannot tell', () => {
  assert.match(lowDisk({ dir: os.tmpdir(), floorMb: 1500, free: () => 1000 * 1048576 }) ?? '', /1000 MB.*1500 MB/);
  assert.equal(lowDisk({ dir: os.tmpdir(), floorMb: 1500, free: () => 3000 * 1048576 }), null);
  assert.match(lowDisk({ dir: os.tmpdir(), floorMb: 1500, free: () => Number.NaN }) ?? '', /cannot tell/);
});
