// R5 P3a review fix 2: "spelling only" must not let a meaning flip through. Numbers, number words (English and Hinglish),
// negations, currency and sign symbols, unit letters, names and 2-4 letter words are protected.
// The flips are the reviewer's own inputs. Run:
// node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/edit-propose-spelling.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { isSpellingOnly } from '../src/content/edit-propose/text.js';

const RUPEE = '₹';
const EURO = '€';
const POUND = '£';

// [class, before, after]: each must be refused, bare and inside a sentence.
const FLIPS = [
  ['amount word', '$5 million', '$5 billion'], ['amount suffix', '$5k', '$5m'], ['currency', '$5', `${RUPEE}5`], ['currency', '$5', `${EURO}5`], ['currency', '$5', `${POUND}5`],
  ['sign', '-20%', '20%'], ['sign', '+5', '5'], ['sign', '- 5', '5'], ['sign', `−5`, '5'],['percent', '20%', '20'], ['percent', '20', '20%'], ['unit letters', '5k', '5 k'], ['unit letters', '10cr', '10m'],
  ['number word', 'two', 'ten'], ['number word', 'forty', 'fifty'], ['number word', 'five', 'nine'], ['number word', 'sixty', 'sixth'], ['number word', 'eighty', 'eight'], ['number word', 'seven', 'eleven'],
  ['number to word', '5', 'five'], ['hinglish number', 'ek', 'do'], ['hinglish number', 'lakh', 'lack'], ['hinglish number', 'crore', 'core'], ['hinglish number', 'paanch', 'chhe'], ['hinglish number', 'sau', 'das'],
  ['negation', 'can', "can't"], ['negation', 'never', 'ever'], ['negation', 'not', 'now'], ['negation', 'not', 'no'], ['negation', 'without', 'with out'], ['negation', 'none', 'nine'],
  ['negation prefix', 'legal', 'illegal'], ['negation prefix', 'possible', 'impossible'], ['negation prefix', 'happy', 'unhappy'], ['negation prefix', 'agree', 'disagree'],
  ['name', 'Elon Musk', 'Elon Mask'], ['name', 'Sam', 'Tom'], ['name', 'ask Sam', 'ask Tom'], ['name', 'ask Nvidia', 'ask Nvidea'],
  ['hinglish negation', 'hai', 'nahi'], ['hinglish negation', 'haan', 'naa'], ['hinglish negation', 'karo', 'mat karo'], ['short word', 'on', 'in'], ['short word', 'cat', 'car'], ['short word', 'up', 'us'], ['short word', 'cat', 'cats'], ['short word', 'fast', 'faster'],
  ['meaning word', 'increase', 'decrease'], ['two-letter fix', 'to', 'do'],
];

for (const [kind, before, after] of FLIPS) {
  test(`a meaning flip is refused (${kind}): ${before} -> ${after}`, () => {
    assert.equal(isSpellingOnly(before, after), false, 'bare');
    assert.equal(isSpellingOnly(`so ${before} is what we got today`, `so ${after} is what we got today`), false, 'in a sentence');
  });
}

// [before, after]: real fixes that stay accepted, with their why.
const FIXES = [
  ['please recieve the file', 'please receive the file'], ['it is definately good', 'it is definitely good'], ['teh cat sat', 'the cat sat'],
  ['seperate the clips', 'separate the clips'], ['it occured twice', 'it occurred twice'], ['wich one is best', 'which one is best'],
  ['Gemni is the free AI', 'Gemini is the free AI'], ['yaha dekho', 'yahan dekho'], ['every one can try it', 'everyone can try it'], ['alot of views', 'a lot of views'],
  ['so just ship it', 'So, just ship it!'], ['i love tokens', 'I love tokens'], ['use gemini now', 'use Gemini now'], ['Elon Musk is here', 'Elon musk is here'],
  ['yeh nahi chalega', 'yeh nahin chalega'], ['dont worry', "don't worry"], ['it costs $5 million', 'it costs $5 million.'], ['3D scenes', '3d scenes'],
  ['1,000 views', '1000 views'], ['1000 views', '1,000 views'], ['10,00,000 views', '1000000 views'], ['1,000,000 views', '1000000 views'], ['hazar rupaye', 'hazaar rupaye'],
  ['the prise is $5', 'the price is $5'],
];

for (const [before, after] of FIXES) {
  test(`a real spelling fix stays accepted: ${before} -> ${after}`, () => {
    assert.equal(isSpellingOnly(before, after), true);
  });
}

test('a number is the same number: a thousands separator or spacing changes nothing, a digit does', () => {
  assert.equal(isSpellingOnly('1,000 views', '1000 views'), true);
  assert.equal(isSpellingOnly('1,000 views', '10,000 views'), false);
  assert.equal(isSpellingOnly('1,000 views', '1,500 views'), false);
  assert.equal(isSpellingOnly('1,5 views', '15 views'), false, 'a decimal comma is not a thousands separator');
  assert.equal(isSpellingOnly('$5 million', '$ 5 million'), true, 'a space only');
  assert.equal(isSpellingOnly('1,000', '1000'), true, 'a very short caption');
});

test('judgement calls, on purpose: when unsure the fix is refused (the owner types it himself)', () => {
  assert.equal(isSpellingOnly('it wil work', 'it will work'), false, 'both words are 4 letters or fewer and "will" could be another word');
  assert.equal(isSpellingOnly('try Gemni now', 'try Gemini now'), false, 'a name in the middle of a sentence stays as it was written');
  assert.equal(isSpellingOnly('fourty clips', 'forty clips'), false, 'a number word that is not spelled right is not a number word');
  assert.equal(isSpellingOnly('I can not do it', 'I cannot do it'), false, 'a negation is never joined or split');
  assert.equal(isSpellingOnly('teh', 'the'), false, 'a three-letter caption: two letters of three are more than 30%');
});

// R5 final review (finding 2a): the old rule said "capitals of an all-capitals caption are style, not names" and let SEPERATE -> SEPARATE
// through, but it also let OPENAI -> OPENAL through. Nothing tells the two apart without a dictionary, so such a caption changes no word.
test('a caption in capitals keeps every word: only case and punctuation may change', () => {
  assert.equal(isSpellingOnly('TOKENS ARE EXPENSIVE', 'TOKENS ARE EXPENSIVE.'), true);
  assert.equal(isSpellingOnly('SEPERATE THE CLIPS', 'SEPARATE THE CLIPS'), false);
  assert.equal(isSpellingOnly('OPENAI SHIPS TODAY', 'OPENAL SHIPS TODAY'), false);
});
