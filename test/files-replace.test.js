// "Your files", the server half of replacing a missing file and of keeping a free clip: what fits and why another does
// not (the same answer the Edit screen's asset.relink gives), and one press that downloads a clip with its credit and puts
// it on no video. Made-up files and made-up answers only; nothing reaches a network.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { addDraft, addFile, addVideo, call, filesDb } from './files-fixture.js';
import { settingsFor } from './helpers.js';
import { createRouter } from '../src/web/http.js';
import { registerFiles } from '../src/web/api-files.js';
import { replaceChoices } from '../src/content/files-replace.js';
import { prepareEditorCommand, relinkTolerance } from '../src/content/edit-drafts.js';
import crypto from 'node:crypto';
import { phoneBlocked } from '../src/web/phone.js';

const look = Object.freeze({ url: (file) => `/files/${file.split(/[\\/]/).pop()}`, exists: (file) => fs.existsSync(file) });
const uses = (...ids) => ({ scenes: ids.map((assetId) => ({ broll: { assetId } })) });
const file = (db, over) => addFile(db, { kind: 'screen_recording', content: 'cnt_one', meta: { durationS: 60 }, ...over });
const sha = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

function setup() {
  const db = filesDb();
  addVideo(db, 'cnt_two', 'Another made-up video');
  const gone = 'ast_gone01';
  addVideo(db, 'cnt_one', 'A made-up video', [uses(gone)]);
  file(db, { id: gone, name: 'lost recording.mp4', missing: true });
  const ids = {
    gone,
    fits: file(db, { name: 'fits.mp4', meta: { durationS: 66 } }),
    long: file(db, { name: 'too long.mp4', meta: { durationS: 90 } }),
    other: file(db, { name: 'other video.mp4', content: 'cnt_two' }),
    loose: file(db, { name: 'no video.mp4', content: null }),
    lost: file(db, { name: 'also lost.mp4', missing: true }),
    unsaid: file(db, { name: 'whose.mp4', rights: '' }),
  };
  return { db, ids };
}

const ask = (db, assetId = 'ast_gone01', contentId = 'cnt_one') => replaceChoices(db, { assetId, contentId }, look);

test('every other recording is listed, the ones that fit first, each other one with its reason', () => {
  const { db, ids } = setup();
  const answer = ask(db);
  assert.equal(answer.problem, null);
  assert.equal(answer.tolerance, relinkTolerance(60));
  assert.deepEqual(answer.missing, { id: ids.gone, kind: 'screen_recording', name: 'lost recording.mp4', seconds: 60 });
  assert.equal(answer.choices[0].id, ids.fits);
  const why = Object.fromEntries(answer.choices.map((c) => [c.id, c.why]));
  assert.deepEqual(why, { [ids.fits]: null, [ids.long]: 'length', [ids.other]: 'otherVideo', [ids.loose]: 'noVideo', [ids.lost]: 'gone', [ids.unsaid]: 'noRight' });
  assert.equal(answer.choices.find((c) => c.id === ids.other).other, 'Another made-up video');
  assert.ok(!JSON.stringify(answer).includes(process.env.ASM_DATA_DIR), 'no path on this laptop');
});

test('another kind of the same sort is told apart', () => {
  const db = filesDb();
  addVideo(db, 'cnt_one', 'A made-up video', [uses('ast_shot01')]);
  file(db, { id: 'ast_shot01', kind: 'screenshot', missing: true, meta: null });
  const picture = file(db, { kind: 'image', meta: null });
  assert.deepEqual(ask(db, 'ast_shot01').choices.map((c) => [c.id, c.why]), [[picture, 'kind']]);
});

test('nothing to replace, a file that is not this video\'s, or one it no longer uses: said, with no choices', () => {
  const { db, ids } = setup();
  assert.equal(ask(db, ids.fits).problem, 'here');
  assert.equal(ask(db, ids.gone, 'cnt_two').problem, 'notYours');
  const unused = file(db, { name: 'unused lost.mp4', missing: true });
  assert.deepEqual([ask(db, unused).problem, ask(db, unused).choices], ['notUsed', []]);
  addDraft(db, 'cnt_one', { project: { package: uses(unused) } });
  assert.equal(ask(db, unused).problem, null, 'the unsaved Edit work counts as a use');
  assert.throws(() => ask(db, 'ast_nothing'), /File/);
  assert.throws(() => ask(db, ids.gone, 'cnt_nothing'), /Video/);
});

// ---- a free clip ----

const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(64)]);

function stockRouter(db, { key = 'made-up-key' } = {}) {
  const asked = [];
  const fetchImpl = async (url) => {
    asked.push(String(url));
    return new Response(JSON.stringify({ message: 'no such clip' }), { status: 404 });
  };
  const router = createRouter();
  registerFiles(router, { db, getSettings: () => settingsFor(db), secrets: { get: async () => key }, fetchImpl });
  return { router, asked };
}

test('a free clip that is already here is handed back with its credit, and no video changes', async () => {
  const { db } = setup();
  const id = addFile(db, { kind: 'stock_video', name: 'pexels-4242.mp4', rights: 'licensed', credit: 'Video by A. Maker on Pexels', license: 'Pexels License' });
  fs.writeFileSync(db.get('SELECT path FROM assets WHERE id = ?', id).path, MP4);
  const versions = db.get('SELECT COUNT(*) AS n FROM content_versions').n;
  const { router, asked } = stockRouter(db);
  const res = await call(router, 'POST', '/api/files/stock', JSON.stringify({ videoId: '4242' }));
  assert.equal(res.status, 201);
  assert.deepEqual(res.data, { id, name: 'pexels-4242.mp4', credit: 'Video by A. Maker on Pexels', license: 'Pexels License', forVideo: true });
  const forVideo = await call(router, 'POST', '/api/files/stock', JSON.stringify({ videoId: '4242', contentId: 'cnt_one' }));
  assert.equal(forVideo.data.forVideo, false, 'it has no video, so it cannot replace a file of this one');
  assert.equal(db.get('SELECT COUNT(*) AS n FROM content_versions').n, versions);
  assert.deepEqual(asked, []);
});

test('a clip for a video that is not there, a made-up id and a missing key are refused', async () => {
  const { db } = setup();
  const { router, asked } = stockRouter(db);
  assert.equal((await call(router, 'POST', '/api/files/stock', JSON.stringify({ videoId: '1', contentId: 'cnt_nothing' }))).status, 404);
  assert.equal((await call(router, 'POST', '/api/files/stock', JSON.stringify({ videoId: 'https://example.org/x.mp4' }))).status, 422);
  const noKey = await call(stockRouter(db, { key: null }).router, 'POST', '/api/files/stock', JSON.stringify({ videoId: '7' }));
  assert.deepEqual([noKey.status, noKey.error.code], [412, 'missing_requirement']);
  assert.deepEqual(asked, []);
});

test('the download is done at the laptop only; the lists can be read from the phone', () => {
  assert.ok(phoneBlocked('POST', '/api/files/stock'));
  assert.ok(!phoneBlocked('GET', '/api/files'));
  assert.ok(!phoneBlocked('GET', '/api/files/replace'));
});

// ---- a take is one reading: its cuts and word times belong to that very file ----

test('a lost take: only the very same file fits, here and in Edit', async () => {
  const db = filesDb();
  addVideo(db, 'cnt_one', 'A made-up video', [uses('ast_take00')]);
  file(db, { id: 'ast_take00', kind: 'take_video', missing: true });
  const same = file(db, { id: 'ast_take01', kind: 'take_video' });
  const other = file(db, { id: 'ast_take02', kind: 'take_video' });
  const bytes = fs.readFileSync(db.get('SELECT path FROM assets WHERE id = ?', same).path);
  db.run('UPDATE assets SET sha256 = ? WHERE id IN (?, ?)', sha(bytes), 'ast_take00', same);
  db.run('UPDATE assets SET sha256 = ? WHERE id = ?', sha('another reading'), other);
  fs.writeFileSync(db.get('SELECT path FROM assets WHERE id = ?', other).path, 'another reading');
  const why = Object.fromEntries(ask(db, 'ast_take00').choices.map((c) => [c.id, c.why]));
  assert.deepEqual(why, { [same]: null, [other]: 'otherTake' });
  const relink = (replacementAssetId) => prepareEditorCommand(db, 'cnt_one', { type: 'asset.relink', assetId: 'ast_take00', replacementAssetId }, { probeMedia: async () => ({ format: { duration: '60' } }) });
  await assert.rejects(relink(other), /only the very same file/);
  assert.equal((await relink(same)).verifiedReplacement, same);
});

// ---- a length the app does not know is not "fits" ----

test('a clip with no stored length is listed as unknown, after the ones that fit', () => {
  const { db, ids } = setup();
  const dark = file(db, { name: 'no length.mp4', meta: null });
  db.run('UPDATE assets SET sha256 = ? WHERE id = ?', sha('another file'), dark); // the fixture gives every file one hash
  const choices = ask(db).choices;
  assert.deepEqual(choices.slice(0, 2).map((c) => [c.id, c.why, Boolean(c.unsure)]), [[ids.fits, null, false], [dark, null, true]]);
});

test('a lost clip with no stored length: nothing is said to fit; a picture has no length to know', () => {
  const db = filesDb();
  addVideo(db, 'cnt_one', 'A made-up video', [uses('ast_old01', 'ast_pic01')]);
  file(db, { id: 'ast_old01', kind: 'stock_video', missing: true, meta: null });
  db.run('UPDATE assets SET sha256 = ? WHERE id = ?', sha('another clip'), file(db, { kind: 'stock_video' }));
  assert.deepEqual(ask(db, 'ast_old01').choices.map((c) => [c.why, c.unsure]), [[null, true]]);
  file(db, { id: 'ast_pic01', kind: 'screenshot', missing: true, meta: null });
  file(db, { kind: 'screenshot', meta: null });
  assert.deepEqual(ask(db, 'ast_pic01').choices.map((c) => [c.why, c.unsure]), [[null, undefined]]);
});
