// The First edit (src/edit/first-edit.js): every sentence of all his takes is 'in', 'out' or 'ask'. A sentence leaves
// by itself only if a telling that stays says it again, or it is only filler; the model's answer can only ask. Made-up
// sentences only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { firstEdit, sentencesOfTakes } from '../src/edit/first-edit.js';
import { missed, take } from './first-edit-helpers.js';

const BILL = 'dukaan ka invoice printer se nikalta hai';
const CARE = 'रोज़ सुबह दुकान खोलकर printer साफ़ करो';
const MONEY = 'grahak ko paisa wapas turant milta';
const states = (edit) => edit.lines.map((l) => l.state);
const run = (takes, answer = null) => firstEdit({ takes, answer });
const keep = { use: true, reason: null, sameAs: null };
const no = (reason, sameAs = null) => ({ use: false, reason, sameAs });

test('sentences come from the app\'s own splitter, take by take, in the order he said them', () => {
  const list = sentencesOfTakes([take('a', [BILL, CARE]), take('b', [MONEY])]);
  assert.deepEqual(list.map((s) => [s.takeId, s.firstWord]), [['a', 0], ['a', 7], ['b', 0]]);
  assert.equal(list[0].text, `${BILL}.`);
});

test('a sentence said again leaves, and names the line that says it', () => {
  const edit = run([take('a', [BILL]), take('b', [BILL])]);
  assert.deepEqual(states(edit), ['out', 'in']);
  assert.deepEqual([edit.lines[0].why, edit.lines[0].like], ['again', 1]);
  assert.deepEqual([edit.lines[0].takeId, edit.lines[1].takeId], ['a', 'b']);
  assert.deepEqual(edit.groups, [[0, 1]]);
});

for (const [name, first, second] of [
  ['a number', 'dukaan ka invoice 900 rupaye printer se nikalta', 'dukaan ka invoice 500 rupaye printer se nikalta'],
  ['a decimal', 'dukaan ka kharcha 4.5 lakh saal ka hota', 'dukaan ka kharcha 45 lakh saal ka hota'],
  ['a number written as a word', 'दुकान पर बारह लोग रोज़ सामान लेने आते', 'दुकान पर तेरह लोग रोज़ सामान लेने आते'],
  ['a "not"', 'dukaan ka invoice printer se nikalta hai', 'dukaan ka invoice printer se nahi nikalta hai'],
  ['an English "doesn\'t"', 'the printer works with every small dukaan', 'the printer doesn\'t works with every small dukaan'],
  ['the question word', 'dukaan ka invoice printer se kaise nikalta', 'dukaan ka invoice printer se kyun nikalta'],
  ['an English word', 'dukaan ka invoice printer se turant nikalta', 'dukaan ka refund printer se turant nikalta'],
]) {
  test(`tellings that differ in ${name} both stay`, () => {
    assert.deepEqual(states(run([take('a', [first]), take('b', [second])])), ['in', 'in']);
  });
}

test('English words do not carry the share for the other words', () => {
  const first = 'invoice printer server report policy वाला तरीका पुराना है';
  const second = 'invoice printer server report policy का रास्ता आसान है';
  assert.deepEqual(states(run([take('a', [first]), take('b', [second])])), ['in', 'in']);
});

test('the model can only ask: a sentence he said once never leaves', () => {
  const edit = run([take('a', [BILL, MONEY])], [keep, no('aside')]);
  assert.deepEqual(states(edit), ['in', 'ask']);
  assert.equal(edit.lines[1].why, 'side');
  assert.equal(run([take('a', [BILL, MONEY])], [no('slip'), keep]).lines[0].why, 'broke');
});

test('a repeat in other words is asked and points at the line the model names', () => {
  const edit = run([take('a', [BILL, 'bill kaagaz par aa jaata', MONEY])], [keep, no('repeat', 0), keep]);
  assert.deepEqual(states(edit), ['in', 'ask', 'in']);
  assert.deepEqual([edit.lines[1].why, edit.lines[1].like], ['again', 0]);
});

test('a broken start leaves when one of the next two sentences says its words again', () => {
  const half = 'dukaan ka invoice printer';
  const edit = run([take('a', [half, `${half} se har baar saaf nikalta`])], [no('unfinished'), keep]);
  assert.deepEqual(states(edit), ['out', 'in']);
  assert.deepEqual([edit.lines[0].why, edit.lines[0].like], ['broke', 1]);
});

test('filler leaves only when the model says so, and a lone "nahi" never', () => {
  const list = [take('a', ['haan okay', BILL, 'नहीं', MONEY])];
  assert.deepEqual(states(run(list)), ['in', 'in', 'in', 'in']);
  const edit = run(list, [no('aside'), keep, no('aside'), keep]);
  assert.deepEqual(states(edit), ['out', 'in', 'ask', 'in']);
  assert.deepEqual([edit.lines[0].why, edit.lines[0].like], ['filler', null]);
});

test('what he says again in the closing is not a second try', () => {
  const others = ['grahak seedha counter par aata', 'sabzi mandi subah khulti', 'bijli ka meter ghoomta', 'kisaan khet mein paani deta'];
  assert.equal(run([take('a', [BILL, ...others, BILL])]).lines[0].state, 'in');
});

test('an asked line with a number or a name said nowhere else is asked alone', () => {
  const edit = run([take('a', [BILL, 'yeh kaam Paytm ne 28 September ko kiya'])], [keep, no('aside')]);
  assert.deepEqual([edit.lines[1].state, edit.lines[1].why], ['ask', 'fact']);
  assert.deepEqual(edit.lines[1].facts, ['28', 'Paytm', 'September']);
});

test('an answer that does not cover every sentence is not used', () => {
  assert.deepEqual(states(run([take('a', [BILL, MONEY])], [no('aside')])), ['in', 'in']);
});

test('what nobody understood stands apart: not compared, not asked of the model, no sentence its answer must cover', () => {
  const takes = [take('a', [BILL, missed(14), MONEY]), take('b', [missed(3), CARE])];
  const edit = run(takes, [keep, no('aside'), keep]);
  assert.deepEqual([edit.lines.map((l) => l.text), edit.groups, edit.answered], [[BILL, MONEY, CARE].map((s) => `${s}.`), [], true]);
  assert.deepEqual(edit.unheard.map((s) => [s.takeId, s.firstWord, s.lastWord, s.text]), [['a', 7, 7, '(not understood).'], ['b', 0, 0, '(not understood).']]);
});

test('nothing is changed in the input, and the same input gives the same edit', () => {
  const takes = [take('a', [BILL, CARE]), take('b', [BILL, MONEY])];
  const before = JSON.stringify(takes);
  assert.deepEqual(run(takes), run(takes));
  assert.equal(JSON.stringify(takes), before);
});
