// source-numbers.test.mjs - P10 E1 review: how a source text is read (lib/source-numbers.mjs). A sign or a digit group that is lost here puts a wrong number on screen, so a text that can
// be read in two ways must give nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { signedNumbers, numberTokens } from '../../src/reels/engine/lib/source-numbers.mjs';

const reads = (cases) => { for (const [text, want] of cases) assert.deepEqual(signedNumbers(text), want, JSON.stringify(text)); };

test('digit groups: thousands and lakh groups are read, anything else is dropped whole, never split or joined', () => {
  reads([['1,234 kWh', [1234]], ['1,234,567.5', [1234567.5]], ['12,34,567', [1234567]], ['1,20,000 units', [120000]], ['₹1,00,00,000', [10000000]], ['2026, 18.', [2026, 18]],
    ['3,5 kWh', []], ['18,19', []], ['0,500 kg', []], ['1,2345', []], ['1234,567', []], ['10.5.2026', []], ["1'500", []], ['1 500 kWh', []], ['1\u00a0500', []], ['1\u202f500,50', []], ['.5 kWh', []], ['1e5', []], ['१८ °C', []]]);
});

test('signs: a minus is kept through a currency sign, a gap, an invisible mark, a word and every kind of dash', () => {
  for (const d of ['-', '−', '–', '\u2010', '\u2011', '\u2012', '\uff0d', '\ufe63']) reads([[`at ${d}18 °C`, [-18]], [`(${d}18 °C)`, [-18]], [`${d}18`, [-18]]]);
  reads([['-$5', [-5]], ['−₹500', [-500]], ['−₹ 500', [-500]], ['$-5', [-5]], ['a loss of -Rs. 500', [-500]], ['-Rs.500', [-500]], ['-US$5', [-5]], ['−\u00a018 °C', [-18]], ['at − 18 °C', [-18]], ['-\u206018', [-18]],
    ['minus 18 degrees', [-18]], ['negative 18', [-18]], ['Minus ₹500', [-500]], ['₹500', [500]], ['Rs 500', [500]], ['+12', [12]], ['from -5 to 12', [-5, 12]]]);
});

test('signs: what can be a minus or something else is dropped, neither 18 nor -18', () => {
  reads([['- 18 °C', []], ['-\u00a018 °C', []], ['Kota - 18 °C', []], ['Kota — 18 °C', []], ['Kota —18 °C', []], ['- $5', []], ['minus -18', []], ['--18', []], ['±5', []], ['+/-5', []], ['20 minus 5', [20]], ['-CHF 500', []], ['R$5', []],
    ['18 °C below zero', []], ['temp-18 °C', []], ['GPT-5 and CO2', []]]);
});

test('words of decrease and increase set the sign, in English and in Hinglish (Roman script): "fell by 18%" is -18, "rose by 18%" is +18', () => {
  reads([['fell by 18%', [-18]], ['dropped 18 %', [-18]], ['a drop of 18%', [-18]], ['down 18%', [-18]], ['decreased by 18 percent', [-18]], ['18% lower', [-18]], ['18% drop', [-18]], ['18% fall', [-18]], ['reduced by ₹500', [-500]],
    ['lost 5 °C', [-5]], ['declined sharply by 18%', [-18]], ['Sales fell about 18% in 2026', [-18, 2026]], ['18% less', [-18]], ['an 18% decline', [-18]],
    ['rose by 18%', [18]], ['up 18%', [18]], ['increased by 18 %', [18]], ['18% higher', [18]], ['18% increase', [18]], ['grew 5', [5]], ['gained ₹500', [500]], ['18% more', [18]], ['a rise of 18%', [18]],
    ['18% ghat gaya', [-18]], ['18% kam hua', [-18]], ['18 degree gir gaya', [-18]], ['18% ki girawat', [-18]], ['18% kam', [-18]], ['temperature 18% kam ho gaya', [-18]], ['18% ghata', [-18]],
    ['18% badh gaya', [18]], ['18% badha', [18]], ['18 % zyada', [18]], ['30 units badh gaye', [30]], ['18% ki badhottari', [18]]]);
});

test('words of direction do not touch a level, a limit, a share, or the other number of a sentence', () => {
  reads([['dropped to 18 °C', [18]], ['fell from 20 to 18', [20, 18]], ['up to 50%', [50]], ['fell to -18 °C', [-18]], ['18% of staff fell', [18]], ['up 5% and down 3%', [5, -3]], ['fell 18%, rose 5%', [-18, 5]], ['5% up, 3% down', [5, -3]],
    ['kam se kam 18 °C', [18]], ['dropped in 2026 to 18 °C', [2026, 18]]]);
});

test('a direction word that does not agree with the written sign, or with another direction word, cannot be read: nothing is proven', () => {
  reads([['fell by -18%', []], ['fell −18%', []], ['rose by -18%', []], ['fell +18%', []], ['rose 18% lower', []], ['up 18% fall', []], ['fell by minus 18', []], ['Kota −18 °C fell', []]]);
  assert.deepEqual(numberTokens('fell by -18%').map((n) => n.value), [null]);
});

test('a year in a text proves nothing for a shown number, unless that number is written with the unit (a quantity) or the unit is a year', () => {
  const vals = (text, unit) => numberTokens(text, unit).map((n) => n.value);
  assert.deepEqual(vals('In 2026 the fridge used 120 kWh', 'kWh'), [null, 120]);
  assert.deepEqual(vals('used 2000 kWh a month', 'kWh'), [2000]);
  assert.deepEqual(vals('used 2000kWh', 'kWh'), [2000]);
  assert.deepEqual(vals('cost ₹2026 and Rs 2026', '₹'), [2026, 2026]);
  assert.deepEqual(vals('saved 2026%', '%'), [2026]);
  assert.deepEqual(vals('since 2026', 'year'), [2026]);
  assert.deepEqual(vals('2026 mein', 'saal'), [2026]);
  assert.deepEqual(vals('In 2026 it rose 5 %', '%'), [null, 5]);
  assert.deepEqual(vals('In 1850 and 2150', 'kWh'), [1850, 2150], 'only 1900-2099 look like a year');
  assert.deepEqual(vals('In 2026 it rose 5 %'), [2026, 5], 'without a unit nothing changes');
  assert.deepEqual(signedNumbers('In 2026 used 120 kWh', 'kWh'), [120]);
});

test('ranges: a dash after a number, with or without its unit, joins two positive numbers; an uneven gap is dropped', () => {
  reads([['10-18 °C', [10, 18]], ['10–18', [10, 18]], ['10 - 18', [10, 18]], ['5%-10%', [5, 10]], ['5%–10%', [5, 10]], ['5 % – 10 %', [5, 10]], ['10°C-18°C', [10, 18]], ['10 °C–18 °C', [10, 18]], ['₹500-₹900', [500, 900]], ['5$-10$', [5, 10]],
    ['10kWh-18kWh', [10, 18]], ['-10–-5', [-10]], ['10 -18', [10]], ['5% -10%', [5]], ['10 °C -18 °C', [10]], ['−30 to −18 °C', [-30, -18]]]);
});
