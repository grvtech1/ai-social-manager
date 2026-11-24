// R5 P3 hardening (Opus review, MUST FIX 2): the "spelling only" rule let real meaning changes through (all returned true):
// hiring->firing, trust->truth, accept->except, worse->worst, higher->lighter, kabhi->sabhi. Two fixes: a list of confusable
// pairs that is refused in either direction, and a stricter distance (5-8 letters: ONE Damerau edit per word; 9+: two).
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/edit-propose-spelling-hardening.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { isSpellingOnly } from '../src/content/edit-propose/text.js';

const inSentence = (word) => `so ${word} is what we got today`;
const refusedBothWays = (a, b) => {
  for (const [x, y] of [[a, b], [b, a]]) {
    assert.equal(isSpellingOnly(x, y), false, `${x} -> ${y} bare`);
    assert.equal(isSpellingOnly(inSentence(x), inSentence(y)), false, `${x} -> ${y} in a sentence`);
  }
};

// The reviewer's own inputs.
for (const [a, b] of [['hiring', 'firing'], ['trust', 'truth'], ['accept', 'except'], ['worse', 'worst'], ['higher', 'lighter'], ['kabhi', 'sabhi']]) {
  test(`the reviewer's meaning change is refused both ways: ${a} <-> ${b}`, () => refusedBothWays(a, b));
}

// Pairs a human reads as a different word: English near-homophones, one-letter flips, antonyms; Roman-Hinglish ones. Each is refused.
const PAIRS = `hiring/firing hired/fired trust/truth accept/except access/excess affect/effect lose/loose then/than from/form worse/worst
  advice/advise adopt/adapt adverse/averse allusion/illusion altar/alter angel/angle anger/angel audio/audit better/bitter better/butter
  board/bored bought/brought caption/captain cloth/clothe comment/command compliment/complement cost/coast council/counsel dairy/diary
  desert/dessert device/devise discreet/discrete ensure/insure envelop/envelope flair/flare follow/fellow formally/formerly forth/fourth
  human/humane later/latter learn/lean loath/loathe martial/marital model/modal models/modals moral/morale naval/navel patience/patients
  peace/piece plain/plane price/prize prices/prizes principal/principle profit/prophet public/pubic quiet/quite quit/quite sold/solid
  speed/spend stake/steak stationary/stationery suit/suite their/there though/through thought/though though/tough viral/vital weather/whether
  where/were whose/whos your/youre scene/scent edition/addition
  kabhi/sabhi abhi/kabhi abhi/sabhi abhi/tabhi kam/kaam sahi/sabhi ho/hai yahan/wahan yahan/kahan jahan/yahan kahan/kahin kahin/kabhi yahin/wahin
  sabse/sabhi baad/bad paas/pass dena/lena kal/kaal`.split(/\s+/);

test('there are at least 60 confusable pairs and each is refused both ways', () => {
  assert.ok(PAIRS.length >= 60, `${PAIRS.length} pairs`);
  for (const pair of PAIRS) {
    const [a, b] = pair.split('/');
    refusedBothWays(a, b);
  }
});

test('real spelling variants of the same word are not on the list: they stay accepted', () => {
  for (const [a, b] of [['nahi', 'nahin'], ['yaha', 'yahan'], ['hazar', 'hazaar'], ['prise', 'price'], ['zyada', 'jyada'], ['khatam', 'khatm'], ['recieve', 'receive'], ['seperate', 'separate'], ['occured', 'occurred'], ['alot', 'a lot']]) {
    assert.equal(isSpellingOnly(inSentence(a), inSentence(b)), true, `${a} -> ${b}`);
    assert.equal(isSpellingOnly(inSentence(b), inSentence(a)), true, `${b} -> ${a}`);
  }
});

test('a pair is refused by its words, whatever the case or the neighbours', () => {
  assert.equal(isSpellingOnly('We are Hiring now', 'We are Firing now'), false);
  assert.equal(isSpellingOnly('TRUST THE PROCESS', 'TRUTH THE PROCESS'), false);
  assert.equal(isSpellingOnly('please accept this', 'please except this'), false);
});

// 5-8 letters: at most ONE Damerau edit (insert, delete, substitute, adjacent swap); 9 or more: up to two.
test('a word of 5-8 letters may change by one edit only', () => {
  assert.equal(isSpellingOnly('so finally it works today', 'so fanaly it works today'), false, 'finally -> fanaly: two edits');
  assert.equal(isSpellingOnly('so finally it works today', 'so finaly it works today'), true, 'one deleted letter');
  assert.equal(isSpellingOnly('the budget is final today', 'the buddet is final today'), true, 'one substituted letter');
  assert.equal(isSpellingOnly('please recieve the file', 'please receive the file'), true, 'one adjacent swap');
  assert.equal(isSpellingOnly('it is definately good', 'it is definitely good'), true, 'ten letters, one edit');
  assert.equal(isSpellingOnly('we chose seperate clips', 'we chose sepurete clips'), false, 'two substitutions in 8 letters');
});

test('on purpose: a variant two letters away in a short word (bahut/bohot) is no longer accepted: the owner types it himself', () => {
  assert.equal(isSpellingOnly(inSentence('bahut'), inSentence('bohot')), false);
});

test('a word of 9 letters or more may change by up to two edits, not three', () => {
  assert.equal(isSpellingOnly('a beautiful day today', 'a beutifull day today'), true, 'two edits in 9 letters');
  assert.equal(isSpellingOnly('a beautiful day today', 'a butifull day today'), false, 'three edits');
  assert.equal(isSpellingOnly('an embarrassing day', 'an embarasing day'), true, 'two deleted letters in 11');
});

test('an adjacent swap counts as one edit in a word, so a swapped 8-letter word is still a fix', () => {
  assert.equal(isSpellingOnly('so wierd it is today', 'so weird it is today'), true);
  assert.equal(isSpellingOnly('the freind is here today', 'the friend is here today'), true);
});
