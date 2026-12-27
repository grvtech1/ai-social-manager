// "Facts you said" (src/research/said-facts.js): the dates and numbers in the words of his recording that stay in the
// video, and the sentence of a page that has the same one. Made-up words and pages only.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { factsOnPage, keptSentences, saidFacts } from '../src/research/said-facts.js';
import { LINES, PAGE_TEXT, recordingPackage as recording, TAKE } from './said-facts-seed.mjs';

const factsOf = (text) => saidFacts([{ lineId: 'hook:1', text }]);
const said = (facts) => facts.map((f) => f.said);
const firstOf = (text, page) => factsOnPage(factsOf(text), page)[factsOf(text)[0].key] ?? null;

test('dates and numbers are read in Hindi letters and in Latin letters, in the order he says them', () => {
  const { pkg, words } = recording();
  const facts = saidFacts(keptSentences(pkg, { [TAKE]: words }));
  assert.deepEqual(said(facts), ['19 जुलाई', '20 डॉलर', '50 लाख', '28 September']);
  assert.equal(facts[0].sentence, LINES[0]);
});

test('small counts that are no fact are left out, as beside the title (post.facts)', () => {
  assert.deepEqual(factsOf('मेरे पास 2 महीने से है और 5 लोग इसे बनाते हैं। Just 3 reasons.'), []);
});

test('the same fact said twice is one row, with the first sentence', () => {
  const facts = saidFacts([{ lineId: 'a', text: 'कीमत 20 डॉलर है।' }, { lineId: 'b', text: 'Sirf $20 mein.' }]);
  assert.equal(facts.length, 1);
  assert.equal(facts[0].sentence, 'कीमत 20 डॉलर है।');
});

test('"50 लाख" is on a page that says 5 million, with the sentence of the page', () => {
  assert.equal(firstOf('अब तक 50 लाख लोग इसे चला चुके हैं।', PAGE_TEXT), 'More than 5 million people have used it.');
});

test('a Hindi month is the same day as the English one on the page', () => {
  assert.equal(firstOf('19 जुलाई को आया।', PAGE_TEXT), 'Lumo released its new model on July 19 in San Francisco.');
});

test('a wrong day, another year and another currency are not on the page', () => {
  assert.equal(firstOf('28 September se free hoga.', PAGE_TEXT), null, 'the page says 29 September');
  assert.equal(firstOf('19 July 2025 ko aaya.', 'It came out on 19 July 2024.'), null);
  assert.equal(firstOf('इसका दाम 20 डॉलर है।', 'The fee is €20 a month.'), null);
  assert.equal(firstOf('19 July 2025 ko aaya.', 'It came out on 19 July.'), 'It came out on 19 July.');
});

test('a number with a unit on one side only is not on the page', () => {
  const none = (text, page) => assert.equal(firstOf(text, page), null, `${text} | ${page}`);
  none('कीमत ₹999 है।', 'Over 999 users joined.');
  none('5 million users हैं।', 'The firm raised $5 million.');
  none('ये 50% तेज़ है।', 'About fifty million people use it.');
  none('इसका दाम ₹2000 है।', 'They have sold it since 2000.');
  none('प्लान 20 डॉलर का है।', 'The list has 20 entries.');
  assert.equal(firstOf('प्लान 20 डॉलर का है।', 'The list has 20 entries. The plan costs $20 a month.'), 'The plan costs $20 a month.');
});

test('the same unit written another way is still on the page', () => {
  const on = (text, page) => assert.equal(firstOf(text, page), page, `${text} | ${page}`);
  on('इसका दाम 1700 रुपये है।', 'The price is Rs. 1,700 a month.');
  on('इसका दाम ₹1700 है।', 'The price is 1,700 rupees.');
  on('प्लान 20 डॉलर का है।', 'The plan is 20 dollars.');
  on('ये 40 प्रतिशत तेज़ है।', 'It is 40% faster.');
  on('इसमें 12 GB मेमोरी है।', 'It has 12GB of memory.');
});

test('the verb "may" on a page is not the month', () => {
  assert.equal(firstOf('10 May ko aaya.', 'Only 10 may apply.'), null);
  assert.equal(firstOf('10 May ko aaya.', 'It came out on 10 May.'), 'It came out on 10 May.');
});

test('a number at the very end of a long sentence stays in what is shown', () => {
  const shown = firstOf('इसका दाम ₹499 है।', `${'many words here '.repeat(30)}it can be had for just ₹499.`);
  assert.match(shown, /for just ₹499\.$/);
});

test('a page sentence that goes on and on is shown around the number', () => {
  const shown = firstOf('प्लान 20 डॉलर का है।', `${'many words here '.repeat(60)}the plan costs $20 a month ${'and more words '.repeat(60)}`);
  assert.ok(shown.length <= 250, `${shown.length} characters`);
  assert.ok(shown.startsWith('…') && shown.endsWith('…'), shown);
  assert.match(shown, /costs \$20 a month/);
});

test('a sentence he cut out of the video is not asked about', () => {
  const { pkg, words } = recording([...LINES, 'पहले इसकी कीमत 99 डॉलर थी।']);
  const cut = pkg.takePlan.lines.find((l) => l.text.includes('99'));
  const plan = { ...pkg.takePlan, lines: pkg.takePlan.lines.map((l) => (l === cut ? { ...l, status: 'dropped', decision: 'drop' } : l)) };
  assert.ok(said(saidFacts(keptSentences(pkg, { [TAKE]: words }))).includes('99 डॉलर'), 'asked while it is in');
  assert.ok(!said(saidFacts(keptSentences({ ...pkg, takePlan: plan }, { [TAKE]: words }))).includes('99 डॉलर'));
});

test('a word cut out of a sentence, or left out with a slip, is not asked about', () => {
  const { pkg, words } = recording();
  const at = (text) => words.findIndex((w) => w.text === text);
  const wordCut = { ...pkg.takePlan, wordCuts: [{ takeId: TAKE, ranges: [{ firstWord: at('19'), lastWord: at('19') + 1 }] }] };
  assert.ok(!said(saidFacts(keptSentences({ ...pkg, takePlan: wordCut }, { [TAKE]: words }))).includes('19 जुलाई'));

  const slip = words[at('20')];
  const slipped = { ...pkg.takePlan, pieces: [{ takeId: TAKE, start: 0, end: 999, cutouts: [{ start: slip.start, end: slip.end, text: '20', why: 'slip' }] }] };
  assert.ok(!said(saidFacts(keptSentences({ ...pkg, takePlan: slipped }, { [TAKE]: words }))).some((s) => s.startsWith('20')));
});

test('what counts is what the kept take says, not the words of the script line', () => {
  const { pkg, words } = recording();
  const again = words.map((w) => (w.text === '19' ? { ...w, text: '29' } : w));
  assert.equal(saidFacts(keptSentences(pkg, { [TAKE]: again }))[0].said, '29 जुलाई');
});

test('without the take\'s words the script line stands', () => {
  const { pkg } = recording();
  assert.deepEqual(said(saidFacts(keptSentences(pkg, {}))), ['19 जुलाई', '20 डॉलर', '50 लाख', '28 September']);
});
