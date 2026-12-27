// The number reader knows Hindi written in Hindi letters: units, money words, month names and Devanagari digits.
// Every sentence here is made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { datesIn, figuresIn, numbersIn } from '../src/research/figures.js';
import { partsIn } from '../src/research/figures.js';

const values = (text) => figuresIn(text).map((f) => [f.value, f.unit]);
const days = (text) => datesIn(text).map((d) => [d.day, d.month, d.year]);

test('लाख, करोड़ and हज़ार are sizes, as lakh and crore are', () => {
  assert.deepEqual(values('50 लाख लोग'), [[5_000_000, '']]);
  assert.deepEqual(values('2 करोड़ और 3 करो\u095C'), [[20_000_000, ''], [30_000_000, '']]);
  assert.deepEqual(values('5 हज़ार, 7 हजार, 9 ह\u095Bार'), [[5000, ''], [7000, ''], [9000, '']]);
  assert.deepEqual(values('1.5 लाख'), [[150_000, '']]);
});

test('प्रतिशत, डॉलर and रुपये say what the number counts', () => {
  assert.deepEqual(values('60 प्रतिशत'), [[60, '%']]);
  assert.deepEqual(values('20 डॉलर और 500 रुपये'), [[20, '$'], [500, '₹']]);
  assert.deepEqual(values('50 लाख रुपये'), [[5_000_000, '₹']]);
  assert.deepEqual(numbersIn('सिर्फ़ 5 प्रतिशत').map((f) => [f.value, f.unit]), [[5, '%']]);
});

test('the twelve Hindi months, only beside a day number', () => {
  const months = ['जनवरी', 'फ़रवरी', 'मार्च', 'अप्रैल', 'मई', 'जून', 'जुलाई', 'अगस्त', 'सितंबर', 'अक्टूबर', 'नवंबर', 'दिसंबर'];
  months.forEach((month, i) => assert.deepEqual(days(`28 ${month} को`), [[28, i, null]], month));
  assert.deepEqual(days('सितम्बर 5, 2026 से'), [[5, 8, 2026]]);
  assert.deepEqual(days('3 अक्तूबर 2026'), [[3, 9, 2026]]);
  assert.deepEqual(days('सितंबर में, और मई या जून'), []);
  assert.deepEqual(values('28 सितंबर को लॉन्च'), [], 'the day of a date is no figure');
  assert.deepEqual(values('सितंबर 50 लाख बिके'), [[5_000_000, '']], 'a size after a month is a figure, not a day');
  assert.deepEqual(values('मार्च 2026'), [[2026, '']]);
});

test('Devanagari digits are read like the others', () => {
  assert.deepEqual(values('५० लाख और ₹१,४९९'), [[5_000_000, ''], [1499, '₹']]);
  assert.deepEqual(days('२८ सितंबर २०२६'), [[28, 8, 2026]]);
});

test('2000 before the Hindi word it counts is a count; before a small word or a verb, or after साल or a month, it is a year', () => {
  const read = (text) => numbersIn(text).map((f) => f.value);
  for (const count of ['2000 लोगों ने देखा', 'इसे 2000 यूज़र चलाते हैं', '२००० गाने', 'करीब 2000-लोग', 'साल 2025 में 2000 लोग']) assert.deepEqual(read(count), [2000], count);
  for (const year of [
    '2019 में आया', '2025 से', '2025 के बाद', '2025 तक', 'यह 2025 है।', '2019।', '2019, लोग आए', '2025 और 2026 में', '2025 वाला फ़ोन', '2025 आया', '2025 ख़त्म हुआ', '2025 शुरू हुआ',
    'साल 2025 लोगों के लिए अच्छा था', 'सन 2000 लोगों को याद है', 'मार्च 2026 लॉन्च', '2025 मार्च में',
  ]) assert.deepEqual(read(year), [], year);
});

// What the reader answered for Latin letters before Hindi was added: [text, figures, dates, numbers, parts].
const BEFORE = [
  ['It costs $0.60 and ₹1,499, up 72% in 2025.', '0.6 $ and; 1499 ₹ ; 72 % in; 2025  ', '', '$0.60; ₹1,499; 72%', ''],
  ['Rs 9,000 for 36 months, 34 ghante, 48MP camera.', '9000 ₹ for; 36 month month; 34 h ghante; 48 mp mp', '', '9,000; 36 months; 34 ghante; 48MP', ''],
  ['10 lakh users, 5 million downloads, 2.5x faster, 4K video.', '1000000  user; 5000000  download; 2.5 x faster; 4000  video', '', '10 lakh; 5 million; 2.5x; 4K', ''],
  ['Launch on 28 September 2026, then Oct 5; meeting at 01:00 on 2026-10-16.', '', '28/8/2026; 5/9/null', '', ''],
  ['50 lakh rupees, 3 crore, 20 pratishat, 200K followers.', '5000000 ₹ rupee; 30000000  ; 20 % ; 200000  follower', '', '50 lakh; 3 crore; 20 pratishat; 200K', ''],
  ['3 of 5 steps; 1,2,3 done; 12,34,567 and 10,20.', '3  of; 5  step; 1  ; 2  ; 3  done; 1234567  and; 10  ; 20  ', '', '5; 3; 12,34,567; 10; 20', '3 of 5; 1,2,3'],
  ['$1 = ₹94.96 gives lagbhag ₹1,700.', '1 $ ; 94.96 ₹ give; 1700 ₹ ', '', '₹94.96; ₹1,700', ''],
  ['सिर्फ 500 users, 2 din mein 7 guna.', '500  user; 2 day din; 7 x guna', '', '500; 2 din; 7 guna', ''],
];

test('everything read for Latin letters is read as before', () => {
  for (const [text, figures, dates, numbers, parts] of BEFORE) {
    assert.equal(figuresIn(text).map((f) => `${f.value} ${f.unit} ${f.next}`).join('; '), figures, text);
    assert.equal(datesIn(text).map((d) => `${d.day}/${d.month}/${d.year}`).join('; '), dates, text);
    assert.equal(numbersIn(text, { counted: true }).map((f) => f.label).join('; '), numbers, text);
    assert.equal(partsIn(text, { said: true }).join('; '), parts, text);
  }
});
