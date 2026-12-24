// P10 E1 (A1): src/reels/object-input.js. A 3D gauge or comparison may show a number only when the page that was captured really says it: the same sign, the same
// unit, no scale word, at the page and the word named. Anything else is "Source needed"; a value is never guessed or corrected.
import test from 'node:test';
import assert from 'node:assert/strict';
import { proveObject } from '../src/reels/object-input.js';

/** A captured page: words as page-capture.js keeps them ([text, x, y, w, h, block]); one string = one block. */
const pageOf = (...blocks) => ({ sourceId: 'src_1', assetId: 'ast_1', page: 2, words: blocks.flatMap((text, block) => text.split(' ').map((w) => [w, 0, 0, 10, 10, block])) });
const GAUGE = Object.freeze({ type: 'gauge', purpose: 'Show how cold the store is', label: 'Cold store', unit: '°C', source: 'Example Labs', sourceId: 'src_1', assetId: 'ast_1', page: 2, stopT: 2, range: [-30, 30] });
const PAGE = pageOf('The store is kept at -18 °C all year.');
const good = { ...GAUGE, value: -18, text: '-18 °C', wordOffset: 5 };

/** Is `value unit` proven by the block `block`, naming `text` in it (default: the whole block)? */
function proves(value, unit, block, text = block, more = []) {
  const page = pageOf(block, ...more);
  const wordOffset = block.slice(0, block.indexOf(text)).split(' ').length - 1;
  return proveObject({ ...GAUGE, range: [-1e9, 1e9], value, unit, text, wordOffset }, page);
}
const yes = (...args) => assert.equal(proves(...args).ok, true, JSON.stringify(args));
const no = (...args) => {
  const answer = proves(...args);
  assert.deepEqual([answer.ok, answer.message], [false, 'Source needed'], JSON.stringify(args));
  assert.equal('object' in answer, false, 'no value comes back');
};
const refused = (input, page, reason) => assert.deepEqual(proveObject(input, page), { ok: false, message: 'Source needed', reason });

test('a gauge whose value, sign and unit are on the page is accepted as it was given, frozen', () => {
  const answer = proveObject(good, PAGE);
  assert.deepEqual(answer, { ok: true, object: good });
  assert.ok(Object.isFrozen(answer) && Object.isFrozen(answer.object) && Object.isFrozen(answer.object.range));
  assert.ok(!Object.isFrozen(good), 'what was given is not changed');
});

test('no value, unit, source, text, place or stop time: Source needed', () => {
  for (const field of ['value', 'unit', 'source', 'sourceId', 'assetId', 'page', 'wordOffset', 'text', 'stopT', 'purpose', 'label', 'range']) {
    const { [field]: _, ...rest } = good;
    refused(rest, PAGE, 'incomplete');
  }
  for (const bad of [{ value: '-18' }, { value: NaN }, { value: null }, { unit: ' ' }, { source: '' }, { text: '  ' }, { wordOffset: -1 }, { wordOffset: 1.5 }, { page: 0 }, { stopT: 0 }, { type: 'pie' }, { extra: 1 }]) refused({ ...good, ...bad }, PAGE, 'incomplete');
  for (const nothing of [undefined, null, 'x', []]) refused(nothing, PAGE, 'incomplete');
});

test('what the 3D objects cannot draw is refused: a long label, source or number, a value or a start outside the range', () => {
  for (const bad of [{ label: 'x'.repeat(17) }, { source: 'x'.repeat(51) }, { unit: 'x'.repeat(11) }, { range: [30, -30] }, { range: [0, 30] }, { range: [-30, -10] }]) refused({ ...good, ...bad }, PAGE, 'incomplete');
});

test('another source, asset or page, or no page at all, is refused', () => {
  refused(good, { ...PAGE, assetId: 'ast_2' }, 'wrong_page');
  refused(good, { ...PAGE, sourceId: 'src_2' }, 'wrong_page');
  refused(good, { ...PAGE, page: 1 }, 'wrong_page');
  for (const none of [undefined, null, {}, { ...PAGE, words: undefined }]) refused(good, none, 'wrong_page');
});

test('the text must stand at the word named, exactly', () => {
  for (const wordOffset of [0, 4, 6, 7, 900]) refused({ ...good, wordOffset }, PAGE, 'wrong_place');
  refused({ ...good, text: '−18 °C' }, PAGE, 'wrong_place');
  refused({ ...good, text: '-18 °c' }, PAGE, 'wrong_place');
  assert.equal(proveObject({ ...good, text: '-18  °C' }, PAGE).ok, true, 'only the space between words may differ');
});

test('the sign counts: "-18" is not 18 and "18" is not -18', () => {
  refused({ ...good, value: 18 }, PAGE, 'value_not_in_source');
  no(-18, '°C', 'at 18 °C');
  for (const text of ['at −18 °C', 'at –18 °C', 'at minus 18 °C', 'at −\u200b18 °C', '(-18 °C)', 'at − 18 °C']) {
    yes(-18, '°C', text);
    no(18, '°C', text);
  }
  yes(-5, '$', 'a loss of -$5 today');
  yes(-5, '$', 'a loss of $-5 today');
});

test('a sign or a scale just outside the named text still counts', () => {
  no(18, '°C', 'at minus 18 °C', '18 °C');
  no(18, '°C', 'Kota - 18 °C', '18 °C');
  no(1.5, '$', 'worth $1.5 billion now', '$1.5');
  no(1.5, '$', '$1.5', '$1.5', ['billion saved']);
  no(18, '°C', '18 °C below zero', '18 °C');
  no(500, 'users', 'with 1 500 users', '500 users');
});

test('a minus alone in the block before is not left out', () => {
  const page = pageOf('−', '18 °C');
  refused({ ...good, value: 18, text: '18 °C', wordOffset: 1 }, page, 'value_not_in_source');
  assert.equal(proveObject({ ...good, value: 18, text: '18 °C', wordOffset: 1 }, pageOf('10', '18 °C')).ok, true, 'a number in the cell before is another number');
});

test('a sign or a number that can be read in two ways is refused in both', () => {
  for (const text of ['Kota - 18 °C', 'from 10 -18 °C', '±18 °C', 'at — 18 °C', 'non-minus 18 °C']) {
    no(18, '°C', text);
    no(-18, '°C', text);
  }
  no(3.5, '%', '3,5 %');
  no(5, '%', '3,5 %');
  no(500, '%', '0,500 %');
  no(10.5, '%', '10.5.2026 %');
  no(5, '%', '.5 %');
  no(2, '%', '1/2 %');
  no(2, '%', '10^2 %');
  no(30, '°C', '10:30 °C');
  no(18, '°C', '१८ °C');
  yes(18, '°C', '10-18 °C');
});

test('a number that is part of a name is not a value', () => {
  no(5, '%', 'GPT-5 %');
  no(-5, '%', 'GPT-5 %');
  no(2, '%', 'CO2 %');
});

test('the unit must be the one the source gives to this number', () => {
  refused({ ...good, value: 18, text: '18 °F', wordOffset: 0 }, pageOf('18 °F'), 'unit_not_in_source');
  no(18, '°C', '18 °F');
  no(18, '°C', '18 degrees');
  no(18, '°C', 'it is 18 today and 20 °C tomorrow');
  no(18, '°', '18 °C');
  no(18, 'km', '18 km/h');
  no(18, 'km', '18 km per hour');
  no(18, 'km', '18 km² here');
  no(5, 'MB', '5 Mb');
  no(5, 'hour', '5 hours');
  no(5, '%', '5% points');
  no(5, '%', '5 percentage points');
  no(5, '$', 'A$5');
  no(5, '$', '₹5');
  no(5, '%', '$5 %');
  no(20, '$', '$20/month');
  no(20, '$', '$20 a month');
  yes(18, '°C', '18°C');
  yes(18, '°C', '18 ℃.');
  yes(18, '°C', '18 degrees Celsius');
  yes(18, '°F', '18 °F');
  yes(5, '%', '5 percent of users');
  yes(18, 'km/h', '18 km/h');
  yes(5, 'hours', '5 hours.');
  yes(20, '$', 'only $20, today');
  yes(20, '$/month', '$20/month');
  yes(18, '°C', 'today 18 °C/64 °F');
  yes(64, '°F', 'today 18 °C/64 °F');
  no(64, '°C', 'today 18 °C/64 °F');
  yes(18, '°C', 'in 2024: 18 °C');
  yes(20, '$', 'USD 20 only');
  yes(0, '%', '0% interest');
  yes(1234567, '₹', '₹12,34,567');
  yes(500, '₹', 'Rs. 500 only');
});

test('a scale word or letter makes it another number', () => {
  for (const text of ['1.5 billion users', '1.5 million users', '1.5 lakh users', '1.5 crore users', '1.5-billion users', '1.5M users', '1.5 bn users', '1.5 करोड़ users']) no(1.5, 'users', text);
  for (const text of ['$1.5 billion', '$1.5bn', '$1.5M', '$1.5 M', '$1.5k', '$1.5 × 10⁶', '$1.5e6', '₹1.5 lakh', '₹1.5 Cr', '₹1.5L']) no(1.5, text[0], text);
  for (const text of ['$5–10 million', '$5-$10 million', '$5 to $10 million', '$5 or 10 bn', '₹5-10 lakh', '$5-10M']) no(5, text[0], text); // the scale at the end of a range is the scale of both
  yes(5, '$', '$5 to $10 a head');
  no(1.5, 'billion', '1.5 billion');
  no(1.5, 'billion users', '1.5 billion users');
  yes(5, 'm', 'a 5 m pole');
  no(5, 'm', '$5 m');
  yes(300, 'K', 'at 300 K now');
});

test('a start value needs its own proof on the same page; a start of zero needs none', () => {
  const page = pageOf('It rose from -5 °C to 12 °C in May.');
  const input = { ...GAUGE, value: 12, text: '12 °C', wordOffset: 6 };
  assert.equal(proveObject({ ...input, start: { value: -5, text: '-5 °C', wordOffset: 3 } }, page).ok, true);
  refused({ ...input, start: { value: 5, text: '-5 °C', wordOffset: 3 } }, page, 'value_not_in_source');
  refused({ ...input, start: { value: -5 } }, page, 'incomplete');
  refused({ ...input, start: { value: -40, text: '-5 °C', wordOffset: 3 } }, page, 'incomplete');
  assert.equal(proveObject(input, page).ok, true);
  refused({ ...input, range: [5, 20] }, page, 'incomplete');
});

test('a comparison needs both values, in the one unit, on the one page', () => {
  const page = pageOf('Model A scored 72%', 'Model B scored 65%', 'Model C took 65 minutes');
  const side = (label, value, text, wordOffset) => ({ label, value, text, wordOffset });
  const { label: _, range: __, ...shared } = GAUGE;
  const input = { ...shared, type: 'compare', unit: '%', a: side('Model A', 72, '72%', 3), b: side('Model B', 65, '65%', 7) };
  assert.deepEqual(proveObject(input, page), { ok: true, object: input });
  refused({ ...input, b: side('Model B', 66, '65%', 7) }, page, 'value_not_in_source');
  refused({ ...input, b: side('Model C', 65, '65 minutes', 11) }, page, 'unit_not_in_source');
  refused({ ...input, b: side('Model B', 65, '65%', 3) }, page, 'wrong_place');
  refused({ ...input, b: undefined }, page, 'incomplete');
  refused({ ...input, b: side('', 65, '65%', 7) }, page, 'incomplete');
  refused({ ...input, a: { ...input.a, unit: 'minutes' } }, page, 'incomplete');
});

// ---- the rules of the 3D kit's lint (kit runner/lib/object-stop.mjs), so a refused object never reaches a job ----
test('the scale must hold zero, as the kit draws the needle from zero', () => {
  const page = pageOf('Sales were 10 % today');
  const ok = { ...GAUGE, unit: '%', value: 10, text: '10 %', wordOffset: 2 };
  assert.equal(proveObject({ ...ok, range: [0, 30] }, page).ok, true);
  refused({ ...ok, range: [5, 30] }, page, 'incomplete');
  refused({ ...ok, range: [-30, -5], start: { value: -10, text: '10 %', wordOffset: 2 } }, page, 'incomplete');
});

test('the length drawn (value with thousands commas, sign and unit) is at most 13 characters', () => {
  const at = (n) => proveObject({ ...GAUGE, unit: '°C', range: [-1e12, 1e12], value: n, text: `${n} °C`, wordOffset: 2 }, pageOf(`It is ${n} °C now`));
  assert.equal(at(12345678).ok, true, '12,345,678 °C is 13 characters');
  assert.equal(at(123456789).ok, false, '123,456,789 °C is 14: it was 11 as typed, but the scene draws commas');
});

test('a comparison of 0 against 0, and a label or unit with a number in it, are refused', () => {
  const page = pageOf('The fridge 0 °C and the freezer 0 °C today');
  const cmp = { ...GAUGE, type: 'compare', value: undefined, text: undefined, wordOffset: undefined, range: undefined, a: { label: 'Fridge', value: 0, text: '0 °C', wordOffset: 2 }, b: { label: 'Freezer', value: 0, text: '0 °C', wordOffset: 7 } };
  const { label: _l, value: _v, text: _t, wordOffset: _w, range: _r, ...compare } = cmp;
  refused(compare, page, 'incomplete');
  refused({ ...good, label: 'Zone 5' }, PAGE, 'incomplete');
  refused({ ...good, unit: '°C2' }, PAGE, 'incomplete');
});
