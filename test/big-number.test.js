// Which spoken numbers stand large above him: money, a share, a count with its noun. Never a version, a date, a clock time or a place in a list.
import test from 'node:test';
import assert from 'node:assert/strict';
import { bigNumbers, joinFigures } from '../src/media/big-number.js';
import { beatFrames } from '../src/media/beats.js';

const said = (text) => text.split(/\s+/).map((t) => ({ text: t }));
const big = (text) => bigNumbers(joinFigures(said(text)).map((w) => w.text)).map((n) => n.text);
const same = (cases) => { for (const [text, want] of cases) assert.deepEqual(big(text), want, text); };

test('money, a share and a count with its noun are the point', () => {
  same([
    ['Ek team ne 140 bug dhoondh liye.', ['140 bug']],
    ['Aur 2 mahine tak kisi ko pata hi nahi chala.', ['2 mahine']],
    ['Iska kharcha ₹500 hai.', ['₹500']],
    ['Sirf 500 rupaye mein ho gaya.', ['500 rupaye']],
    ['Rs. 2,000 ka kharcha bacha.', ['Rs 2,000']],
    ['Kaam 90% ho gaya.', ['90%']],
    ['90 percent log yahi galti karte hain.', ['90 percent']],
    ['Ye 10x tez hai.', ['10x']],
    ['CTC 12 lakh rupaye tak jaata hai.', ['12 lakh rupaye']],
    ['Ise 1.5 lakh log dekh chuke hain.', ['1.5 lakh log']],
    ['Iske 3 bade reasons hain.', ['3 bade reasons']],
    ['Ye 5 AI tools free hain.', ['5 AI tools']],
    ['Isme 10-15 minute lagenge.', ['10-15 minute']],
    ['Laptop mein 16 GB RAM chahiye.', ['16 GB']],
    ['Poora kaam 2.5 ghante ka tha.', ['2.5 ghante']],
    ['Is video ke 10k views aaye.', ['10k views']],
    ['इसमें 2 महीने लगे।', ['2 महीने']],
    ['टीम ने 140 बग पकड़े।', ['140 बग']],
    ['It found 140 security bugs in 5 minutes.', ['140 security bugs', '5 minutes']],
  ]);
});

test('a version, a model, a date, a clock time and a list number never are', () => {
  same([
    ['Claude Haiku 4.5 aa gaya.', []],
    ['Ye Claude Haiku ka 4.5 ka testing tha.', []],
    ['Ye Haiku 4 .5 ka testing tha.', []],
    ['Naya Gemini 3 Pro sabse tez hai.', []],
    ['GPT-5.2 aur H100 dono mehenge hain.', []],
    ['Ye windows 11 users ke liye hai.', []],
    ['28 September ko pata chala.', []],
    ['21, 28 saptamabar ko pata chala.', []],
    ['July 18 log yaad rakhenge.', []],
    ['28 tarikh yaad rakhna.', []],
    ['1st tool sabse aasaan hai.', []],
    ['Subah 9 baje uthna.', []],
    ['Meeting 9:30 baje hai.', []],
    ['The call is at 10 am today.', []],
    ['2026 edition mein sab badal gaya.', []],
    ['Step 2 settings kholo.', []],
    ['Number 1 galti ye hai.', []],
    ['1. Settings kholo.', []],
    ['Version 4 features dekho.', []],
    ['Ye 4K video hai.', []],
    ['Ye 24/7 support hai.', []],
    ['28 सितंबर को पता चला।', []],
  ]);
});

test('in doubt there is none: the caption lights the number already', () => {
  same([
    ['80 se zyada log aaye.', []],
    ['Kul milakar 140.', []],
    ['Usne 140 kar diye.', []],
    ['Ye 100, 200 rupaye ka farq hai.', []],
    ['Bas 3 aur.', []],
    ['Koi number nahi hai yahan.', []],
  ]);
});

test('"4 .5", "4. 5" and "1 , 200" are one number, said from its first piece to its last', () => {
  const timed = (text) => said(text).map((w, i) => ({ ...w, start: i, end: i + 0.5 }));
  assert.deepEqual(joinFigures(timed('Haiku 4 .5 ka')).slice(1), [{ text: '4.5', start: 1, end: 2.5 }, { text: 'ka', start: 3, end: 3.5 }]);
  assert.deepEqual(joinFigures(said('ka 4. 5 lakh')).map((w) => w.text), ['ka', '4.5', 'lakh']);
  assert.deepEqual(joinFigures(timed('1 , 200 log')), [{ text: '1,200', start: 0, end: 2.5 }, { text: 'log', start: 3, end: 3.5 }]);
  assert.deepEqual(big('Ise 1 , 200 log dekh chuke hain.'), ['1,200 log']);
  for (const text of ['Aur 2 mahine tak', '21, 28 saptamabar ko', 'Step 4. 5 minute ruko', 'Kul 140. 20 log aaye']) {
    const words = said(text);
    assert.deepEqual(joinFigures(words).map((w) => w.text), words.map((w) => w.text), text);
  }
});

test('a large number is drawn whole, on one line', () => {
  const texts = ['Isme 1,20,000 subscribers aa gaye.', 'It found 140 security vulnerabilities today.', 'Is par 15,000 extraordinary subscribers aaye.'].flatMap(big);
  assert.ok(texts.length >= 1);
  for (const text of texts) {
    const { hold } = beatFrames({ word: 'x', text, kind: 'number' }, { w: 936, h: 265, colors: { accent: '#22d3ee', success: '#34D399', warning: '#FBBF24' } });
    assert.deepEqual([...hold.matchAll(/<text[^>]*>([^<]*)</g)].map((m) => m[1]), [text]);
  }
});
