// Hinglish lines must sound finished when spoken: the verb comes last in Hindi, so a line that
// stops on a noun sounds like a caption. Questions and short spoken replies are fine.
import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers.js';
import { spokenCheck, unfinished, unfinishedLines } from '../src/qc/spoken.js';

const pkg = (narrations, language = 'hinglish') => ({ language, scenes: narrations.map((narration) => ({ narration })) });

test('verbless and trailing lines are flagged', () => {
  assert.equal(unfinished('Ek setting, aur ye jhanjhat hamesha ke liye khatam.'), 'has no verb');
  assert.equal(unfinished('MCQ exam jaisa.'), 'has no verb');
  assert.equal(unfinished('Toh teen checks.'), 'has no verb');
  assert.match(unfinished('Settings kholo, phir Personalization.'), /trails off .*phir Personalization/);
  assert.match(unfinished('Indian examples do, simple English mein, chhote answers.'), /trails off .*chhote answers/);
  assert.match(unfinished('Khaali chhodo, zero.'), /trails off/);
  assert.match(unfinished('Guess karo, kabhi kabhi marks.'), /trails off/);
});

test('complete spoken lines pass', () => {
  for (const line of [
    'Iska naam hai Custom Instructions.',
    'Aur ye free plan mein bhi milta hai.',
    'Customization on karo, aur box mein apne baare mein likho.',
    'Ab har nayi chat pehle se jaanti hai ki tum kaun ho.',
    'Ek baar likho, har chat mein kaam aayega.',
    'End mein 3 checks bataunga.',
    'Settings kholo, wahan Personalization milega.',
    'Short aur professional, har model ke liye alag matlab rakhte hain.',
    'Isliye Google Lens se original source dhoondho.',
    'Save kar lo.',
    'Ye notes ab tumhara test lenge.',
    'Phir Studio mein Audio Overview dabao.',
    'Woh tumhe sahi answer dega.',
    'Screen pe ek popup nikla.',
    'Phone haath se gira.',
    'Sabse pehle call kaato.',
  ]) assert.equal(unfinished(line), null, line);
});

test('a package without scenes or narration does not crash', () => {
  assert.deepEqual(unfinishedLines({ language: 'hinglish' }), []);
  assert.deepEqual(unfinishedLines({ language: 'hinglish', scenes: [{}] }), []);
});

test('whole English sentences are left to English grammar', () => {
  assert.equal(unfinished('Hello guys, this is Gaurav.'), null);
  assert.equal(unfinished('So we started a new channel for AI.'), null);
  // A Hinglish fragment with an English word is still judged.
  assert.equal(unfinished('Kuch minute mein tumhare notes ka podcast ready.'), 'has no verb');
});

test('questions and short spoken replies are not flagged', () => {
  assert.equal(unfinished('ChatGPT ko har baar apna intro dete ho?'), null);
  assert.equal(unfinished('Toh photo asli?'), null);
  assert.equal(unfinished('Bas.'), null);
  assert.equal(unfinished('Zaroori nahi.'), null);
  assert.equal(unfinished('Bas itna hi.'), null);
});

test('a decimal point or a short form ends no sentence (18 Oct 2026: "Iska naam LTX 2." was flagged)', () => {
  assert.deepEqual(unfinishedLines(pkg([
    'Iska naam hai LTX 2.5, aur ye free hai.',
    'Company kehti hai ki 10 second ki clip 6.8 second mein banti hai.',
    'Raat mein ye ƒ1.8 pe khulta hai.',
    'GPT vs. Claude mein farak dekho.',
  ])), []);
  // Each whole sentence is still judged on its own.
  const [line] = unfinishedLines(pkg(['Ye LTX 2.5 hai. Aur ye Astra se 2.5 guna sasta.']));
  assert.equal(line.sentence, 'Aur ye Astra se 2.5 guna sasta.');
  assert.equal(line.reason, 'has no verb');
});

test('the check lists scene numbers and stays advice', () => {
  const lines = unfinishedLines(pkg(['Ruko. Ek setting, aur ye jhanjhat khatam.', 'Settings kholo, phir Personalization.']));
  assert.deepEqual(lines.map((l) => l.scene), [1, 2]);
  const r = spokenCheck(pkg(['Ruko. Ek setting, aur ye jhanjhat khatam.']));
  assert.equal(r.status, 'warn');
  assert.match(r.detail, /scene 1: "Ek setting, aur ye jhanjhat khatam\." has no verb/);
  assert.match(r.fix, /end on the verb/);
  assert.equal(spokenCheck(pkg(['Settings kholo, wahan Personalization milega.'])).status, 'pass');
});

test('other languages are not judged by Hindi grammar', () => {
  assert.equal(spokenCheck(pkg(['Short answers.'], 'en')), null);
});
