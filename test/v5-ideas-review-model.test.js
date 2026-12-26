// The faults an independent read of the Ideas screen found, at the level of the models.
import test from 'node:test';
import assert from 'node:assert/strict';
import { factsOf, toStory } from '../public/v5/features/ideas/story.model.js';
import { storyView } from '../public/v5/features/ideas/story.view.js';
import { keepCaret } from '../public/v5/features/ideas/typing.js';
import { NOW, evidence, topic } from './v5-ideas-fixtures.mjs';

const two = (a, b) => factsOf(topic('a', { evidence: [
  evidence('e1', { publisher: 'Acme Blog', claims: [{ text: a, type: 'confirmed_fact' }] }),
  evidence('e2', { publisher: 'Lantern News', claims: [{ text: b, type: 'confirmed_fact' }] }),
] }), { now: NOW });

test('4: two claims that differ in a number or in a "not" are never one fact said by both', () => {
  const apart = [
    ['The plan costs 499 rupees a month', 'The plan costs 999 rupees a month'],
    ['The reader works in eleven languages', 'The reader works in nine languages'],
    ['The reader works offline on phones', 'The reader does not work offline on phones'],
    ['The reader works offline on phones', "The reader doesn't work offline on phones"],
    ['The app needs an account to read menus', 'The app needs no account to read menus'],
    ['Phone app menu padh leta hai bina account ke', 'Phone app menu padh leta hai account ke saath'],
    ['Ye app menu padhta hai internet se', 'Ye app menu nahi padhta hai internet se'],
    ['ऐप बिना इंटरनेट के मेनू पढ़ता है', 'ऐप इंटरनेट से मेनू पढ़ता है'],
    ['The update reaches 4,999 phones today', 'The update reaches 499 phones today'],
  ];
  for (const [a, b] of apart) {
    const facts = two(a, b);
    assert.equal(facts.length, 2, `${a} | ${b}`);
    assert.ok(facts.every((f) => f.state === 'one'), `${a} | ${b}`);
  }
});

test('4: the same number and the same "not" still make one fact with two sources', () => {
  for (const [a, b] of [['The plan costs 499 rupees a month', 'The plan costs 499 rupees every month'], ['The app does not need an account', "The app doesn't need an account"], ['4,999 phones get the update', '4999 phones get the update']]) {
    assert.equal(two(a, b).length, 1, `${a} | ${b}`);
  }
});

test('14: a checked fact whose figure is disputed is marked, with what to say instead', () => {
  const pack = { facts: [{ quote: 'The update reaches 4,999 phones', usable: true, disputed: true, sayInstead: '"thousands of"' }, { quote: 'It is free', usable: true, disputed: false }], numberDisagreements: [], doNotUse: [] };
  const page = String(storyView(toStory(topic('a'), { now: NOW }), { pack, now: NOW }));
  const list = page.slice(page.indexOf('sheet-sure'));
  assert.match(list, /4,999 phones[\s\S]*?f-state[\s\S]*?Disputed[\s\S]*?Say instead: &quot;thousands of&quot;/);
  assert.equal(list.match(/f-state/g).length, 1, 'only that one');
});

/** A page with one text box that a redraw replaces with a new one, the caret at its start, as a browser does. */
function fakePage(value) {
  const box = (at = 0) => ({ value, selectionStart: at, selectionEnd: at, matches: () => true, getAttribute: () => 'note:e1',
    focus() { doc.activeElement = this; }, setSelectionRange(a, b) { this.selectionStart = a; this.selectionEnd = b; } });
  let now = null;
  const doc = { activeElement: null, querySelector: () => now };
  now = box(7);
  doc.activeElement = now;
  return { doc, redraw: () => { now = box(0); doc.activeElement = now; }, box: () => now };
}

test('13: a redraw while he types leaves the cursor where it was', () => {
  const page = fakePage('The price is wrong');
  keepCaret(page.doc, page.redraw);
  assert.equal(page.doc.activeElement, page.box());
  assert.deepEqual([page.box().selectionStart, page.box().selectionEnd], [7, 7]);
  const lost = fakePage('x');
  keepCaret(lost.doc, () => { lost.redraw(); lost.doc.activeElement = null; }); // the box moved and lost focus
  assert.equal(lost.doc.activeElement, lost.box());
});

test('13: nothing is done when he is not in a text box', () => {
  let ran = 0;
  keepCaret({ activeElement: { matches: () => false }, querySelector: () => { throw new Error('not looked for'); } }, () => { ran += 1; });
  assert.equal(ran, 1);
});
