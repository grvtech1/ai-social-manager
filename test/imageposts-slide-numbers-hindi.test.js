// Numbers on a news slide written in Hindi letters or mixed (src/imageposts/slide-numbers.js). The forty slides were written before the rules
// they test: an honest slide is never sent back to the AI, and a changed one is always shown. Below them, what a second reader of the rules found.
import test from 'node:test';
import assert from 'node:assert/strict';
import { numbersNotInSource } from '../src/imageposts/slide-numbers.js';

const news = (body) => ({
  kind: 'news', template: 'breaking', sources: [{ id: 's1', evidenceId: 'e1' }],
  slides: [{ type: 'point', heading: 'KYA HUA', body, sourceIds: ['s1'] }],
});
const PUBLISHED = '2026-12-31T06:00:00.000Z';
/** 'ok', 'look' (a person looks at it) or 'wrong' (it goes back to the AI once). */
const verdict = (body, excerpt) => {
  const found = numbersNotInSource(news(body), [{ id: 'e1', title: 'A page', summary: null, excerpt, published_at: PUBLISHED }]);
  return !found.length ? 'ok' : found.some((n) => n.sure) ? 'wrong' : 'look';
};
const each = (pairs, wanted) => {
  for (const [body, source] of pairs) assert.equal(verdict(body, source), wanted, `${body} | ${source}`);
};

const HONEST = [
  ['कीमत ₹6 से ₹9 लाख के बीच।', 'The car costs Rs 6-9 lakh.'],
  ['₹2,000-3,000 करोड़ का निवेश।', 'The company will invest Rs 2,000-3,000 crore.'],
  ['10-15% तक की बचत।', 'Savings of 10 to 15 per cent are expected.'],
  ['पाँच लाख लोग जुड़े।', 'About 500,000 people joined.'],
  ['बीस प्रतिशत सस्ता हुआ।', 'The price fell by 20 percent.'],
  ['शेयर 5% गिरे।', 'Stocks fell 5% on Monday.'],
  ['5% की गिरावट दर्ज हुई।', 'The index moved -5% today.'],
  ['तापमान -2 डिग्री पहुंचा।', 'The temperature touched -2°C.'],
  ['40 डिग्री सेल्सियस तक गर्मी।', 'Heat of up to 40°C is expected.'],
  ['16 अक्टूबर से सेल शुरू।', 'The sale starts on October 16, 2026.'],
  ['अक्टूबर में लॉन्च होगा।', 'The launch is set for 16 October.'],
  ['सात दिन का फ्री ट्रायल।', 'There is a 7-day free trial.'],
  ['Price ₹199 हर महीने।', 'It costs ₹199 per month.'],
  ['सालाना ₹1,999 का प्लान।', 'The plan costs ₹1,999 a year.'],
  ['₹199 monthly से शुरू।', 'Plans start at ₹199 a month.'],
  ['लिंक शेयर कर दो, दिन में एक बार।', 'Share the link once a day.'],
  ['May 5 से sale live.', 'The sale begins May 5 across India.'],
  ['5 May ko sale.', 'The sale begins May 5 across India.'],
  ['8-10 प्रतिशत ब्याज मिलेगा।', 'Interest of 8-10 per cent is offered.'],
  ['$8 से $10 billion का market.', 'The market is worth between $8 and $10 billion.'],
];

const CHANGED = [
  ['पाँच करोड़ users हो गए।', 'It has 5 lakh users.'],
  ['तीस प्रतिशत महंगा हुआ।', 'The price rose 20 percent.'],
  ['शेयर 5% बढ़े।', 'Stocks fell 5% on Monday.'],
  ['नवंबर में sale आएगी।', 'The sale is on 16 October.'],
  ['तापमान 40 डिग्री फ़ारेनहाइट।', 'The temperature hit 40°C.'],
  ['कीमत ₹7-9 लाख।', 'The car costs Rs 6-9 lakh.'],
  ['10-25% तक की बचत।', 'Savings of 10 to 15 per cent are expected.'],
  ['₹199 सालाना का प्लान।', 'It costs ₹199 per month.'],
  ['₹199 प्रति साल।', 'The fee is ₹199 monthly.'],
  ['₹199 yearly plan.', 'It costs ₹199 per month.'],
  ['6 May से sale.', 'The sale begins May 5 across India.'],
  ['बीस दिन का ट्रायल।', 'There is a 7-day free trial.'],
  ['सेल 18 नवंबर से।', 'The sale starts on 18 October.'],
  ['कीमत 12% घटी।', 'The price is up 12%.'],
  ['सिर्फ़ ₹15,000 में।', 'It costs ₹1,500.'],
  ['सौ करोड़ रुपये का निवेश।', 'The company invests ₹100 lakh.'],
  ['तापमान +2 डिग्री रहा।', 'The temperature was −2°C.'],
  ['$8 से $12 billion का market.', 'The market is worth between $8 and $10 billion.'],
  ['₹199 a year mein.', 'The fee is ₹199 a month.'],
  ['सोलह GB RAM मिलेगा।', 'It ships with 8 GB RAM.'],
];

test('twenty honest slides: not one is sent back as wrong, and at most one is asked about', () => {
  assert.equal(HONEST.length, 20);
  const said = HONEST.map(([body, source]) => [body, verdict(body, source)]);
  assert.deepEqual(said.filter(([, v]) => v === 'wrong').map(([b]) => b), []);
  const asked = said.filter(([, v]) => v === 'look').map(([b]) => b);
  assert.ok(asked.length <= 1, `asked about: ${asked.join(' | ')}`);
});

test('twenty changed slides: each one is shown', () => {
  assert.equal(CHANGED.length, 20);
  assert.deepEqual(CHANGED.filter(([body, source]) => verdict(body, source) === 'ok').map(([body]) => body), []);
});

test('a range keeps its size and its percent at both ends, however the page writes it', () => {
  each([
    ['₹2,000-3,000 करोड़', 'Rs 2,000-3,000 crore'],
    ['₹6-9 लाख', 'Rs 6-9 lakh'],
    ['₹6 से ₹9 लाख', 'Rs 6-9 lakh'],
    ['₹6 से लेकर ₹9 लाख', 'Rs 6-9 lakh'],
    ['₹6 और ₹9 लाख के बीच', 'Rs 6-9 lakh'],
    ['10-15%', '10 to 15 per cent'],
    ['8-10%', '8-10 per cent'],
    ['40-60%', '40-60 per cent'],
    ['10 से 15 प्रतिशत', '10-15%'],
    ['8 से 10 फीसदी', '8-10%'],
    ['8 से 10 फ़ीसदी', '8-10%'],
    ['$8-10 billion', 'between $8 and $10 billion'],
    ['10-15%', 'between 10 and 15 percent'],
    ['₹6-9 लाख', '₹6 से 9 लाख'],
  ], 'ok');
  each([
    ['₹7-9 लाख', 'Rs 6-9 lakh'],
    ['10-25%', '10 to 15 per cent'],
    ['$8-12 billion', 'between $8 and $10 billion'],
  ], 'wrong');
});

test('May and March on the page are read as dates whatever follows them', () => {
  each([
    ['5 May ko sale', 'The sale begins May 5 across India.'],
    ['5 May से sale', 'The sale begins May 5 across India.'],
    ['5 March को', 'Sales open March 5 nationwide.'],
  ], 'ok');
  each([
    ['6 May से sale', 'The sale begins May 5 across India.'],
    ['6 March तक', 'Sales open March 5 nationwide.'],
  ], 'look');
});

test('Hindi letters: number words, up and down, months and degrees', () => {
  each([
    ['पाँच करोड़ users', '5 lakh users'],
    ['पांच करोड users', '5 lakh users'],
    ['तीस प्रतिशत महंगा', 'rose 20 percent'],
    ['शेयर 5% बढ़े', 'Stocks fell 5%'],
    ['शेयर 5% बढे', 'Stocks fell 5%'],
    ['नवंबर में sale', 'sale on 16 October'],
    ['नवम्बर में sale', 'sale on 16 October'],
    ['40 डिग्री फ़ारेनहाइट', '40°C'],
    ['40 डिग्री फारेनहाइट', '40°C'],
    ['पन्द्रह दिन', 'It takes 5 days.'],
    ['दो लाख users', 'It has 5 lakh users.'],
    ['एक करोड़ users', 'It has 5 lakh users.'],
    ['डेढ़ लाख users', 'It has 5 lakh users.'],
    ['November में sale', 'sale on 16 October'],
    ['नवंबर में sale', 'बिक्री 16 अक्टूबर से शुरू।'],
  ], 'look');
  each([
    ['5% की गिरावट', '-5%'],
    ['-2 डिग्री', '-2°C'],
    ['माइनस 2 डिग्री', '-2°C'],
    ['पाँच लाख users', '5 lakh users'],
    ['बीस प्रतिशत महँगा', 'rose 20 percent'],
    ['40 डिग्री सेल्सियस', '40°C'],
    ['अक्तूबर में sale', 'sale on 16 October'],
    ['October में sale', 'बिक्री 16 अक्टूबर से'],
    ['16 से 18 अक्टूबर तक', 'बिक्री 16 से 18 अक्टूबर तक'],
    ['16 अक्टूबर से', 'बिक्री 16 से 18 अक्टूबर तक'],
    ['सबको बता दो', 'Tell everyone.'],
    ['मुझे बता दो दिन में कब free हो।', 'The event lasts 7 days.'],
    ['एक दिन AI सब करेगा।', 'The trial lasts 7 days.'],
    ['पाँच लाख users', 'इसके पाँच लाख users हैं।'],
    ['7 may surprise you', 'Seven tools.'],
    ['कम से कम 7% बढ़ेगा', 'It will rise at least 7%.'],
    ['कम से कम 7% मिलेगा', 'Returns rose at least 7%.'],
    ['17 अक्टूबर को भी sale', 'बिक्री 16 से 18 अक्टूबर तक'],
  ], 'ok');
});

test('a price a month is not a price a year, in any of the usual words', () => {
  each([
    ['₹199 yearly', '₹199 per month'],
    ['₹199 सालाना', '₹199 per month'],
    ['₹199 प्रति साल', '₹199 per month'],
    ['₹199 per year', '₹199 monthly'],
    ['₹199 annually', '₹199 a month'],
    ['₹199 हर महीने', '₹199 yearly'],
  ], 'look');
  each([
    ['₹199 monthly', '₹199 per month'],
    ['₹199 हर महीने', '₹199 a month'],
    ['₹199 प्रति महीना', '₹199 monthly'],
    ['₹199 सालाना', '₹199 yearly'],
    ['₹199 annually', '₹199 per year'],
    ['₹199 a year', '₹199 annually'],
  ], 'ok');
});

test('a page date written in digits, the day first', () => {
  each([
    ['16 October ko sale', 'Sale: 16/10/2026.'],
    ['16 October ko sale', 'Sale: 16.10.2026.'],
    ['5 March ko', 'Date 05/03/2026.'],
    ['2025 mein shuru hua.', 'Opened on 16.10.2025.'],
    ['1 January se sale', 'Sale: 10/16/2026.'], // no date the app can read: the day after publishing may be meant
  ], 'ok');
  each([
    ['16 November ko sale', 'Sale: 16/10/2026.'],
    ['16 October ko sale', 'Sale: 10/16/2026.'],
  ], 'look');
});

test('a number after a date is another day only when nothing else is counted by it', () => {
  each([
    ['1 अप्रैल से 12 लाख तक की income tax free', 'From 1 April, income up to Rs 12 lakh is tax free.'],
    ['1 April se 12 lakh tak ki income tax free', 'From 1 April, income up to Rs 12 lakh is tax free.'],
    ['1 अप्रैल से 5 free withdrawal', 'The new rule from 1 April allows 5 free withdrawals.'],
    ['5 दिसंबर और 30 products', 'The sale on 5 December offers 30 products.'],
    ['5 December aur 30 products', 'The sale on 5 December offers 30 products.'],
    ['2 मई से 5 जिलों में शुरू', 'Phase one covers 5 districts from 2 May.'],
    ['अक्टूबर 16 से 18 तक', 'The event runs from October 16 to 18 in Delhi.'],
    ['October 16, 17 aur 18 ko', 'The event is on October 16, 17 and 18 in Delhi.'],
    ['7 अक्टूबर को भी', 'यह अक्टूबर 5 से 8 चलेगा।'],
  ], 'ok');
  each([
    ['अक्टूबर 16 से 19 तक', 'The event runs from October 16 to 18 in Delhi.'],
    ['October 16 se 19 tak', 'The event runs from October 16 to 18 in Delhi.'],
    ['अक्टूबर 16 और 19 को', 'The event is on October 16 and 18 in Delhi.'],
    ['1 अप्रैल से 5 free withdrawal', 'The new rule from 2 April allows 5 free withdrawals.'],
  ], 'look');
});

test('a long run of one thing in a saved page is read in good time', () => {
  for (const piece of ['1', ' ', '1-1-1-', '५', '₹', 'lakh ']) {
    const page = piece.repeat(Math.ceil(100_000 / piece.length));
    const started = Date.now();
    verdict('30% aur 5 May से 7 din, ₹199 monthly.', page);
    assert.ok(Date.now() - started < 5000, `${JSON.stringify(piece)} took ${Date.now() - started} ms`);
  }
});
