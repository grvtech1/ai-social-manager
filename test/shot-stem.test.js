// P07 S10: the sound of a saved 3D shot travels as a stem. The render drops a clip's own audio (-an), so a master is silent; when its
// manifest names a stem (sound.stemSha256, 64 hex) and the file <uploads>/<assetId>.stem.wav next to the master has exactly that hash,
// the final mix gets ONE extra sound for it, at the start of its scene. The stem is copied into the work folder FIRST (bounded in size and in time)
// and the hash of the COPY is the one compared with the manifest, so what is mixed is what was checked. A null hash, a missing file, another
// hash, a file that is too big, too slow or unreadable gives no sound and one plain line in the log (no path), and never an error that fails
// the render. Only the consumer is built: nothing in the app makes a stem yet.
import './env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { placeSounds } from '../src/media/audio-mix.js';
import { ffmpegVersion } from '../src/media/ffmpeg.js';

const load = () => import('../src/media/shot-stem.js'); // inside each test: a missing module fails that test, by name
const sha = (data) => crypto.createHash('sha256').update(data).digest('hex');

/** A real tiny WAV: the 44-byte PCM header, 48,000 Hz, 16-bit mono, `seconds` of a click (a short decaying burst, then silence). */
function tinyWav(seconds = 0.1) {
  const rate = 48_000;
  const samples = Math.round(rate * seconds);
  const data = Buffer.alloc(samples * 2);
  for (let i = 0; i < Math.min(samples, 96); i += 1) data.writeInt16LE(Math.round(20_000 * (1 - i / 96)), i * 2);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVEfmt ', 8, 'ascii');
  header.writeUInt32LE(16, 16); // size of the format chunk
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28); // bytes a second
  header.writeUInt16LE(2, 32); // bytes a sample frame
  header.writeUInt16LE(16, 34); // bits a sample
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}
const STEM_BYTES = tinyWav();
const JUNK_BYTES = Buffer.from('RIFF....WAVEfmt a tiny stand-in for a stem'); // not a WAV, whatever its hash
// What ffprobe prints for a good stem, as a probe seam (a test that wants the real ffprobe passes none).
const audioOf = (seconds) => async () => ({ streams: [{ codec_type: 'audio' }], format: { duration: String(seconds) } });

function folder(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-stem-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** A saved shot in `uploads`: the master file and, unless `stem` is null, its stem next to it; the manifest names `named` as the stem hash. */
function savedShot(uploads, { id = 'ast_shot1', stem = STEM_BYTES, named = stem && sha(stem), manifest = true } = {}) {
  const master = path.join(uploads, `${id}.mp4`);
  fs.writeFileSync(master, 'master');
  if (stem) fs.writeFileSync(path.join(uploads, `${id}.stem.wav`), stem);
  const shot = {
    schema: 'aipop.shot/1', opKey: sha('op'), payloadDigest: sha('payload'),
    line: { contentId: 'vid_1', versionId: 'ver_1', lineId: 'ln_1', textHash: 'abc', occurrence: 1, secondsWanted: 2 },
    master: { sha256: sha('master'), bytes: 6, frames: 60, fps: 30, durationS: 2, width: 1080, height: 1920, vcodec: 'h264', firstPts: 0, hasAudio: false },
    origin: { route: '3d-kit', mode: 'master', specSha256: sha('spec'), kitCommit: 'unknown', template: 'hero3d', reelId: 'reel_1', sourceJobId: 'job_1' },
    events: [], sound: { stemSha256: named ?? null, receiptSha256: null },
    rights: { origin: 'generated', license: 'CC0-1.0', usageRights: 'owned', illustrative: true },
  };
  return { id, kind: 'ai_video', path: master, meta_json: JSON.stringify(manifest ? { shot } : { prompt: 'a cat' }) };
}

const logger = () => {
  const lines = [];
  return { lines, log: (message, pct, level) => lines.push({ message, level: level ?? 'info' }) };
};

// ---- the stem is copied first, and the copy is what is checked and mixed -----------------------------------------------------------------------
// verifiedStem(asset, { dir, name, log }) reads the stem ONCE: a bounded, time-capped copy into `dir/name`, then the hash of the COPY (a local file) is
// compared with the manifest's. A file swapped or deleted after that cannot reach the mix, and no failure throws or leaves a half copy behind.

const NAME = 'shot_stem_0.wav';
const opts = (work, extra = {}) => ({ dir: work, name: NAME, probeFn: audioOf(0.1), ...extra });
const quietOf = (lines, ...roots) => lines.every((l) => !roots.some((r) => l.message.includes(r)) && !/[\\/]/.test(l.message));

test('a stem next to the master whose hash is the one in the manifest is copied into the work folder and used from there', async (t) => {
  const { verifiedStem } = await load();
  const uploads = folder(t);
  const work = folder(t);
  const asset = savedShot(uploads);
  const { lines, log } = logger();
  const got = await verifiedStem(asset, opts(work, { log }));
  assert.equal(got, path.join(work, NAME), 'the path of the COPY, inside the work folder');
  assert.equal(path.dirname(got), work);
  assert.deepEqual(fs.readFileSync(got), STEM_BYTES, 'the same bytes');
  assert.ok(fs.existsSync(path.join(uploads, 'ast_shot1.stem.wav')), 'the original stays');
  assert.deepEqual(fs.readdirSync(work), [NAME], 'one file, no leftovers');
  assert.deepEqual(lines, [], 'nothing to say');
});

test('the manifest names no stem (null, the app\'s own masters today): no sound, one plain line, no path, nothing copied', async (t) => {
  const { verifiedStem } = await load();
  const uploads = folder(t);
  const work = folder(t);
  const asset = savedShot(uploads, { stem: null }); // sound.stemSha256 is null and there is no file
  const { lines, log } = logger();
  assert.equal(await verifiedStem(asset, opts(work, { log })), null);
  assert.equal(lines.length, 1);
  assert.ok(quietOf(lines, uploads, work), `no path in: ${lines[0].message}`);
  assert.deepEqual(fs.readdirSync(work), []);
});

test('the manifest names no stem but a file with the stem\'s name sits there: still no sound (the manifest decides), nothing copied', async (t) => {
  const { verifiedStem } = await load();
  const uploads = folder(t);
  const work = folder(t);
  const asset = savedShot(uploads, { named: null });
  fs.writeFileSync(path.join(uploads, 'ast_shot1.stem.wav'), STEM_BYTES);
  const { lines, log } = logger();
  assert.equal(await verifiedStem(asset, opts(work, { log })), null);
  assert.equal(lines.length, 1);
  assert.deepEqual(fs.readdirSync(work), []);
});

test('the manifest names a stem but the file is missing: no sound, one plain line, no path', async (t) => {
  const { verifiedStem } = await load();
  const uploads = folder(t);
  const work = folder(t);
  const asset = savedShot(uploads, { stem: null, named: sha(STEM_BYTES) });
  const { lines, log } = logger();
  assert.equal(await verifiedStem(asset, opts(work, { log })), null);
  assert.deepEqual(lines.map((l) => [l.message, l.level]), [['3D shot sound: the sound file is missing; the shot plays without sound', 'warn']]);
  assert.ok(quietOf(lines, uploads, work));
  assert.deepEqual(fs.readdirSync(work), []);
});

test('the stem has another hash than the manifest names: no sound, one plain line, no path, the copy is removed', async (t) => {
  const { verifiedStem } = await load();
  const uploads = folder(t);
  const work = folder(t);
  const asset = savedShot(uploads, { named: sha('some other stem') });
  const { lines, log } = logger();
  assert.equal(await verifiedStem(asset, opts(work, { log })), null);
  assert.deepEqual(lines.map((l) => [l.message, l.level]), [['3D shot sound: the sound file is not the one saved with the shot; the shot plays without sound', 'warn']]);
  assert.ok(quietOf(lines, uploads, work));
  assert.deepEqual(fs.readdirSync(work), [], 'nothing left behind');
});

test('a stem that changed by one byte after it was saved is not used', async (t) => {
  const { verifiedStem } = await load();
  const uploads = folder(t);
  const work = folder(t);
  const asset = savedShot(uploads);
  fs.appendFileSync(path.join(uploads, 'ast_shot1.stem.wav'), 'x');
  const { lines, log } = logger();
  assert.equal(await verifiedStem(asset, opts(work, { log })), null);
  assert.equal(lines.length, 1);
  assert.deepEqual(fs.readdirSync(work), []);
});

test('the stem name comes from the asset id only: an id that could leave the folder, an empty id or no path is refused, never read', async (t) => {
  const { verifiedStem, stemPathOf } = await load();
  const uploads = folder(t);
  const work = folder(t);
  const inner = path.join(uploads, 'inner');
  fs.mkdirSync(inner);
  fs.writeFileSync(path.join(uploads, 'evil.stem.wav'), STEM_BYTES); // what '../evil' would reach from `inner`
  for (const id of ['../evil', '..\\evil', 'a/b', 'a\\b', '', ' ', 'ast.shot', 'x'.repeat(200), null, undefined, 7]) {
    const asset = { ...savedShot(inner), id };
    assert.equal(stemPathOf(asset), null, JSON.stringify(id));
    const { lines, log } = logger();
    assert.equal(await verifiedStem(asset, opts(work, { log })), null, JSON.stringify(id));
    assert.equal(lines.length, 1);
  }
  assert.deepEqual(fs.readdirSync(work), []);
  assert.equal(stemPathOf({ ...savedShot(inner), path: undefined }), null);
  assert.equal(stemPathOf(savedShot(inner)), path.join(inner, 'ast_shot1.stem.wav'));
});

test('the copy goes into the work folder under a plain name only: no folder, no name or an unsafe name is refused, nothing is written', async (t) => {
  const { verifiedStem } = await load();
  const uploads = folder(t);
  const work = folder(t);
  const asset = savedShot(uploads);
  for (const bad of [{ dir: work }, { name: NAME }, { dir: work, name: '../escape.wav' }, { dir: work, name: 'a/b.wav' }, { dir: work, name: 'a\\b.wav' }, { dir: work, name: '' }, { dir: '', name: NAME }, {}]) {
    const { lines, log } = logger();
    assert.equal(await verifiedStem(asset, { ...bad, log }), null, JSON.stringify(bad));
    assert.equal(lines.length, 1);
    assert.ok(quietOf(lines, uploads, work));
  }
  assert.deepEqual(fs.readdirSync(work), []);
  assert.ok(!fs.existsSync(path.join(path.dirname(work), 'escape.wav')));
});

test('a folder named like the stem is not a stem', async (t) => {
  const { verifiedStem } = await load();
  const uploads = folder(t);
  const work = folder(t);
  const asset = savedShot(uploads, { stem: null, named: sha(STEM_BYTES) });
  fs.mkdirSync(path.join(uploads, 'ast_shot1.stem.wav'));
  const { lines, log } = logger();
  assert.equal(await verifiedStem(asset, opts(work, { log })), null);
  assert.equal(lines.length, 1);
});

test('guard: an ordinary AI clip (no saved shot) has no stem and says nothing', async (t) => {
  const { verifiedStem } = await load();
  const uploads = folder(t);
  const work = folder(t);
  const asset = savedShot(uploads, { manifest: false });
  fs.writeFileSync(path.join(uploads, 'ast_shot1.stem.wav'), STEM_BYTES); // even a file that looks like a stem
  const { lines, log } = logger();
  assert.equal(await verifiedStem(asset, opts(work, { log })), null);
  assert.deepEqual(lines, []);
  assert.equal(await verifiedStem({ id: 'ast_x', path: path.join(uploads, 'x.mp4'), meta_json: 'not json' }, opts(work, { log })), null);
  assert.equal(await verifiedStem({ id: 'ast_x', path: path.join(uploads, 'x.mp4'), meta_json: null }, opts(work, { log })), null);
  assert.deepEqual(lines, []);
  assert.deepEqual(fs.readdirSync(work), []);
});

test('verifiedStem without a log function does not throw', async (t) => {
  const { verifiedStem } = await load();
  const uploads = folder(t);
  assert.equal(await verifiedStem(savedShot(uploads, { stem: null }), opts(folder(t))), null);
});

// ---- what happens to the file while it is copied -------------------------------------------------------------------------------------------------

test('the stem replaced by other bytes after shotPlay returned: the mix still has the verified bytes (it plays the copy)', async (t) => {
  const { shotPlay, stemSounds } = await load();
  const uploads = folder(t);
  const work = folder(t);
  const asset = savedShot(uploads);
  const played = await shotPlay(asset, { duration: 2, sfxOn: true, dir: work, name: NAME, probeFn: seconds(2) });
  assert.ok(played.stem);
  fs.writeFileSync(path.join(uploads, 'ast_shot1.stem.wav'), 'a different file swapped in after the check');
  const [entry] = stemSounds([{ file: played.stem, start: 1, dur: 2 }]);
  assert.equal(sha(fs.readFileSync(entry.file)), sha(STEM_BYTES), 'the file the mix reads is the bytes that were checked');
  assert.equal(JSON.parse(asset.meta_json).shot.sound.stemSha256, sha(fs.readFileSync(entry.file)), 'and they are the ones the manifest names');
  fs.rmSync(path.join(uploads, 'ast_shot1.stem.wav'));
  assert.deepEqual(fs.readFileSync(entry.file), STEM_BYTES, 'also when the original is deleted');
});

test('the stem deleted between the size check and the copy: null, one plain line, no path, no throw, no partial file', async (t) => {
  const { verifiedStem } = await load();
  const uploads = folder(t);
  const work = folder(t);
  const asset = savedShot(uploads);
  const { lines, log } = logger();
  const readStream = (file, options) => { fs.rmSync(file); return fs.createReadStream(file, options); }; // gone just before the read starts
  assert.equal(await verifiedStem(asset, opts(work, { log, readStream })), null);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].level, 'warn');
  assert.ok(quietOf(lines, uploads, work), `no path in: ${lines[0].message}`);
  assert.deepEqual(fs.readdirSync(work), [], 'no partial copy');
});

test('the stem cannot be read (busy, no permission, the read fails half way): null, one plain line, no path, no throw, no partial file', async (t) => {
  const { verifiedStem } = await load();
  const uploads = folder(t);
  const work = folder(t);
  const asset = savedShot(uploads);
  for (const code of ['EBUSY', 'EPERM', 'EIO']) {
    const { lines, log } = logger();
    const readStream = () => new Readable({
      read() {
        this.push(Buffer.from('half of it'));
        this.destroy(Object.assign(new Error(`${code}: C:\\somewhere\\secret\\stem.wav`), { code }));
      },
    });
    assert.equal(await verifiedStem(asset, opts(work, { log, readStream })), null, code);
    assert.deepEqual(lines.map((l) => l.message), ['3D shot sound: the sound file could not be read; the shot plays without sound'], code);
    assert.ok(quietOf(lines, uploads, work, 'secret'), 'the error text, with its path, is never logged');
    assert.deepEqual(fs.readdirSync(work), [], `${code}: no partial copy`);
  }
});

test('a stem over the size limit is refused before it is copied (limit 64 MiB; here a seam makes it small); exactly the limit is allowed', async (t) => {
  const { verifiedStem, MAX_STEM_BYTES } = await load();
  assert.equal(MAX_STEM_BYTES, 64 * 1024 * 1024);
  const uploads = folder(t);
  const work = folder(t);
  const asset = savedShot(uploads); // 41 bytes, with the right hash
  const quiet = logger();
  assert.equal(await verifiedStem(asset, opts(work, { log: quiet.log, maxBytes: STEM_BYTES.length })), path.join(work, NAME), 'exactly the limit is allowed');
  assert.deepEqual(quiet.lines, []);
  fs.rmSync(path.join(work, NAME));
  const { lines, log } = logger();
  let opened = 0;
  const readStream = (file, options) => { opened += 1; return fs.createReadStream(file, options); };
  assert.equal(await verifiedStem(asset, opts(work, { log, maxBytes: STEM_BYTES.length - 1, readStream })), null, 'one byte over is refused although the hash is right');
  assert.equal(opened, 0, 'it was never opened');
  assert.deepEqual(lines.map((l) => [l.message, l.level]), [['3D shot sound: the sound file is too big; the shot plays without sound', 'warn']]);
  assert.ok(quietOf(lines, uploads, work));
  assert.deepEqual(fs.readdirSync(work), []);
});

test('a real file over the default limit is refused without being read', async (t) => {
  const { verifiedStem, MAX_STEM_BYTES } = await load();
  const uploads = folder(t);
  const work = folder(t);
  const asset = savedShot(uploads, { stem: null, named: sha(STEM_BYTES) });
  const stem = path.join(uploads, 'ast_shot1.stem.wav');
  fs.closeSync(fs.openSync(stem, 'w'));
  fs.truncateSync(stem, MAX_STEM_BYTES + 1); // the name and the size only: nothing is written
  const { lines, log } = logger();
  assert.equal(await verifiedStem(asset, opts(work, { log })), null);
  assert.equal(lines.length, 1);
  assert.deepEqual(fs.readdirSync(work), []);
});

test('a stem that grows while it is copied is refused and the partial copy removed (at most the limit plus one byte is read)', async (t) => {
  const { verifiedStem } = await load();
  const uploads = folder(t);
  const work = folder(t);
  const asset = savedShot(uploads);
  const stem = path.join(uploads, 'ast_shot1.stem.wav');
  // The size check passes (41 bytes = the limit); then the file grows before the read starts: the read is bounded to limit + 1 bytes.
  let seen = null;
  const readStream = (file, options) => { seen = options; fs.appendFileSync(file, 'more and more bytes, many more than the limit allows'); return fs.createReadStream(file, options); };
  const { lines, log } = logger();
  assert.equal(await verifiedStem(asset, opts(work, { log, maxBytes: STEM_BYTES.length, readStream })), null);
  assert.equal(seen.end, STEM_BYTES.length, 'the read ends at byte limit (inclusive: limit + 1 bytes at most)');
  assert.deepEqual(lines.map((l) => l.message), ['3D shot sound: the sound file is too big; the shot plays without sound']);
  assert.deepEqual(fs.readdirSync(work), [], 'the partial copy is removed');
  assert.ok(fs.statSync(stem).size > STEM_BYTES.length, 'the original is left alone');
});

test('a source that keeps sending past the limit is cut off at once (a stream that never ends)', async (t) => {
  const { verifiedStem } = await load();
  const uploads = folder(t);
  const work = folder(t);
  const asset = savedShot(uploads);
  let sent = 0;
  const limit = STEM_BYTES.length; // the file is just at the limit, so only the stream (never the size check) can refuse it
  const readStream = () => new Readable({ highWaterMark: 16, read() { sent += 16; this.push(Buffer.alloc(16)); } });
  const { lines, log } = logger();
  assert.equal(await verifiedStem(asset, opts(work, { log, maxBytes: limit, readStream, timeoutMs: 5000 })), null);
  assert.ok(sent > limit && sent <= limit * 4, `it was read past the limit, and stopped soon after (${sent} bytes pulled)`);
  assert.equal(lines.length, 1);
  assert.deepEqual(fs.readdirSync(work), []);
});

test('a copy slower than the time limit (a stream that stalls) is refused, with one plain line and no partial file; the default limit is 20 s', async (t) => {
  const { verifiedStem, STEM_COPY_TIMEOUT_MS } = await load();
  assert.equal(STEM_COPY_TIMEOUT_MS, 20_000);
  const uploads = folder(t);
  const work = folder(t);
  const asset = savedShot(uploads);
  const readStream = () => new Readable({ read() { /* sends nothing, ever */ } });
  const { lines, log } = logger();
  const started = Date.now();
  assert.equal(await verifiedStem(asset, opts(work, { log, readStream, timeoutMs: 50 })), null);
  assert.ok(Date.now() - started < 5000, 'it gave up soon');
  assert.deepEqual(lines.map((l) => [l.message, l.level]), [['3D shot sound: the sound file could not be read; the shot plays without sound', 'warn']]);
  assert.ok(quietOf(lines, uploads, work));
  assert.deepEqual(fs.readdirSync(work), [], 'no partial copy');
});

// ---- the copy never follows a link at its place (H5) -----------------------------------------------------------------------------------------------
// The copy's place is cleared first (a link is removed, never its target) and then opened with the flag 'wx', which fails when anything is there.

const DECOY = Buffer.from('a file the copy must never touch');

test('a stale plain file at the copy\'s place is replaced: the copy is good and holds exactly the stem', async (t) => {
  const { verifiedStem } = await load();
  const uploads = folder(t);
  const work = folder(t);
  const asset = savedShot(uploads);
  const dest = path.join(work, NAME);
  fs.writeFileSync(dest, 'the leftover of an earlier render, longer than the stem. '.repeat(400));
  const { lines, log } = logger();
  assert.equal(await verifiedStem(asset, opts(work, { log })), dest);
  assert.deepEqual(fs.readFileSync(dest), STEM_BYTES);
  assert.deepEqual(lines, []);
});

/** The copy of a good stem into a place that is a link (`makeLink(target, place)`) to a decoy outside the work folder: the decoy must stay as it was. */
async function copyOverLink(t, makeLink, { alsoAbsent = false } = {}) {
  const { verifiedStem } = await load();
  const uploads = folder(t);
  const elsewhere = folder(t);
  const asset = savedShot(uploads);
  const decoy = path.join(elsewhere, 'decoy.bin');
  fs.writeFileSync(decoy, DECOY);
  for (const target of [decoy, ...(alsoAbsent ? [path.join(elsewhere, 'not-there-yet.bin')] : [])]) {
    const work = folder(t);
    const dest = path.join(work, NAME);
    makeLink(target, dest);
    const { lines, log } = logger();
    assert.equal(await verifiedStem(asset, opts(work, { log })), dest);
    assert.ok(!fs.lstatSync(dest).isSymbolicLink(), 'the place now holds a plain file');
    assert.deepEqual(fs.readFileSync(dest), STEM_BYTES);
    assert.deepEqual(lines, []);
    assert.deepEqual(fs.readFileSync(decoy), DECOY, 'the file the link pointed at is byte for byte what it was');
    if (target !== decoy) assert.ok(!fs.existsSync(target), 'a target that was not there was not made');
  }
}

test('a symbolic link at the copy\'s place is removed, never followed: its target (there or not yet there) is not touched', async (t) => {
  try {
    fs.symlinkSync(path.join(folder(t), 'nothing'), path.join(folder(t), 'trial-link'), 'file'); // can this account make one at all?
  } catch (err) {
    return t.skip(`this account cannot make a symbolic link here (${err.code}); the hard link, plain-file and flag cases still run`);
  }
  await copyOverLink(t, (target, place) => fs.symlinkSync(target, place, 'file'), { alsoAbsent: true });
});

test('a hard link at the copy\'s place is replaced, never written through: the other name of the file is not touched', async (t) => {
  await copyOverLink(t, (target, place) => fs.linkSync(target, place));
});

test('the copy is opened for writing with the flag wx (seam openWrite), so it fails rather than write over anything', async (t) => {
  const { verifiedStem } = await load();
  const uploads = folder(t);
  const work = folder(t);
  const asset = savedShot(uploads);
  const seen = [];
  const openWrite = (file, options) => {
    seen.push({ file, flags: options?.flags });
    return fs.createWriteStream(file, options);
  };
  assert.equal(await verifiedStem(asset, opts(work, { openWrite })), path.join(work, NAME));
  assert.deepEqual(seen, [{ file: path.join(work, NAME), flags: 'wx' }]);
});

test('something that appears at the copy\'s place after it was cleared is not written over: a plain refusal, no throw', async (t) => {
  const { verifiedStem } = await load();
  const uploads = folder(t);
  const work = folder(t);
  const asset = savedShot(uploads);
  const { lines, log } = logger();
  const openWrite = (file, options) => {
    fs.writeFileSync(file, 'planted between the clearing and the opening');
    return fs.createWriteStream(file, options);
  };
  assert.equal(await verifiedStem(asset, opts(work, { log, openWrite })), null);
  assert.deepEqual(lines.map((l) => [l.message, l.level]), [['3D shot sound: the sound file could not be read; the shot plays without sound', 'warn']]);
  assert.ok(quietOf(lines, uploads, work));
  assert.deepEqual(fs.readdirSync(work), [], 'nothing is left at the copy\'s place');
});

// ---- a matching hash is not yet a playable file (M6) -------------------------------------------------------------------------------------------
// After the copy's hash matches, the COPY is probed: an audio stream and a finite length over 0 and at most MAX_STEM_SECONDS, else the same plain
// refusal as any other failure (copy removed, one line without a path, no sound, no throw).

const UNREADABLE = [['3D shot sound: the sound file could not be read; the shot plays without sound', 'warn']];

test('MAX_STEM_SECONDS is 60 and a stem of exactly that length is allowed; the COPY is probed, once, not the original', async (t) => {
  const { verifiedStem, MAX_STEM_SECONDS } = await load();
  assert.equal(MAX_STEM_SECONDS, 60);
  const uploads = folder(t);
  const work = folder(t);
  const probed = [];
  const probeFn = async (file) => (probed.push(file), audioOf(MAX_STEM_SECONDS)());
  assert.equal(await verifiedStem(savedShot(uploads), opts(work, { probeFn })), path.join(work, NAME));
  assert.deepEqual(probed, [path.join(work, NAME)]);
});

test('a real WAV (made here, 0.1 s) is a stem for the real ffprobe: it sees the audio stream and the length, and the copy is kept', {
  skip: !ffmpegVersion() && 'FFmpeg not installed',
}, async (t) => {
  const { verifiedStem } = await load();
  const uploads = folder(t);
  const work = folder(t);
  const { lines, log } = logger();
  assert.equal(await verifiedStem(savedShot(uploads), { dir: work, name: NAME, log }), path.join(work, NAME), 'no probe seam given: the real probe');
  assert.deepEqual(lines, []);
  assert.deepEqual(fs.readFileSync(path.join(work, NAME)), STEM_BYTES);
});

test('hash-correct junk bytes are not a stem: nothing playable is seen, so no sound, one plain line, the copy removed', async (t) => {
  const { verifiedStem } = await load();
  const uploads = folder(t);
  const work = folder(t);
  const asset = savedShot(uploads, { stem: JUNK_BYTES }); // the manifest names exactly these bytes
  const { lines, log } = logger();
  assert.equal(await verifiedStem(asset, opts(work, { log, probeFn: async () => ({}) })), null);
  assert.deepEqual(lines.map((l) => [l.message, l.level]), UNREADABLE);
  assert.ok(quietOf(lines, uploads, work));
  assert.deepEqual(fs.readdirSync(work), [], 'the copy is removed');
});

test('a probe that throws (no ffprobe, killed, an exit code, the error naming a path) is the same refusal, never a throw', async (t) => {
  const { verifiedStem } = await load();
  const uploads = folder(t);
  const work = folder(t);
  const asset = savedShot(uploads);
  for (const probeFn of [async () => { throw new Error('ffprobe failed on C:\\somewhere\\secret\\stem.wav'); }, () => { throw new Error('sync'); }]) {
    const { lines, log } = logger();
    assert.equal(await verifiedStem(asset, opts(work, { log, probeFn })), null);
    assert.deepEqual(lines.map((l) => [l.message, l.level]), UNREADABLE);
    assert.ok(quietOf(lines, uploads, work, 'secret'));
    assert.deepEqual(fs.readdirSync(work), []);
  }
});

test('no length, an unknown length, a length over the cap, no audio stream or no answer is not a stem', async (t) => {
  const { verifiedStem, MAX_STEM_SECONDS } = await load();
  const uploads = folder(t);
  const work = folder(t);
  const asset = savedShot(uploads);
  const audio = { codec_type: 'audio' };
  const cases = {
    'zero length': audioOf('0.000000'),
    'negative length': audioOf(-1),
    'unknown length': audioOf('N/A'),
    'no length at all': async () => ({ streams: [audio], format: {} }),
    'not finite': audioOf('Infinity'),
    'over the cap': audioOf(MAX_STEM_SECONDS + 0.01),
    'a picture and no audio': async () => ({ streams: [{ codec_type: 'video' }], format: { duration: '1' } }),
    'no streams': async () => ({ streams: [], format: { duration: '1' } }),
    'no answer': async () => null,
    'not an object': async () => 'audio',
  };
  for (const [what, probeFn] of Object.entries(cases)) {
    const { lines, log } = logger();
    assert.equal(await verifiedStem(asset, opts(work, { log, probeFn })), null, what);
    assert.deepEqual(lines.map((l) => [l.message, l.level]), UNREADABLE, what);
    assert.deepEqual(fs.readdirSync(work), [], `${what}: the copy is removed`);
  }
});

// ---- the entry of the final mix ----------------------------------------------------------------------------------------------------------------

test('stemSounds: one sound per checked copy, the files as they are (no copying), at its scene start, lead 0, cut to its scene', async (t) => {
  const { stemSounds } = await load();
  const work = folder(t);
  const copy = path.join(work, NAME);
  fs.writeFileSync(copy, STEM_BYTES);
  const sounds = stemSounds([{ file: copy, start: 2.5, dur: 2 }]);
  assert.equal(sounds.length, 1);
  const [one] = sounds;
  assert.equal(one.file, copy, 'the file that was checked, in the work folder (finalMux reads it by its basename)');
  assert.deepEqual(fs.readdirSync(work), [NAME], 'nothing copied, nothing made');
  assert.deepEqual(fs.readFileSync(copy), STEM_BYTES, 'and not touched');
  assert.equal(one.lead, 0);
  assert.deepEqual(one.times, [2.5]);
  assert.equal(one.dur, 2, 'it carries the length of its scene (the mix cuts the stem there)');
  // What finalMux does with an entry: the delay is the scene start in ms (placeSounds is the line of finalMux that makes `delays`).
  assert.deepEqual(placeSounds(sounds, 2).map(({ input, tag, delays, dur }) => ({ input, tag, delays, dur })), [{ input: 2, tag: one.tag, delays: [2500], dur: 2 }]);
});

test('stemSounds does not read or copy anything: a name that is not there is still an entry (the copy was made and checked earlier)', async (t) => {
  const { stemSounds } = await load();
  const work = folder(t);
  assert.deepEqual(stemSounds([{ file: path.join(work, 'not-there.wav'), start: 1 }]), [{ file: path.join(work, 'not-there.wav'), lead: 0, times: [1], tag: 's0' }]);
  assert.deepEqual(fs.readdirSync(work), []);
});

test('stemSounds: the scene start at the very start of the video gives delay 0; two shots give two entries with their own tags and files', async (t) => {
  const { stemSounds } = await load();
  const work = folder(t);
  const [a, b] = ['shot_stem_0.wav', 'shot_stem_1.wav'].map((name, i) => {
    const file = path.join(work, name);
    fs.writeFileSync(file, `stem ${i}`);
    return file;
  });
  const sounds = stemSounds([{ file: a, start: 0 }, { file: b, start: 4.0333 }]);
  assert.equal(sounds.length, 2);
  assert.notEqual(sounds[0].tag, sounds[1].tag);
  assert.notEqual(sounds[0].file, sounds[1].file);
  assert.deepEqual(placeSounds(sounds, 3).map((p) => p.delays), [[0], [4033]]);
  assert.deepEqual(placeSounds(sounds, 3).map((p) => p.input), [3, 4]);
  for (const { tag } of sounds) assert.ok(!['w', 'p', 'k', 'c', 'b', 'h'].includes(tag), 'no clash with the labels of the other effects');
});

test('the stem is ONE input of the mix graph, delayed to its scene start and at the effects level, next to the other effects', async (t) => {
  const { stemSounds } = await load();
  const { audioMixGraph } = await import('../src/media/audio-mix.js');
  const work = folder(t);
  const stem = path.join(work, NAME);
  fs.writeFileSync(stem, STEM_BYTES);
  const entries = stemSounds([{ file: stem, start: 2.5, dur: 2 }]);
  const whoosh = { file: 'whoosh.wav', lead: 0.12, times: [2.5], tag: 'w' };
  const production = { music: { enabled: false }, sfx: { enabled: true, volumeDb: -3 } };
  const graph = audioMixGraph({ production, total: 10, loud: 'volume=0dB', sounds: placeSounds([whoosh, ...entries], 2) });
  assert.match(graph, /\[3:a\]aresample=48000,volume=-3dB,asplit=1\[s00\];\[s00\]atrim=duration=2.000,adelay=delays=2500:all=1\[s0d0\]/, 'the stem: input 3, cut to its scene (2 s), then 2500 ms');
  assert.match(graph, /\[2:a\]aresample=48000,volume=-3dB,asplit=1\[w0\];\[w0\]adelay=delays=2380:all=1\[wd0\]/, 'the whoosh is as it was');
  assert.match(graph, /\[pre\]\[wd0\]\[s0d0\]amix=inputs=3:duration=first:normalize=0,/, 'the stem is played once');
  assert.equal((graph.match(/\[s0d0\]/g) ?? []).length, 2, 'made once, used once');
});

test('guard (green before and after): no stem gives no entry, so the sounds of the final mix are what they were', async (t) => {
  const { stemSounds } = await load();
  assert.deepEqual(stemSounds([]), []);
});

test('placeSounds: the same delays finalMux always made (lead taken off, never before the start, rounded to ms)', () => {
  const sounds = [
    { file: 'whoosh.wav', lead: 0.12, times: [1, 0.05, 4.5004], tag: 'w' },
    { file: 'pop.wav', lead: 0.02, times: [3.0006], tag: 'p' },
    { file: 'hit.wav', lead: 0, times: [0], tag: 'h' },
  ];
  assert.deepEqual(placeSounds(sounds, 3), [
    { input: 3, tag: 'w', delays: [880, 0, 4380] },
    { input: 4, tag: 'p', delays: [2981] },
    { input: 5, tag: 'h', delays: [0] },
  ]);
  assert.deepEqual(placeSounds([], 3), []);
});

// ---- how a saved shot is played: exactly only when it is the length of its beat ------------------------------------------------------------

const seconds = (value) => async () => ({ streams: [{ codec_type: 'audio' }], format: { duration: String(value) } }); // a probe seam: the master's length, as ffprobe prints it (and, for the stem the same seam checks, an audio stream)
const PLAIN = { exact: false, stem: null };

test('shotPlay: a master 1.5 s short of its beat plays as an ordinary clip: not exact, no stem, one plain line, nothing copied', async (t) => {
  const { shotPlay } = await load();
  const uploads = folder(t);
  const work = folder(t);
  const asset = savedShot(uploads); // a good stem is there, and still not used
  const { lines, log } = logger();
  assert.deepEqual(await shotPlay(asset, { duration: 3.5, sfxOn: true, log, dir: work, name: NAME, probeFn: seconds(2) }), PLAIN);
  assert.deepEqual(lines, [{ message: 'The saved 3D shot is not the length of this line, so it plays as an ordinary clip.', level: 'warn' }]);
  assert.deepEqual(fs.readdirSync(work), []);
});

test('shotPlay: a master a frame short, equal, or a frame long is exact and gets its stem: the checked copy inside the work folder', async (t) => {
  const { shotPlay } = await load();
  const uploads = folder(t);
  const asset = savedShot(uploads);
  for (const [master, beat] of [[59 / 30, 2], [2, 2], [61 / 30, 2], [2, 61 / 30]]) {
    const work = folder(t);
    const { lines, log } = logger();
    const played = await shotPlay(asset, { duration: beat, sfxOn: true, log, dir: work, name: NAME, probeFn: seconds(master) });
    assert.deepEqual(played, { exact: true, stem: path.join(work, NAME) }, `${master} s master, ${beat} s beat`);
    assert.deepEqual(fs.readFileSync(played.stem), STEM_BYTES);
    assert.deepEqual(lines, []);
  }
});

test('shotPlay: an editor-trimmed (short) master, or a master whose length cannot be read, plays as an ordinary clip', async (t) => {
  const { shotPlay } = await load();
  const uploads = folder(t);
  const work = folder(t);
  const asset = savedShot(uploads);
  for (const probeFn of [seconds(1), seconds('N/A'), async () => null, async () => { throw new Error('no ffprobe'); }, () => { throw new Error('sync'); }]) {
    const { lines, log } = logger();
    assert.deepEqual(await shotPlay(asset, { duration: 2, sfxOn: true, log, dir: work, name: NAME, probeFn }), PLAIN);
    assert.equal(lines.length, 1);
    assert.ok(!/[\\/]/.test(lines[0].message), 'no path');
  }
  assert.deepEqual(fs.readdirSync(work), []);
});

test('shotPlay: an ordinary AI clip is not probed, not exact, and says nothing', async (t) => {
  const { shotPlay } = await load();
  const uploads = folder(t);
  const work = folder(t);
  const asset = savedShot(uploads, { manifest: false });
  const { lines, log } = logger();
  let probed = 0;
  assert.deepEqual(await shotPlay(asset, { duration: 2, sfxOn: true, log, dir: work, name: NAME, probeFn: async () => { probed += 1; return { format: { duration: '2' } }; } }), PLAIN);
  assert.equal(probed, 0, 'the old path is the old path: no extra probe');
  assert.deepEqual(lines, []);
  assert.deepEqual(fs.readdirSync(work), []);
});

test('shotPlay with the effects muted: still exact, no stem, nothing copied or hashed and no warning', async (t) => {
  const { shotPlay } = await load();
  const uploads = folder(t);
  const work = folder(t);
  for (const asset of [savedShot(uploads, { id: 'ast_wrong', named: sha('another stem') }), savedShot(uploads, { id: 'ast_gone', stem: null, named: sha(STEM_BYTES) })]) { // a wrong hash; a missing file
    const { lines, log } = logger();
    assert.deepEqual(await shotPlay(asset, { duration: 2, sfxOn: false, log, dir: work, name: NAME, probeFn: seconds(2) }), { exact: true, stem: null });
    assert.deepEqual(lines, [], 'the stem was never looked at');
  }
  const { lines, log } = logger();
  assert.deepEqual(await shotPlay(savedShot(uploads), { duration: 2, log, dir: work, name: NAME, probeFn: seconds(2) }), { exact: true, stem: null }, 'no sfxOn given: off');
  assert.deepEqual(lines, []);
  assert.deepEqual(fs.readdirSync(work), [], 'with the effects off nothing was copied');
});

test('shotPlay with the effects on: an exact shot whose manifest names no stem is exact, silent, with the one plain line', async (t) => {
  const { shotPlay } = await load();
  const uploads = folder(t);
  const work = folder(t);
  const asset = savedShot(uploads, { stem: null });
  const { lines, log } = logger();
  assert.deepEqual(await shotPlay(asset, { duration: 2, sfxOn: true, log, dir: work, name: NAME, probeFn: seconds(2) }), { exact: true, stem: null });
  assert.equal(lines.length, 1);
});

test('shotPlay never throws for a stem that cannot be used (missing, swapped, unreadable): exact picture, no stem, one plain line', async (t) => {
  const { shotPlay } = await load();
  const uploads = folder(t);
  const work = folder(t);
  const asset = savedShot(uploads, { stem: null, named: sha(STEM_BYTES) }); // named, never saved
  const { lines, log } = logger();
  assert.deepEqual(await shotPlay(asset, { duration: 2, sfxOn: true, log, dir: work, name: NAME, probeFn: seconds(2) }), { exact: true, stem: null });
  assert.equal(lines.length, 1);
  assert.ok(quietOf(lines, uploads, work));
});

// ---- a stem that was wanted and did not play is said so (M1) --------------------------------------------------------------------------------
// shotPlay adds `stemFailed: true` (and only then) when the effects are on, the shot is exact, the manifest names a stem, its file is there, and
// no checked copy came out of it, whatever the reason. The render files itself under storedFingerprint(...) then, so the next export tries again.

test('shotPlay: a stem that was wanted (effects on, exact, named, file there) and did not play says so, whatever the reason', async (t) => {
  const { shotPlay } = await load();
  const uploads = folder(t);
  const work = folder(t);
  const another = savedShot(uploads, { id: 'ast_other', named: sha('another stem') }); // the file is there, with another hash
  const unplayable = savedShot(uploads, { id: 'ast_junk', stem: JUNK_BYTES }); // the right hash, and not a sound
  const master = (id) => path.join(uploads, `${id}.mp4`);
  const probeFn = (id) => async (file) => (file === master(id) ? seconds(2)() : { streams: [], format: { duration: '1' } });
  for (const [what, asset] of [['another hash', another], ['not playable', unplayable]]) {
    const { lines, log } = logger();
    assert.deepEqual(await shotPlay(asset, { duration: 2, sfxOn: true, log, dir: work, name: NAME, probeFn: probeFn(asset.id) }), { exact: true, stem: null, stemFailed: true }, what);
    assert.equal(lines.length, 1, what);
  }
  assert.deepEqual(fs.readdirSync(work), [], 'and no copy is left');
});

test('shotPlay: no stemFailed when the stem played, the effects are off, the manifest names none, or its file is not there (the fingerprint holds that)', async (t) => {
  const { shotPlay } = await load();
  const uploads = folder(t);
  const work = folder(t);
  const play = (asset, extra = {}) => shotPlay(asset, { duration: 2, sfxOn: true, dir: work, name: NAME, probeFn: seconds(2), ...extra });
  assert.deepEqual(await play(savedShot(uploads, { id: 'ast_ok' })), { exact: true, stem: path.join(work, NAME) }, 'it played');
  fs.rmSync(path.join(work, NAME));
  assert.deepEqual(await play(savedShot(uploads, { id: 'ast_muted', named: sha('another stem') }), { sfxOn: false }), { exact: true, stem: null }, 'effects off');
  assert.deepEqual(await play(savedShot(uploads, { id: 'ast_none', stem: null })), { exact: true, stem: null }, 'names no stem');
  assert.deepEqual(await play(savedShot(uploads, { id: 'ast_none2', named: null })), { exact: true, stem: null }, 'names no stem, a file with the name is there');
  assert.deepEqual(await play(savedShot(uploads, { id: 'ast_gone', stem: null, named: sha(STEM_BYTES) })), { exact: true, stem: null }, 'named, no file');
  assert.deepEqual(await play(savedShot(uploads, { id: 'ast_short', named: sha('another stem') }), { duration: 3.5 }), PLAIN, 'not the length of its beat: an ordinary clip');
  assert.deepEqual(fs.readdirSync(work), []);
});

test('storedFingerprint: the fingerprint as it is when the stem played; when a wanted stem did not, one of its own that the same inputs never give', async () => {
  const { storedFingerprint } = await load();
  const plain = sha('plain fingerprint of a render');
  const measured = sha('measured fingerprint of a render');
  for (const played of [false, undefined, null]) assert.equal(storedFingerprint(plain, played), plain, `${played}: unchanged`);
  const failed = storedFingerprint(plain, true);
  assert.match(failed, /^[0-9a-f]{64}$/, 'still a sha256 (the cloud import checks it)');
  assert.notEqual(failed, plain);
  assert.notEqual(failed, measured);
  assert.equal(storedFingerprint(plain, true), failed, 'the same every time');
  assert.notEqual(storedFingerprint(measured, true), failed, 'the plain and the measured fingerprints keep apart');
});

// ---- the sound of the saved shots in a video, for the render fingerprint (S11a) ---------------------------------------------------------------

test('shotSoundKey: null when no asset is a saved shot (ordinary clips, empty or missing rows), the sound effects on or off', async (t) => {
  const { shotSoundKey } = await load();
  const uploads = folder(t);
  const plain = savedShot(uploads, { manifest: false });
  for (const sfxOn of [true, false]) {
    assert.equal(shotSoundKey({ assets: [], sfxOn }), null);
    assert.equal(shotSoundKey({ assets: [plain, null, undefined, { id: 'ast_x', meta_json: 'oops' }, { id: 'ast_y', meta_json: null }], sfxOn }), null);
  }
});

test('shotSoundKey: one entry per saved shot, in scene order, with the stem hash the manifest names and whether the stem file is there', async (t) => {
  const { shotSoundKey } = await load();
  const uploads = folder(t);
  const named = sha(STEM_BYTES);
  const withStem = savedShot(uploads, { id: 'ast_a' }); // named, and the file is there
  const noStem = savedShot(uploads, { id: 'ast_b', stem: null }); // names none, no file
  const lost = savedShot(uploads, { id: 'ast_c', stem: null, named }); // names one, the file is missing
  const plain = savedShot(uploads, { id: 'ast_d', manifest: false });
  assert.deepEqual(shotSoundKey({ assets: [withStem, plain, noStem, null, lost], sfxOn: true }), {
    sfx: true,
    stems: [{ named, file: true }, { named: null, file: false }, { named, file: false }],
  });
  assert.deepEqual(shotSoundKey({ assets: [lost, noStem, withStem], sfxOn: true }).stems, [{ named, file: false }, { named: null, file: false }, { named, file: true }], 'scene order is kept');
  assert.equal(shotSoundKey({ assets: [withStem], sfxOn: false }).sfx, false);
  assert.equal(shotSoundKey({ assets: [withStem] }).sfx, false, 'no switch given: off');
  assert.equal(shotSoundKey({ assets: [withStem], sfxOn: 'yes' }).sfx, true, 'a boolean, whatever is given');
});

test('shotSoundKey: a plain object (it goes into a fingerprint), and the stem file is not read: its bytes do not change it', async (t) => {
  const { shotSoundKey } = await load();
  const uploads = folder(t);
  const asset = savedShot(uploads, { id: 'ast_a' });
  const key = shotSoundKey({ assets: [asset], sfxOn: true });
  assert.deepEqual(JSON.parse(JSON.stringify(key)), key, 'plain data');
  fs.writeFileSync(path.join(uploads, 'ast_a.stem.wav'), 'other bytes, same name');
  assert.deepEqual(shotSoundKey({ assets: [asset], sfxOn: true }), key, 'the file is hashed at render time, not here');
  fs.rmSync(path.join(uploads, 'ast_a.stem.wav'));
  assert.deepEqual(shotSoundKey({ assets: [asset], sfxOn: true }).stems, [{ named: sha(STEM_BYTES), file: false }], 'only whether it is there');
});

test('shotSoundKey: a folder named like the stem, or an id that cannot name a stem, is no stem file', async (t) => {
  const { shotSoundKey } = await load();
  const uploads = folder(t);
  const named = sha(STEM_BYTES);
  const dirNamed = savedShot(uploads, { id: 'ast_dir', stem: null, named });
  fs.mkdirSync(path.join(uploads, 'ast_dir.stem.wav'));
  const badId = { ...savedShot(uploads, { id: 'ast_e', stem: null, named }), id: '../ast_e' };
  assert.deepEqual(shotSoundKey({ assets: [dirNamed, badId], sfxOn: true }).stems, [{ named, file: false }, { named, file: false }]);
});
