// My looks: an effect's settings saved under a name, for every video. Kept by the app, at most 24.
import { freshDb } from './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { createRouter } from '../src/web/http.js';
import { registerEffectLooks } from '../src/web/api-effect-looks.js';

function appFor(db) {
  const router = createRouter();
  registerEffectLooks(router, { db });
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
const LOOK = { name: 'Calm close', effect: 'zoom', params: { size: 'small', feel: 'soft' } };

test('a saved look is listed, and is there for the next run of the app', async () => {
  const db = freshDb('looks-fx');
  const call = appFor(db);
  assert.deepEqual((await call('GET', '/api/effect-looks')).data.looks, []);
  const saved = (await call('POST', '/api/effect-looks', LOOK)).data.looks;
  assert.equal(saved.length, 1);
  assert.match(saved[0].id, /^look_/);
  assert.deepEqual({ ...saved[0], id: null }, { id: null, ...LOOK });
  assert.deepEqual((await appFor(db)('GET', '/api/effect-looks')).data.looks, saved);
});

test('the same name replaces; a word or a web page of one video is not part of a look', async () => {
  const call = appFor(freshDb('looks-fx-2'));
  await call('POST', '/api/effect-looks', LOOK);
  const again = (await call('POST', '/api/effect-looks', { ...LOOK, params: { size: 'big' } })).data.looks;
  assert.deepEqual(again.map((l) => l.params), [{ size: 'big' }]);
  const stamp = (await call('POST', '/api/effect-looks', { name: 'Red slap', effect: 'stamp', params: { word: 'SEEDS', colour: 'red' } })).data.looks.at(-1);
  assert.deepEqual(stamp.params, { colour: 'red' });
  const page = (await call('POST', '/api/effect-looks', { name: 'Calm page', effect: 'page', params: { tilt: 0.2, from: { assetId: 'ast_abc', text: 'some words' } } })).data.looks.at(-1);
  assert.deepEqual(page.params, { tilt: 0.2 }, 'the web page of one video is not part of a look');
});

test('remove takes one away', async () => {
  const call = appFor(freshDb('looks-fx-3'));
  const [look] = (await call('POST', '/api/effect-looks', LOOK)).data.looks;
  assert.deepEqual((await call('POST', '/api/effect-looks/remove', { id: look.id })).data.looks, []);
});

test('refused with a sentence: a bad name, an unknown effect, settings that do not fit, and a 25th look', async () => {
  const call = appFor(freshDb('looks-fx-4'));
  for (const body of [{ ...LOOK, name: '  ' }, { ...LOOK, name: 'x'.repeat(41) }, { ...LOOK, effect: 'sparkle' }, { ...LOOK, params: { size: 'huge' } }, { ...LOOK, extra: 1 }, {}]) {
    assert.equal((await call('POST', '/api/effect-looks', body)).status, 422, JSON.stringify(body));
  }
  for (let n = 1; n <= 24; n += 1) await call('POST', '/api/effect-looks', { ...LOOK, name: `Look ${n}` });
  const full = await call('POST', '/api/effect-looks', { ...LOOK, name: 'One more' });
  assert.equal(full.status, 422);
  assert.equal(full.error.message, 'You have 24 saved looks. Remove one first.');
  assert.equal((await call('POST', '/api/effect-looks', { ...LOOK, name: 'Look 3', params: {} })).status, 200, 'a name it has can still be changed');
});
