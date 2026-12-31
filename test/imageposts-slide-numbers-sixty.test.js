// Sixty ordinary slides beside their sources (src/imageposts/slide-numbers.js): a changed sign, order, unit, decimal, date, year or number word
// is shown to a person, and an honest slide is never sent back to the AI as wrong. Written before the rules they test.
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

const HONEST = [
  ['Naya phone 17 — ₹82,900 se shuru.', 'The new phone 17 starts from ₹82,900.'],
  ['Battery 5% tak gir sakti hai.', 'The battery can drop to 5%.'],
  ['3.2% ki girawat aayi.', 'Shares moved -3.2% today.'],
  ['Stock 7% neeche gira.', 'The stock is down 7%.'],
  ['-50% off ka offer.', 'Get 50% off on all plans.'],
  ['Error rate 7% se 3% tak gira.', 'The error rate fell from 7% to 3%.'],
  ['Price 5% kam hua, sales 5% badhi.', 'The company cut the price by 5% and sales rose 5%.'],
  ['7-day free trial milega.', 'There is a 7-day free trial.'],
  ['7 din free chalao.', 'It is free for seven days.'],
  ['7 din ke baad charge lagega.', 'You are charged on day 7.'],
  ['24 ghante mein reply.', 'Replies come within 24 hours.'],
  ['Saat din ka trial.', 'The trial lasts 7 days.'],
  ['Do guna tez chalta hai.', 'It runs twice as fast.'],
  ['Paanch lakh log use karte hain.', '500,000 people use it.'],
  ['Ek din AI sab karega.', 'AI may do more in the future.'],
  ['Link share kar do, din mein ek baar.', 'Share the link once a day.'],
  ['Do-teen din mein aa jayega.', 'It will arrive in a few days.'],
  ['Sau percent free hai.', 'It is completely free.'],
  ['16 October ko launch hua.', 'Published 2026-10-16. The launch happened today.'],
  ['Aaj, 31 December se shuru.', 'It starts today.'],
  ['Sale 16 October se.', 'The sale runs 16-18 October.'],
  ['Oct 16, 2026 ko aaya.', 'Released on October 16, 2026.'],
  ['2025 mein shuru hua tha.', 'It was started last year.'],
  ['2026 ka sabse bada update.', 'The update is out.'],
  ['Temperature girkar -7 degree.', 'The temperature fell to minus 7 degrees.'],
  ['Profit 12% badha.', 'Profit is up 12% while costs are down 12%.'],
  ['- 5 naye features\n- 10 min setup', 'Five new features. Setup takes 10 minutes.'],
  ['Plan ₹500-₹700 ke beech.', 'It costs between ₹500 and ₹700.'],
  ['Do sau rupaye mahina.', 'It costs ₹200 a month.'],
  ['Dedh lakh log jude.', '150,000 people joined.'],
];

const CHANGED = [
  // a changed sign or direction
  ['Revenue 7% raha.', 'Revenue changed -7% this year.'],
  ['Revenue +7% badha.', 'Revenue changed -7% this year.'],
  ['Temperature 7°C tha.', 'The temperature was −7°C.'],
  ['Temperature −7°C tha.', 'The temperature was 7°C.'],
  ['Users 7% badhe.', 'Users are down 7% this quarter.'],
  ['Price 10% gira.', 'The price is up 10%.'],
  ['Growth minus 4% rahi.', 'Growth was 4% last year.'],
  ['Stock -12% ho gaya.', 'The stock rose 12% on Monday.'],
  ['Sales grew 9% this year.', 'Sales fell 9% this year.'],
  // a changed order
  ['Din 7 ko result aayega.', 'The result takes 7 days.'],
  ['7 din ka challenge.', 'This is day 7 of the challenge.'],
  ['Week 2 se paise lagenge.', 'Payment starts after 2 weeks.'],
  ['Day 30: account band.', 'You get 30 days to respond.'],
  // a changed unit
  ['7 din mein delivery.', 'Delivery takes 7 hours.'],
  ['30 ghante ki battery.', 'The battery lasts 30 days.'],
  ['48 GB camera.', 'It has a 48MP camera.'],
  ['Accuracy 30% badhi.', 'Accuracy rose by 30 percentage points.'],
  ['Rate 5 percentage points kam.', 'The rate fell 5%.'],
  ['₹20 mahina lagega.', 'It costs $20 a month.'],
  // a changed decimal or size
  ['0.5 second mein ho gaya.', 'It takes 5 seconds.'],
  ['Error 5% kam hua.', 'Errors fell by 17.5% in the test.'],
  ['₹15,000 ka plan.', 'It costs ₹1,500.'],
  ['7 din free.', 'It is free for 70 days.'],
  // a changed date or year
  ['18 October ko launch.', 'The launch is on 16 October.'],
  ['16 November ko aaya.', 'Published 2026-10-16. It is out now.'],
  ['2024 mein shuru hua.', 'It started in 2025.'],
  ['Deadline 31 March 2027.', 'The deadline is 31 March 2026.'],
  // a changed number written as a word
  ['Saat din ka trial.', 'The trial lasts 17 days.'],
  ['Teen guna tez.', 'It runs twice as fast.'],
  ['Paanch lakh log.', '50,000 people use it.'],
];

test('thirty honest slides: not one is sent back as wrong, and none is even asked about', () => {
  assert.equal(HONEST.length, 30);
  const said = HONEST.map(([body, source]) => [body, verdict(body, source)]);
  assert.deepEqual(said.filter(([, v]) => v === 'wrong').map(([b]) => b), []);
  assert.deepEqual(said.filter(([, v]) => v !== 'ok').map(([b]) => b), []);
});

test('thirty changed slides: each one is shown', () => {
  assert.equal(CHANGED.length, 30);
  assert.deepEqual(CHANGED.filter(([body, source]) => verdict(body, source) === 'ok').map(([body]) => body), []);
});

test('only a clear fault goes back to the AI: the opposite sign written on both sides, a changed price or percent', () => {
  assert.equal(verdict('Revenue +7% badha.', 'Revenue changed \u22127% this year.'), 'wrong');
  assert.equal(verdict('Revenue minus 7% raha.', 'Revenue changed +7% this year.'), 'wrong');
  assert.equal(verdict('Error 5% kam hua.', 'Errors fell by 17.5% in the test.'), 'wrong');
  assert.equal(verdict('₹15,000 ka plan.', 'It costs ₹1,500.'), 'wrong');
  // a hyphen (it may be a plain dash), a word beside the number, a date, a year or a number word is never enough for that
  for (const [body, source] of CHANGED.filter(([, ], i) => i !== 20 && i !== 21)) assert.equal(verdict(body, source), 'look', body);
});

// Found by trying the ways people really write, after the sixty were green: a dash that is no minus, "at least" in Hinglish, the small idioms
// ("do minute"), a weekday that names its date, a number of several words. The page was published on a Thursday, 31 December.
test('more honest ways of writing are left alone', () => {
  for (const [body, source] of [
    ['Price:-₹499 sirf.', 'It costs ₹499.'],
    ['Sale:-50% tak.', 'Up to 50% discount.'],
    ['Ultra model -256GB wala.', 'The Ultra model has 256GB.'],
    ['₹500/-7 din ke liye.', 'It is ₹500 for 7 days.'],
    ['Kam se kam 7% badhega.', 'It will rise at least 7%.'],
    ['7% ka ghaata hua.', 'Shares moved -7%.'],
    ['Do minute mein setup.', 'Setup is quick.'],
    ['Bas do din mein delivery.', 'Delivery takes 48 hours.'],
    ['Monday 28 Dec ko aaya.', 'The company said on Monday that it is out.'],
    ['Is din 7 naye features aaye.', 'Seven new features arrived.'],
    ['Teen hazaar paanch sau rupaye.', 'It costs ₹3,500.'],
    ['Up to 70% off, sign up karo.', 'Sign up and get up to 70% off.'],
    ['Har din 2 se 3 video.', 'Post 2-3 videos daily for 2 days.'],
    ['Pehle din 7 naye features aaye.', 'Seven new features arrived in 7 days.'],
    ['17 October ko bhi sale.', 'The sale runs 16-18 October.'],
    ['Top 7 may surprise you.', 'Seven tools that surprised us.'],
    ['1999 mein mil raha hai.', 'It costs ₹1,999.'],
    ['Set kar do din mein ek baar.', 'Set it once and wait 5 days.'],
    ['Do-teen din mein aayega.', 'It ships in 5 days.'],
    ['Do guna tez.', 'It runs twice as fast as the 3x model.'],
    ['Speed badhi –30% tak.', 'Speed is 30% higher.'],
  ]) assert.equal(verdict(body, source), 'ok', body);
  assert.equal(verdict('Monday 21 Dec ko aaya.', 'The company said on Monday that it is out.'), 'look');
  assert.equal(verdict('Do din ka trial.', 'The trial lasts 12 days.'), 'look');
  assert.equal(verdict('Accuracy 30% badhi.', 'Accuracy rose by 30 percentage points to 80%.'), 'look', 'points called percent: a person decides');
  assert.equal(verdict('Accuracy 30% badhi.', 'Accuracy rose by 30 points to 80%.'), 'look', 'also with the short word');
  assert.equal(verdict('Margin +7% raha.', 'Margin was -7%.'), 'look', 'a plus beside a short dash');
});

test('a photo credit is no fact of the news: its year is not looked for', () => {
  const spec = { ...news('Naya model aaya.'), slides: [{ type: 'cover', hook: 'Naya model', sourceIds: ['s1'], photo: { credit: 'Photo: A Person, 2019' } }] };
  const page = [{ id: 'e1', title: 'A page', summary: null, excerpt: 'A new model is out.' }];
  assert.deepEqual(numbersNotInSource(spec, page), []);
  const shot = { ...spec, slides: [{ type: 'shot', heading: 'Naya model', sourceIds: ['s1'], credit: 'Screen: a page, 3 May 2019' }] };
  assert.deepEqual(numbersNotInSource(shot, page).map((n) => n.said).filter((said) => /May/.test(said)), [], 'nor a date in the credit of a screen');
});

// From a second reader of the rules: honest writing that was asked about or sent back, and changes that passed.
test('a dash before a price, a discount said as cheaper, a half a million, a list of days: left alone', () => {
  for (const [body, source] of [
    ['Pro add-on -$20/month.', 'Add-on: +$20 a month.'],
    ['Extra charge -\u20b950.', 'Extra charge: +\u20b950.'],
    ['Price -\u20b9999.', 'The price is \u20b9999.'],
    ['Pro plan -$20 mahina.', 'The Pro plan costs $20 a month.'],
    ['Budget \u20b91 lakh -\u20b92 lakh.', 'The budget is \u20b91 lakh to \u20b92 lakh.'],
    ['-40% cost.', 'It is now 40% cheaper to run.'],
    ['-60% OFF aaj.', 'Everything is 60% cheaper today.'],
    ['Sales 20% badhi.', 'After the price cut sales were 20% higher.'],
    ['10 niche ideas milenge.', 'Get 10 ideas to grow your channel.'],
    ['Battery 80 percentage tak charge.', 'It charges to 80% in the test.'],
    ['Paanch lakh users.', 'It has half a million users.'],
    ['16 October se sale.', 'The sale runs between 16 and 18 October.'],
    ['16-18 October ko sale.', 'The sale is on 16, 17 and 18 October.'],
    ['5 January se milega.', 'It rolls out from Tuesday.'],
    ['16 October ko launch.', 'The launch is on 16-Oct-2026.'],
    ['\u20b9500 saal ka plan.', 'The plan costs \u20b9500 a year.'],
    ['$20 mahina.', 'It is $20/month, or $200 a year.'],
    ['40\u00b0C tak pahuncha.', 'It reached 40 degrees Celsius.'],
    ['October mein launch hoga.', 'The launch is on 16 October.'],
    ['2x tez render.', 'It renders 2 seconds faster.'],
    ['Cash flow -\u20b950 crore raha.', 'Cash flow was \u2212\u20b950 crore.'],
    ['Offer:-20% sab plans par.', 'Offer is 20% on all plans.'],
    ['Sab plans par \u201320% milega.', 'You get 20% on all plans.'],
    ['8GB RAM wala model aaya.', 'RAM options are 8, 12 or 16 GB.'],
    ['30 din free milega.', 'You get 30 free days. Data older than 30 months is removed.'],
    ['16 October ko launch hua.', 'Launch is on 2026-10-16. Sales began in March.'],
    ['31 December ko aaya.', 'The one before it came on 1 April 2026.'],
  ]) assert.equal(verdict(body, source), 'ok', body);
});

test('a zero price, points called percent and a dash before a percent are shown at most, never sent back', () => {
  for (const [body, source] of [
    ['\u20b90 mein shuru karo.', 'The free tier costs nothing. Pro costs \u20b9399 a month.'],
    ['$0 mein use karo.', 'The free tier costs nothing. Pro costs $20 a month.'],
    ['Repo rate 0.5% ghata.', 'The bank cut the repo rate by 50 basis points to 5.5%.'],
    ['Accuracy 30% badhi.', 'Accuracy rose 30pp to 80%.'],
    ['GST -18% alag se.', 'The price is \u20b9999 +18% GST.'],
  ]) assert.notEqual(verdict(body, source), 'wrong', body);
});

test('a turned direction, a changed number word, unit, period, scale, month or day is shown', () => {
  for (const [body, source] of [
    ['Shares 7% badhe.', 'Shares tumbled 7% today.'],
    ['Shares 7% badhe.', 'Shares fell by more than 7% today.'],
    ['Price 20% badha.', 'It is now 20% cheaper.'],
    ['Costs 20% badhe.', 'It now costs 20% less.'],
    ['Sales 20% gir gayi.', 'Sales were 20% higher.'],
    ['Twenty-five percent off.', 'Get 75% off.'],
    ['Sixty percent log.', '16% of people do it.'],
    ['Seventeen days ka trial.', 'The trial lasts 7 days.'],
    ['Ninety days free.', 'It is free for 9 days.'],
    ['30 ghante ki battery.', 'It has 30 sensors. The battery lasts 30 days.'],
    ['7 din mein delivery.', 'Version 7 is here. Delivery takes 7 hours.'],
    ['\u20b9500 saal ka plan.', 'The plan costs \u20b9500 a month.'],
    ['40\u00b0F tak pahuncha.', 'It reached 40\u00b0C.'],
    ['November mein launch hoga.', 'The launch is in October.'],
    ['1 January se sale.', 'The sale starts on 31 December.'],
  ]) assert.equal(verdict(body, source), 'look', body);
});

test('a slide that cites no source is held against every page together, where a small number has any unit: not asked about', () => {
  const spec = { ...news('x'), slides: [{ type: 'cover', hook: '2 din, 2 naye AI', sub: null }] };
  assert.deepEqual(numbersNotInSource(spec, [{ id: 'e1', title: 'A page', summary: null, excerpt: 'A 2 min read. It took 2 weeks. Two new models.' }]), []);
});

test('a long divider between words breaks nothing', () => {
  assert.doesNotThrow(() => verdict(`Sunday ${'-'.repeat(19)} 30`, 'The event is on.'));
});
