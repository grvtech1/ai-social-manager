// Numbers as he says them and as a transcript writes them read as the same value (src/edit/spoken-numbers.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { tokensOf } from '../src/edit/tokens.js';
import { numbersIn } from '../src/edit/spoken-numbers.js';

const heard = (text) => text.split(' ').flatMap((w, i) => tokensOf(w).map((t) => ({ t, s: i * 0.4, e: i * 0.4 + 0.3 })));
const values = (text) => numbersIn(heard(text)).map((n) => n.value);

test('one number, however it is said', () => {
  for (const [value, ...ways] of [
    [500, '500', '₹500', 'paanch sau', 'पांच सौ', 'five hundred'], [5000, '5,000', '5000', 'paanch hazaar', 'पांच हज़ार', 'five thousand', '5k', '5 hazaar'],
    [150000, '1,50,000', '1.5 lakh', 'dedh lakh', 'डेढ़ लाख'], [2500, 'dhai hazaar', '2,500', 'do hazaar paanch sau'], [2026, '2026', 'do hazaar chhabbis', 'दो हज़ार छब्बीस'],
    [1999, 'unnis sau ninyanve', '1999', '1,999', 'nineteen hundred ninety nine'], [5.6, '5.6', '5 point 6', 'paanch point chhe', 'five point six'], [26, 'chhabbis', 'twenty six', 'छब्बीस'],
    [320000, 'teen lakh bees hazaar', '3,20,000'], [10000000, 'ek crore', '1 करोड़'], [100, 'sau', '100%'], [24, 'chaubees', 'चौबीस'],
    [550, 'saadhe paanch sau', 'साढ़े पांच सौ'], [125000, 'sawa lakh', '1.25 lakh'], [175, 'paune do sau'], [75, 'paune sau'], [3, 'teen point zero', '3.0'], [10, '10x', '10'],
  ]) for (const way of ways) assert.deepEqual(values(way), [value], way);
});

test('two numbers stay two; words that only sometimes are numbers are not read alone', () => {
  assert.deepEqual(values('500 900 rupaye'), [500, 900]);
  assert.deepEqual(values('5 se 10 minute'), [5, 10]);
  assert.deepEqual(values('5-10 minute'), [5, 10]);
  assert.deepEqual(values('ek baat batao, usko do, mere saath, one more, sadhe'), []);
  assert.deepEqual(values('24x7 on rehta hai'), []);
  assert.deepEqual(numbersIn(heard('twenty 26 mein'))[0].run.digits, '2026');
  assert.deepEqual(numbersIn(heard('98765 43210'))[0].run.digits, '9876543210');
});

test('a pause ends a number', () => {
  const words = [{ t: '5', s: 0, e: 0.3 }, { t: 'hazaar', s: 2, e: 2.3 }];
  assert.deepEqual(numbersIn(words).map((n) => n.value), [5, 1000]);
});
