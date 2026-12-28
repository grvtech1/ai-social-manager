// What "Suggest places" asks the server: the words the video pops up by itself, and the places he said No thanks to.
import { freshDb } from './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { createRouter } from '../src/web/http.js';
import { registerEditorEffects } from '../src/web/api-editor-effects.js';
import { addVersion, createContentItem } from '../src/content/store.js';
import { makePackage } from './caption-anchors-helpers.js';

function appFor(db) {
  const router = createRouter();
  registerEditorEffects(router, { db });
  return async (method, url, body) => {
    const route = router.match(method, url);
    const req = Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]), { headers: {} });
    let got = null;
    const res = { writeHead(status) { got = { status }; }, end(text) { got = { ...got, ...JSON.parse(String(text)) }; } };
    try {
      await route.handler(req, res, route.params);
    } catch (err) {
      got = { status: err.status ?? 500, error: { message: err.message } };
    }
    return got;
  };
}

function video(name) {
  const db = freshDb(name);
  const item = createContentItem(db, { title: 'Seeds', series: 'ai-in-30', pillar: 'tutorial' });
  const made = makePackage();
  // the second point pops one word of its own, and the opening pops nothing
  const scenes = made.scenes.map((s, i) => (i === 1 ? { ...s, beats: [{ word: s.narration.split(' ')[1], text: 'SEEDS', kind: 'keyword' }] } : s));
  addVersion(db, item.id, { ...made, scenes }, { createdBy: 'test' });
  return { db, id: item.id, scenes, base: `/api/content/${item.id}/editor/effects` };
}

test('the words the video pops up by itself come with their point; nothing is dismissed at first', async () => {
  const v = video('fx-suggest-1');
  const got = await appFor(v.db)('GET', `${v.base}/suggest`);
  assert.equal(got.status, 200);
  assert.deepEqual(got.data.dismissed, []);
  assert.ok(got.data.popups.some((p) => p.sceneId === v.scenes[1].id && p.word === v.scenes[1].beats[0].word));
  assert.ok(got.data.popups.every((p) => p.sceneId !== v.scenes[0].id || v.scenes[0].role !== 'hook'));
});

test('the words the video pops up are those its captions show, as he corrected them', async () => {
  const db = freshDb('fx-suggest-shown');
  const item = createContentItem(db, { title: 'Seeds', series: 'ai-in-30', pillar: 'tutorial' });
  const made = makePackage();
  const id = made.scenes[1].id;
  const heard = 'They found 14 bag in there.';
  const scenes = made.scenes.map((s) => (s.id === id ? { ...s, narration: heard, beats: undefined, delivery: undefined } : s));
  const lines = [{ id: `${id}:0`, sceneId: id, text: heard, status: 'kept', takeId: 'ast_t', start: 1, end: 3, why: 'found' }];
  const edit = { lineId: lines[0].id, was: heard, from: heard, text: 'They found 140 bug in there.' };
  addVersion(db, item.id, { ...made, scenes, takePlan: { engine: 'lines', madeAt: '2026-12-28T00:00:00Z', by: 'test', pieces: [], points: [], lines }, editSettings: { captions: { lines: [edit] } } }, { createdBy: 'test' });
  const got = await appFor(db)('GET', `/api/content/${item.id}/editor/effects/suggest`);
  assert.deepEqual(got.data.popups.filter((p) => p.sceneId === id).map((p) => p.word), ['140']);
});

test('No thanks is one audit row, stays for another day, and makes no version', async () => {
  const v = video('fx-suggest-2');
  const rows = () => v.db.get("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'editor.effects.dismiss'").n;
  const versions = () => v.db.get('SELECT COUNT(*) AS n FROM content_versions WHERE content_id = ?', v.id).n;
  const before = versions();
  const call = appFor(v.db);
  const key = 'tk_rec:stamp:4-4:90%';
  assert.deepEqual((await call('POST', `${v.base}/dismiss`, { key })).data, { dismissed: true, written: true });
  assert.deepEqual((await call('POST', `${v.base}/dismiss`, { key })).data, { dismissed: true, written: false });
  assert.equal(rows(), 1);
  assert.equal(versions(), before, 'an approval is not touched');
  assert.deepEqual((await appFor(v.db)('GET', `${v.base}/suggest`)).data.dismissed, [key]);
});

test('refused: no key, a key too long, an extra field, a video that is not there', async () => {
  const v = video('fx-suggest-3');
  const call = appFor(v.db);
  for (const body of [{}, { key: '' }, { key: 'x'.repeat(201) }, { key: 'a', more: 1 }]) assert.equal((await call('POST', `${v.base}/dismiss`, body)).status, 422, JSON.stringify(body));
  assert.equal((await call('GET', '/api/content/nothing/editor/effects/suggest')).status, 404);
  assert.equal((await call('POST', '/api/content/nothing/editor/effects/dismiss', { key: 'a' })).status, 404);
});
