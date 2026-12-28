// Which openings are offered (src/content/opening.js, opening-lead.js): fixed rules on his own words, and nothing where nothing fits. Made-up sentences.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { adviceOf, leaves, namesAfter, pointsBack, resultPicks, saidLines, straightCut } from '../src/content/opening.js';
import { leadOf } from '../src/content/opening-lead.js';
import { TALK, shop } from './opening-helpers.js';

const lead = (text) => { const found = leadOf(text.split(' ')); return found && [found.words, found.kind]; };

test('a greeting or an announcement at the start, in words; only what is sure', () => {
  const rows = [
    ['Namaste dosto, mera naya printer aaya', [2, 'greeting']],
    ['Hello everyone, my new printer is here', [2, 'greeting']],
    ['Hi, welcome to my channel, this printer is new', [5, 'greeting']],
    ['नमस्ते दोस्तों, आज नया प्रिंटर आया', [2, 'greeting']],
    ['Aaj ki video mein main aapko dikhaunga ki printer kaise chalta hai', [8, 'announcement']],
    ['In this video I will show you my new printer', [7, 'announcement']],
    ['Hello', [1, 'greeting']],
    ['Hello world is the first program everybody writes', null],
    ['Hey printer band karo abhi', null],
    ['Dosti ek ajeeb cheez hai', null],
    ['Aaj printer band tha', null],
    ['So the printer stopped', null],
    ['Welcome gifts cost ₹300 every month', null],
  ];
  for (const [text, want] of rows) assert.deepEqual(lead(text), want, text);
});

test('a sentence that points to something said before', () => {
  for (const text of ['Aur printer band ho gaya', 'lekin ek baat', 'Isliye maine naya liya', 'iske baad chai', 'But it stopped', 'और फिर वह रुका', 'Toh maine kharida', 'so we waited']) assert.equal(pointsBack(text), true, text);
  for (const text of ['Aurat bahar khadi thi', 'Parda laga do', 'Button dabao', 'Someone waited', 'Android phone lo', 'Tohfa mil gaya']) assert.equal(pointsBack(text), false, text);
});

/** What resultPicks says of a talk: the starts of the sentences, in its order, with the reason. */
const picks = (later) => {
  const v = shop([TALK[0], later]);
  return resultPicks(v.pkg(), v.wordsByTake).map(({ lineId, why }) => [v.pkg().takePlan.lines.find((l) => l.id === lineId).text.split(' ').slice(0, 2).join(' '), why]);
};

test('the result first: a shown result, then a number, a turn, a question; the earliest of a kind', () => {
  assert.deepEqual(picks(['kya aapka printer bhi roz band hota hai?', 'asli kahani subah das baje shuru hui thi', 'sirf ₹300 mein poora kaam nipat gaya', 'yeh dekho poora hisaab apne aap ban gaya', 'uss din ₹900 ki bachat hui dukaan mein']),
    [['yeh dekho', 'result'], ['sirf ₹300', 'number'], ['uss din', 'number'], ['asli kahani', 'turn'], ['kya aapka', 'question']]);
});

test('never offered: too short, too long, pointing back, a call to action, a promise for the end, plain talk', () => {
  assert.deepEqual(picks(['sirf ₹300 lage', 'lekin sirf ₹300 mein poora kaam ho gaya', 'follow karo aur ₹300 ki list comment mein lo', 'end mein bataunga ₹300 kaise bache the', 'chai garam rakhna mat bhoolo bhai aaj',
    'sirf ₹300 mein humne poori dukaan ka naya board banwaya aur phir usko deewar par lagwaya aur sabko bulakar dikhaya bhi', 'uss din ₹900 ki bachat hui dukaan mein']), [['uss din', 'number']]);
});

test('a sentence the next one leans on is not offered, and he is told when he chooses it himself', () => {
  const later = ['sirf ₹300 mein poora kaam nipat gaya', 'isliye maine doosra printer kabhi nahi liya', 'chai garam rakhna mat bhoolo'];
  assert.deepEqual([picks(later), picks(later.toSpliced(1, 1))], [[], [['sirf ₹300', 'number']]]);
  const v = shop([TALK[0], later]);
  const { takePlan } = v.pkg();
  assert.equal(leaves(takePlan, v.idOf('sirf'), v.wordsByTake), true);
  assert.equal(leaves(takePlan, v.idOf('chai'), v.wordsByTake), false);
});

test('straight in: only with four words left, and never the only sentence', () => {
  const cutOf = (first) => { const v = shop([[first, ...TALK[0].slice(1)], TALK[1]]); return straightCut(v.pkg(), v.wordsByTake); };
  assert.deepEqual(cutOf('Namaste dosto, mera printer roz band hota').ranges, [{ firstWord: 0, lastWord: 1 }]);
  assert.equal(cutOf('Namaste dosto, printer band hai'), null);
  assert.equal(cutOf('mera printer roz subah band hota tha'), null);
});

test('what he cut is not said: the words before the greeting, and the greeting itself', () => {
  const v = shop();
  v.send({ type: 'words.cut', takeId: v.wordsOf('namaste').takeId, ranges: [{ firstWord: 0, lastWord: 1 }], cut: true });
  assert.equal(straightCut(v.pkg(), v.wordsByTake), null);
  assert.equal(saidLines(v.pkg(), v.wordsByTake)[0].text, 'meri dukaan ka hisaab roz gadbad hota tha.');
});

test('the advice: a code for each thing he should know', () => {
  const of = (text, more = {}) => adviceOf({ text, words: text.split(' ').map((w) => ({ text: w })) }, { seconds: 2, hidden: false, left: false, ...more });
  assert.deepEqual(of('mera printer roz band hota tha.'), []);
  assert.deepEqual(of('Namaste dosto, mera printer roz band hota.', { seconds: 5, hidden: true }), ['greeting', 'long', 'hidden']);
  assert.deepEqual(of('Aaj ki video mein printer ki baat.'), ['late']);
  assert.deepEqual(of('End mein bataunga printer kaise chala.'), ['late']);
  assert.deepEqual(of('Isliye maine naya printer liya.', { left: true }), ['pointsBack', 'leaves']);
});

test('the one map of names: every sentence keeps a name of its own, and only the first point and the one it left are touched', () => {
  const pkg = { scenes: [{ id: 'hook' }, { id: 'p1' }, { id: 'p2' }], takePlan: { lines: ['hook:1', 'hook:2', 'p1:1', 'p1:2', 'p1:3', 'p2:1'].map((id) => ({ id, sceneId: id.split(':')[0] })) } };
  const after = (lineId) => pkg.takePlan.lines.map((l) => namesAfter(pkg, lineId)(l.id));
  assert.deepEqual(after('p1:2'), ['hook:2', 'hook:3', 'p1:1', 'hook:1', 'p1:2', 'p2:1']);
  assert.deepEqual(after('hook:2'), ['hook:2', 'hook:1', 'p1:1', 'p1:2', 'p1:3', 'p2:1']);
  assert.equal(namesAfter(pkg, 'p1:2')('gone:4'), 'gone:4');
});
