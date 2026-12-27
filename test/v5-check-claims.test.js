// Row 2.8: "What it claims" on Check. The facts come from the server's own code (claimProof, dateConflicts, quoteCardProof) over made-up
// pages, so a change of its statuses or reasons fails here. Nothing in the list can be ticked, and nothing the server wrote is printed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { claimProof, dateConflicts, quoteCardProof } from '../src/scripting/fact-proof.js';
import { PAGE_TEXT_MAX } from '../src/research/fetch.js';
import { claimCount, claimsModel } from '../public/v5/features/review/claims.model.js';
import { claimsPanel, claimsView } from '../public/v5/features/review/claims.view.js';
import { mountClaims } from '../public/v5/features/review/claims.panel.js';
import { reviewModel } from '../public/v5/features/review/review.model.js';
import { reviewView } from '../public/v5/features/review/review.view.js';
import { CHECK_POST } from '../public/v5/strings/en.check-post.js';

const T = CHECK_POST.claims;
const NOW = Date.parse('2026-12-27T06:00:00.000Z');
const page = (id, publisher, evidenceId) => ({ id, title: `The page of ${publisher}`, publisher, url: `https://example.com/${id}`, evidenceId });
const claim = (id, type, sourceIds, text) => ({ id, type, sourceIds, text });
const card = (sourceId, text) => ({ broll: { kind: 'motion', motion: { type: 'quote', sourceId, text } } });
const PKG = {
  language: 'hinglish',
  sources: [page('s1', 'Example report', 'ev1'), page('s2', 'Example office', 'ev2'), page('s3', 'Example blog', null), page('s4', 'Example shop', 'ev4'), page('s5', 'Example news', 'ev5'), page('s6', 'Example prices', 'ev6'), page('s7', 'Example long page', 'ev7')],
  claims: [
    claim('c1', 'confirmed_fact', ['s1'], 'On 18 July the tool sent a tip'),
    claim('c2', 'confirmed_fact', ['s1', 's2'], 'The report went out on 8 October'),
    claim('c3', 'vendor_claim', ['s1'], '23,000 merchants use it, up 40%'),
    claim('c4', 'advice', [], 'Tell the tool what it must not do'),
    claim('c5', 'confirmed_fact', ['s3'], 'It costs ₹1,499 a month, or ₹14,990 a year'),
    claim('c6', 'demonstrated_result', ['s1'], 'The tool can fill in forms'),
    claim('c7', 'prediction', ['s4'], 'The plan costs ₹2,000'),
    claim('c8', 'rumor', ['s5'], 'It has 7,000 users'),
    claim('c9', 'a_later_kind', [], 'It saves 12 hours'),
    claim('c10', 'confirmed_fact', ['s6'], 'The price went from ₹1,000 to ₹1,500, up 50%'),
    claim('c11', 'confirmed_fact', ['s6'], 'The basic plan costs ₹900'),
    claim('c12', 'confirmed_fact', ['s7'], 'It has 8,125 pages'),
  ],
  scenes: [{ id: 'x1', ...card('s1', 'We never said this at all') }, { id: 'x2' }, { id: 'x3', ...card('s3', 'Some words') }],
};
const EVIDENCE = {
  ev1: { excerpt: 'On July 18, during a test, the tool sent a tip to a website. The report went out to the office on October 8. More than 23,000 merchants use the tool.' },
  ev2: { excerpt: 'The office said the report went out on 7 October 2026, two months later.' },
  ev4: { excerpt: '', check_note: 'blocked by the site' },
  ev5: { excerpt: ' ', check_note: '' },
  ev6: { excerpt: 'The price went from ₹1,000 to ₹1,500 this year. The basic plan does not cost ₹900 any more.' },
  ev7: { excerpt: 'words '.repeat(Math.ceil(PAGE_TEXT_MAX / 6)).slice(0, PAGE_TEXT_MAX) },
};
const factsOf = (pkg) => ({ claims: claimProof(pkg, EVIDENCE), dates: dateConflicts(pkg, EVIDENCE), quotes: quoteCardProof(pkg, EVIDENCE) });
const answer = (pkg = PKG, over = {}) => ({ versionId: 'v2', facts: factsOf(pkg), ...over });
const detail = (pkg = PKG, over = {}) => ({
  item: { id: 'cnt_1', title: 'A video', state: 'review_required', language: 'hinglish', current_version_id: 'v2' }, version: { id: 'v2', version_no: 3, package: pkg },
  render: { id: 'r1', status: 'succeeded' }, qc: { id: 'qc1', render_id: 'r1', result: 'pass', checks: [] }, approvals: [], posts: [],
  sourceChecks: [{ sourceId: 's1', status: 'active', checkedAt: '2026-12-12T06:00:00.000Z' }, { sourceId: 's2', status: 'changed', checkedAt: '2026-12-20T06:00:00.000Z' }],
  urls: { video: '/files/media/a.mp4', cover: null }, ...over,
});
const model = (pkg, over) => claimsModel(answer(pkg, over), detail(pkg), { now: NOW });
const row = (id, m = model()) => m.rows.find((r) => r.id === id);

test('every claim, with what the app found, in the words of the brief', () => {
  assert.deepEqual(model().rows.map((r) => [r.id, r.word]), [
    ['c3', 'One number is missing'], ['c2', 'Look yourself'], ['c11', 'Look yourself'],
    ['c5', 'Not checked'], ['c7', 'Not checked'], ['c8', 'Not checked'], ['c9', 'Not checked'], ['c12', 'Not checked'],
    ['c1', 'Found on the page'], ['c4', 'Needs no proof'], ['c6', 'No number or date in it'], ['c10', 'Found on the page'],
  ], 'the ones he has to look at come first');
  assert.equal(model().summary, '8 to look at yourself, 2 found on the page, 2 with nothing to look up.');
  assert.equal(row('c1').text, PKG.claims[0].text, 'in the words of the script');
  const two = { ...PKG, claims: [claim('c1', 'confirmed_fact', ['s1'], 'Up 41% with 612 people')] };
  assert.equal(row('c1', model(two)).word, '2 numbers are missing');
});

test('a claim that is found shows the sentence of the page, the link and when the page was checked', () => {
  const c1 = row('c1');
  assert.deepEqual(c1.proofs, [{ lead: T.says, quote: 'On July 18, during a test, the tool sent a tip to a website.', page: { title: 'The page of Example report', url: 'https://example.com/s1', meta: 'The page is still online, checked 12 Dec' }, sourceId: 's1' }]);
  assert.deepEqual(c1.pages, [], 'its page is not listed twice');
  assert.deepEqual([c1.tone, row('c3').tone, row('c5').tone, row('c6').tone], ['ok', 'warn', 'warn', '']);
  assert.deepEqual(row('c10').notes, ['Worked out: 50% ≈ (₹1,500 ÷ ₹1,000 − 1).']);
});

test('what is missing, not checked, said the other way round or dated differently is told, each in the app’s own words', () => {
  assert.deepEqual(row('c3').notes, ['Not on the page: 40%.']);
  assert.deepEqual(row('c11').proofs.map((p) => [p.lead, p.quote]), [['₹900 is on the page, but this sentence may say something else:', 'The basic plan does not cost ₹900 any more.']]);
  assert.deepEqual(row('c2').notes, ['The script says 8 October. Example office says 7 October 2026.']);
  assert.deepEqual(row('c2').pages.map((p) => p.meta), ['The page has changed, checked 20 Dec'], 'the page with the other date is there to open');
  assert.deepEqual(row('c5').notes, [`${T.why.notSaved} Not checked: ₹1,499, ₹14,990.`], 'one line for one reason');
  assert.deepEqual(['c7', 'c8', 'c9', 'c12'].map((id) => row(id).notes[0].split(' Not checked')[0]), [T.why.blocked, T.why.noWords, T.why.noPage, T.why.firstPart]);
  assert.deepEqual(row('c7').pages.map((p) => [p.title, p.url]), [['The page of Example shop', 'https://example.com/s4']], 'what the app could not read, he can');
  assert.deepEqual(model().quotes, ['The quote on line 1 is not word for word on the page of Example report. Compare the two.', 'The quote on line 3 was not checked: the words of its page are not saved.']);
});

test('the reasons the server gives are never printed: each has words of the app, an unknown one too', () => {
  const m = String(claimsView(model()));
  for (const { unchecked, review } of factsOf(PKG).claims) for (const x of [...unchecked, ...review]) assert.ok(!m.includes(x.why) && !m.includes(x.why.split(' (')[0]), x.why);
  const later = answer();
  later.facts.claims = [{ ...later.facts.claims[0], status: 'unchecked', quote: null, sourceId: null, unchecked: [{ text: '18 July', sourceIds: ['s1'], why: 'a later reason' }] }, { claimId: 'c2', status: 'a_later_status' }];
  const shown = claimsModel(later, detail(), { now: NOW });
  assert.deepEqual(row('c1', shown).notes, [`${T.why.other} Not checked: 18 July.`]);
  assert.equal(row('c2', shown).word, T.word.unchecked, 'a status it does not know is not "found"');
  assert.equal(row('c3', shown).word, T.word.unchecked, 'a claim without an answer is not "found"');
});

test('the kind is said in words; one this app does not know is a claim', () => {
  assert.deepEqual(['c1', 'c3', 'c6', 'c7', 'c8', 'c4', 'c9'].map((id) => row(id).kind), ['Fact', 'What the company says', 'A result that was shown', 'Prediction', 'Rumour', 'Advice', 'Claim']);
});

test('a number that stands on another page of the video, one said in words, and one only worked out', () => {
  const facts = (over) => ({ versionId: 'v2', facts: { claims: [{ claimId: 'c1', status: 'quoted', found: [], missing: [], unchecked: [], worked: [], elsewhere: [], review: [], notes: [], quote: null, sourceId: null, ...over }] } });
  const only = { ...PKG, claims: [PKG.claims[0]], scenes: [] };
  const shown = (over) => row('c1', claimsModel(facts(over), detail(only), { now: NOW }));
  assert.deepEqual(shown({ elsewhere: [{ text: '23,000', sourceId: 's2' }] }).proofs.map((p) => [p.lead, p.page.title]), [['23,000 is on another page of this video:', 'The page of Example office']]);
  assert.deepEqual(shown({ found: ['100'], notes: [{ text: '100' }] }).notes, ['Said in words: 100. Listen if it is the number on the page.']);
  assert.equal(shown({ worked: [{ text: '50%', how: '50% = 1 ÷ 2' }] }).word, T.word.worked, 'not "found": the number itself stands on no page');
});

test('markup: words are escaped, only a web address is a link, and there is nothing to tick or send', () => {
  const odd = { ...PKG, sources: [{ ...PKG.sources[0], title: '<img src=x>', url: 'javascript:alert(1)' }], claims: [claim('c1', 'confirmed_fact', ['s1'], 'On 18 July <b>it</b> sent a tip')], scenes: [] };
  const m = String(claimsView(model(odd), { lang: 'hi-Latn' }));
  assert.match(m, /<p class="cl-text" lang="hi-Latn">On 18 July &lt;b&gt;it&lt;\/b&gt; sent a tip<\/p>/);
  assert.match(m, /<b>&lt;img src=x&gt;<\/b>/);
  assert.doesNotMatch(m, /javascript:|<img/);
  const all = String(claimsView(model())) + String(claimsPanel(12));
  assert.match(all, /<a class="tlink" href="https:\/\/example\.com\/s1" target="_blank" rel="noopener noreferrer">/);
  assert.doesNotMatch(all, /<(input|button|select|textarea|form)\b/, 'this list is for reading');
});

test('Check has the folded list with the sources, with their number; without claims or without a finished video there is none', () => {
  const shown = (d) => String(reviewView(reviewModel(d, { now: NOW }), { slots: [{}] }));
  const m = shown(detail());
  assert.match(m, /<details class="box rv-fold rv-claims" data-claims><summary><b>What it claims<\/b> <span>12 claims<\/span><\/summary>/);
  // the folded lines stand after the box he ticks in: claims, then sources
  assert.ok(m.indexOf('id="rv-slot-0"') < m.indexOf('data-claims'));
  assert.ok(m.indexOf('data-claims') < m.indexOf('data-sources-body'));
  assert.match(shown(detail(PKG, { item: { ...detail().item, state: 'published' }, posts: [{ id: 'p', platform: 'youtube', state: 'published', version_id: 'v2' }] })), /data-claims/);
  assert.doesNotMatch(shown(detail({ ...PKG, claims: [] })), /data-claims/);
  assert.equal(claimCount(detail(PKG, { render: null })), 0);
  assert.match(shown(detail({ ...PKG, claims: [PKG.claims[0]] })), /<span>1 claim<\/span>/);
});

/** The folded box with its two places; `press(act)` is a click on the button that is drawn. */
function fakeBox() {
  const doc = { activeElement: null };
  const at = {};
  const say = { textContent: '', focus: () => { doc.activeElement = say; } };
  const body = { innerHTML: '', contains: (el) => el === 'button' };
  const box = Object.assign(new EventTarget(), { open: false, ownerDocument: doc, querySelector: (s) => (s === '[data-claims-say]' ? say : body) });
  const real = box.addEventListener.bind(box);
  box.addEventListener = (type, fn, options) => { at[type] = fn; real(type, () => {}, options); options.signal.addEventListener('abort', () => { delete at[type]; }); };
  return { box, say, body, doc, open: () => { box.open = true; return at.toggle?.(); }, press: (act) => { doc.activeElement = 'button'; at.click?.({ target: { closest: () => ({ dataset: { claimsAct: act } }) } }); } };
}
const settled = () => new Promise((resolve) => { setImmediate(resolve); });

test('the list is read once, when he opens it, with a plain read; closing and opening asks nothing more', async () => {
  const rig = fakeBox();
  const calls = [];
  mountClaims(rig.box, { id: 'cnt_1', api: async (...args) => { calls.push(args); return answer(); }, detail: detail(), reload: () => assert.fail('no reload'), now: () => NOW });
  assert.deepEqual(calls, [], 'nothing before he opens it');
  rig.open();
  assert.equal(rig.say.textContent, T.reading);
  await settled();
  assert.deepEqual(calls, [['GET', '/api/content/cnt_1/storyboard']]);
  assert.match(rig.say.textContent, /^8 to look at yourself/);
  assert.equal((rig.body.innerHTML.match(/data-claim="/g) ?? []).length, 12);
  rig.open();
  await settled();
  assert.equal(calls.length, 1);
});

test('a failed read says so and can be tried again; the server’s sentence is not shown', async () => {
  const rig = fakeBox();
  let fail = true;
  mountClaims(rig.box, { id: 'cnt_1', api: async () => { if (fail) throw Object.assign(new Error('no such table: x'), { hint: 'run it again' }); return answer(); }, detail: detail(), reload() {}, now: () => NOW });
  rig.open();
  await settled();
  assert.equal(rig.say.textContent, T.failed);
  assert.match(rig.body.innerHTML, /data-claims-act="retry">Try again</);
  fail = false;
  rig.press('retry');
  assert.equal(rig.doc.activeElement, rig.say, 'the button went away: the keyboard is on the sentence');
  await settled();
  assert.match(rig.say.textContent, /found on the page/);
});

test('a script that changed since the page was opened: no list of the old one, one press loads the page again', async () => {
  const rig = fakeBox();
  let reloads = 0;
  mountClaims(rig.box, { id: 'cnt_1', api: async () => answer(PKG, { versionId: 'v3' }), detail: detail(), reload: () => { reloads += 1; }, now: () => NOW });
  rig.open();
  await settled();
  assert.equal(rig.say.textContent, T.changed);
  assert.doesNotMatch(rig.body.innerHTML, /data-claim="/);
  rig.press('reload');
  assert.equal(reloads, 1);
});

test('an answer that comes after he left the page draws nothing', async () => {
  const rig = fakeBox();
  let send;
  const panel = mountClaims(rig.box, { id: 'cnt_1', api: () => new Promise((resolve) => { send = resolve; }), detail: detail(), reload() {}, now: () => NOW });
  rig.open();
  panel.cleanup();
  send(answer());
  await settled();
  assert.equal(rig.body.innerHTML, '');
  assert.equal(mountClaims(null, {}), null, 'a page without the box');
});
