// P07 S10: the sound of a saved 3D shot travels as a stem. The render drops a clip's own audio (-an), so a master is silent; when its
// manifest names a stem (sound.stemSha256, 64 hex) and the file <uploads>/<assetId>.stem.wav next to the master has exactly that hash,
// the final mix gets ONE extra sound for it, copied into the work folder, at the start of its scene. A null hash, a missing file or another
// hash gives no sound and one plain line in the log (no path). Only the consumer is built: nothing in the app makes a stem yet.
import './env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { placeSounds } from '../src/media/audio-mix.js';

const load = () => import('../src/media/shot-stem.js'); // inside each test: a missing module fails that test, by name
const sha = (data) => crypto.createHash('sha256').update(data).digest('hex');
const STEM_BYTES = Buffer.from('RIFF....WAVEfmt a tiny stand-in for a stem');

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

// ---- the stem is found and checked ------------------------------------------------------------------------------------------------------------

test('a stem next to the master whose hash is the one in the manifest is used', async (t) => {
  const { verifiedStem } = await load();
  const uploads = folder(t);
  const asset = savedShot(uploads);
  const { lines, log } = logger();
  assert.equal(await verifiedStem(asset, { log }), path.join(uploads, 'ast_shot1.stem.wav'));
  assert.deepEqual(lines, [], 'nothing to say');
});

test('the manifest names no stem (null, the app\'s own masters today): no sound, one plain line, no path', async (t) => {
  const { verifiedStem } = await load();
  const uploads = folder(t);
  const asset = savedShot(uploads, { stem: null }); // sound.stemSha256 is null and there is no file
  const { lines, log } = logger();
  assert.equal(await verifiedStem(asset, { log }), null);
  assert.equal(lines.length, 1);
  assert.ok(!lines[0].message.includes(uploads) && !/[\\/]/.test(lines[0].message), `no path in: ${lines[0].message}`);
});

test('the manifest names no stem but a file with the stem\'s name sits there: still no sound (the manifest decides)', async (t) => {
  const { verifiedStem } = await load();
  const uploads = folder(t);
  const asset = savedShot(uploads, { named: null });
  fs.writeFileSync(path.join(uploads, 'ast_shot1.stem.wav'), STEM_BYTES);
  const { lines, log } = logger();
  assert.equal(await verifiedStem(asset, { log }), null);
  assert.equal(lines.length, 1);
});

test('the manifest names a stem but the file is missing: no sound, one plain line, no path', async (t) => {
  const { verifiedStem } = await load();
  const uploads = folder(t);
  const asset = savedShot(uploads, { stem: null, named: sha(STEM_BYTES) });
  const { lines, log } = logger();
  assert.equal(await verifiedStem(asset, { log }), null);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].level, 'warn');
  assert.ok(!lines[0].message.includes(uploads) && !/[\\/]/.test(lines[0].message), `no path in: ${lines[0].message}`);
});

test('the stem has another hash than the manifest names: no sound, one plain line, no path', async (t) => {
  const { verifiedStem } = await load();
  const uploads = folder(t);
  const asset = savedShot(uploads, { named: sha('some other stem') });
  const { lines, log } = logger();
  assert.equal(await verifiedStem(asset, { log }), null);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].level, 'warn');
  assert.ok(!lines[0].message.includes(uploads) && !/[\\/]/.test(lines[0].message), `no path in: ${lines[0].message}`);
});

test('a stem that changed by one byte after it was saved is not used', async (t) => {
  const { verifiedStem } = await load();
  const uploads = folder(t);
  const asset = savedShot(uploads);
  fs.appendFileSync(path.join(uploads, 'ast_shot1.stem.wav'), 'x');
  const { lines, log } = logger();
  assert.equal(await verifiedStem(asset, { log }), null);
  assert.equal(lines.length, 1);
});

test('the stem name comes from the asset id only: an id that could leave the folder, an empty id or no path is refused, never read', async (t) => {
  const { verifiedStem, stemPathOf } = await load();
  const uploads = folder(t);
  const inner = path.join(uploads, 'inner');
  fs.mkdirSync(inner);
  fs.writeFileSync(path.join(uploads, 'evil.stem.wav'), STEM_BYTES); // what '../evil' would reach from `inner`
  for (const id of ['../evil', '..\\evil', 'a/b', 'a\\b', '', ' ', 'ast.shot', 'x'.repeat(200), null, undefined, 7]) {
    const asset = { ...savedShot(inner), id };
    assert.equal(stemPathOf(asset), null, JSON.stringify(id));
    const { lines, log } = logger();
    assert.equal(await verifiedStem(asset, { log }), null, JSON.stringify(id));
    assert.equal(lines.length, 1);
  }
  assert.equal(stemPathOf({ ...savedShot(inner), path: undefined }), null);
  assert.equal(stemPathOf(savedShot(inner)), path.join(inner, 'ast_shot1.stem.wav'));
});

test('a folder named like the stem is not a stem', async (t) => {
  const { verifiedStem } = await load();
  const uploads = folder(t);
  const asset = savedShot(uploads, { stem: null, named: sha(STEM_BYTES) });
  fs.mkdirSync(path.join(uploads, 'ast_shot1.stem.wav'));
  const { lines, log } = logger();
  assert.equal(await verifiedStem(asset, { log }), null);
  assert.equal(lines.length, 1);
});

test('guard: an ordinary AI clip (no saved shot) has no stem and says nothing', async (t) => {
  const { verifiedStem } = await load();
  const uploads = folder(t);
  const asset = savedShot(uploads, { manifest: false });
  fs.writeFileSync(path.join(uploads, 'ast_shot1.stem.wav'), STEM_BYTES); // even a file that looks like a stem
  const { lines, log } = logger();
  assert.equal(await verifiedStem(asset, { log }), null);
  assert.deepEqual(lines, []);
  assert.equal(await verifiedStem({ id: 'ast_x', path: path.join(uploads, 'x.mp4'), meta_json: 'not json' }, { log }), null);
  assert.equal(await verifiedStem({ id: 'ast_x', path: path.join(uploads, 'x.mp4'), meta_json: null }, { log }), null);
  assert.deepEqual(lines, []);
});

test('verifiedStem without a log function does not throw', async (t) => {
  const { verifiedStem } = await load();
  const uploads = folder(t);
  assert.equal(await verifiedStem(savedShot(uploads, { stem: null })), null);
});

// ---- the entry of the final mix ----------------------------------------------------------------------------------------------------------------

test('stemSounds: one sound per stem, copied into the work folder (basename only), at its scene start, lead 0', async (t) => {
  const { stemSounds } = await load();
  const uploads = folder(t);
  const work = folder(t);
  const stem = path.join(uploads, 'ast_shot1.stem.wav');
  fs.writeFileSync(stem, STEM_BYTES);
  const sounds = await stemSounds([{ file: stem, start: 2.5, dur: 2 }], work);
  assert.equal(sounds.length, 1);
  const [one] = sounds;
  assert.equal(path.dirname(one.file), work, 'the copy is in the work folder');
  assert.ok(!path.basename(one.file).includes('ast_shot1'), 'named by its place, not by anything of the asset');
  assert.deepEqual(fs.readFileSync(one.file), STEM_BYTES, 'the same bytes');
  assert.equal(one.lead, 0);
  assert.deepEqual(one.times, [2.5]);
  assert.equal(one.dur, 2, 'it carries the length of its scene (the mix cuts the stem there)');
  assert.ok(fs.existsSync(stem), 'the original stays');
  // What finalMux does with an entry: the delay is the scene start in ms (placeSounds is the line of finalMux that makes `delays`).
  assert.deepEqual(placeSounds(sounds, 2).map(({ input, tag, delays, dur }) => ({ input, tag, delays, dur })), [{ input: 2, tag: one.tag, delays: [2500], dur: 2 }]);
});

test('stemSounds: the scene start at the very start of the video gives delay 0; two shots give two entries with their own tags and files', async (t) => {
  const { stemSounds } = await load();
  const uploads = folder(t);
  const work = folder(t);
  const [a, b] = ['ast_a', 'ast_b'].map((id, i) => {
    const file = path.join(uploads, `${id}.stem.wav`);
    fs.writeFileSync(file, `stem ${i}`);
    return file;
  });
  const sounds = await stemSounds([{ file: a, start: 0 }, { file: b, start: 4.0333 }], work);
  assert.equal(sounds.length, 2);
  assert.notEqual(sounds[0].tag, sounds[1].tag);
  assert.notEqual(sounds[0].file, sounds[1].file);
  assert.equal(fs.readFileSync(sounds[0].file, 'utf8'), 'stem 0');
  assert.equal(fs.readFileSync(sounds[1].file, 'utf8'), 'stem 1');
  assert.deepEqual(placeSounds(sounds, 3).map((p) => p.delays), [[0], [4033]]);
  assert.deepEqual(placeSounds(sounds, 3).map((p) => p.input), [3, 4]);
  for (const { tag } of sounds) assert.ok(!['w', 'p', 'k', 'c', 'b', 'h'].includes(tag), 'no clash with the labels of the other effects');
});

test('the stem is ONE input of the mix graph, delayed to its scene start and at the effects level, next to the other effects', async (t) => {
  const { stemSounds } = await load();
  const { audioMixGraph } = await import('../src/media/audio-mix.js');
  const uploads = folder(t);
  const work = folder(t);
  const stem = path.join(uploads, 'ast_shot1.stem.wav');
  fs.writeFileSync(stem, STEM_BYTES);
  const entries = await stemSounds([{ file: stem, start: 2.5, dur: 2 }], work);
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
  assert.deepEqual(await stemSounds([], folder(t)), []);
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

// ---- the stem is small and is never read when the effects are muted ---------------------------------------------------------------------------

test('a stem over the size limit is refused before it is hashed (limit 64 MiB; here a seam makes it small)', async (t) => {
  const { verifiedStem, MAX_STEM_BYTES } = await load();
  assert.equal(MAX_STEM_BYTES, 64 * 1024 * 1024);
  const uploads = folder(t);
  const asset = savedShot(uploads); // 41 bytes, with the right hash
  const quiet = logger();
  assert.equal(await verifiedStem(asset, { log: quiet.log, maxBytes: STEM_BYTES.length }), path.join(uploads, 'ast_shot1.stem.wav'), 'exactly the limit is allowed');
  assert.deepEqual(quiet.lines, []);
  const { lines, log } = logger();
  assert.equal(await verifiedStem(asset, { log, maxBytes: STEM_BYTES.length - 1 }), null, 'one byte over is refused although the hash is right');
  assert.equal(lines.length, 1);
  assert.equal(lines[0].level, 'warn');
  assert.ok(!lines[0].message.includes(uploads) && !/[\\/]/.test(lines[0].message), `no path in: ${lines[0].message}`);
});

test('a real file over the default limit is refused without being read', async (t) => {
  const { verifiedStem, MAX_STEM_BYTES } = await load();
  const uploads = folder(t);
  const asset = savedShot(uploads, { stem: null, named: sha(STEM_BYTES) });
  const stem = path.join(uploads, 'ast_shot1.stem.wav');
  fs.closeSync(fs.openSync(stem, 'w'));
  fs.truncateSync(stem, MAX_STEM_BYTES + 1); // the name and the size only: nothing is written
  const { lines, log } = logger();
  assert.equal(await verifiedStem(asset, { log }), null);
  assert.equal(lines.length, 1);
});

// ---- how a saved shot is played: exactly only when it is the length of its beat ------------------------------------------------------------

const seconds = (value) => async () => ({ format: { duration: String(value) } }); // a probe seam: the master's length, as ffprobe prints it
const PLAIN = { exact: false, stem: null };

test('shotPlay: a master 1.5 s short of its beat plays as an ordinary clip: not exact, no stem, one plain line', async (t) => {
  const { shotPlay } = await load();
  const uploads = folder(t);
  const asset = savedShot(uploads); // a good stem is there, and still not used
  const { lines, log } = logger();
  assert.deepEqual(await shotPlay(asset, { duration: 3.5, sfxOn: true, log, probeFn: seconds(2) }), PLAIN);
  assert.deepEqual(lines, [{ message: 'The saved 3D shot is not the length of this line, so it plays as an ordinary clip.', level: 'warn' }]);
});

test('shotPlay: a master a frame short, equal, or a frame long is exact and gets its stem', async (t) => {
  const { shotPlay } = await load();
  const uploads = folder(t);
  const asset = savedShot(uploads);
  const stem = path.join(uploads, 'ast_shot1.stem.wav');
  for (const [master, beat] of [[59 / 30, 2], [2, 2], [61 / 30, 2], [2, 61 / 30]]) {
    const { lines, log } = logger();
    assert.deepEqual(await shotPlay(asset, { duration: beat, sfxOn: true, log, probeFn: seconds(master) }), { exact: true, stem }, `${master} s master, ${beat} s beat`);
    assert.deepEqual(lines, []);
  }
});

test('shotPlay: an editor-trimmed (short) master, or a master whose length cannot be read, plays as an ordinary clip', async (t) => {
  const { shotPlay } = await load();
  const uploads = folder(t);
  const asset = savedShot(uploads);
  for (const probeFn of [seconds(1), seconds('N/A'), async () => null, async () => { throw new Error('no ffprobe'); }, () => { throw new Error('sync'); }]) {
    const { lines, log } = logger();
    assert.deepEqual(await shotPlay(asset, { duration: 2, sfxOn: true, log, probeFn }), PLAIN);
    assert.equal(lines.length, 1);
    assert.ok(!/[\\/]/.test(lines[0].message), 'no path');
  }
});

test('shotPlay: an ordinary AI clip is not probed, not exact, and says nothing', async (t) => {
  const { shotPlay } = await load();
  const uploads = folder(t);
  const asset = savedShot(uploads, { manifest: false });
  const { lines, log } = logger();
  let probed = 0;
  assert.deepEqual(await shotPlay(asset, { duration: 2, sfxOn: true, log, probeFn: async () => { probed += 1; return { format: { duration: '2' } }; } }), PLAIN);
  assert.equal(probed, 0, 'the old path is the old path: no extra probe');
  assert.deepEqual(lines, []);
});

test('shotPlay with the effects muted: still exact, no stem, no hashing and no warning', async (t) => {
  const { shotPlay } = await load();
  const uploads = folder(t);
  for (const asset of [savedShot(uploads, { id: 'ast_wrong', named: sha('another stem') }), savedShot(uploads, { id: 'ast_gone', stem: null, named: sha(STEM_BYTES) })]) { // a wrong hash; a missing file
    const { lines, log } = logger();
    assert.deepEqual(await shotPlay(asset, { duration: 2, sfxOn: false, log, probeFn: seconds(2) }), { exact: true, stem: null });
    assert.deepEqual(lines, [], 'the stem was never looked at');
  }
  const { lines, log } = logger();
  assert.deepEqual(await shotPlay(savedShot(uploads), { duration: 2, log, probeFn: seconds(2) }), { exact: true, stem: null }, 'no sfxOn given: off');
  assert.deepEqual(lines, []);
});

test('shotPlay with the effects on: an exact shot whose manifest names no stem is exact, silent, with the one plain line', async (t) => {
  const { shotPlay } = await load();
  const uploads = folder(t);
  const asset = savedShot(uploads, { stem: null });
  const { lines, log } = logger();
  assert.deepEqual(await shotPlay(asset, { duration: 2, sfxOn: true, log, probeFn: seconds(2) }), { exact: true, stem: null });
  assert.equal(lines.length, 1);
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
