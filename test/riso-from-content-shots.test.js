// src/riso/from-content/shots.js: the timeline -> shots (at most two a line), each with a role, and where things land.
import './env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { timelineOf } from './riso-from-content.helpers.js';

const { shotPlan, landing, payoff, screenWords, numberIn } = await import('../src/riso/from-content/shots.js');
const LONG = 'Pehli trick expert bano. Isse jawab zyada sahi aata hai kya?';

test('shotPlan: every line has a shot; a long line has two, cut at its sentence end; the first starts at 0, the last ends with the reel', () => {
  const tl = timelineOf(['Aap ChatGPT use karte ho?', LONG, 'Comment mein batao aap.']);
  const shots = shotPlan(tl);
  assert.deepEqual(shots.map((s) => s.id), ['1a', '2a', '2b', '3a']);
  assert.equal(shots[2].cut, '^Isse$');
  assert.deepEqual(shots[1].words.map((w) => w.w), ['Pehli', 'trick', 'expert', 'bano.']);
  assert.equal(shots[0].s, 0);
  assert.equal(shots.at(-1).e, tl.dur);
  for (const [i, s] of shots.entries()) if (i) assert.equal(s.s, shots[i - 1].e, 'no gap between shots');
  for (const s of shots) assert.ok(Math.abs(s.s / 0.2 - Math.round(s.s / 0.2)) < 1e-6, 'cuts sit on the engine grid');
});

test('shotPlan: no sentence end: the cut is at a comma, else near the middle; never on a word the line has said before', () => {
  assert.equal(shotPlan(timelineOf(['ek do teen chaar, paanch chhe saat aath nau das']))[1].cut, '^paanch$');
  const same = shotPlan(timelineOf(['ek do ek do ek do ek do ek do']));
  assert.equal(same.length, 1, 'no word can name the cut: one shot');
});

test('shotPlan: a word with regex characters is escaped, so it can only name itself', () => {
  const shots = shotPlan(timelineOf(['ek do teen chaar. (C++) kya hai bhai bata do', 'bas itna hi hai.']));
  assert.equal(shots[1].cut, String.raw`^\(C\+\+\)$`);
  assert.ok(new RegExp(shots[1].cut, 'i').test('(C++)'));
});

test('shotPlan: the roles are the code\'s: opener first, ending last, a close question card about every 10 s', () => {
  const shots = shotPlan(timelineOf(Array.from({ length: 12 }, (_, i) => `line${i} ek${i} do${i} teen${i} chaar${i}`)));
  assert.equal(shots[0].role, 'opener');
  assert.equal(shots.at(-1).role, 'ending');
  const close = shots.filter((s) => s.role === 'close').map((s) => s.s);
  assert.ok(close.length >= 2);
  for (const [i, t] of close.entries()) assert.ok(t - (i ? close[i - 1] : 0) >= 9 && t - (i ? close[i - 1] : 0) < 13, `${t}`);
});

test('shotPlan: one counter at most, on a number that is said at 55-75 % of the reel; none is invented', () => {
  const body = (n) => Array.from({ length: 10 }, (_, i) => (i === n ? 'isse aapka 40% time bach jaata hai' : `line${i} ek${i} do${i} teen${i} chaar${i} paanch${i}`));
  const at = (n) => shotPlan(timelineOf(body(n))).filter((s) => s.role === 'number');
  assert.equal(at(6).length, 1);
  assert.equal(at(6)[0].number.value, 40);
  assert.equal(at(6)[0].number.suffix, '%');
  assert.equal(at(2).length, 0, 'said too early');
  assert.equal(shotPlan(timelineOf(body(-1))).filter((s) => s.role === 'number').length, 0);
});

test('numberIn: numbers as they are written; a year or a word is not one', () => {
  assert.deepEqual(numberIn('₹1,500,'), { prefix: '₹', value: 1500, decimals: 0, suffix: '' });
  assert.deepEqual(numberIn('3.5x'), { prefix: '', value: 3.5, decimals: 1, suffix: 'x' });
  for (const w of ['2026', 'GPT-4', 'ek', '1', '1.2.3', '']) assert.equal(numberIn(w), null, w);
});

const shot = { id: '2a', s: 2, e: 6, words: [{ w: 'ek', t: 2.2, key: '^ek$' }, { w: 'do', t: 3, key: '^do$' }, { w: 'ek', t: 3.6, key: null }, { w: 'teen,', t: 4, key: '^teen,$' }, { w: 'chaar', t: 5.8, key: '^chaar$' }] };
test('landing: on the word asked for; one said too late moves to an earlier word so it is read before the cut', () => {
  assert.deepEqual(landing(shot, 'Teen', 0.5), { word: '^teen,$' });
  assert.deepEqual(landing(shot, 'chaar', 0.5), { word: '^teen,$' });
  assert.deepEqual(landing(shot, 'not said', 0.5), { word: '^ek$' });
  assert.deepEqual(landing(shot, 'teen', 1.6), { word: '^do$' });
  assert.deepEqual(landing(shot, 'teen', 9), { start: 0.1 }, 'no word is early enough: at the cut');
});
test('payoff: the second moment of a drawing comes on a later word, with time to see both', () => {
  assert.deepEqual(payoff(shot, { word: '^ek$' }), { word: '^do$' });
  assert.deepEqual(payoff(shot, { word: '^do$' }), { word: '^teen,$' }, 'a word said twice in the line cannot be named');
  assert.equal(payoff(shot, { word: '^teen,$' }), null, 'too close to the cut to be seen');
  assert.deepEqual(payoff(shot, { start: 0 }), { word: '^do$' }, 'not in the same blink as the first');
  assert.deepEqual(payoff(shot, { start: 0.5 }), { word: '^teen,$' }, 'the engine counts from the first word (2.2 s), not from the cut (2 s)');
});
test('landing: the second thing of a shot lands after the first', () => {
  assert.deepEqual(landing(shot, 'ek', 0.3, { after: '^ek$' }), { word: '^do$' });
});

test('screenWords: the words of the line in the line\'s own spelling; anything the line does not say in a row is refused', () => {
  const line = 'Isse jawab "zyada sahi" aata hai kya? Nahi.';
  assert.equal(screenWords(line, 'JAWAB zyada'), 'jawab "zyada'.replace('"', ''));
  assert.equal(screenWords(line, 'aata hai kya'), 'aata hai kya?');
  assert.equal(screenWords(line, 'sahi jawab'), null, 'not in a row');
  assert.equal(screenWords(line, '99% sahi'), null);
  assert.equal(screenWords(line, '  ?! '), null);
});

test('shotPlan: the last line is cut only where it asks for a comment, so the comment card has the end to itself', () => {
  assert.deepEqual(shotPlan(timelineOf(['ek do teen.', 'Aap kaunsi trick use karte ho? Comment mein likho aap abhi.'])).map((x) => x.cut), [undefined, undefined, '^Comment$']);
  assert.equal(shotPlan(timelineOf(['ek do teen.', 'Comment mein ek do ya teen likho. Aur save bhi kar lo.'])).length, 2);
});
