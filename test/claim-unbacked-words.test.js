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

test('other forms of the same words are caught too', () => {
  for (const [claim, excerpt] of [
    ['Chrome deleted your history', 'Chrome shows your history'],
    ['Chrome is deleting your history', 'Chrome shows your history'],
    ['Muse Video 2 guarantees HD videos', 'Muse Video 2 HD videos'],
    ['Muse Video 2 first-ever video model', 'Muse Video 2 video model'],
    ['Muse Video 2 pehli bar aaya', 'Muse Video 2'],
    ['Muse Video 2 duniya ka pehla video model', 'Muse Video 2 video model'],
    ['Muse Video 2 sabse pehla video model', 'Muse Video 2 video model'],
    ['Muse Video 2 bina paise ke videos banata hai', 'Muse Video 2 makes videos'],
    ['Muse Video 2 free hai', 'Feel free to try Muse Video 2'],
    ['Muse Video 2 best model hai', 'Muse Video 2 is our cheapest model'],
    ['Chrome history delete karta hai', 'Chrome shows a clear view of your history'],
    ["Muse Video 2 world's first video model hai", 'Muse Video 2 video model'],
  ]) assert.equal(match(claim, excerpt), 'review', `${claim} <= ${excerpt}`);
});

test('plain translations of "sabse" and "first" still pass', () => {
  for (const [claim, excerpt] of [
    ['Sabse pahle Memory Saver on karo', 'Memory Saver'],
    ['Muse Video 2 sabse naya model hai', 'Muse Video 2 is our latest model.'],
    ['Muse Video 2 sabse bada model hai', 'Muse Video 2 is our largest model.'],
    ['Sabse pehli setting Memory Saver hai', 'The first setting is Memory Saver.'],
    ['Chrome history delete karta hai', 'In Chrome, clear your browsing history.'],
    ['Chrome cookies delete karta hai', 'In Chrome, clear cookies.'],
    ['Chrome search history delete karta hai', 'In Chrome, clear search history.'],
    ['Feel free to try Muse Video 2', 'Feel free to try Muse Video 2'],
  ]) assert.equal(match(claim, excerpt), 'exact', `${claim} <= ${excerpt}`);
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

test('a word that only looks like the selling word does not back it', () => {
  for (const [claim, excerpt] of [
    ['YouTube Premium free hai', 'YouTube Premium is ad-free.'],
    ['YouTube Premium free hai', 'YouTube Premium is ad\u2011free.'],
    ['YouTube Premium free hai', 'YouTube Premium is free of ads.'],
    ['Chrome Memory Saver free hai', 'Chrome Memory Saver frees up memory.'],
    ['Chrome Memory Saver free hai', 'Chrome Memory Saver helps free up memory.'],
    ['Muse Video 2 free hai', 'Muse Video 2 offers a free trial.'],
    ['Muse Video 2 free hai', 'Muse Video 2 offers a free 30-day trial.'],
    ['Muse Video 2 ad-free hai', 'Muse Video 2 is free.'],
    ['Muse Video 2 best model hai', 'Muse Video 2 model is at the top right of the menu.'],
    ['Muse Video 2 best model hai', 'Muse Video 2 model is in the top bar.'],
    ['Muse Video 2 best model hai', 'Muse Video 2 model is in the top-left corner.'],
    ['Muse Video 2 sabse sasta model hai', 'Muse Video 2 is our largest model.'],
    ['Muse Video 2 sabse sasta model hai', 'Muse Video 2 is our lowest latency model.'],
    ['Muse Video 2 sabse tez hai', 'Muse Video 2 makes clips of at most 30 seconds.'],
    ['Muse Video 2 sabse zyada clips banata hai', 'Muse Video 2 makes at most 30 clips.'],
    ['Muse Video 2 sabse naya aur sabse sasta model hai', 'Muse Video 2 is our latest model.'],
  ]) assert.equal(match(claim, excerpt), 'review', `${claim} <= ${excerpt}`);
});

test('the same meaning in its own words still passes', () => {
  for (const [claim, excerpt] of [
    ['YouTube Premium ad-free hai', 'YouTube Premium is ad-free.'],
    ['Muse Video 2 free trial deta hai', 'Muse Video 2 offers a free trial.'],
    ['Muse Video 2 free hai', 'Muse Video 2 is free, and so is the free trial.'],
    ['Chrome memory free karta hai', 'Chrome helps free up memory.'],
    ['Muse Video 2 best model hai', 'Muse Video 2 is our top model.'],
    ['Muse Video 2 sabse sasta model hai', 'Muse Video 2 is our cheapest model.'],
    ['Muse Video 2 sabse chhota model hai', 'Muse Video 2 is our smallest model.'],
    ['Muse Video 2 sabse sasta model hai', 'Muse Video 2 is our lowest-price model.'],
    ['Muse Video 2 sabse tez model hai', 'Muse Video 2 sabse tez model hai'],
  ]) assert.equal(match(claim, excerpt), 'exact', `${claim} <= ${excerpt}`);
});
