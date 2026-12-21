// P06 S1 (C1): the shot manifest `aipop.shot/1` and its reader (src/looks/shot-manifest.js). Pure: the reader never touches the file system or
// the database; it judges FACTS about the saved file (where it is, size, hash, dimensions, audio, length) against the manifest and the line now.
//   readShot(manifest, ctx) -> frozen { verdict: 'verified'|'unverified'|'stale'|'gone', reason: null | one of the nine reasons of contract A }
//   ctx = { contentId, textHash, secondsWanted, jobMode?, file: { where: 'ok'|'outside'|'missing', bytes, sha256, width, height, hasAudio, durationS } }
// The vectors in test/fixtures/shot-manifest.vectors.json are the same bytes as tools/app/shot-manifest.vectors.json (the pin below is the same
// constant in tools/app/shot-manifest.test.mjs): the app reader and the tools mirror give the same answer on every vector.
// Not here (S4, the writer): verifyMaster, the chunked hash and its cap, the routes, the job mode, the strings and the Make sentences.
import './helpers.js';
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ffmpeg, ffmpegVersion, probe } from '../src/media/ffmpeg.js';
import { clipPath } from '../src/looks/clip-files.js';

const load = () => import('../src/looks/shot-manifest.js'); // loaded inside each test so a missing module fails that test, by name
const VECTORS_FILE = new URL('./fixtures/shot-manifest.vectors.json', import.meta.url);
const VECTORS_SHA256 = 'eed3596b0902fcd7e4dd7d6a78803eb168c01975f0ace0a8098f60d406324fcc'; // LF bytes; the same constant in the tools test
const text = fs.readFileSync(VECTORS_FILE, 'utf8').replace(/\r\n/g, '\n');
const VECTORS = JSON.parse(text);
const sha = (data) => crypto.createHash('sha256').update(data).digest('hex');
const REASONS = ['unknown_schema', 'digest_mismatch', 'wrong_size', 'wrong_duration', 'wrong_project', 'wrong_text', 'file_missing', 'not_in_uploads', 'proxy_not_master'];
const VERDICTS = ['verified', 'unverified', 'stale', 'gone'];
const ONE_FRAME = 1 / 30;

// ---- the vector file itself (guards: independent of the product code) --------------------------------------------------------------------

test('guard (green before and after): the shared vector file is the pinned bytes', () => {
  assert.equal(sha(text), VECTORS_SHA256, 'tools/app/shot-manifest.vectors.json must change together with this file, and both pins with them');
});

test('guard (green before and after): the known answers in the vectors are right by Node\'s own crypto', () => {
  for (const c of VECTORS.canonical) assert.equal(c.sha256, sha(c.canonical), c.name);
  for (const c of VECTORS.opKey) {
    assert.equal(c.input, `promote|${c.contentId}|${c.versionId}|${c.lineId}|${c.textHash}|${c.masterSha256}`);
    assert.equal(c.opKey, sha(c.input));
  }
});

test('guard (green before and after): the vectors cover all four verdicts and all nine reasons of contract A, and nothing else', () => {
  const seen = new Set(VECTORS.verdicts.map((v) => v.expect.reason).filter((r) => r !== null));
  assert.deepEqual([...seen].sort(), [...REASONS].sort());
  assert.deepEqual([...new Set(VECTORS.verdicts.map((v) => v.expect.verdict))].sort(), [...VERDICTS].sort());
  for (const v of VECTORS.verdicts) assert.equal(v.expect.verdict === 'verified', v.expect.reason === null, v.name);
});

// ---- canonical form, digest, opKey (RED: the module does not exist yet) -----------------------------------------------------------------

test('canonicalJson: the shared known answers (sorted keys at every level, no whitespace, raw UTF-8)', async () => {
  const { canonicalJson } = await load();
  for (const c of VECTORS.canonical) assert.equal(canonicalJson(c.value), c.canonical, c.name);
});

test('shotDigest: sha256 hex of the canonical form, the shared known answers', async () => {
  const { shotDigest } = await load();
  for (const c of VECTORS.canonical) assert.equal(shotDigest(c.value), c.sha256, c.name);
});

test('opKeyOf: sha256 of "promote|contentId|versionId|lineId|textHash|master.sha256", the shared known answers', async () => {
  const { opKeyOf } = await load();
  for (const c of VECTORS.opKey) assert.equal(opKeyOf(c), c.opKey);
  assert.notEqual(VECTORS.opKey[0].opKey, VECTORS.opKey[1].opKey, 'another master gives another key');
});

// ---- the reader on every shared vector (RED, one test each) ---------------------------------------------------------------------------

for (const v of VECTORS.verdicts) {
  test(`vector: ${v.name} -> ${v.expect.verdict}${v.expect.reason ? `(${v.expect.reason})` : ''}`, async () => {
    const { readShot } = await load();
    assert.deepEqual(readShot(v.manifest, v.ctx), v.expect);
  });
}

test('readShot never throws on a manifest of any shape: it reads as unverified(unknown_schema)', async () => {
  const { readShot } = await load();
  const ctx = VECTORS.verdicts[0].ctx;
  const odd = [undefined, null, 0, 1, NaN, true, '', 'x', '{}', [], [1], {}, { schema: 'aipop.shot/1' }, { schema: 'aipop.shot/1', line: null, master: 'x', origin: 7 },
    { ...VECTORS.verdicts[0].manifest, events: 'no' }, { ...VECTORS.verdicts[0].manifest, master: { ...VECTORS.verdicts[0].manifest.master, bytes: -1 } }];
  for (const m of odd) assert.deepEqual(readShot(m, ctx), { verdict: 'unverified', reason: 'unknown_schema' }, JSON.stringify(m));
});

test('readShot: a voice length that is missing, null, NaN, infinite or not a number is unverified(wrong_duration) (ruling A8)', async () => {
  const { readShot } = await load();
  const good = VECTORS.verdicts[0];
  const without = { ...good.ctx };
  delete without.secondsWanted;
  for (const ctx of [without, ...[null, NaN, Infinity, -Infinity, '2'].map((v) => ({ ...good.ctx, secondsWanted: v }))]) {
    assert.deepEqual(readShot(good.manifest, ctx), { verdict: 'unverified', reason: 'wrong_duration' }, String(ctx.secondsWanted));
  }
});

test('readShot does not change what it is given, and its answer is frozen', async () => {
  const { readShot } = await load();
  const deepFreeze = (o) => { if (o && typeof o === 'object') { Object.values(o).forEach(deepFreeze); Object.freeze(o); } return o; };
  const good = structuredClone(VECTORS.verdicts[0]);
  const answer = readShot(deepFreeze(good.manifest), deepFreeze(good.ctx)); // a frozen input throws on any write (ES modules are strict)
  assert.deepEqual(answer, good.expect);
  assert.ok(Object.isFrozen(answer));
});

test('probeFacts: ffprobe\'s JSON read as the reader\'s facts; anything unreadable gives all null', async () => {
  const { probeFacts } = await load();
  const video = { codec_type: 'video', width: 1080, height: 1920 };
  assert.deepEqual(probeFacts({ format: { duration: '2.000000' }, streams: [video] }), { width: 1080, height: 1920, hasAudio: false, durationS: 2 });
  assert.deepEqual(probeFacts({ format: { duration: '1.5' }, streams: [video, { codec_type: 'audio' }] }), { width: 1080, height: 1920, hasAudio: true, durationS: 1.5 });
  const none = { width: null, height: null, hasAudio: null, durationS: null };
  for (const bad of [null, undefined, {}, { streams: [] }, { format: {}, streams: [{ codec_type: 'audio' }] }, 'x']) assert.deepEqual(probeFacts(bad), none, JSON.stringify(bad));
});

// ---- real files: tiny ffmpeg masters, probed by the app's own ffprobe (RED) -----------------------------------------------------------------

const real = { skip: !ffmpegVersion() && 'FFmpeg not installed' };
let built = null;
let scratch = null;
after(() => { if (scratch) fs.rmSync(scratch, { recursive: true, force: true }); });

const make = (src, ...rest) => ffmpeg(['-f', 'lavfi', '-i', src, ...rest]);
const H264 = ['-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '32', '-pix_fmt', 'yuv420p'];

/** All fixtures once: each is a 1 s, 30 fps colour clip (a few KB), written under this test's own scratch folder. */
function fixtures() {
  built ??= (async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-shot-manifest-'));
    scratch = dir;
    const uploads = path.join(dir, 'uploads');
    const elsewhere = path.join(dir, 'elsewhere');
    fs.mkdirSync(uploads);
    fs.mkdirSync(elsewhere);
    const colour = (size) => `color=c=0x2255aa:s=${size}:r=30:d=1`;
    const f = (name) => path.join(uploads, name);
    await make(colour('1080x1920'), '-an', ...H264, f('master.mp4'));
    await make(colour('540x960'), '-an', ...H264, f('proxy.mp4'));
    await make(colour('720x1280'), '-an', ...H264, f('p720.mp4'));
    await make(colour('1080x1080'), '-an', ...H264, f('square.mp4'));
    await ffmpeg(['-f', 'lavfi', '-i', colour('1080x1920'), '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono', '-t', '1', ...H264, '-c:a', 'aac', f('with-aac.mp4')]);
    const bytes = fs.readFileSync(f('master.mp4'));
    assert.ok(bytes.length > 400, 'the fixture is a real file');
    fs.writeFileSync(f('truncated.mp4'), bytes.subarray(0, Math.floor(bytes.length / 2)));
    fs.writeFileSync(f('appended.mp4'), Buffer.concat([bytes, Buffer.from([0])]));
    const flipped = Buffer.from(bytes);
    flipped[200] ^= 0xff; // inside the media data: the same size, other bytes, still probes
    fs.writeFileSync(f('flipped.mp4'), flipped);
    fs.copyFileSync(f('master.mp4'), path.join(elsewhere, 'moved.mp4'));
    return { dir, uploads, elsewhere, file: f };
  })();
  return built;
}

const LEXICAL = { realpathSync: { native: (p) => p } }; // no file system at all: only the path rules (inside the folder, an .mp4)
/** What S4's verifyMaster will own (path confinement); here a test-local reading of clipPath so the reader sees real 'where' values. */
function whereOf(file, root) {
  if (clipPath(file, { root, fsApi: LEXICAL }) === null) return 'outside';
  if (clipPath(file, { root }) !== null) return 'ok';
  return fs.existsSync(file) ? 'outside' : 'missing'; // a junction that leads out still exists; an unplugged drive does not
}

async function factsOf(file, root) {
  const { probeFacts } = await load();
  const where = whereOf(file, root);
  if (where !== 'ok') return { where, bytes: null, sha256: null, ...probeFacts(null) };
  let json = null;
  try { json = await probe(file); } catch { json = null; } // a truncated file cannot be probed: probeFacts(null) says so
  const data = fs.readFileSync(file);
  return { where, bytes: data.length, sha256: sha(data), ...probeFacts(json) };
}

const LINE = { contentId: 'vid_real', versionId: 'ver_real', lineId: 'ln_real', textHash: '0123456789abcdef' };
/** The manifest a promote would have saved for a file with these facts (the claims of contract A are literal: 1080x1920, 30 fps, no audio). */
async function manifestFor(facts) {
  const { opKeyOf } = await load();
  return {
    schema: 'aipop.shot/1', opKey: opKeyOf({ ...LINE, masterSha256: facts.sha256 }), payloadDigest: sha('payload'), // opaque to the reader (S4 defines it)
    line: { ...LINE, occurrence: 1, secondsWanted: facts.durationS },
    master: { sha256: facts.sha256, bytes: facts.bytes, frames: 30, fps: 30, durationS: facts.durationS, width: 1080, height: 1920, vcodec: 'h264', firstPts: 0, hasAudio: false },
    origin: { route: '3d-kit', mode: 'master', specSha256: sha('spec'), kitCommit: 'unknown', template: 'hero3d', reelId: 'reel_real', sourceJobId: 'job_real' },
    events: [], sound: { stemSha256: null, receiptSha256: null },
    rights: { origin: 'generated', license: 'CC0-1.0', usageRights: 'owned', illustrative: true },
  };
}
const ctxFor = (file, wanted, over = {}) => ({ contentId: LINE.contentId, textHash: LINE.textHash, secondsWanted: wanted, file, ...over });

async function judge(name, { as = name, over = {}, wantedShift = 0 } = {}) {
  const { readShot } = await load();
  const fx = await fixtures();
  const good = await factsOf(fx.file('master.mp4'), fx.uploads);
  const facts = await factsOf(fx.file(name), fx.uploads);
  const manifest = await manifestFor(as === name ? facts : good); // a changed file is judged against the manifest of the good master
  return readShot(manifest, ctxFor(facts, good.durationS + wantedShift, over));
}

test('real files: a 1080x1920 silent master is verified, and probeFacts reads it as such', real, async () => {
  const fx = await fixtures();
  const facts = await factsOf(fx.file('master.mp4'), fx.uploads);
  assert.deepEqual({ where: facts.where, width: facts.width, height: facts.height, hasAudio: facts.hasAudio }, { where: 'ok', width: 1080, height: 1920, hasAudio: false });
  assert.ok(Math.abs(facts.durationS - 1) < 0.05, `about one second (${facts.durationS})`);
  assert.deepEqual(await judge('master.mp4'), { verdict: 'verified', reason: null });
});

test('real files: a 540x960 silent preview is not a master', real, async () => {
  assert.deepEqual(await judge('proxy.mp4'), { verdict: 'unverified', reason: 'proxy_not_master' });
});

test('real files: a 1080x1920 file WITH an AAC track is refused', real, async () => {
  assert.deepEqual(await judge('with-aac.mp4'), { verdict: 'unverified', reason: 'proxy_not_master' });
});

test('real files: 720x1280 and 1080x1080 are not masters either (ASSUMPTION A5: the plan names no verdict for them)', real, async () => {
  assert.deepEqual(await judge('p720.mp4'), { verdict: 'unverified', reason: 'proxy_not_master' });
  assert.deepEqual(await judge('square.mp4'), { verdict: 'unverified', reason: 'proxy_not_master' });
});

test('real files: a job result that says preview is refused even when the file is a good master', real, async () => {
  assert.deepEqual(await judge('master.mp4', { over: { jobMode: 'preview' } }), { verdict: 'unverified', reason: 'proxy_not_master' });
});

test('real files: a truncated file reads as wrong_size (ASSUMPTION A4: the plan names no verdict for it)', real, async () => {
  assert.deepEqual(await judge('truncated.mp4', { as: 'master.mp4' }), { verdict: 'unverified', reason: 'wrong_size' });
});

test('real files: one byte appended is wrong_size', real, async () => {
  assert.deepEqual(await judge('appended.mp4', { as: 'master.mp4' }), { verdict: 'unverified', reason: 'wrong_size' });
});

test('real files: same name, same size, one byte changed is digest_mismatch', real, async () => {
  assert.deepEqual(await judge('flipped.mp4', { as: 'master.mp4' }), { verdict: 'unverified', reason: 'digest_mismatch' });
});

test('real files: the voice one frame shorter or longer is fine; two frames longer is stale(wrong_duration)', real, async () => {
  assert.deepEqual(await judge('master.mp4', { wantedShift: -ONE_FRAME }), { verdict: 'verified', reason: null });
  assert.deepEqual(await judge('master.mp4', { wantedShift: ONE_FRAME }), { verdict: 'verified', reason: null });
  assert.deepEqual(await judge('master.mp4', { wantedShift: 2 * ONE_FRAME }), { verdict: 'stale', reason: 'wrong_duration' });
});

test('real files: another video\'s id is wrong_project', real, async () => {
  assert.deepEqual(await judge('master.mp4', { over: { contentId: 'vid_other' } }), { verdict: 'unverified', reason: 'wrong_project' });
});

test('real files: a master moved outside the uploads folder is gone(not_in_uploads); a file that is not there is gone(file_missing)', real, async () => {
  const { readShot } = await load();
  const fx = await fixtures();
  const good = await factsOf(fx.file('master.mp4'), fx.uploads);
  const manifest = await manifestFor(good);
  const moved = await factsOf(path.join(fx.elsewhere, 'moved.mp4'), fx.uploads);
  assert.deepEqual(readShot(manifest, ctxFor(moved, good.durationS)), { verdict: 'gone', reason: 'not_in_uploads' });
  const absent = await factsOf(fx.file('unplugged.mp4'), fx.uploads);
  assert.deepEqual(readShot(manifest, ctxFor(absent, good.durationS)), { verdict: 'gone', reason: 'file_missing' });
});

/** A junction inside the uploads folder that leads out to `elsewhere`, removed (the link only, never what it points at) when `use` is done. */
async function withEscapeJunction(use) {
  const fx = await fixtures();
  const link = path.join(fx.uploads, 'link');
  fs.symlinkSync(fx.elsewhere, link, 'junction');
  try {
    await use(fx, path.join(link, 'moved.mp4'));
  } finally {
    fs.rmdirSync(link);
  }
}

test('guard (green before and after): clipPath refuses a file reached through a junction that leads out of the uploads folder', real, async () => {
  await withEscapeJunction(async (fx, through) => {
    assert.ok(fs.existsSync(through), 'the junction works');
    assert.equal(clipPath(through, { root: fx.uploads }), null);
    assert.notEqual(clipPath(fx.file('master.mp4'), { root: fx.uploads }), null, 'a file really inside the folder is still allowed');
  });
});

test('real files: a file reached through an escaping junction reads as gone(not_in_uploads)', real, async () => {
  const { readShot } = await load();
  await withEscapeJunction(async (fx, through) => {
    const good = await factsOf(fx.file('master.mp4'), fx.uploads);
    assert.deepEqual(readShot(await manifestFor(good), ctxFor(await factsOf(through, fx.uploads), good.durationS)), { verdict: 'gone', reason: 'not_in_uploads' });
  });
});

// ---- S4a (C1): verifyMaster, sameStamp and the hash cap, src/looks/shot-master.js (RED: the module does not exist yet) -----------------------------
// verifyMaster(file, { root, capMs = HASH_CAP_MS }) -> { where, bytes, sha256, width, height, hasAudio, durationS, stamp: { bytes, mtimeMs } } : the facts
// the reader takes, plus the stamp of the file as it was hashed. Assumption: it never throws for a file that is missing, outside or unreadable (the facts
// say so, as factsOf does above); it throws only the `hash_cap` refusal. This test file's own factsOf is the oracle: the two must agree.

const loadMaster = () => import('../src/looks/shot-master.js');
const FACTS = ['where', 'bytes', 'sha256', 'width', 'height', 'hasAudio', 'durationS'];
const pick = (facts) => Object.fromEntries(FACTS.map((k) => [k, facts[k]]));

test('HASH_CAP_MS is 1000 (5 x 3.2 ms/MB x 30 MB = 480 ms, raised to the 1000 ms floor)', async () => {
  const { HASH_CAP_MS } = await loadMaster();
  assert.equal(HASH_CAP_MS, 1000);
});

test('verifyMaster: the facts of a real master equal what the reader is given by the test-local oracle, and the stamp is the file\'s size and mtime', real, async () => {
  const { verifyMaster } = await loadMaster();
  const fx = await fixtures();
  const file = fx.file('master.mp4');
  const got = await verifyMaster(file, { root: fx.uploads });
  assert.deepEqual(pick(got), pick(await factsOf(file, fx.uploads)));
  assert.equal(got.where, 'ok');
  assert.deepEqual([got.width, got.height, got.hasAudio], [1080, 1920, false]);
  const st = fs.statSync(file);
  assert.deepEqual({ ...got.stamp }, { bytes: st.size, mtimeMs: st.mtimeMs });
  assert.equal(got.bytes, st.size);
  assert.equal(got.sha256, sha(fs.readFileSync(file)));
});

test('verifyMaster: a preview, a file with sound, a truncated file and one more byte are read as they are (the reader, not verifyMaster, judges them)', real, async () => {
  const { verifyMaster } = await loadMaster();
  const fx = await fixtures();
  for (const name of ['proxy.mp4', 'with-aac.mp4', 'p720.mp4', 'square.mp4', 'truncated.mp4', 'appended.mp4', 'flipped.mp4']) {
    assert.deepEqual(pick(await verifyMaster(fx.file(name), { root: fx.uploads })), pick(await factsOf(fx.file(name), fx.uploads)), name);
  }
});

test('verifyMaster: a file outside the folder, one that is not there, and one behind an escaping junction say where, and give no hash', real, async () => {
  const { verifyMaster } = await loadMaster();
  const fx = await fixtures();
  const moved = path.join(fx.elsewhere, 'moved.mp4');
  const absent = fx.file('unplugged.mp4');
  for (const [file, where] of [[moved, 'outside'], [absent, 'missing']]) {
    const got = await verifyMaster(file, { root: fx.uploads });
    assert.equal(got.where, where, file);
    assert.deepEqual(pick(got), pick(await factsOf(file, fx.uploads)), file);
    assert.equal(got.sha256, null);
  }
  await withEscapeJunction(async (fx2, through) => {
    const got = await verifyMaster(through, { root: fx2.uploads });
    assert.equal(got.where, 'outside');
    assert.equal(got.sha256, null);
  });
});

test('verifyMaster: { capMs: 0 } ends with the hash_cap refusal at any disk speed: "The file could not be read.", hint "Try again."; the real cap lets the same file through', real, async () => {
  const { verifyMaster } = await loadMaster();
  const fx = await fixtures();
  const err = await verifyMaster(fx.file('master.mp4'), { root: fx.uploads, capMs: 0 }).then(() => null, (e) => e);
  assert.ok(err, 'the cap is checked after the last chunk too, so even a file of one chunk is refused');
  assert.deepEqual([err.code, err.message, err.hint], ['hash_cap', 'The file could not be read.', 'Try again.']);
  assert.ok(err.status >= 400 && err.status < 500, 'a refusal, not a crash');
  const ok = await verifyMaster(fx.file('master.mp4'), { root: fx.uploads });
  assert.equal(ok.where, 'ok');
});

test('verifyMaster hashes in chunks: it never reads the whole file at once (the plan: chunked, async)', real, async () => {
  const { verifyMaster } = await loadMaster();
  const fx = await fixtures();
  const file = fx.file('master.mp4');
  const whole = [];
  const realSync = fs.readFileSync;
  const realAsync = fs.promises.readFile;
  const same = (p) => typeof p === 'string' && path.resolve(p) === path.resolve(file);
  fs.readFileSync = (p, ...rest) => { if (same(p)) whole.push('readFileSync'); return realSync.call(fs, p, ...rest); };
  fs.promises.readFile = (p, ...rest) => { if (same(p)) whole.push('promises.readFile'); return realAsync.call(fs.promises, p, ...rest); };
  try {
    await verifyMaster(file, { root: fx.uploads });
  } finally {
    fs.readFileSync = realSync;
    fs.promises.readFile = realAsync;
  }
  assert.deepEqual(whole, []);
});

test('sameStamp(path, stamp): true for the file as it was, false after a byte is appended or the time moves, and never true for a file that is gone', real, async () => {
  const { sameStamp, verifyMaster } = await loadMaster();
  const fx = await fixtures();
  const copy = fx.file('stamp-copy.mp4');
  fs.copyFileSync(fx.file('master.mp4'), copy);
  const { stamp } = await verifyMaster(copy, { root: fx.uploads });
  assert.equal(sameStamp(copy, stamp), true);
  assert.equal(sameStamp(copy, { ...stamp, bytes: stamp.bytes + 1 }), false, 'another size');
  const later = new Date(stamp.mtimeMs + 5000);
  fs.utimesSync(copy, later, later);
  assert.equal(sameStamp(copy, stamp), false, 'another mtime');
  fs.rmSync(copy);
  let answer;
  try { answer = sameStamp(copy, stamp); } catch { answer = false; } // the plan lets the call throw: the writer reads a throw as file_changed
  assert.equal(answer, false);
});

// ---- P07 S10: what the render reads from a saved shot (exactOf, stemShaOf; pure, no file system) --------------------------------------------

/** The manifest of a saved master as promote writes it (contract A), with a stem hash when given. */
function savedShot(stemSha256 = null, over = {}) {
  return {
    schema: 'aipop.shot/1', opKey: sha('op'), payloadDigest: sha('payload'),
    line: { ...LINE, occurrence: 1, secondsWanted: 2 },
    master: { sha256: sha('master'), bytes: 1234, frames: 60, fps: 30, durationS: 2, width: 1080, height: 1920, vcodec: 'h264', firstPts: 0, hasAudio: false },
    origin: { route: '3d-kit', mode: 'master', specSha256: sha('spec'), kitCommit: 'unknown', template: 'hero3d', reelId: 'reel_real', sourceJobId: 'job_real' },
    events: [], sound: { stemSha256, receiptSha256: null },
    rights: { origin: 'generated', license: 'CC0-1.0', usageRights: 'owned', illustrative: true },
    ...over,
  };
}
const metaOf = (shot, extra = {}) => JSON.stringify({ ...extra, ...(shot === undefined ? {} : { shot }) });

test('exactOf: a saved master reads as exact, from the meta text, the parsed meta or the asset row', async () => {
  const { exactOf } = await load();
  const want = { frames: 60, fps: 30, durationS: 2 };
  const text = metaOf(savedShot());
  assert.deepEqual(exactOf(text), want, 'the meta_json text');
  assert.deepEqual(exactOf(JSON.parse(text)), want, 'the parsed meta');
  assert.deepEqual(exactOf({ id: 'ast_1', kind: 'ai_video', meta_json: text }), want, 'the asset row');
  assert.ok(Object.isFrozen(exactOf(text)), 'frozen');
});

test('guard: exactOf is null for an ordinary AI clip, a missing or bad meta, and anything that is not a v1 master manifest', async () => {
  const { exactOf } = await load();
  for (const meta of [undefined, null, '', 'not json', '{', '[]', '3', 'null', '"shot"', {}, [], 7, '{}', metaOf(undefined, { prompt: 'a cat' }), { meta_json: null }, { meta_json: 'oops' }]) {
    assert.equal(exactOf(meta), null, JSON.stringify(meta));
  }
  const bad = [
    ['an unknown schema', savedShot(null, { schema: 'aipop.shot/2' })],
    ['a proxy (origin.mode is not master)', savedShot(null, { origin: { route: '3d-kit', mode: 'preview' } })],
    ['an unknown route', savedShot(null, { origin: { route: 'elsewhere', mode: 'master' } })],
    ['a master with sound', savedShot(null, { master: { ...savedShot().master, hasAudio: true } })],
    ['another size', savedShot(null, { master: { ...savedShot().master, width: 540, height: 960 } })],
    ['no master', (() => { const s = savedShot(); delete s.master; return s; })()],
    ['a shot that is a string', 'aipop.shot/1'],
    ['a shot that is a number', 5],
  ];
  for (const [name, shot] of bad) assert.equal(exactOf(metaOf(shot)), null, name);
});

test('exactOf: a manifest that parses but lacks a length keeps the exactness and says null for the number it does not have', async () => {
  const { exactOf } = await load();
  const shot = savedShot();
  delete shot.master.frames;
  delete shot.master.durationS;
  assert.deepEqual(exactOf(metaOf(shot)), { frames: null, fps: 30, durationS: null });
  assert.deepEqual(exactOf(metaOf(savedShot(null, { master: { ...savedShot().master, frames: -3, durationS: 'long' } }))), { frames: null, fps: 30, durationS: null });
});

test('stemShaOf: the stem hash only when the manifest names a 64-hex string', async () => {
  const { stemShaOf } = await load();
  const sha64 = sha('stem');
  assert.equal(stemShaOf(metaOf(savedShot(sha64))), sha64);
  assert.equal(stemShaOf({ meta_json: metaOf(savedShot(sha64)) }), sha64, 'the asset row');
  for (const bad of [null, undefined, '', 'abc', sha64.toUpperCase(), sha64.slice(1), `${sha64}0`, 12, {}, [], '../x'.padEnd(64, 'a')]) {
    assert.equal(stemShaOf(metaOf(savedShot(bad))), null, JSON.stringify(bad));
  }
  const noSound = savedShot();
  delete noSound.sound;
  assert.equal(stemShaOf(metaOf(noSound)), null, 'no sound key');
  assert.equal(stemShaOf(metaOf(savedShot(sha64, { origin: { route: '3d-kit', mode: 'preview' } }))), null, 'not a master: no stem either');
  for (const meta of [undefined, null, 'not json', '{}', metaOf(undefined, { prompt: 'a cat' })]) assert.equal(stemShaOf(meta), null);
});

// ---- P07 S10 follow-up: a master is played exactly only when it is the length of its beat (one frame either way) ----------------------------

test('exactFor: a master the length of its beat, or one frame short or long, is exact', async () => {
  const { exactFor } = await load();
  const meta = metaOf(savedShot());
  const want = { frames: 60, fps: 30, durationS: 2 };
  assert.deepEqual(exactFor(meta, 2, 2), want, 'equal');
  assert.deepEqual(exactFor(meta, 59 / 30, 2), want, 'one frame short');
  assert.deepEqual(exactFor(meta, 61 / 30, 2), want, 'one frame long');
  assert.deepEqual(exactFor(meta, 2, 2 + 0.038), want, 'a hair under the tolerance (1/30 + 0.005 s)');
  assert.deepEqual(exactFor({ meta_json: meta }, 2, 2), want, 'the asset row');
  assert.ok(Object.isFrozen(exactFor(meta, 2, 2)));
});

test('exactFor: a master that is not the length of its beat is not exact (it plays as an ordinary clip)', async () => {
  const { exactFor } = await load();
  const meta = metaOf(savedShot());
  assert.equal(exactFor(meta, 2, 3.5), null, 'a voice 1.5 s longer than the master');
  assert.equal(exactFor(meta, 3.5, 2), null, 'a master 1.5 s longer than the beat');
  assert.equal(exactFor(meta, 1, 2), null, 'an editor-trimmed (short) master');
  assert.equal(exactFor(meta, 2, 2 + 0.039), null, 'a hair over the tolerance');
  assert.equal(exactFor(meta, 2 + 0.039, 2), null, 'a hair over the tolerance, the other way');
});

test('exactFor: no length known gives null, and so does anything that exactOf refuses', async () => {
  const { exactFor } = await load();
  const meta = metaOf(savedShot());
  for (const [clip, beat] of [[NaN, 2], [undefined, 2], [null, 2], [2, NaN], [2, undefined], [0, 0], [Infinity, 2], ['2', 2]]) assert.equal(exactFor(meta, clip, beat), null, `${clip} / ${beat}`);
  for (const bad of [undefined, null, 'not json', '{}', metaOf(undefined, { prompt: 'a cat' }), metaOf(savedShot(null, { schema: 'aipop.shot/2' }))]) assert.equal(exactFor(bad, 2, 2), null);
});
