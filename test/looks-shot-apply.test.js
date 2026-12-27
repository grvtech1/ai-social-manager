// P07 S9 (C3): a saved full-size 3D shot goes into the video. Three small parts, each tested on its own:
//   1 applyLooks({ ..., masters }) (apply-looks.js, pure): the verified shot of a 3D line goes in as an AI clip; without one the look is refused as it always was
//   2 src/looks/shot-apply.js: which 3D lines have a saved shot the reader accepts (masterReady: no hashing, for the screen) and which still hold when
//     the file is hashed again (verifiedMasters: async, outside any transaction, with the hash cap)
//   3 GET /api/content/:id/make: the new line field `canApply`, only on a 3D line, only while the switch is on
// Light: a tiny real 1 s master made by FFmpeg (skips without it); no engine, no browser. The data folder is the test's own.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { AppError } from '../src/core/errors.js';
import { validatePackage } from '../src/content/package-schema.js';
import { applyLooks, sameScenes, unsupportedMessage, unsupportedShots } from '../src/looks/apply-looks.js';
import { lineHash } from '../src/looks/text-hash.js';
import { callRoute, plantSaved, real, routesOf, setLook, world3d } from './looks-master-helpers.js';

const load = () => import('../src/looks/shot-apply.js'); // loaded inside each test so a missing module fails that test, by name
const shortFirstLine = (p) => ({ ...p, presenter: { ...p.presenter, layout: 'split' }, scenes: p.scenes.map((s, i) => (i === 0 ? { ...s, narration: 'Hello DeepSeek.' } : s)) }); // the board's length is the 1 s minimum: the 1 s test master fits it. A split presenter: a 3D shot may open it (a face-first opening is refused: looks-shot-blocks.test.js)
const MASTER = Object.freeze({ assetId: 'ast_master1', prompt: '3D shot made in this app', show: 'full' });
const sceneOf = (pkg, id) => pkg.scenes.find((s) => s.id === id);
const lineOf = (w, lineId = 's1', seconds = 1) => ({ lineId, look: '3d', textHash: lineHash(w.narration(lineId)), seconds });

/** A video whose line s1 is a 3D line (the first line is short); `plant` = a saved shot of its words now. */
async function world(t, { promotion = true, plant = true } = {}) {
  const w = world3d(t, { promotion, mutate: shortFirstLine });
  setLook(w, 's1', '3d');
  const planted = plant ? await plantSaved(t, w) : null;
  return { ...w, planted };
}

// ---- 1 · applyLooks with masters (pure) ----

test('a verified master goes in as an AI clip on its line (full screen, the clip way); the other scenes and the input package are untouched', (t) => {
  const w = world3d(t);
  const before = JSON.stringify(w.pkg);
  const next = applyLooks({ pkg: w.pkg, looks: [{ lineId: 's1', look: '3d' }], masters: { s1: MASTER } });
  const scene = sceneOf(next, 's1');
  assert.deepEqual([scene.broll.kind, scene.broll.assetId, scene.broll.prompt], ['ai', 'ast_master1', MASTER.prompt]);
  assert.deepEqual([scene.layout, scene.shot], ['face', 'cutaway'], 'show full, as an AI clip made 9:16');
  assert.ok(validatePackage(next).ok, 'the package is still valid');
  for (const other of w.pkg.scenes.filter((s) => s.id !== 's1')) assert.equal(sceneOf(next, other.id), other, `${other.id} is the same object`);
  assert.equal(JSON.stringify(w.pkg), before, 'the package given is never changed');
});

test('P07 S11a, T2 with a 3D step: a saved shot on the middle step of a three-step page demo replaces only that step; the other two keep their asset, page marks and place', (t) => {
  const w = world3d(t);
  const demo = ['s2', 's3', 's4'];
  const pageOf = (id) => ({ kind: 'page', assetId: 'ast_pdf7', page: { marks: [{ text: `marks of ${id}` }], stamps: [] } });
  const pkg = { ...w.pkg, scenes: w.pkg.scenes.map((s) => (demo.includes(s.id) ? { ...s, role: 'demo', broll: pageOf(s.id) } : s)) };
  const before = JSON.stringify(pkg);
  const next = applyLooks({ pkg, looks: [{ lineId: 's2', look: 'screen' }, { lineId: 's3', look: '3d' }, { lineId: 's4', look: 'screen' }], masters: { s3: MASTER } });
  assert.deepEqual([sceneOf(next, 's3').broll.kind, sceneOf(next, 's3').broll.assetId], ['ai', 'ast_master1'], 'the middle step shows the shot');
  for (const id of ['s2', 's4']) {
    assert.equal(sceneOf(next, id), sceneOf(pkg, id), `${id} is the very same scene`);
    assert.deepEqual(sceneOf(next, id).broll, pageOf(id), `${id} keeps its page asset and marks`);
  }
  assert.deepEqual(next.scenes.map((s) => s.id), pkg.scenes.map((s) => s.id), 'the order is as it was');
  assert.equal(JSON.stringify(pkg), before, 'the package given is never changed');
  assert.ok(validatePackage(next).ok, 'the package is still valid');
});

test('a line that already shows this very shot is left alone; another saved shot replaces it', (t) => {
  const w = world3d(t);
  const once = applyLooks({ pkg: w.pkg, looks: [{ lineId: 's1', look: '3d' }], masters: { s1: MASTER } });
  const again = applyLooks({ pkg: once, looks: [{ lineId: 's1', look: '3d' }], masters: { s1: MASTER } });
  assert.ok(sameScenes(once, again), 'nothing to put in: no new version would be made');
  const replaced = applyLooks({ pkg: once, looks: [{ lineId: 's1', look: '3d' }], masters: { s1: { ...MASTER, assetId: 'ast_master2' } } });
  assert.equal(sceneOf(replaced, 's1').broll.assetId, 'ast_master2');
});

test('guard (green before and after): without a master the 3D look is refused with the old words, and a master of another line does not let it in; P08 C5: Paper drawing is let in only by a master of its own line', (t) => {
  const w = world3d(t);
  const refused = (masters) => assert.throws(
    () => applyLooks({ pkg: w.pkg, looks: [{ lineId: 's1', look: '3d' }], ...(masters ? { masters } : {}) }),
    (err) => err.code === 'look_unsupported' && err.status === 409 && err.message === 'Shot 1 uses 3D, which cannot go into the video yet. Choose Your face, Text card, Real screen or AI clip for it.',
  );
  refused(undefined);
  refused({});
  refused({ s2: MASTER });
  const paper = (masters) => () => applyLooks({ pkg: w.pkg, looks: [{ lineId: 's1', look: 'riso' }], ...(masters ? { masters } : {}) });
  assert.throws(paper(undefined), (err) => err.code === 'look_unsupported', 'Paper drawing with no drawing he chose is refused');
  assert.throws(paper({ s2: MASTER }), (err) => err.code === 'look_unsupported', 'a master of another line does not let it in');
  assert.doesNotThrow(paper({ s1: MASTER }), 'the drawing he chose for this line goes in as the saved shot (P08 C5)');
});

test('unsupportedShots(lines, masters): only a 3D or Paper line with a master of its own is let in; the answer is frozen and the old call is unchanged', () => {
  const lines = [{ lineId: 'a', n: 1, look: '3d' }, { lineId: 'b', n: 2, look: '3d' }, { lineId: 'c', n: 3, look: 'riso' }, { lineId: 'd', n: 4, look: 'text' }, { lineId: 'e', n: 5, look: null }];
  assert.deepEqual(unsupportedShots(lines).map((l) => l.lineId), ['a', 'b', 'c'], 'no masters: as it always was');
  assert.deepEqual(unsupportedShots(lines, {}).map((l) => l.lineId), ['a', 'b', 'c']);
  const left = unsupportedShots(lines, { a: MASTER, c: MASTER, d: MASTER });
  assert.deepEqual(left.map((l) => l.lineId), ['b'], 'c is a Paper line with a master of its own: the drawing he chose (P08 C5)');
  assert.ok(Object.isFrozen(left));
  assert.deepEqual(unsupportedShots(lines, { a: MASTER, b: MASTER, d: MASTER }).map((l) => l.lineId), ['c'], 'a Paper line with no master of its own is still refused');
  assert.match(unsupportedMessage(unsupportedShots(lines, { a: MASTER, b: MASTER })), /^Shot 3 uses Paper drawing, which cannot go into the video yet\./);
  assert.match(unsupportedMessage(left), /^Shot 2 uses 3D, which cannot go into the video yet\./);
});

// ---- 2 · shot-apply.js ----

test('masterReady: a 3D line whose saved shot of its words now is accepted by the reader is ready; nothing is hashed', real, async (t) => {
  const w = await world(t);
  const { masterReady } = await load();
  const out = masterReady(w.db, w.item.id, [lineOf(w), { lineId: 's2', look: 'text', textHash: lineHash(w.narration('s2')), seconds: 1 }], w.settings);
  assert.deepEqual({ ...out }, { s1: true }, 'only 3D lines are named');
  assert.ok(Object.isFrozen(out));
});

test('masterReady: false for a line with no saved shot, one of other words, another length, a missing file or another video; {} with the switch off', real, async (t) => {
  const { masterReady } = await load();
  const none = await world(t, { plant: false });
  assert.deepEqual({ ...masterReady(none.db, none.item.id, [lineOf(none)], none.settings) }, { s1: false }, 'no saved shot');
  const words = await world(t);
  assert.deepEqual({ ...masterReady(words.db, words.item.id, [{ ...lineOf(words), textHash: lineHash('other words') }], words.settings) }, { s1: false }, 'other words');
  assert.deepEqual({ ...masterReady(words.db, words.item.id, [lineOf(words, 's1', 3)], words.settings) }, { s1: false }, 'the voice is 2 s longer than the shot');
  assert.deepEqual({ ...masterReady(words.db, 'cnt_other', [lineOf(words)], words.settings) }, { s1: false }, 'a saved shot of another video');
  fs.rmSync(words.planted.file);
  assert.deepEqual({ ...masterReady(words.db, words.item.id, [lineOf(words)], words.settings) }, { s1: false }, 'the file is missing');
  const off = await world(t, { promotion: false });
  assert.deepEqual({ ...masterReady(off.db, off.item.id, [lineOf(off)], off.settings) }, {}, 'the switch is off');
});

test('verifiedMasters: the file is hashed again and the master comes back with what Apply needs (asset, stamp, words) and nothing the screen could show', real, async (t) => {
  const w = await world(t);
  const { verifiedMasters } = await load();
  const out = await verifiedMasters(w.db, w.item.id, [lineOf(w)], w.settings);
  assert.deepEqual(Object.keys(out), ['s1']);
  const m = out.s1;
  assert.equal(m.assetId, w.planted.id);
  assert.deepEqual([m.show, typeof m.prompt, m.textHash], ['full', 'string', lineHash(w.narration('s1'))]);
  assert.equal(m.path, w.planted.file);
  assert.deepEqual({ ...m.stamp }, { bytes: fs.statSync(w.planted.file).size, mtimeMs: fs.statSync(w.planted.file).mtimeMs });
  assert.ok(Object.isFrozen(out) && Object.isFrozen(m));
});

test('verifiedMasters: a file that changed (same size, other bytes; or one byte more), a missing file, other words, another length and the switch off are not masters', real, async (t) => {
  const { verifiedMasters } = await load();
  const check = async (w, line = lineOf(w)) => ({ ...(await verifiedMasters(w.db, w.item.id, [line], w.settings)) });
  const same = await world(t);
  const bytes = fs.readFileSync(same.planted.file);
  fs.writeFileSync(same.planted.file, Buffer.concat([bytes.subarray(0, bytes.length - 1), Buffer.from([bytes.at(-1) ^ 0xff])]));
  assert.deepEqual(await check(same), {}, 'same size, other bytes: digest_mismatch');
  const longer = await world(t);
  fs.appendFileSync(longer.planted.file, Buffer.from([0]));
  assert.deepEqual(await check(longer), {}, 'one byte more: wrong_size');
  const gone = await world(t);
  fs.rmSync(gone.planted.file);
  assert.deepEqual(await check(gone), {}, 'file_missing');
  const words = await world(t);
  assert.deepEqual(await check(words, { ...lineOf(words), textHash: lineHash('other words') }), {}, 'wrong_text');
  assert.deepEqual(await check(words, lineOf(words, 's1', 4)), {}, 'wrong_duration');
  assert.deepEqual(await check(words, { ...lineOf(words), look: 'text' }), {}, 'only 3D lines are looked at');
  const off = await world(t, { promotion: false });
  assert.deepEqual(await check(off), {}, 'the switch is off: the saved shot is not looked at');
});

test('verifiedMasters: the newest saved shot of the words is the one used', real, async (t) => {
  const w = await world(t);
  const newer = await plantSaved(t, w);
  const { verifiedMasters } = await load();
  assert.equal((await verifiedMasters(w.db, w.item.id, [lineOf(w)], w.settings)).s1.assetId, newer.id);
});

test('verifiedMasters: a hash that takes longer than the cap is the hash_cap refusal (409, "The file could not be read.", "Try again."), whatever the disk speed', real, async (t) => {
  const w = await world(t);
  const { verifiedMasters } = await load();
  await assert.rejects(
    verifiedMasters(w.db, w.item.id, [lineOf(w)], w.settings, { capMs: 0 }),
    (err) => err instanceof AppError && err.code === 'hash_cap' && err.status === 409 && err.message === 'The file could not be read.' && err.hint === 'Try again.',
  );
  assert.equal((await verifiedMasters(w.db, w.item.id, [lineOf(w)], w.settings)).s1.assetId, w.planted.id, 'the default cap lets a small file through');
});

// ---- 2b · a file that cannot be read, and what the manifest says first ----

const injected = (code) => Object.assign(new Error(`${code}: injected`), { code });
const same = (a, b) => path.resolve(String(a)).toLowerCase() === path.resolve(String(b)).toLowerCase();
const unreadable = (err) => err instanceof AppError && err.code === 'file_unreadable' && err.status === 409 && err.message === 'The file could not be read.' && err.hint === 'Try again.';
/** statSync of this file fails with `code` until restored (the file is there for every other look at it: the drive drops between the checks). */
function statFails(file, code) {
  const target = fs.realpathSync.native(file);
  const original = fs.statSync;
  fs.statSync = (p, ...rest) => { if (same(p, target)) throw injected(code); return original.call(fs, p, ...rest); };
  return () => { fs.statSync = original; };
}
/** every read stream of a file fails with `code` (the drive fails while the file is hashed). */
function readFails(code) {
  const original = fs.createReadStream;
  fs.createReadStream = () => new Readable({ read() { this.destroy(injected(code)); } });
  return () => { fs.createReadStream = original; };
}

test('L4: a file that goes away between the place check and the read (ENOENT, ENOTDIR) is no master for its line, not a crash', real, async (t) => {
  const { verifiedMasters } = await load();
  for (const code of ['ENOENT', 'ENOTDIR']) {
    const w = await world(t);
    const restore = statFails(w.planted.file, code);
    try {
      assert.deepEqual({ ...(await verifiedMasters(w.db, w.item.id, [lineOf(w)], w.settings)) }, {}, code);
    } finally {
      restore();
    }
  }
});

test('L4: any other file error while it is looked at or hashed (EIO, EBUSY, EACCES) is the 409 file_unreadable refusal, "The file could not be read." / "Try again."', real, async (t) => {
  const { verifiedMasters } = await load();
  for (const code of ['EIO', 'EBUSY', 'EACCES']) {
    const w = await world(t);
    const restore = statFails(w.planted.file, code);
    try {
      await assert.rejects(verifiedMasters(w.db, w.item.id, [lineOf(w)], w.settings), unreadable, `stat ${code}`);
    } finally {
      restore();
    }
    const second = await world(t);
    const stop = readFails(code);
    try {
      await assert.rejects(verifiedMasters(second.db, second.item.id, [lineOf(second)], second.settings), unreadable, `hash ${code}`);
    } finally {
      stop();
    }
  }
});

test('L4: the hash_cap refusal is still its own refusal (an AppError is passed on as it is)', real, async (t) => {
  const w = await world(t);
  const { verifiedMasters } = await load();
  await assert.rejects(verifiedMasters(w.db, w.item.id, [lineOf(w)], w.settings, { capMs: 0 }), (err) => err.code === 'hash_cap');
});

test('S1: the master keeps the real path of the file that was hashed (the stamp is compared on that one)', real, async (t) => {
  const w = await world(t);
  const { verifiedMasters } = await load();
  const out = await verifiedMasters(w.db, w.item.id, [lineOf(w)], w.settings);
  assert.ok(same(out.s1.path, fs.realpathSync.native(w.planted.file)));
});

test('S2: the manifest\'s size and sha256 come first: a file that is not the saved shot is never probed, the saved one is probed once', real, async (t) => {
  const { verifiedMasters } = await load();
  const asked = [];
  const probeWith = async (file) => { asked.push(file); return (await import('../src/media/ffmpeg.js')).probeMp4(file); };
  const same1 = await world(t);
  const bytes = fs.readFileSync(same1.planted.file);
  fs.writeFileSync(same1.planted.file, Buffer.concat([bytes.subarray(0, bytes.length - 1), Buffer.from([bytes.at(-1) ^ 0xff])]));
  assert.deepEqual({ ...(await verifiedMasters(same1.db, same1.item.id, [lineOf(same1)], same1.settings, { probeWith })) }, {});
  const longer = await world(t);
  fs.appendFileSync(longer.planted.file, Buffer.from([0]));
  assert.deepEqual({ ...(await verifiedMasters(longer.db, longer.item.id, [lineOf(longer)], longer.settings, { probeWith })) }, {});
  assert.deepEqual(asked, [], 'neither was probed');
  const good = await world(t);
  assert.equal((await verifiedMasters(good.db, good.item.id, [lineOf(good)], good.settings, { probeWith })).s1.assetId, good.planted.id);
  assert.equal(asked.length, 1, 'the saved shot is probed once');
});

// ---- 3 · GET /make: the line field canApply ----

const makeOf = async (w) => (await callRoute(routesOf(w), 'GET', `/api/content/${w.item.id}/make`)).body.data;

test('GET /make: a 3D line sends canApply: true when its saved shot is accepted, false when not; no other line has the key', real, async (t) => {
  const w = await world(t);
  const d = await makeOf(w);
  assert.equal(d.lines.find((l) => l.lineId === 's1').canApply, true);
  for (const line of d.lines.filter((l) => l.lineId !== 's1')) assert.equal('canApply' in line, false, `${line.lineId}: only a 3D line has it`);
  assert.doesNotMatch(JSON.stringify(d.lines), /[A-Za-z]:[\\/]/, 'no path reaches the screen');
  const none = await world(t, { plant: false });
  assert.equal((await makeOf(none)).lines.find((l) => l.lineId === 's1').canApply, false);
  const words = await world(t);
  fs.rmSync(words.planted.file);
  assert.equal((await makeOf(words)).lines.find((l) => l.lineId === 's1').canApply, false, 'a drive that is not there: the line is not ready, its choice is kept');
  assert.equal((await makeOf(words)).lines.find((l) => l.lineId === 's1').look, '3d', 'the pick is kept');
});

test('guard: with the switch off no line has canApply, whatever is saved: the answer is as it was', real, async (t) => {
  const w = await world(t, { promotion: false });
  const d = await makeOf(w);
  assert.equal(d.shotPromotion, false);
  for (const line of d.lines) assert.equal('canApply' in line, false, line.lineId);
});

test('guard: a line that is not 3D keeps exactly the keys it had (the answer is pinned elsewhere), switch on or off', real, async (t) => {
  const on = await world(t);
  const [first] = (await makeOf(on)).lines.filter((l) => l.look !== '3d');
  const off = await world(t, { promotion: false });
  const [firstOff] = (await makeOf(off)).lines.filter((l) => l.look !== '3d');
  assert.deepEqual(Object.keys(first ?? {}).sort(), Object.keys(firstOff ?? {}).sort());
});
