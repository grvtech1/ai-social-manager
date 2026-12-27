// "Facts you said" on Check: the rows, their words and where the block stands. Pure. The presses: the browser test.
import test from 'node:test';
import assert from 'node:assert/strict';
import { factsModel } from '../public/v5/features/review/facts.model.js';
import { factsFrame, factsOffer, factsPageLine, factsRows } from '../public/v5/features/review/facts.view.js';
import { reviewModel } from '../public/v5/features/review/review.model.js';
import { reviewView } from '../public/v5/features/review/review.view.js';
import { createHolds } from '../public/v5/features/review/review.holds.js';
import { FACTS } from '../public/v5/strings/en.facts.js';

const PAGE = { url: 'https://example.com/lumo', title: 'Lumo <ships> a model' };
const OTHER = { url: 'https://example.org/india', title: 'Lumo in India' };
const fact = (said, state, over = {}) => ({ said, sentence: `वो ${said} वाली बात`, state, quote: state === 'on' ? `The page says ${said}.` : '', page: state === 'on' ? PAGE : null, ...over });
const model = (facts, over = {}) => factsModel({ facts, page: PAGE, offer: null, ...over });

test('each row says on the page or not on this page, never true and never wrong', () => {
  const m = model([fact('20 डॉलर', 'on'), fact('28 September', 'not'), fact('50 लाख', 'unchecked')]);
  assert.deepEqual(m.rows.map((r) => r.word), ['On the page', 'Not on this page', 'Not checked yet']);
  assert.equal(m.summary, '1 of 3 are on a page you checked.');
  assert.doesNotMatch(JSON.stringify(FACTS), /\b(true|false|wrong|correct|verified)\b/i);
});

test('before a page is read the rows claim nothing and there is no summary', () => {
  const m = factsModel({ facts: [fact('20 डॉलर', '')], page: null, offer: PAGE });
  assert.equal(m.rows[0].word, '');
  assert.equal(m.summary, '');
  assert.doesNotMatch(String(factsRows(m)), /class="chip/);
  assert.match(String(factsOffer(m)), /Is it this page\?.*data-facts-offered="https:\/\/example.com\/lumo"/s);
  assert.equal(String(factsPageLine(m)), '');
});

test('one fact and all facts have their own sentence', () => {
  assert.equal(model([fact('20 डॉलर', 'on')]).summary, 'It is on a page you checked.');
  assert.equal(model([fact('20 डॉलर', 'on'), fact('19 जुलाई', 'on')]).summary, 'All 2 are on a page you checked.');
});

test('the page\'s own sentence stands beside his, with a link; titles and text are escaped and only web links are links', () => {
  const m = model([fact('20 डॉलर', 'on'), fact('28 September', 'not', { sentence: '<img src=x>' })], { page: OTHER });
  const rows = String(factsRows(m, 'hi-Latn'));
  assert.match(rows, /<blockquote>The page says 20 डॉलर\.<\/blockquote><figcaption><a class="tlink" href="https:\/\/example.com\/lumo" target="_blank" rel="noopener noreferrer">Lumo &lt;ships&gt; a model<\/a>/);
  assert.match(rows, /<p class="sf-line" lang="hi-Latn">&lt;img src=x&gt;<\/p>/);
  assert.equal((rows.match(/<blockquote>/g) ?? []).length, 1, 'no cutting for a fact the page does not have');
  const odd = factsModel({ facts: [fact('5%', 'on', { page: { url: 'javascript:alert(1)', title: 'x' } })], page: PAGE });
  assert.match(String(factsRows(odd)), /<figcaption><b>x<\/b>/);
  assert.doesNotMatch(String(factsRows(odd)), /href=/);
});

test('the page is named once above the rows; a cutting names its page only when the sentences come from more than one', () => {
  const one = model([fact('20 डॉलर', 'on'), fact('12 GB', 'on')]);
  assert.doesNotMatch(String(factsRows(one)), /<figcaption>/);
  const two = model([fact('20 डॉलर', 'on'), fact('1700 रुपये', 'on', { page: OTHER })]);
  assert.equal((String(factsRows(two)).match(/<figcaption>/g) ?? []).length, 2);
  assert.match(String(factsRows(model([fact('20 डॉलर', 'on')], { page: OTHER }))), /<figcaption>/, 'a sentence from an older page says so');
});

test('his Hindi words are marked as Hindi for a screen reader, whatever the video is set to', () => {
  const rows = String(factsRows(model([fact('20 डॉलर', 'on'), fact('28 September', 'not', { sentence: 'from 28 September' })]), 'hi-Latn'));
  assert.match(rows, /<p class="sf-line" lang="hi">वो 20 डॉलर वाली बात<\/p>/);
  assert.match(rows, /<p class="sf-line" lang="hi-Latn">from 28 September<\/p>/);
});

test('one field and one button, and no box to tick', () => {
  const frame = String(factsFrame());
  assert.equal((frame.match(/<input/g) ?? []).length, 1);
  assert.equal((frame.match(/<button/g) ?? []).length, 1);
  assert.match(frame, /<label for="rv-facts-url">Link of the page you read<\/label>/);
  assert.match(frame, /role="status"/);
  assert.ok(frame.indexOf('data-facts-say') < frame.indexOf('data-facts-offer'), 'what a press answers stands right under the button');
});

const detail = (generation) => ({
  item: { id: 'cnt_1', title: 'A video', language: 'hinglish', state: 'review_required', current_version_id: 'v1' },
  version: { id: 'v1', version_no: 1, package: { generation, sources: [] } }, render: { id: 'r1' },
  qc: { id: 'q', render_id: 'r1', result: 'warn', checks: [{ id: 'facts.page', status: 'warn' }] },
  approvals: [], posts: [], urls: { video: '/files/m/a.mp4' },
});

test('the block stands on Check for a video from his recording only, and the check has its own name', () => {
  const own = String(reviewView(reviewModel(detail({ method: 'manual', provider: 'recording' })), { slots: [] }));
  assert.match(own, /<details class="box rv-fold rv-facts" data-facts hidden>/, 'a folded line, hidden while there is no fact');
  assert.match(own, /A date or number you said is not on a page/, 'a warning says the fault');
  const script = String(reviewView(reviewModel(detail({ method: 'ai', provider: 'gemini' })), { slots: [] }));
  assert.doesNotMatch(script, /data-facts/);
});

test('while his approval or a change is being sent the block is held too', () => {
  const held = [];
  const holds = createHolds({ host: { unsay() {} }, remake: () => null, sources: () => null, change: () => null, facts: () => ({ onBusy: (on) => held.push(on) }) });
  holds.first.onBusy(true);
  holds.change.onBusy(false);
  assert.deepEqual(held, [true, false]);
});
