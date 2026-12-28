// The First edit (src/edit/first-edit.js): every sentence of all his takes is 'in', 'out' or 'ask'. A sentence leaves
// by itself only if a telling that stays says it again, or it is only filler; the model's answer can only ask. Made-up
// sentences only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { firstEdit, sentencesOfTakes } from '../src/edit/first-edit.js';
import { missed, take } from './first-edit-helpers.js';
import { DRIP } from './short-version-fixture.js';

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

test('a broken start comes back when the sentence that finished it leaves for a later one', () => {
  const others = ['grahak ne kitaab kholi', 'bijli ka meter ghoomta', 'kisaan khet jaata', 'mausam badal raha', 'sabzi mandi subah khulti'];
  const edit = run([take('a', ['dukaan ka invoice', 'dukaan ka invoice printer se nikla', ...others.slice(0, 3), 'dukaan ka invoice printer se nikla', 'nadi ka kinara khaali', 'purani ghadi gir padi', 'aloo rasoi mein rakhe', 'billi chhat par soti'])], [no('slip'), ...Array(9).fill(keep)]);
  assert.deepEqual(states(edit).slice(0, 6), ['in', 'out', 'in', 'in', 'in', 'in']);
});

test('filler leaves by the rules alone, and a lone "nahi" never', () => {
  const list = [take('a', ['haan okay', BILL, 'नहीं', MONEY])];
  assert.deepEqual(states(run(list)), ['out', 'in', 'in', 'in']);
  const edit = run(list, [no('aside'), keep, no('aside'), keep]);
  assert.deepEqual(states(edit), ['out', 'in', 'ask', 'in']);
  assert.deepEqual([edit.lines[0].why, edit.lines[0].like], ['filler', null]);
});

for (const said of ['ye haan', 'chalo, thank you', 'theek hai', 'ok bye', 'ठीक है', 'haan ji', 'haan theek hai', 'हाँ जी', 'yes thanks']) {
  test(`"${said}" is only filler`, () => assert.equal(run([take('a', [BILL, said, CARE])]).lines[1].why, 'filler'));
}
for (const said of ['nahi', 'na', 'printer theek hai', 'chalo dekhte hain', 'ab theek hai', 'ye theek hai', 'ye hai', 'aur ye', 'ab chalo', 'to ab', 'so sorry', 'अब ठीक है', 'you']) {
  test(`"${said}" is no filler`, () => assert.equal(run([take('a', [BILL, said, CARE])]).lines[1].state, 'in'));
}

test('a recording of nothing but filler keeps it', () => {
  assert.deepEqual(states(run([take('a', ['haan', 'okay ji'])])), ['in', 'in']);
});

test('a "yes" that may answer a question stays, until the model says it is side talk', () => {
  const list = [take('a', ['kya printer theek hai', 'haan', BILL])];
  assert.deepEqual(states(run(list)), ['in', 'in', 'in']);
  assert.deepEqual(states(run(list, [keep, no('aside'), keep])), ['in', 'out', 'in']);
});

test('the same thing in other forms of the Hindi words, spelled another way: he is asked about the earlier telling', () => {
  const edit = run([take('a', ['dukaan mein invoice printer se achha chalti thi', MONEY]), take('b', ['dukan me invoice printer se accha chalta tha', ...['grahak ne kitaab kholi', 'bijli ka meter ghoomta', 'kisaan khet jaata', 'mausam badal raha']])]);
  assert.deepEqual([edit.lines[0].state, edit.lines[0].why, edit.lines[0].like], ['ask', 'again', 2]);
});

test('two nouns in common are no second telling: "1 of 2" is not offered for them, but it is where nothing else is said', () => {
  const groups = (...sentences) => firstEdit({ takes: [take('a', sentences)] }).groups;
  assert.deepEqual(groups('Phir nal kholo aur washer badal do', 'kyunki usne poora nal badalne ko bola'), []);
  const talk = firstEdit({ takes: DRIP });
  assert.deepEqual(talk.groups.map((g) => g.map((i) => i + 1)), [[6, 7], [16, 17]], 'in a whole talk too');
  assert.deepEqual(groups('Chhat par neela matka rakha tha', 'Neela matka dhokar bachche ne bhara'), []);
  assert.equal(groups('Wo washer sakht tha', 'Ye washer sakht hai').length, 1);
});

test('he is asked about a later telling that says less, and the fuller one before it stays', () => {
  const edit = run([take('a', ['usne invoice server ko turant bhej diya aur policy badal di', MONEY, 'kyunki usne invoice server ko bhej diya', ...['grahak ne kitaab kholi', 'bijli ka meter ghoomta', 'kisaan khet jaata', 'mausam badal raha']])]);
  assert.deepEqual([edit.lines[0].state, edit.lines[2].state, edit.lines[2].like], ['in', 'ask', 0]);
});

for (const [name, first, second] of [
  ['a Hindi word that is not on the list', 'usne invoice server ko kal bhej diya', 'usne invoice server ko parso bhej diya'],
  ['a word and its opposite', 'usne invoice printer saste mein kharida', 'usne invoice printer saste mein becha'],
  ['a name that is spelled like a Hindi word', 'us din Bana ne server ka invoice bhej diya', 'us din Mila ne server ka invoice bhej diya'],
  ['one of only two words that say something', 'usne report school ko de', 'usne report server ko de'],
]) {
  test(`tellings that differ in ${name} both stay`, () => {
    assert.deepEqual(states(run([take('a', [first]), take('b', [second])])), ['in', 'in']);
  });
}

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
