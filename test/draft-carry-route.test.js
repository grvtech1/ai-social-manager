// Edit's draft when another screen stores a new version: the routes as the screens call them (PUT /package as Post does,
// POST /clips/motion as a motion card on a line does) and what Edit shows. Made-up fixtures, no network.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRouter } from '../src/web/http.js';
import { registerContent } from '../src/web/api-content.js';
import { registerEditor } from '../src/web/api-editor.js';
import { registerPresenter } from '../src/web/api-presenter.js';
import { currentVersion } from '../src/content/store.js';
import { screenState, withDraft } from '../public/v5/features/edit/edit.data.js';
import { bandsView } from '../public/v5/features/edit/edit.view.js';
import { STRINGS } from '../public/v5/strings/en.js';
import { fixture, rawRow } from './edit-history-helpers.js';
import { callRoute } from './plan-hold-helpers.js';
import { open, ID } from './v5-edit-route-kit.js';

function opened() {
  const f = fixture();
  const router = createRouter();
  const ctx = { db: f.db, getSettings: () => f.settings, secrets: { has: () => false }, log: { warn() {} } };
  for (const register of [registerContent, registerEditor, registerPresenter]) register(router, ctx);
  const call = (method, tail, body) => callRoute(router, method, `/api/content/${f.item.id}${tail}`, body);
  const version = () => currentVersion(f.db, f.item.id);
  const ok = async (promise) => {
    const got = await promise;
    assert.equal(got.status, 200, got.error?.message);
    return got.data;
  };
  const read = () => ok(call('GET', '/editor'));
  const send = (step, body) => call('POST', `/editor/${step}`, body);
  const command = (rev, c) => ok(send('command', { rev, command: c }));
  const onPost = async (change) => {
    const pkg = structuredClone(version().package);
    change(pkg);
    await ok(call('PUT', '/package', { package: pkg, expectedVersionId: version().id }));
    f.db.run("UPDATE jobs SET status = 'succeeded'"); // the render of that save ends
  };
  const audits = () => f.db.all("SELECT * FROM audit_log WHERE action = 'editor.carried'");
  const row = () => rawRow(f.db, f.item.id);
  return { ...f, call, version, ok, read, send, command, onPost, audits, row };
}
const CAPTION = 'A new caption written on Post';
const caption = (p) => { p.platforms.instagram.caption = CAPTION; };
const reword = (p) => { p.scenes[2].narration = 'Other words for the third line.'; delete p.scenes[2].delivery; };
const card = (p) => { p.cardStyle = 'pink'; };
const MUSIC = { type: 'music.set', volumeDb: -12 };
const SIZE = { type: 'captions.set', fontSize: 50 };
const SFX = { type: 'sfx.set', volumeDb: -20 };

async function twoChanges(t) {
  let d = await t.read();
  d = await t.command(d.rev, MUSIC);
  return t.command(d.rev, SIZE);
}

test('a caption changed on Post: the open page goes on, Undo and Redo keep it, Next saves both', async () => {
  const t = opened();
  let d = await twoChanges(t);
  await t.onPost(caption);
  const before = d.rev;
  d = await t.command(d.rev, SFX);
  assert.deepEqual([d.carried, d.stale, d.rev], [['platforms'], false, before + 1]);
  assert.equal(d.baseVersionId, t.version().id);
  d = await t.ok(t.send('undo', { rev: d.rev }));
  assert.equal(d.carried, undefined, 'said once');
  d = await t.ok(t.send('undo', { rev: d.rev }));
  d = await t.ok(t.send('undo', { rev: d.rev }));
  assert.equal(d.project.package.platforms.instagram.caption, CAPTION, 'Undo to the bottom keeps the new caption');
  assert.equal(d.dirty, false);
  for (let i = 0; i < 3; i += 1) d = await t.ok(t.send('redo', { rev: d.rev }));
  await t.ok(t.send('apply', { rev: d.rev }));
  const saved = t.version().package;
  assert.equal(saved.platforms.instagram.caption, CAPTION);
  assert.deepEqual([saved.editSettings.music.volumeDb, saved.editSettings.captions.fontSize, saved.editSettings.sfx.volumeDb], [-12, 50, -20]);
  const [audit, ...more] = t.audits();
  assert.equal(more.length, 0);
  assert.doesNotMatch(JSON.stringify(audit), /new caption/i, 'keys only, no texts');
  assert.match(JSON.stringify(audit), /platforms/);
});

test('reading the draft moves it and says so once; the revision stays', async () => {
  const t = opened();
  const d = await twoChanges(t);
  await t.onPost(caption);
  const next = await t.read();
  assert.deepEqual([next.stale, next.dirty, next.carried, next.rev, next.conflicts], [false, true, ['platforms'], d.rev, undefined]);
  assert.equal((await t.read()).carried, undefined);
});

test('a picture put on another line: the old revision goes on and Next saves both', async () => {
  const t = opened();
  let d = await twoChanges(t);
  const guarded = await t.call('POST', '/clips', { sceneId: 'p4', kind: 'visual', versionId: t.version().id });
  assert.match(guarded.error.message, /changes in Edit that are not saved/, 'the guard of his own file on a line stays');
  await t.ok(t.call('POST', '/clips/motion', { sceneId: 'p4', motion: { type: 'big', value: 'Made up' }, versionId: t.version().id }));
  t.db.run("UPDATE jobs SET status = 'succeeded'");
  d = await t.command(d.rev, SFX);
  assert.ok(d.carried.includes('scenes'), String(d.carried));
  d = await t.ok(t.send('undo', { rev: d.rev }));
  assert.equal(d.project.package.scenes[3].broll.motion.value, 'Made up');
  d = await t.ok(t.send('redo', { rev: d.rev }));
  await t.ok(t.send('apply', { rev: d.rev }));
  const saved = t.version().package;
  assert.equal(saved.scenes[3].broll.motion.value, 'Made up');
  assert.equal(saved.editSettings.music.volumeDb, -12);
});

test('the same line on both sides: the draft stays untouched, the refusal names the line, Reset is the way on', async () => {
  const t = opened();
  let d = await t.read();
  d = await t.command(d.rev, { type: 'line.decision', lineId: 'p3:2', decision: 'drop' });
  await t.onPost(reword);
  const before = t.row();
  const stale = await t.read();
  assert.deepEqual([stale.stale, stale.conflicts, stale.carried], [true, ['line 3'], undefined]);
  for (const [step, body] of [['command', { rev: d.rev, command: MUSIC }], ['undo', { rev: d.rev }], ['apply', { rev: d.rev }]]) {
    const got = await t.send(step, body);
    assert.equal(got.status, 409);
    assert.equal(got.error.message, 'Line 3 also changed on another screen');
  }
  assert.deepEqual(t.row(), before);
  const reset = await t.ok(t.send('reset', { rev: d.rev }));
  assert.deepEqual([reset.stale, reset.history, reset.project.package.scenes[2].narration], [false, [], 'Other words for the third line.']);
});

test('a draft without a change follows by itself: not stale, empty log, no audit row, nothing said', async () => {
  const t = opened();
  let d = await t.read();
  d = await t.command(d.rev, MUSIC);
  d = await t.ok(t.send('undo', { rev: d.rev }));
  await t.onPost(card);
  const next = await t.read();
  assert.deepEqual([next.stale, next.dirty, next.history, next.canRedo, next.carried], [false, false, [], false, undefined]);
  assert.equal(next.baseVersionId, t.version().id);
  assert.equal(next.project.package.cardStyle, 'pink');
  assert.equal(t.audits().length, 0);
  await t.command(d.rev, SFX);
});

test('a page opened before a clean draft follows: its next step works', async () => {
  const t = opened();
  const d = await t.read();
  await t.onPost(caption);
  const got = await t.command(d.rev, MUSIC);
  assert.equal(got.project.package.platforms.instagram.caption, CAPTION);
  assert.equal(got.carried, undefined);
});

test('words changed elsewhere, his change is another thing: the old page reads again and nothing is lost', async () => {
  const t = opened();
  const d = await twoChanges(t);
  await t.onPost(reword);
  const before = t.row();
  const got = await t.send('command', { rev: d.rev, command: SFX });
  assert.equal(got.status, 409);
  assert.equal(got.error.message, 'This video was changed on another screen');
  assert.deepEqual(t.row(), before, 'the refused step writes nothing');
  const next = await t.read();
  assert.deepEqual([next.stale, next.dirty, next.carried.includes('scenes'), next.rev], [false, true, true, d.rev + 1]);
  assert.equal(next.project.package.editSettings.music.volumeDb, -12);
  await t.command(next.rev, SFX);
});

const motion = (t) => t.ok(t.call('POST', '/clips/motion', { sceneId: 'p4', motion: { type: 'big', value: 'Made up' }, versionId: t.version().id }));
const faceOn = (sceneId) => ({ type: 'scene.layout', sceneId, layout: 'face' });

test('a step on the very line whose picture changed elsewhere is not applied to the new picture', async () => {
  const t = opened();
  const d = await t.read();
  await motion(t);
  const before = t.row();
  const got = await t.send('command', { rev: d.rev, command: faceOn('p4') });
  assert.equal(got.status, 409);
  assert.equal(got.error.message, 'This video was changed on another screen');
  assert.deepEqual(t.row(), before);
  const next = await t.read();
  await t.command(next.rev, faceOn('p4'));
});

test('a new picture read by another screen first: the page from before has to read again', async () => {
  const t = opened();
  const d = await t.read();
  await motion(t);
  await t.read(); // "How it looks" or a second window
  const got = await t.send('command', { rev: d.rev, command: faceOn('p4') });
  assert.equal(got.status, 409);
});

test('two windows of Edit are still told', async () => {
  const t = opened();
  const d = await twoChanges(t);
  await t.onPost(caption);
  await t.command(d.rev, SFX);
  const other = await t.send('command', { rev: d.rev, command: MUSIC });
  assert.equal(other.status, 409);
  assert.equal(other.error.message, 'This draft changed in another window');
});

test('Restore is as before: a draft with changes of his is not moved by it', async () => {
  const t = opened();
  const first = t.version().id;
  const d = await twoChanges(t);
  await t.onPost(caption);
  const before = t.row();
  const got = await t.send('restore', { rev: d.rev, versionId: first });
  assert.equal(got.status, 409);
  assert.match(got.error.message, /newer saved version/);
  assert.deepEqual(t.row(), before);
});

test('Edit shows one quiet line for what was kept, and names what both changed', () => {
  const detail = { item: { id: 'cnt_1' } };
  const raw = { detail, editor: { rev: 3, stale: false, carried: ['platforms'] }, takes: {}, preflight: {} };
  const state = screenState(raw);
  assert.deepEqual(state.draft.carried, ['platforms']);
  assert.equal(withDraft(state, { rev: 4 }).draft.carried, undefined, 'gone with his next step');
  const kept = String(bandsView({ carried: ['platforms'] }));
  assert.ok(kept.includes(STRINGS.edit.carriedCaption), kept);
  assert.ok(String(bandsView({ carried: ['platforms', 'scenes'] })).includes(STRINGS.edit.carriedOther));
  assert.equal(String(bandsView({ carried: undefined })), '');
  const both = screenState({ ...raw, editor: { rev: 3, stale: true, conflicts: ['line 3', 'the music'] } });
  assert.deepEqual(both.draft.conflicts, ['line 3', 'the music']);
  const band = String(bandsView({ staleVersion: true, staleWords: true, conflicts: both.draft.conflicts }));
  assert.ok(band.includes('Line 3 and the music also changed on another screen. Reset the edit.'), band);
  assert.ok(band.includes('data-reset'));
});

test('a step refused because the video changed elsewhere: the Edit page reads the draft again and offers no blind Retry', async (t) => {
  const p = await open(t);
  const reads = () => p.gets.filter((path) => path === `/api/content/${ID}/editor`).length;
  const before = reads();
  p.refuseWrite(1, 409, { code: 'conflict', message: 'This video was changed on another screen' });
  await p.click({ w: '3' });
  assert.equal(reads(), before + 1);
  assert.doesNotMatch(p.shown('#e-sacts'), /data-retry/, 'the step counted with the old lines and words');
  assert.equal(p.writes.length, 1);
});
