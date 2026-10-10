// Hinglish scripts must sound like him talking, not like generated text. The patterns come from
// his 8 Oct takes: the lines he stumbled on or rephrased were the script's set formulas ("Ye bug
// nahi hai, ye … hai", "Par twist ye hai", "sirf jawab nahi dete"); the lines he added himself
// ("Actually…", "Because security concern to hai.", "Theek hai?") sounded natural.
import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers.js';
import { aiTells } from '../src/qc/human-writing.js';
import { rhythm, rhythmCheck } from '../src/qc/spoken.js';

const tellsIn = (line) => aiTells([['narration', line]], [], { hinglish: true }).map((t) => t.phrase.toLowerCase());

test('set Hinglish formulas are flagged', () => {
  for (const line of [
    'Ye bug nahi hai, ye ek memory limit hai.',
    'Ye bug nahi hai, iski memory ki limit hai.',
    'Ye bug nahi, memory ki limit hai.',
    'Ye agents hain, jo sirf jawab nahi dete, kaam karte hain.',
    'Par twist ye hai, trust abhi kam hai.',
    'Fix simple hai: AI se poori chat ka summary maango.',
    'Pehla check: / call kaato, aur saved number pe wapas call karo.',
    'Is limit ko context window kehte hain.',
    'Teesra check: jaldi aur darr, scam ki pehchaan hai.',
    'Ye feature tumhara game badal dega.',
  ]) assert.ok(tellsIn(line).length, line);
});

test('his own natural lines are not flagged', () => {
  for (const line of [
    'Actually, AI ek baar mein limited text padh sakta hai.',
    'Isko bolte hain context window.',
    'Because security concern to hai.',
    'Theek hai?',
    'Muse launch ke time sirf US mein tha.',
    'Ye abhi US mein hai, India mein nahi.',
    'Ye feature 9:30 baje live hoga.',
    'Mujhe batao, aap AI se shopping karwaoge?',
    'Aur India mein kya scene hai?',
    'Paise bhejne ki jaldi nahi, pehle saved number pe call karo.',
    'Usko copy karke aap nayi chat open karo, usmein paste karo.',
  ]) assert.deepEqual(tellsIn(line), [], line);
});

test('Hinglish formulas are checked only for Hinglish narration', () => {
  assert.deepEqual(aiTells([['narration', 'Fix simple hai: AI se summary maango.']]), []);
  assert.deepEqual(aiTells([['YouTube description', 'Fix simple hai: AI se summary maango.']], [], { hinglish: true }), []);
});

const pkg = (narrations, language = 'hinglish') => ({ language, scenes: narrations.map((narration) => ({ narration })) });
// Script C as written on 7 Oct: every sentence 7–14 words.
const SCRIPT_C = [
  'Lambi chat mein AI pichhli baatein bhool jaata hai? Ye bug nahi hai, iski memory ki limit hai. Wajah aur ek simple fix, abhi samjhata hoon.',
  'AI ek baar mein limited text hi padh sakta hai. Is limit ko context window kehte hain. Chat lambi hui, to purani baatein peeche chhoot jaati hain. Aur limit ke andar bhi, beech ki details pe aksar dhyan kam jaata hai.',
  'Fix simple hai, AI se poori chat ka summary maango. Phir nayi chat kholo, aur wo summary paste karo. Ab AI fresh hai, aur zaroori baatein bhi yaad hain.',
  'Tumhari sabse lambi AI chat kitne messages ki hai? Comment mein apna number likho, dekhte hain.',
];
// The way he said the same thing on camera (lightly cleaned).
const HIS_TAKE = [
  'Lambi chat mein AI pichhli baatein bhool jaata hai. Aur iska simple sa solution hai.',
  'Actually, AI ek baar mein limited text padh sakta hai. Isko bolte hain context window. Isi ki wajah se ye problem aati hai. Theek hai?',
  'To jaise chat lambi hoti hai, to wo beech ki cheezein bhool jaata hai. To aap us chat ka ek summary maango, wo upar ki poori chat padhega aur jo bhi aapne input diye hain, sab summarize kar dega. Usko copy karo, nayi chat kholo, paste karo. Bas.',
  'Ye problem sabhi face karte hain, aap bhi karte honge, to comment mein batao. Thank you!',
];

test('rhythm: every line the same length sounds read, varied lines sound said', () => {
  assert.ok(rhythm(pkg(SCRIPT_C)).cv < 0.3, `script C cv ${rhythm(pkg(SCRIPT_C)).cv}`);
  assert.equal(rhythmCheck(pkg(SCRIPT_C)).status, 'warn');
  assert.match(rhythmCheck(pkg(SCRIPT_C)).detail, /words/);
  assert.ok(rhythm(pkg(HIS_TAKE)).cv >= 0.3, `his take cv ${rhythm(pkg(HIS_TAKE)).cv}`);
  assert.equal(rhythmCheck(pkg(HIS_TAKE)).status, 'pass');
});

test('rhythm: short scripts and other languages are not judged', () => {
  assert.equal(rhythmCheck(pkg(['Ek line hai.', 'Doosri line hai.'])), null);
  assert.equal(rhythmCheck(pkg(SCRIPT_C, 'en')), null);
  assert.equal(rhythmCheck({ language: 'hinglish' }), null);
});
