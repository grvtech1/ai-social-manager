// The faults an independent read of the Ideas screen found, at the level of the models.
import test from 'node:test';
import assert from 'node:assert/strict';
import { factsOf } from '../public/v5/features/ideas/story.model.js';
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
