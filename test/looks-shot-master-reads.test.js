// P07 S9 follow-up (security): how src/looks/shot-master.js reads a saved full-size shot that Apply is about to trust.
//   S1 the file that is hashed, stamped and probed is the real path the folder check resolved (never the path as it was given: no check on one path, read of another)
//   S2 size and sha256 are compared with the manifest first; a file that does not match is never probed; the probe reads MP4 only
//   S3 a drive that stops answering gives hash_cap at the cap instead of a request that never ends
// Light: one tiny real 1 s master made by FFmpeg (skips without it), in a folder of the test's own. No app, no database, no browser.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { AppError } from '../src/core/errors.js';
import { ffmpeg, probeMp4 } from '../src/media/ffmpeg.js';
import { real, tinyFile } from './looks-master-helpers.js';

const load = () => import('../src/looks/shot-master.js'); // loaded inside each test so a missing option fails that test, by name
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const same = (a, b) => path.resolve(String(a)).toLowerCase() === path.resolve(String(b)).toLowerCase();

/**
 * root/realdir/master.mp4 is the shot; root/linkdir is a junction to realdir, so root/linkdir/master.mp4 is the same file by another path.
 * `flipped` has the last byte changed (same size), `longer` has one byte more.
 */
async function fixture(t) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(process.env.ASM_TEST_RUN_DIR || os.tmpdir(), 'asm-s9-reads-')));
  const dir = path.join(root, 'realdir');
  fs.mkdirSync(dir);
  const master = path.join(dir, 'master.mp4');
  fs.copyFileSync(await tinyFile(), master);
  const bytes = fs.readFileSync(master);
  fs.writeFileSync(path.join(dir, 'flipped.mp4'), Buffer.concat([bytes.subarray(0, bytes.length - 1), Buffer.from([bytes.at(-1) ^ 0xff])]));
  fs.writeFileSync(path.join(dir, 'longer.mp4'), Buffer.concat([bytes, Buffer.from([0])]));
  const link = path.join(root, 'linkdir');
  fs.symlinkSync(dir, link, 'junction');
  t.after(() => {
    fs.rmdirSync(link); // the link only: never follow it
    fs.rmSync(root, { recursive: true, force: true });
  });
  return { root, dir, master, through: path.join(link, 'master.mp4'), flipped: path.join(dir, 'flipped.mp4'), longer: path.join(dir, 'longer.mp4'), expect: { bytes: bytes.length, sha256: sha(bytes) } };
}

/** Records the files `fs.statSync` and `fs.createReadStream` are asked for (until restore); an optional `stream` replaces what the read gives. */
function spyFs({ stream } = {}) {
  const calls = { stat: [], read: [] };
  const { statSync, createReadStream } = fs;
  fs.statSync = (p, ...rest) => { calls.stat.push(String(p)); return statSync.call(fs, p, ...rest); };
  fs.createReadStream = (p, ...rest) => { calls.read.push(String(p)); return stream ? stream() : createReadStream.call(fs, p, ...rest); };
  return { calls, restore: () => { fs.statSync = statSync; fs.createReadStream = createReadStream; } };
}

/** A probe that records what it was asked to read and then reads it as the app does. */
function probing() {
  const asked = [];
  return { asked, probeWith: async (file) => { asked.push(file); return probeMp4(file); } };
}

// ---- S1 ----

test('S1: a file reached by a link inside the folder is hashed, stamped and probed by its real path, and the facts say which', real, async (t) => {
  const fx = await fixture(t);
  const { verifyMaster } = await load();
  const spy = spyFs();
  const seen = probing();
  let got;
  try {
    got = await verifyMaster(fx.through, { root: fx.root, probeWith: seen.probeWith });
  } finally {
    spy.restore();
  }
  assert.equal(got.where, 'ok');
  assert.ok(same(got.path, fx.master), `the facts name the real path, got ${got.path}`);
  const mine = (list) => list.filter((p) => /master\.mp4$/i.test(p));
  assert.ok(mine(spy.calls.stat).length >= 1 && mine(spy.calls.read).length >= 1, 'the stamp and the hash were read');
  for (const p of [...mine(spy.calls.stat), ...mine(spy.calls.read)]) assert.ok(same(p, fx.master), `read through the real path, not ${p}`);
  assert.equal(seen.asked.length, 1);
  assert.ok(same(seen.asked[0], fx.master), `probed through the real path, not ${seen.asked[0]}`);
  assert.equal(got.sha256, fx.expect.sha256);
});

test('S1: a file that is not ok (missing, outside) has no path, no hash and no stamp', real, async (t) => {
  const fx = await fixture(t);
  const { verifyMaster } = await load();
  const outside = await verifyMaster(fx.master, { root: path.join(fx.root, 'elsewhere') });
  const missing = await verifyMaster(path.join(fx.dir, 'unplugged.mp4'), { root: fx.root });
  for (const [facts, where] of [[outside, 'outside'], [missing, 'missing']]) {
    assert.deepEqual([facts.where, facts.path ?? null, facts.sha256, facts.stamp], [where, null, null, null], where);
  }
});

// ---- S2 ----

test('S2: with the manifest\'s size and sha256, a file that matches is probed once, by its real path, and the facts are the same as without them', real, async (t) => {
  const fx = await fixture(t);
  const { verifyMaster } = await load();
  const seen = probing();
  const got = await verifyMaster(fx.master, { root: fx.root, expect: fx.expect, probeWith: seen.probeWith });
  assert.equal(seen.asked.length, 1, 'a match is probed');
  assert.deepEqual([got.where, got.bytes, got.sha256, got.width, got.height, got.hasAudio], ['ok', fx.expect.bytes, fx.expect.sha256, 1080, 1920, false]);
  const plain = await verifyMaster(fx.master, { root: fx.root });
  assert.deepEqual({ ...got, stamp: null }, { ...plain, stamp: null }, 'the same facts as a call that was not given the manifest');
});

test('S2: a file with the same size and other bytes is never probed: its facts carry its own hash and no picture facts', real, async (t) => {
  const fx = await fixture(t);
  const { verifyMaster } = await load();
  const seen = probing();
  const got = await verifyMaster(fx.flipped, { root: fx.root, expect: fx.expect, probeWith: seen.probeWith });
  assert.deepEqual(seen.asked, [], 'not probed');
  assert.equal(got.bytes, fx.expect.bytes);
  assert.equal(got.sha256, sha(fs.readFileSync(fx.flipped)), 'its own hash, so the reader says digest_mismatch');
  assert.notEqual(got.sha256, fx.expect.sha256);
  assert.deepEqual([got.width, got.height, got.hasAudio, got.durationS], [null, null, null, null]);
  assert.ok(got.stamp, 'the stamp is still kept');
});

test('S2: a file of another size is not hashed and not probed: its size is in the facts, so the reader says wrong_size', real, async (t) => {
  const fx = await fixture(t);
  const { verifyMaster } = await load();
  const seen = probing();
  const spy = spyFs();
  let got;
  try {
    got = await verifyMaster(fx.longer, { root: fx.root, expect: fx.expect, probeWith: seen.probeWith });
  } finally {
    spy.restore();
  }
  assert.deepEqual(seen.asked, []);
  assert.deepEqual(spy.calls.read, [], 'a size that cannot match is not worth a hash');
  assert.equal(got.bytes, fx.expect.bytes + 1);
  assert.equal(got.sha256, null);
  assert.equal(got.width, null);
});

test('S2: without the manifest\'s facts the file is always hashed and probed, as it was before', real, async (t) => {
  const fx = await fixture(t);
  const { verifyMaster } = await load();
  const seen = probing();
  const got = await verifyMaster(fx.flipped, { root: fx.root, probeWith: seen.probeWith });
  assert.equal(seen.asked.length, 1);
  assert.equal(got.sha256, sha(fs.readFileSync(fx.flipped)));
});

test('S2: the probe reads MP4 only: a Matroska file with the name .mp4 is not read as a video (no width, no length), though it is hashed', real, async (t) => {
  const fx = await fixture(t);
  const { verifyMaster } = await load();
  const odd = path.join(fx.dir, 'odd.mp4');
  await ffmpeg(['-f', 'lavfi', '-i', 'color=c=0x2255aa:s=1080x1920:r=30:d=1', '-an', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-f', 'matroska', odd]);
  const got = await verifyMaster(odd, { root: fx.root });
  assert.equal(got.where, 'ok');
  assert.equal(got.sha256, sha(fs.readFileSync(odd)));
  assert.deepEqual([got.width, got.height, got.durationS], [null, null, null]);
});

// ---- S3 ----

const hung = (ms = 3000) => { let timer; const wait = new Promise((resolve) => { timer = setTimeout(() => resolve('hung'), ms); }); return { wait, stop: () => clearTimeout(timer) }; };

test('S3: a read that never answers ends at the cap with the hash_cap refusal, and the stream is closed', real, async (t) => {
  const fx = await fixture(t);
  const { hashFile, verifyMaster } = await load();
  for (const run of [
    () => hashFile(fx.master, { capMs: 40 }),
    () => verifyMaster(fx.master, { root: fx.root, capMs: 40 }),
  ]) {
    const stalled = new Readable({ read() {} }); // a drive that stopped answering: nothing is ever pushed
    const spy = spyFs({ stream: () => stalled });
    const clock = hung();
    let out;
    try {
      out = await Promise.race([run().then(() => 'hashed', (err) => err), clock.wait]);
    } finally {
      clock.stop();
      spy.restore();
    }
    assert.ok(out instanceof AppError, `expected the refusal, got ${String(out)}`);
    assert.deepEqual([out.code, out.status, out.message, out.hint], ['hash_cap', 409, 'The file could not be read.', 'Try again.']);
    assert.equal(stalled.destroyed, true, 'the stream is closed, not left open');
  }
});
