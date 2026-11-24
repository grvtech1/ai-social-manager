// R5 final review, finding 2 (Suggest edits on only): the "spelling only" rule let a real word become another real word and did
// not protect names at the start of a sentence or in a caption written in capitals. No dictionary exists, so when unsure it refuses.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/edit-propose-spelling-final.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { isSpellingOnly } from '../src/content/edit-propose/text.js';
import { validateProposal } from '../src/content/edit-propose/validate.js';
import { item, makeCtx, makeProject, proposal } from './edit-propose-fixture.js';

const ok = (a, b) => assert.equal(isSpellingOnly(a, b), true, `${a} -> ${b}`);
const no = (a, b) => assert.equal(isSpellingOnly(a, b), false, `${a} -> ${b}`);
const inSentence = (w) => `so ${w} is what we got today`;

test('(a) a caption in capitals: no word is changed, only case or punctuation', () => {
  no('OPENAI SHIPS TODAY', 'OPENAL SHIPS TODAY');
  no('APPLE MAKES PHONES', 'APPLY MAKES PHONES');
  no('SEPERATE THE CLIPS', 'SEPARATE THE CLIPS');
  no('TOKENS ARE EXPENSIVE', 'TOKENS ARE EXPENSIVE NOW');
  no('Tokens are expensive', 'TOKENS ARE EXPENSIVEE');
  ok('TOKENS ARE EXPENSIVE', 'TOKENS ARE EXPENSIVE.');
  ok('TOKENS ARE EXPENSIVE', 'Tokens are expensive');
  ok('1,000 VIEWS', '1000 VIEWS');
});

test('(a) the checker gives the plain reason for a caption in capitals, and the old reason for the rest', () => {
  const cues = [{ start: 1, end: 2, text: 'OPENAI SHIPS TODAY' }, { start: 2, end: 3, text: 'wich one is best' }];
  const run = (cueIndex, text) => validateProposal(proposal(item({ type: 'caption.override', cueIndex, text }, 'Spelling')), makeProject(), makeCtx({ cues }));
  assert.equal(run(0, 'OPENAL SHIPS TODAY').rejected[0].reason, 'All-capital captions are not changed by suggestions: edit them yourself');
  assert.equal(run(0, 'OPENAI SHIPS TODAY.').rejected.length, 0, 'a full stop is not a change of words');
  assert.equal(run(1, 'which one is best').rejected.length, 0);
  assert.match(run(1, 'what one is best').rejected[0].reason, /changed what you said/);
});

test('(b) a capitalised word at the start of a sentence is protected like a name; only case changes freely', () => {
  no('Apple is good', 'Apply is good');
  no('Apple is good', 'apply is good');
  no('Musk is here', 'Mask is here');
  no('It works. Nvidia is big', 'It works. Nvidea is big');
  no('House is big', 'Horse is big');
  no('OPENAI is here', 'OPENAL is here');
  ok('Apple is good', 'apple is good');
  ok('apple is good', 'Apple is good');
  ok('Musk is here', 'Musk is here.');
  ok('so. Teh cat sat', 'so. The cat sat');
  ok('Teh cat sat', 'The cat sat');
});

test('(b) the pronoun I and a lower-case start are not names', () => {
  ok('I recieve the file', 'I receive the file');
  ok('please recieve the file', 'please receive the file');
});

test('(c) an apostrophe added or dropped is a change: its/it\'s is refused, a bare negation (dont) may get its apostrophe', () => {
  no('its fine', "it's fine");
  no("it's fine", 'its fine');
  no('so its what we got', "so it's what we got");
  no('were here now', "we're here now");
  no('well done today', "we'll done today");
  no('hell is hot', "he'll is hot");
  no('Sams car is red', "Sam's car is red");
  ok('dont worry', "don't worry");
  ok("don't worry", 'dont worry');
  ok('yeh isnt good', "yeh isn't good");
  ok("it’s fine", "it's fine");
  no('can you do it', "can't you do it");
});

test('(d) a word of 4-5 letters that grows or shrinks by one letter is refused unless the new spelling is a common typo target', () => {
  no('the user is here', 'the users is here');
  no('the users are here', 'the user are here');
  no('the loose tooth', 'the lose tooth');
  no('Bing is here', 'Bring is here');
  no('so metal is what we got today', 'so meta is what we got today');
  no('so light is what we got today', 'so slight is what we got today');
  no('so which is what we got today', 'so wich is what we got today');
  ok(inSentence('wich'), inSentence('which'));
  ok(inSentence('woud'), inSentence('would'));
  ok(inSentence('yaha'), inSentence('yahan'));
  ok(inSentence('nahi'), inSentence('nahin'));
  ok(inSentence('hazar'), inSentence('hazaar'));
  ok(inSentence('khatam'), inSentence('khatm'));
  ok('Gemni is the free AI', 'Gemini is the free AI');
  ok(inSentence('seperate'), inSentence('separate'));
  ok(inSentence('occured'), inSentence('occurred'));
});

test('what stays refused as before: names in the middle of a sentence, confusable pairs, numbers, negations', () => {
  no('try Gemni now', 'try Gemini now');
  no(inSentence('price'), inSentence('prize'));
  no(inSentence('better'), inSentence('bitter'));
  no(inSentence('2'), inSentence('3'));
  no(inSentence('not'), inSentence('now'));
});

test('the same input always gives the same answer and nothing throws on odd input', () => {
  for (const odd of ["'", "''", "it's", "'tis", 'A', 'I', 'AI', '', ' ', 'a'.repeat(5000), 'x́', "’"]) {
    assert.doesNotThrow(() => { isSpellingOnly(odd, odd); isSpellingOnly(odd, `${odd}s`); isSpellingOnly(`${odd} x`, odd); });
    assert.equal(isSpellingOnly(odd, `${odd}s`), isSpellingOnly(odd, `${odd}s`));
  }
});

test('(extra) a one-letter change of the FIRST letter makes another word (right/light, weather/feather): refused unless it is a listed variant', () => {
  for (const [a, b] of [['right', 'light'], ['weather', 'feather'], ['house', 'mouse'], ['bright', 'fright'], ['sight', 'might']]) {
    no(inSentence(a), inSentence(b));
    no(inSentence(b), inSentence(a));
  }
  ok(inSentence('zyada'), inSentence('jyada'));
  ok(inSentence('jyada'), inSentence('zyada'));
  ok(inSentence('prise'), inSentence('price'));
  ok(inSentence('budget'), inSentence('buddet'));
  ok(inSentence('right'), inSentence('Right'));
});
