// How the offline model is asked for Hindi and Hinglish (src/media/asr-recipe.js): the windows it hears, on made-up sound levels,
// and the guard against its own hint. No model and no sound file.
import test from 'node:test';
import assert from 'node:assert/strict';
import { HINT, hearingWindows, withoutEcho } from '../src/media/asr-recipe.js';

const VOICE = -20;
const PAUSE = -60;
/** 10 ms levels from [seconds, dB] pieces. */
const sound = (...pieces) => Float32Array.from(pieces.flatMap(([seconds, db]) => Array(Math.round(seconds * 100)).fill(db)));

test('a short take is one window; so is one of exactly the longest length', () => {
  assert.deepEqual(hearingWindows(sound([3, VOICE])), [[0, 3]]);
  assert.deepEqual(hearingWindows(sound([28, VOICE])), [[0, 28]]);
});

test('a window ends in the middle of the longest pause between 10 and 28 s after its start', () => {
  // pauses: 5 s (too early), 12 to 12.3 s, 20 to 21 s (the longest that counts), 26 to 26.4 s
  const levels = sound([5, VOICE], [2, PAUSE], [5, VOICE], [0.3, PAUSE], [7.7, VOICE], [1, PAUSE], [5, VOICE], [0.4, PAUSE], [10, VOICE]);
  assert.deepEqual(hearingWindows(levels), [[0, 20.5], [20.5, 36.4]]);
});

test('no pause at all: windows of 28 s, one after another', () => {
  assert.deepEqual(hearingWindows(sound([60, VOICE])), [[0, 28], [28, 56], [56, 60]]);
});

test('a pause shorter than a quarter of a second is not one', () => {
  assert.deepEqual(hearingWindows(sound([15, VOICE], [0.2, PAUSE], [20, VOICE])), [[0, 28], [28, 35.2]]);
});

test('one long silence: the window without his voice is left out, for the model would write its hint there; no word is cut in two', () => {
  const windows = hearingWindows(sound([5, VOICE], [95, PAUSE], [10, VOICE]));
  assert.deepEqual(windows.at(0)[0], 0);
  assert.equal(windows.length, 2, JSON.stringify(windows));
  assert.ok(windows[1][0] > 5 && windows[1][0] <= 100 && windows[1][1] === 110, 'his last ten seconds stand in one window');
});

test('nothing but silence, or a sound too short to be a word: no window', () => {
  assert.deepEqual(hearingWindows(sound([40, PAUSE])), []);
  assert.deepEqual(hearingWindows(sound([10, PAUSE], [0.3, VOICE], [10, PAUSE])), []);
  assert.deepEqual(hearingWindows(new Float32Array(0)), []);
});

test('a softly recorded take keeps all its windows: his voice is measured against the take itself, not against a loud one', () => {
  const soft = -41;
  assert.deepEqual(hearingWindows(sound([20, soft], [1, -70], [20, soft])), [[0, 20.5], [20.5, 41]]);
  assert.equal(texts(withoutEcho(said('kya aapko pata hai'), sound([10, soft]))), 'kya aapko pata hai');
  // Room sound alone is no voice, however even it is.
  assert.deepEqual(hearingWindows(sound([40, -56])), []);
});

test('a take of 20 minutes: windows of at most 28 s that follow each other to the end, each cut in a pause', () => {
  const levels = sound(...Array.from({ length: 200 }, () => [[5.5, VOICE], [0.5, PAUSE]]).flat());
  const windows = hearingWindows(levels);
  assert.equal(windows[0][0], 0);
  assert.equal(windows.at(-1)[1], 1200);
  windows.forEach(([from, to], i) => {
    assert.ok(to - from <= 28 && to > from);
    if (i) assert.equal(from, windows[i - 1][1]);
    if (i) assert.equal(levels[Math.round(from * 100)], PAUSE, `${from} is in a pause`);
  });
});

const said = (text, at = 0) => text.split(' ').map((t, i) => ({ text: t, start: at + i * 0.3, end: at + i * 0.3 + 0.25 }));
const texts = (words) => words.map((w) => w.text).join(' ');

test('the hint coming back as text is dropped: a long run anywhere, a run of four to seven words only where nobody speaks', () => {
  const echo = HINT.split(' ').slice(0, 9).join(' ');
  const loud = sound([10, VOICE]);
  const silent = sound([10, PAUSE]);
  assert.equal(texts(withoutEcho([...said('aaj dukaan', 0), ...said(echo, 1), ...said('band hai', 5)], loud)), 'aaj dukaan band hai');
  // "Kya aapko pata hai" is something he may well say himself: with his voice under it, it stays.
  const his = [...said('kya aapko pata hai', 0), ...said('dukaan band hai', 2)];
  assert.equal(texts(withoutEcho(his, loud)), 'kya aapko pata hai dukaan band hai');
  assert.equal(texts(withoutEcho(his, silent)), 'dukaan band hai');
});

test('the same few words round and round are the model going in a circle, never his words: they are dropped, also with his voice under them', () => {
  const loud = sound([30, VOICE]);
  const circle = 'Kya aapko Ye aapko pata hai? hai? pata ye aapko pata hai? ye aapko hai? aapko pata ye pata ye'; // 28 Dec 2026, over 14 s of other words
  assert.equal(texts(withoutEcho([...said('street pe kisi ko dekha.', 0), ...said(circle, 2), ...said('Ab dukaan band hai', 12)], loud)), 'street pe kisi ko dekha. Ab dukaan band hai');
  assert.equal(texts(withoutEcho([...said('dukaan', 0), ...said(Array(14).fill('aur').join(' '), 2)], loud)), 'dukaan');
  // What people do say: a start tried again, a word said over and over, a list.
  for (const his of ['ye ye wo ye wo aise form likh ke submit kar deta hai', 'nahi nahi nahi nahi nahi bhai aisa nahi hota', 'pehla step ye hai dusra step ye hai teesra step ye hai aur bas ho gaya']) {
    assert.equal(texts(withoutEcho(said(his), loud)), his);
  }
});

test('three words of the hint, or the same words in another order, are his', () => {
  const silent = sound([10, PAUSE]);
  assert.equal(texts(withoutEcho(said('aapko pata hai dukaan'), silent)), 'aapko pata hai dukaan');
  assert.equal(texts(withoutEcho(said('hai pata aapko kya'), silent)), 'hai pata aapko kya');
  assert.deepEqual(withoutEcho([], silent), []);
});
