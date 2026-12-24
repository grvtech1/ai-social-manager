// P10 E1 (A2): src/reels/object-page.js. The page an object names must be a page this video really captured, from the source it names; the values are proved against its words
// (object-input.js); a comparison gets its crop and marks from where the two numbers stand on the page. Anything else is "Source needed", with no job and no value.
import { freshDb } from './helpers.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { nowIso } from '../src/core/util.js';
import { objectKey, provePageObject } from '../src/reels/object-page.js';

const URL_A = 'https://example.com/report';
const SENTENCE = 'The fridge is at 4 °C and the freezer -18 °C today';
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const wordsOf = (sentence, y = 100) => sentence.split(' ').map((w, i) => [w, i * 60, y, 50, 20, 0]);

function world(t, { words = wordsOf(SENTENCE), meta = {}, kind = 'page_still', contentId = 'cnt_a', write = true } = {}) {
  const dir = fs.mkdtempSync(path.join(process.env.ASM_TEST_RUN_DIR || os.tmpdir(), 'obj-page-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }));
  const file = path.join(dir, 'page.png');
  if (write) fs.writeFileSync(file, PNG);
  const db = freshDb();
  db.run(
    `INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, illustrative, privacy_checked, content_id, created_at, meta_json)
     VALUES ('ast_1', ?, ?, 'page.png', 'aaaa', 'web_capture', 'quoted', '["youtube"]', 0, 0, 0, ?, ?, ?)`,
    kind, file, contentId, nowIso(), JSON.stringify({ url: URL_A, finalUrl: URL_A, css: { w: 900, h: 1400 }, scale: 2, words, pii: [], ...meta }));
  const pkg = { sources: [{ id: 'src_1', url: URL_A, publisher: 'Example' }] };
  return { db, pkg, file };
}
const BASE = { purpose: 'Compare', unit: '°C', source: 'Example Labs', sourceId: 'src_1', assetId: 'ast_1', page: 1, stopT: 3 };
const GAUGE = { ...BASE, type: 'gauge', label: 'Freezer', value: -18, text: '-18 °C', wordOffset: 9, range: [-30, 30] };
const COMPARE = { ...BASE, type: 'compare', a: { label: 'Fridge', value: 4, text: '4 °C', wordOffset: 4 }, b: { label: 'Freezer', value: -18, text: '-18 °C', wordOffset: 9 } };
const fakeCrop = (calls) => async (rect) => { calls.push(rect); return PNG; };
const prove = (w, input, cropper = fakeCrop([])) => provePageObject({ db: w.db, contentId: 'cnt_a', pkg: w.pkg, input, cropper });
const sourceNeeded = (answer, reason) => assert.deepEqual(answer, { ok: false, message: 'Source needed', reason });

test('a gauge on the captured page of its source is proven, has a key, and needs no crop', async (t) => {
  const answer = await prove(world(t), GAUGE);
  assert.equal(answer.ok, true);
  assert.deepEqual(answer.object, GAUGE);
  assert.match(answer.key, /^[0-9a-f]{8}$/);
  assert.equal(answer.crop, undefined);
});

test('the key is for the object: the same one in any key order, another for another value, unit, stop or source', () => {
  const key = objectKey(GAUGE);
  assert.equal(objectKey(Object.fromEntries(Object.entries(GAUGE).reverse())), key);
  for (const over of [{ value: -17 }, { unit: '°F' }, { stopT: 4 }, { source: 'Other' }, { label: 'Cold' }, { range: [-40, 30] }]) assert.notEqual(objectKey({ ...GAUGE, ...over }), key, JSON.stringify(over));
});

test('a comparison gets the crop of the band of the page where both numbers stand, and marks inside it', async (t) => {
  const calls = [];
  const answer = await prove(world(t), COMPARE, fakeCrop(calls));
  assert.equal(answer.ok, true);
  assert.deepEqual(calls.map(({ file: _f, ...rect }) => rect), [{ x: 0, y: 100, w: 1800, h: 240 }], 'image pixels: the page is kept at twice its size');
  assert.equal(answer.crop.key, answer.key);
  assert.deepEqual(answer.crop.bytes, PNG);
  const { a, b } = answer.crop.marks;
  const near = (got, want) => got.forEach((v, i) => assert.ok(Math.abs(v - want[i]) < 1e-3, `${got} vs ${want}`));
  near(a, [240 / 900, 50 / 120, 110 / 900, 20 / 120]);
  near(b, [540 / 900, 50 / 120, 110 / 900, 20 / 120]);
});

test('a page that is not this video\'s capture of that source is Source needed, and nothing is cropped', async (t) => {
  const calls = [];
  const check = async (w, input, reason) => sourceNeeded(await prove(w, input, fakeCrop(calls)), reason);
  await check(world(t), { ...COMPARE, sourceId: 'src_9' }, 'wrong_page');
  await check(world(t), { ...COMPARE, assetId: 'ast_9' }, 'wrong_page');
  await check(world(t), { ...COMPARE, page: 2 }, 'wrong_page');
  await check(world(t, { kind: 'screenshot' }), COMPARE, 'wrong_page');
  await check(world(t, { contentId: 'cnt_other' }), COMPARE, 'wrong_page');
  await check(world(t, { meta: { url: 'https://example.com/other', finalUrl: 'https://example.com/other' } }), COMPARE, 'wrong_page');
  await check(world(t, { write: false }), COMPARE, 'wrong_page');
  await check(world(t, { words: [] }), COMPARE, 'wrong_place');
  assert.deepEqual(calls, []);
});

test('a value the page does not say with its sign is Source needed (-18 is not 18)', async (t) => {
  sourceNeeded(await prove(world(t, { words: wordsOf('The freezer is at 18 °C today') }), { ...GAUGE, wordOffset: 4, text: '18 °C' }), 'value_not_in_source');
  sourceNeeded(await prove(world(t, { words: wordsOf('The freezer is at 18 °C today') }), { ...GAUGE, wordOffset: 4 }), 'wrong_place');
});

test('the two numbers must stand close on the page, and the crop must not hold private details', async (t) => {
  const far = [...wordsOf('The fridge is at 4 °C', 100), ...wordsOf('and the freezer -18 °C today', 900)];
  sourceNeeded(await prove(world(t, { words: far }), { ...COMPARE, b: { ...COMPARE.b, wordOffset: 9 } }), 'too_far_apart');
  sourceNeeded(await prove(world(t, { meta: { pii: [[10, 90, 300, 20, 'phone']] } }), COMPARE), 'private_details');
  sourceNeeded(await prove(world(t, { meta: { pii: undefined } }), COMPARE), 'private_details'); // never checked for them
});

test('a crop that cannot be made, or comes back as no picture, is Source needed (no error text)', async (t) => {
  sourceNeeded(await prove(world(t), COMPARE, async () => { throw new Error('C:/secret/path ffmpeg failed'); }), 'no_crop');
  sourceNeeded(await prove(world(t), COMPARE, async () => Buffer.from('not a picture')), 'no_crop');
});

test('input that is not an object is Source needed', async (t) => {
  for (const input of [undefined, null, 'x', [], { type: 'gauge' }]) sourceNeeded(await prove(world(t), input), 'incomplete');
});
