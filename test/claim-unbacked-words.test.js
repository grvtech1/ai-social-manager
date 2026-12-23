// A claim that adds a selling word the source never says ("free", "best", "delete") is not "the same thing": a person checks it. The
// mismatch checks read figures, names, dates and "not", so such a word used to pass as exact.
import test from 'node:test';
import assert from 'node:assert/strict';
import { matchClaim } from '../src/scripting/claim-match.js';

const match = (claim, excerpt) => matchClaim({ claim, excerpt }).match;

test('a word the source does not say sends the claim to a person', () => {
  for (const [claim, excerpt] of [
    ['Muse Video 2 free hai', 'Muse Video 2 model'],
    ['Muse Video 2 free hai', 'Introducing Muse Video 2, a video model that makes clips up to 30 seconds long.'],
    ['Muse Video 2 duniya ka best model hai', 'Muse Video 2 model'],
    ['Memory Saver sabse tez hai', 'Memory Saver'],
    ['Chrome memory delete karta hai', 'Chrome frees up memory'],
    ['Muse Video 2 unlimited videos banata hai', 'Muse Video 2 makes videos'],
    ['Muse Video 2 guaranteed videos banata hai', 'Muse Video 2 makes videos'],
    ['Memory Saver pehli baar Chrome mein aaya', 'Memory Saver Chrome'],
  ]) assert.equal(match(claim, excerpt), 'review', `${claim} <= ${excerpt}`);
});

test('the reason names the word, so he knows what to look for', () => {
  assert.match(matchClaim({ claim: 'Muse Video 2 free hai', excerpt: 'Muse Video 2 model' }).why, /"free"/);
});

test('the same word, or its plain form, in the source still passes', () => {
  for (const [claim, excerpt] of [
    ['Muse Video 2 free hai', 'Muse Video 2 is free.'],
    ['Muse Video 2 free hai', 'Muse Video 2 is available free of charge.'],
    ['Chrome memory free karta hai', 'Chrome frees up memory'],
    ['Muse Video 2 best model hai', 'Muse Video 2 is our best model.'],
    ['Muse Video 2 sabse tez model hai', 'Muse Video 2 is our fastest model.'],
    ['Chrome history delete karta hai', 'Chrome removes your browsing history.'],
    ['Muse Video 2 unlimited videos banata hai', 'Muse Video 2 makes unlimited videos.'],
    ['Memory Saver on karo', 'Memory Saver'],
  ]) assert.equal(match(claim, excerpt), 'exact', `${claim} <= ${excerpt}`);
});

test('a plain "pehle" or "pehla" step is not a first-ever claim', () => {
  assert.equal(match('Pehle Memory Saver on karo', 'Memory Saver'), 'exact');
  assert.equal(match('Sabse pehle Memory Saver on karo', 'Memory Saver'), 'exact');
});
