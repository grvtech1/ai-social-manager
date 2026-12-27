// What one script line has to show in 3D (src/reels/what-to-show.js): a proven number, a real object, a name, or nothing. Pure. Made-up lines only.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { OBJECT_IDS } from '../src/reels/engine/lib/object-pick.mjs';
import { NOTHING, isWeak, objectName, showSentence, titleWord, whatToShow } from '../src/reels/what-to-show.js';

const show = (narration, more = {}) => whatToShow({ narration, ...more });

test('a line that names a thing shows that thing, and says which word asked for it', () => {
  assert.deepEqual(show('Aaj deadline hai, sab bhejo.'), { action: 'object', object: 'alarm_clock_01', word: null, why: 'Alarm clock, because you say: deadline.' });
  assert.deepEqual(show('Har bill ka paisa bachao.'), { action: 'object', object: 'CashRegister_01', word: null, why: 'Cash register, because you say: bill, paisa.' });
});

// Words said every day without meaning the thing: each sentence has one object keyword and nothing to draw.
const EVERYDAY = [
  'Theek hai, ab dekho', 'Neeche scroll down karo', 'Is time', 'In order to',
  'ek minute ruko', 'us waqt samajh nahi aaya', 'phone slow hai', 'thodi der mein', 'urgent padho', 'second option lo',
  'is video ko save karo', 'yeh reel dekho', 'call recording band karo', 'YouTube pe dekhiye', 'social media chhodo', 'channel subscribe karo',
  'salary ka package', 'aaj naya release', 'naya loyalty program', 'EMI ki installment bharo', 'status update dena', 'plan upgrade karo',
  'exam mein fail', 'typing error', 'broken heart', 'subah ka alarm', 'notification band rakho', 'viral fever', 'job mein promotion', 'meri awaaz',
  'kharcha track karo', 'woh monitor karta hai', 'thanks for watching', 'gaon ke log aur logs', 'tax audit',
  'ek hi raasta hai', 'main lost tha', 'north India', 'samajh lo', 'koi idea nahi', 'account hack ho gaya', 'sochna padega',
  'safe side pe', 'apni aadat sudharo', 'free workshop join karo', 'desk setup', 'career build karo', 'kal fix karte hain',
  'cheat sheet', 'fake smile', 'app store kholo', 'pay attention', '500 ka note', 'doc ke paas jao', 'record tod diya', 'present sir', 'phone preview',
  'screen ko slide karo', 'privacy setting on karo', 'meri fitness journey', 'is app ke creator ne',
  'log reports ginte hain', 'kisi se bhi chatgpt ki baat',
];

test('a word said every day brings no object on its own', () => {
  for (const narration of EVERYDAY) assert.equal(show(narration)?.object ?? null, null, narration);
});

test('a weak word alone never brings an object, and two weak words together do not either', () => {
  for (const word of ['app', 'code', 'link', 'click', 'catch', 'demo', 'story', 'project', 'smart', 'plan', 'guide', 'form', 'file', 'jaldi', 'fast', 'theek', 'down', 'time', 'order']) {
    assert.ok(isWeak(word), word);
    assert.equal(show(`yeh ${word} dekho`), null, word);
  }
  for (const narration of ['link pe click karo', 'yeh app install karo', 'video record karo', 'yeh app jaldi try karo']) assert.equal(show(narration), null, narration);
});

test('a weak word counts beside a telling word of the same object, and only the telling word is quoted', () => {
  assert.deepEqual([show('isko theek karne ka tool').object, show('isko theek karne ka tool').why], ['metal_tool_chest', 'Tool chest, because you say: tool.']);
  assert.equal(show('scam wala link').object, 'mousetrap');
  assert.equal(show('time pe deadline').object, 'alarm_clock_01');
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
  assert.equal(objectName('CashRegister_01'), 'cash register');
  assert.equal(objectName(null), '');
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
    'Subah 9:20 AM IST se band hai',
    'neeche Sources dikhata hai, ek Source kholo',
    'profile mein Contact info kholo',
    'Jab Hugging Face par dekho',
    'Sabse pehle Super aayega',
    'phir woh bola, Haan',
    'apna Email kholo aur US mein dekho',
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
  assert.equal(NOTHING, 'No object or name to show in 3D.'); // a proven number or Repair can still be made: it must not say "nothing"
});

test('the answer is frozen', () => {
  assert.ok(Object.isFrozen(show('Aaj deadline hai.')));
  assert.ok(Object.isFrozen(show('apna UPI kholo')));
});

test('a chatbot named in the line is shown by its name, not as a laptop', () => {
  const shown = show('Aapko ChatGPT ke Thinking ka matlab pata hai?');
  assert.deepEqual([shown.action, shown.word, shown.object], ['word', 'CHATGPT', null]);
});
