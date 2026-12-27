// What one script line has to show in 3D (src/reels/what-to-show.js): a proven number, a real object, a name, or nothing. Pure. Made-up lines only.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { OBJECT_IDS } from '../src/reels/engine/lib/object-pick.mjs';
import { NOTHING, WEAK_WORDS, showSentence, titleWord, whatToShow } from '../src/reels/what-to-show.js';

const show = (narration, more = {}) => whatToShow({ narration, ...more });

test('a line that names a thing shows that thing, and says which word asked for it', () => {
  assert.deepEqual(show('Aaj deadline hai, sab bhejo.'), { action: 'object', object: 'alarm_clock_01', word: null, why: 'Alarm clock, because you say: deadline.' });
  assert.deepEqual(show('Har bill ka paisa bachao.'), { action: 'object', object: 'CashRegister_01', word: null, why: 'Cash register, because you say: bill, paisa.' });
});

test('a weak word alone never brings an object', () => {
  for (const word of ['app', 'code', 'link', 'click', 'catch', 'demo', 'story', 'project', 'smart', 'plan', 'guide', 'form', 'file', 'jaldi', 'fast']) {
    assert.ok(WEAK_WORDS.has(word), word);
    assert.equal(show(`yeh ${word} dekho`), null, word);
  }
  assert.equal(show('yeh app jaldi try karo, link niche hai'), null, 'several weak words are still weak');
});

test('a weak object is skipped and the next object of the line is taken', () => {
  assert.equal(show('is app se bill banao').object, 'CashRegister_01');
  assert.equal(show('yeh smart password rakho').object, 'kite_shield');
  assert.equal(show('jaldi karo, deadline aaj hai').why, 'Alarm clock, because you say: deadline.', 'the weak word is not quoted');
});

test('only an object whose model is on this PC is offered', () => {
  assert.equal(show('Aaj deadline hai.', { objects: [] }), null);
  assert.equal(show('deadline se pehle bill bharo', { objects: ['CashRegister_01'] }).object, 'CashRegister_01');
  assert.equal(show('Aaj UPI ki deadline hai.', { objects: [] }).word, 'UPI');
});

test('every object the picker knows has a plain name', () => {
  for (const id of OBJECT_IDS) assert.doesNotMatch(showSentence({ action: 'object', object: id, words: ['x'] }), /_|undefined|\d/, id);
});

test('a name the script writes as a name is the title word', () => {
  for (const [narration, word] of [
    ['kal se WhatsApp pe bhejo', 'WHATSAPP'],
    ['apna UPI kholo', 'UPI'],
    ['yeh kaam Gemini se karo', 'GEMINI'],
    ['Claude ko seedha bolo', 'CLAUDE'],
    ['sab iPhone wale suno', 'IPHONE'],
    ["yahan Google's naya tareeka hai", 'GOOGLE'],
    ['OTP kisi ko mat do', 'OTP'],
  ]) {
    assert.equal(titleWord(narration), word, narration);
    assert.deepEqual(show(narration), { action: 'word', object: null, word, why: `The word ${word} in 3D letters, because you say it.` }, narration);
  }
});

test('a written product name beats capitals, and capitals beat a plain capital word', () => {
  assert.equal(titleWord('yeh Jupiter aur UPI aur PhonePe dekho'), 'PHONEPE');
  assert.equal(titleWord('yeh Jupiter aur UPI dekho'), 'UPI');
  assert.equal(titleWord('yeh Jupiter dekho'), 'JUPITER');
});

test('a filler word is never a title word', () => {
  for (const narration of [
    'lagbhag har mushkil kaam aasan hai',
    'Chaliye dekhte hain. Aapko kya karna hai?',
    'yeh AI hai, AI se karein',
    'BILKUL MAT karo, yeh FREE nahi hai',
    'ab Settings mein jao',
    'BAS EK KAAM KARO',
    'Instagram pe Kubernetes', // longer than 8 letters: a word is never cut
    'GPT4 se 10x aur 90% tez', // the engine shows no digit in 3D letters: a number on screen needs its source
    'नमस्ते दोस्तों',
    '',
  ]) assert.equal(titleWord(narration), null, narration);
  for (const bad of [undefined, null, 5, '']) assert.equal(whatToShow({ narration: bad }), null);
  assert.equal(whatToShow(), null);
});

test('the ladder: a proven number first, then an object, then a name, else nothing', () => {
  const narration = 'UPI ki deadline aaj hai';
  assert.equal(show(narration, { number: { type: 'gauge' } }).action, 'gauge');
  assert.equal(show(narration, { number: { type: 'compare' } }).action, 'compare');
  assert.equal(show(narration).action, 'object');
  assert.equal(show(narration, { objects: [] }).action, 'word');
  assert.equal(show('bas itna hi', { objects: [] }), null);
  assert.equal(NOTHING, 'Nothing to show in 3D for this line.');
});

test('the answer is frozen', () => {
  assert.ok(Object.isFrozen(show('Aaj deadline hai.')));
  assert.ok(Object.isFrozen(show('apna UPI kholo')));
});
