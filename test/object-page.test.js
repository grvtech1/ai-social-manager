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
const SENTENCE = 'The fridge is at 4 °C | The freezer is at -18 °C today'; // two lines (blocks): a label with a number on both sides is not clear
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const wordsOf = (sentence, y = 100) => { // '|' starts a new block
  const out = [];
  let block = 0;
  for (const w of sentence.split(' ')) { if (w === '|') block += 1; else out.push([w, out.length * 60, y, 50, 20, block]); }
  return out;
};

function world(t, { words = wordsOf(SENTENCE), meta = {}, kind = 'page_still', contentId = 'cnt_a', write = true, checked = 1, publisher = 'Example', url = URL_A } = {}) {
  const dir = fs.mkdtempSync(path.join(process.env.ASM_TEST_RUN_DIR || os.tmpdir(), 'obj-page-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }));
  const file = path.join(dir, 'page.png');
  if (write) fs.writeFileSync(file, PNG);
  const db = freshDb();
  db.run(
    `INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, illustrative, privacy_checked, content_id, created_at, meta_json)
     VALUES ('ast_1', ?, ?, 'page.png', 'aaaa', 'web_capture', 'quoted', '["youtube"]', 0, 0, ?, ?, ?, ?)`,
    kind, file, checked, contentId, nowIso(), JSON.stringify({ url, finalUrl: url, css: { w: 900, h: 1400 }, scale: 2, words, pii: [], ...meta }));
  const pkg = { sources: [{ id: 'src_1', url, publisher }] };
  return { db, pkg, file };
}
const BASE = { purpose: 'Compare', unit: '°C', source: 'Example Labs', sourceId: 'src_1', assetId: 'ast_1', page: 1, stopT: 3 };
const GAUGE = { ...BASE, type: 'gauge', label: 'Freezer', value: -18, text: '-18 °C', wordOffset: 10, range: [-30, 30] };
const COMPARE = { ...BASE, type: 'compare', a: { label: 'Fridge', value: 4, text: '4 °C', wordOffset: 4 }, b: { label: 'Freezer', value: -18, text: '-18 °C', wordOffset: 10 } };
const fakeCrop = (calls) => async (rect) => { calls.push(rect); return PNG; };
const prove = (w, input, cropper = fakeCrop([])) => provePageObject({ db: w.db, contentId: 'cnt_a', pkg: w.pkg, input, cropper });
const sourceNeeded = (answer, reason) => assert.deepEqual(answer, { ok: false, message: 'Source needed', reason });

test('a gauge on the captured page of its source is proven, has a key, and needs no crop', async (t) => {
  const answer = await prove(world(t), GAUGE);
  assert.equal(answer.ok, true);
  assert.deepEqual(answer.object, { ...GAUGE, source: 'Example' }, 'the source name is the package source, whatever was typed');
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
  near(b, [600 / 900, 50 / 120, 110 / 900, 20 / 120]);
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
  const far = [...wordsOf('The fridge is at 4 °C', 100), ...wordsOf('and the freezer -18 °C today', 900).map((w) => [...w.slice(0, 5), 1])];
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

test('the source name is never free text: the package source, else the host of the capture, else Source needed', async (t) => {
  const named = async (w, source) => (await prove(w, { ...GAUGE, source })).object?.source;
  assert.equal(await named(world(t), 'NASA'), 'Example');
  assert.equal(await named(world(t, { publisher: 'Example 2' }), 'NASA'), 'example.com', 'a number in the name would have to be proven: the host is used');
  assert.equal(await named(world(t, { publisher: 'x'.repeat(80) }), 'NASA'), 'example.com');
  sourceNeeded(await prove(world(t, { publisher: '', url: 'https://a1.example.com/r' }), GAUGE), 'no_source_name');
});

const PERCENT = { ...COMPARE, unit: '%' };
/** words of the lines, one block per line */
const blocksOf = (...lines) => lines.flatMap((line, block) => line.split(' ').map((w, i) => [w, i * 60, 100 + block * 40, 50, 20, block]));
/** a side of an object: its text "18 %" is looked up in the words (the values of a line are all different) */
const sideOf = (words, label, value) => {
  const parts = [String(value), '%'];
  const at = words.map((w, i) => i).filter((i) => words[i][0] === parts[0] && words[i + 1]?.[0] === '%')[0];
  return { label, value, text: parts.join(' '), wordOffset: at };
};
const gaugeOf = (words, label, value) => ({ ...GAUGE, unit: '%', range: [0, 100], ...sideOf(words, label, value) });
const ok = async (t, words, input) => (await prove(world(t, { words }), input)).ok;

test('a label is bound to its number only when the reading is clear: wrong refusals are fine, a wrong number is not', async (t) => {
  // one line each (a table, a list): clear
  const rows = blocksOf('Kota 18 %', 'Delhi 40 %');
  assert.equal(await ok(t, rows, { ...PERCENT, a: sideOf(rows, 'Kota', 18), b: sideOf(rows, 'Delhi', 40) }), true);
  sourceNeeded(await prove(world(t, { words: rows }), { ...PERCENT, a: sideOf(rows, 'Delhi', 18), b: sideOf(rows, 'Kota', 40) }), 'label_not_in_source');
  // a sentence: number first
  const first = blocksOf('18 % in Kota , 40 % in Delhi and 25 % in Pune');
  for (const [label, value, want] of [['Kota', 18, false], ['Kota', 40, false], ['Delhi', 40, false], ['Delhi', 25, false], ['Pune', 25, true], ['Pune', 40, false], ['Pune', 18, false]]) {
    assert.equal(await ok(t, first, gaugeOf(first, label, value)), want, `${label} = ${value}`);
  }
  const wrongPair = { ...PERCENT, a: sideOf(first, 'Kota', 40), b: sideOf(first, 'Delhi', 25) };
  sourceNeeded(await prove(world(t, { words: first }), wrongPair), 'label_not_in_source');
  sourceNeeded(await prove(world(t, { words: first }), { ...PERCENT, a: sideOf(first, 'Kota', 18), b: sideOf(first, 'Delhi', 40) }), 'label_not_in_source'); // the true pair is refused too: the reading is not clear
  // a sentence: label first
  const lead = blocksOf('Sales grew 18 % in Kota and 40 % in Delhi');
  for (const [label, value, want] of [['Kota', 40, false], ['Kota', 18, false], ['Delhi', 18, false], ['Delhi', 40, true]]) {
    assert.equal(await ok(t, lead, gaugeOf(lead, label, value)), want, `${label} = ${value}`);
  }
  // simple cases
  const tea = blocksOf('Tea sales rose 18 % in March');
  assert.equal(await ok(t, tea, gaugeOf(tea, 'Tea sales', 18)), true);
  sourceNeeded(await prove(world(t, { words: tea }), gaugeOf(tea, 'Mars', 18)), 'label_not_in_source');
  const far = blocksOf('Tea is nice and cold and sweet and fresh 18 % today');
  sourceNeeded(await prove(world(t, { words: far }), gaugeOf(far, 'Tea', 18)), 'label_not_in_source');
  const twice = blocksOf('Kota 18 % and again Kota 5 %');
  sourceNeeded(await prove(world(t, { words: twice }), gaugeOf(twice, 'Kota', 18)), 'label_not_in_source');
});

test('a label with no words in it (a dash, a mark) is refused', async (t) => {
  const tea = blocksOf('Tea sales rose 18 % in March');
  for (const label of ['-', '—', '...']) sourceNeeded(await prove(world(t, { words: tea }), gaugeOf(tea, label, 18)), 'label_not_in_source');
});

test('a comparison crop is refused when it would show an image, a filled field, a page cut short, or a page nobody checked for private details', async (t) => {
  for (const meta of [{ images: [[300, 80, 100, 100]] }, { fields: [[100, 100, 200, 30, 'input', true]] }, { truncated: true }]) sourceNeeded(await prove(world(t, { meta }), COMPARE), 'private_details');
  sourceNeeded(await prove(world(t, { checked: 0 }), COMPARE), 'private_details');
  const fine = world(t, { meta: { images: [[0, 600, 100, 100]], fields: [[100, 100, 200, 30, 'input', false]] } });
  assert.equal((await prove(fine, COMPARE)).ok, true, 'an image far away and an empty field do not matter');
  assert.equal((await prove(world(t, { checked: 0 }), GAUGE)).ok, true, 'a gauge shows no page');
});
