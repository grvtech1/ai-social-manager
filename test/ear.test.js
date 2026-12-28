// The "Hinglish ear" (src/edit/ear.js): one short key for a word however it is written, in Latin or Devanagari letters,
// and how alike two words sound. Pure, no word list.
import test from 'node:test';
import assert from 'node:assert/strict';
import { alike, ear } from '../src/edit/ear.js';

test('one word in three spellings has one key and counts as the same word', () => {
  for (const [a, b, c] of [['jhoothi', 'झूठी', 'jhuthi'], ['mahine', 'maheene', 'महीने'], ['kitaab', 'kitab', 'किताब'], ['accha', 'achha', 'अच्छा']]) {
    assert.equal(ear(a).key, ear(b).key, `${a} ${b}`);
    assert.equal(ear(a).key, ear(c).key, `${a} ${c}`);
    assert.ok(alike(a, b) >= 0.8, `${a} ${b}: ${alike(a, b)}`);
    assert.ok(alike(c, b) >= 0.8, `${c} ${b}: ${alike(c, b)}`);
  }
});

test('a last nasal or a glide left out keeps a word the same', () => {
  assert.ok(alike('nahin', 'nahi') >= 0.9);
  assert.ok(alike('liye', 'lie') >= 0.9);
});

test('different words are not alike', () => {
  for (const [a, b] of [['paisa', 'gaadi'], ['दुकान', 'मोबाइल'], ['phone', 'bank'], ['report', 'kitab']]) assert.ok(alike(a, b) < 0.8, `${a} ${b}: ${alike(a, b)}`);
});

test('words without a consonant are compared by their vowels', () => {
  assert.equal(alike('a', 'आ'), 1);
  assert.equal(alike('a', 'o'), 0);
});

test('punctuation and capitals do not matter', () => {
  assert.equal(ear('Jhuthi,').key, ear('jhuthi').key);
  assert.equal(alike('Phone.', 'phone'), 1);
});
