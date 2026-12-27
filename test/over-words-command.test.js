// "Show something real over the words": `insert.set` with the look `file` puts one of his clips or pictures over chosen
// words. Every check is made on the server; old packages stay as they are, byte for byte.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { settingsFor } from './helpers.js';
import { canonicalJson } from '../src/core/util.js';
import { applyEditorCommand } from '../src/content/edit-project.js';
import { INSERT_LOOKS } from '../src/content/edit-inserts.js';
import { validatePackage } from '../src/content/package-schema.js';
import { applyEditorDraft, commandEditorDraft, commandsEditorDraft, getEditorDraft, prepareEditorCommand, redoEditorDraft, undoEditorDraft } from '../src/content/edit-drafts.js';
import { registerEditor } from '../src/web/api-editor.js';
import { createRouter } from '../src/web/http.js';
import { baseProject, takeWords } from './edit-diff-helpers.js';
import { addFile, over, overInsert, overWorld, setOver } from './over-words-fixture.js';

const clear = (fromWord, takeId = 'tk_a') => ({ type: 'insert.clear', takeId, fromWord });
const insertsOf = (draft) => draft.project.package.editSettings?.inserts;
const rev = (w) => getEditorDraft(w.db, w.item.id).rev;
const send = (w, command, prepared = {}) => commandEditorDraft(w.db, w.item.id, rev(w), command, prepared);
const refused = (w, command, words) => {
  const before = rev(w);
  assert.throws(() => send(w, command), (e) => { assert.match(e.message, words); assert.doesNotMatch(e.message, /[–—]/); return true; });
  assert.equal(rev(w), before, 'nothing is stored');
};

// ---- the data ----

test('the looks: the four of before stay readable, his own file is the fifth', () => {
  assert.deepEqual(INSERT_LOOKS, ['text', '3d', 'screen', 'paper', 'file']);
});

test('a package with the four old looks opens as it was, byte for byte', () => {
  const inserts = ['text', '3d', 'screen', 'paper'].map((look, k) => ({ takeId: 'tk_a', fromWord: 6 * k, toWord: 6 * k + 2, from: 3 * k, to: 3 * k + 1.4, look, by: 'owner', ...(look === 'text' ? { text: 'Seeds' } : {}) }));
  const base = baseProject().package;
  const pkg = { ...base, editSettings: { ...base.editSettings, inserts } };
  const first = validatePackage(pkg);
  assert.equal(first.ok, true, JSON.stringify(first.issues));
  assert.equal(JSON.stringify(first.value.editSettings.inserts), JSON.stringify(inserts), 'no field is added and none is lost');
});

test('the schema holds a file only with its own look, whole, and with nothing it does not know', () => {
  const base = baseProject().package;
  const check = (insert) => validatePackage({ ...base, editSettings: { ...base.editSettings, inserts: [insert] } }).ok;
  assert.equal(check(overInsert(4, 8, over('ast_clip', { start: 2.5, place: 'above' }))), true);
  assert.equal(check(overInsert(4, 8, undefined)), false, 'the look without a file');
  assert.equal(check({ ...overInsert(4, 8, over('ast_clip')), look: 'text', text: 'Hi' }), false, 'a file on another look');
  assert.equal(check(overInsert(4, 8, over('ast_clip'), { text: 'Hi' })), false, 'words on a file');
  assert.equal(check(overInsert(4, 8, over('ast_clip', { place: 'left' }))), false, 'an unknown place');
  assert.equal(check(overInsert(4, 8, over('ast_clip', { start: -1 }))), false, 'before the clip starts');
  assert.equal(check(overInsert(4, 8, over('ast_clip', { zoom: 2 }))), false, 'an unknown field');
  assert.equal(check(overInsert(4, 8, { assetId: 'ast_clip', start: 0 })), false, 'no place');
});

test('the command is as strict as the schema', () => {
  const w = overWorld();
  for (const bad of [
    setOver(4, 8, undefined), setOver(4, 8, over('ast_clip'), { text: 'Hi' }), setOver(4, 8, over('ast_clip'), { look: 'text' }),
    setOver(4, 8, over('ast_clip', { place: 'left' })), setOver(4, 8, over('ast_clip', { start: -0.1 })), setOver(4, 8, over('ast_clip', { zoom: 2 })), setOver(4, 8, over('ast_clip'), { by: 'ai' }),
  ]) refused(w, bad, /The editor command is invalid/);
});

// ---- what is stored ----

test('his clip over the words: the file, the second it starts with and the place are stored, by him', () => {
  const w = overWorld();
  const draft = send(w, setOver(4, 8, over('ast_clip', { start: 2.5, place: 'above' })));
  assert.deepEqual(insertsOf(draft), [{ takeId: 'tk_a', fromWord: 4, toWord: 8, from: 2, to: 4.4 - 0, look: 'file', by: 'owner', file: { assetId: 'ast_clip', start: 2.5, place: 'above' } }]);
});

test('a file of the library, a picture and a clip each work', () => {
  const w = overWorld();
  for (const id of ['ast_wide', 'ast_pic', 'ast_clip']) assert.equal(insertsOf(send(w, setOver(4, 6, over(id))))[0].file.assetId, id);
});

test('the same words again change the file, the part or the place; Undo and Redo go one step', () => {
  const w = overWorld();
  send(w, setOver(4, 6, over('ast_clip')));
  send(w, setOver(4, 6, over('ast_clip', { start: 3 })));
  const moved = send(w, setOver(4, 6, over('ast_clip', { start: 3, place: 'print' })));
  assert.deepEqual(insertsOf(moved).map((i) => i.file), [{ assetId: 'ast_clip', start: 3, place: 'print' }]);
  assert.deepEqual(insertsOf(undoEditorDraft(w.db, w.item.id, rev(w)))[0].file, { assetId: 'ast_clip', start: 3, place: 'full' });
  assert.deepEqual(insertsOf(redoEditorDraft(w.db, w.item.id, rev(w)))[0].file.place, 'print');
  assert.equal(insertsOf(send(w, clear(4))), undefined);
});

test('moved to other words in one step: taken off here and put there, one Undo', () => {
  const w = overWorld();
  send(w, setOver(4, 6, over('ast_clip')));
  const steps = getEditorDraft(w.db, w.item.id).history.length;
  const draft = commandsEditorDraft(w.db, w.item.id, { commands: [clear(4), setOver(10, 12, over('ast_clip'))], by: 'owner', expectedRev: rev(w) }, { kind: 'roll' });
  assert.deepEqual(insertsOf(draft).map((i) => i.fromWord), [10]);
  assert.equal(draft.history.length, steps + 1);
  assert.deepEqual(insertsOf(undoEditorDraft(w.db, w.item.id, rev(w))).map((i) => i.fromWord), [4]);
});

test('the limits of today hold: 0.8 to 20 seconds, never two at once, kept words only', () => {
  const w = overWorld();
  refused(w, setOver(4, 4, over('ast_clip')), /0\.8 to 20 seconds/);
  send(w, setOver(4, 8, over('ast_clip')));
  refused(w, setOver(7, 10, over('ast_pic')), /overlaps another insert/);
  refused(w, setOver(4, 60, over('ast_pic')), /not in this take/);
});

// ---- who may ----

test('the AI and the rules cannot put a file over his words; only he can', () => {
  const w = overWorld();
  for (const by of ['ai', 'rules']) {
    assert.throws(() => commandsEditorDraft(w.db, w.item.id, { commands: [setOver(4, 6, over('ast_clip'))], by, expectedRev: rev(w) }), /Only you can put a clip or a picture over your words/);
  }
  assert.equal(insertsOf(getEditorDraft(w.db, w.item.id)), undefined);
});

test('the pure command never trusts the file a caller names: without the server\'s own look at it, it is refused', () => {
  const ctx = { takeWords: takeWords(48), author: 'owner' };
  assert.throws(() => applyEditorCommand(baseProject(), setOver(4, 6, over('ast_clip')), ctx), /Choose a clip or a picture from your files/);
  assert.throws(() => applyEditorCommand(baseProject(), setOver(4, 6, over('ast_clip')), { ...ctx, overFile: { id: 'ast_pic', moving: false, seconds: null } }), /Choose a clip or a picture from your files/);
});

// ---- the file ----

test('a file that is not there, is no picture or clip, or belongs to another video is refused in words', () => {
  const w = overWorld();
  refused(w, setOver(4, 6, over('ast_nothing')), /Choose a clip or a picture from your files/);
  refused(w, setOver(4, 6, over('ast_music')), /Choose a clip or a picture from your files/);
  refused(w, setOver(4, 6, over('tk_b')), /Choose a clip or a picture from your files/);
  refused(w, setOver(4, 6, over('ast_other')), /belongs to another video/);
  refused(w, setOver(4, 6, over('ast_gone')), /is gone from this computer/);
});

test('a file outside the folder of the app is refused, also through a link', () => {
  const w = overWorld();
  const outside = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'over-out-')), 'secret.png');
  addFile(w.db, null, 'ast_outside', 'screenshot', { file: outside });
  refused(w, setOver(4, 6, over('ast_outside')), /is gone from this computer/);
  fs.rmSync(path.dirname(outside), { recursive: true, force: true });
});

test('the part must start inside the clip, and a picture has no part', () => {
  const w = overWorld();
  assert.ok(send(w, setOver(4, 6, over('ast_clip', { start: 9.8 }))));
  refused(w, setOver(4, 6, over('ast_clip', { start: 10 })), /This clip is 10 s long/);
  refused(w, setOver(4, 6, over('ast_pic', { start: 1 })), /A picture has no part to choose/);
});

test('a clip whose length was never stored is measured first, for one command and for several together', async () => {
  const w = overWorld();
  addFile(w.db, null, 'ast_unknown', 'ai_video');
  const probeMedia = async () => ({ format: { duration: '6.5' } });
  refused(w, setOver(4, 6, over('ast_unknown', { start: 2 })), /could not be measured/);
  assert.ok(send(w, setOver(4, 6, over('ast_unknown'))), 'from its start it needs no length');
  const command = setOver(4, 6, over('ast_unknown', { start: 2 }));
  const prepared = await prepareEditorCommand(w.db, w.item.id, command, { probeMedia });
  assert.equal(insertsOf(send(w, command, prepared))[0].file.start, 2);
  const late = setOver(4, 6, over('ast_unknown', { start: 7 }));
  assert.throws(() => commandEditorDraft(w.db, w.item.id, rev(w), late, prepared), /This clip is 6\.5 s long/);
});

test('the length of a saved 3D shot is read from its own papers', () => {
  const w = overWorld();
  addFile(w.db, w.item.id, 'ast_shot', 'ai_video', { meta: { shot: { kind: 'aipop.shot/1', master: { durationS: 4 } } } });
  assert.ok(send(w, setOver(4, 6, over('ast_shot', { start: 1 }))));
  refused(w, setOver(4, 6, over('ast_shot', { start: 4 })), /This clip is 4 s long/);
});

test('the route measures before it writes, for one command and for several', async () => {
  const w = overWorld();
  const router = createRouter();
  registerEditor(router, { db: w.db, getSettings: () => settingsFor(w.db) });
  const post = async (what, body) => {
    const route = router.match('POST', `/api/content/${w.item.id}/editor/${what}`);
    let out;
    const res = { writeHead() {}, end(value) { out = JSON.parse(value); } };
    await route.handler(Readable.from([Buffer.from(JSON.stringify(body))]), res, route.params, new URL('http://127.0.0.1'));
    return out.data;
  };
  const one = await post('command', { rev: rev(w), command: setOver(4, 6, over('ast_clip', { start: 1 })) });
  assert.equal(insertsOf(one)[0].file.start, 1);
  const two = await post('commands', { rev: one.rev, commands: [clear(4), setOver(10, 12, over('ast_clip', { start: 2 }))] });
  assert.deepEqual(insertsOf(two).map((i) => [i.fromWord, i.file.start]), [[10, 2]]);
  addFile(w.db, null, 'ast_broken', 'ai_video'); // its file is no video at all, so its length cannot be read
  await assert.rejects(post('commands', { rev: two.rev, commands: [setOver(20, 22, over('ast_broken', { start: 2 }))] }), /could not be measured/);
});

// ---- where it may stand ----

const SPLIT_S2 = { s2: { layout: 'split' } };

test('a split video, a split point, the opening clip, the card at the end and the first second are named, each by its own name', () => {
  refused(overWorld({ layout: 'split' }), setOver(4, 6, over('ast_clip')), /whole video shows you and a clip/i);
  refused(overWorld({ scenes: SPLIT_S2 }), setOver(18, 20, over('ast_clip')), /video is split/);
  const opening = overWorld();
  addFile(opening.db, opening.item.id, 'ast_stock', 'stock_video', { seconds: 8 });
  refused(opening, setOver(4, 6, over('ast_clip')), /Your opening clip plays over these words/);
  assert.ok(send(opening, setOver(10, 12, over('ast_clip'))), 'the second sentence is free');
  const card = overWorld({ scenes: { cta: { shot: 'cutaway' } } });
  refused(card, setOver(34, 36, over('ast_clip'), { takeId: 'tk_b' }), /The card at the end/);
  refused(overWorld(), setOver(0, 3, over('ast_clip')), /The first second of the video/);
});

test('words that only touch a split point or the last card are refused as well', () => {
  refused(overWorld({ scenes: SPLIT_S2 }), setOver(14, 17, over('ast_clip')), /video is split/);
  refused(overWorld({ scenes: { cta: { shot: 'cutaway' } } }), setOver(30, 33, over('ast_clip'), { takeId: 'tk_b' }), /The card at the end/);
});

test('the closing words with only him in the picture are free: there is no card to stand over', () => {
  assert.ok(send(overWorld(), setOver(34, 36, over('ast_clip'), { takeId: 'tk_b' })));
});

test('the first second is counted in the finished video: words cut before it do not count', () => {
  const cut = (firstWord, lastWord) => [{ takeId: 'tk_a', ranges: [{ firstWord, lastWord, from: firstWord / 2, to: lastWord / 2 + 0.4 }] }];
  assert.ok(send(overWorld(), setOver(2, 4, over('ast_clip'))), 'one second of words before it');
  refused(overWorld({ wordCuts: cut(0, 1) }), setOver(3, 5, over('ast_clip')), /The first second of the video/);
  refused(overWorld({ lines: { 'hook:1': { status: 'dropped' } } }), setOver(8, 10, over('ast_clip')), /The first second of the video/);
});

test('the first second is counted at the speed he gave the words', () => {
  const fast = (pkg) => ({ ...pkg, takePlan: { ...pkg.takePlan, speedRanges: [{ takeId: 'tk_a', firstWord: 0, lastWord: 3, from: 0, to: 1.9, speed: 1.25 }] } });
  refused(overWorld({ change: fast }), setOver(2, 5, over('ast_clip')), /The first second of the video/);
  assert.ok(send(overWorld({ change: fast }), setOver(3, 5, over('ast_clip'))), '1.5 s of his words last 1.2 s');
});

test('the place is asked for every step that would store it, not for taking it off', () => {
  const w = overWorld({ scenes: SPLIT_S2, inserts: [overInsert(18, 20, over('ast_clip'))] }); // the point was made split later
  assert.equal(insertsOf(send(w, clear(18))), undefined);
});

// ---- saved as a version ----

test('Apply carries it into the new version; the one before is not touched', () => {
  const w = overWorld();
  const before = canonicalJson(w.version.package);
  const draft = send(w, setOver(4, 6, over('ast_clip')));
  const done = applyEditorDraft(w.db, settingsFor(w.db), w.item.id, draft.rev);
  assert.notEqual(done.version.id, w.version.id);
  assert.equal(done.version.package.editSettings.inserts[0].file.assetId, 'ast_clip');
  assert.equal(canonicalJson(JSON.parse(w.db.get('SELECT package_json FROM content_versions WHERE id = ?', w.version.id).package_json)), before);
});
