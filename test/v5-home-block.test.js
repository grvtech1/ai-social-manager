// W3.2 S5: the block under the Home board. "Next" is the first board row that needs him (columns left to right, newest
// first), as a keyed sentence with a link; the numbers are the Results page's own (same functions, same platform default).
import test from 'node:test';
import assert from 'node:assert/strict';
import { nextStep, NEED_STAGES } from '../public/v5/features/home/next.model.js';
import { YOU_STAGES } from '../public/v2/shared/status-model.js';
import { blockView } from '../public/v5/features/home/block.view.js';
import { ranksView, defaultPlatform, outcomesView } from '../public/v5/features/results/results.view.js';
import { STRINGS } from '../public/v5/strings/en.js';

const B = STRINGS.home.block;
const T = STRINGS.results;
const now = Date.parse('2026-12-16T12:00:00Z');
const row = (id, stage, over = {}) => ({ id, title: 'Clip ' + id, lang: '', stage, editable: false, fromRecording: false, ...over });
const board = (cols) => ({ columns: ['scripts', 'making', 'ready', 'posted'].map((key) => ({ key, rows: cols[key] ?? [] })) });
const post = (id, platform, views, days) => ({
  contentId: 'v' + id, title: 'Clip ' + id, platform, publishedAt: new Date(now - days * 86400000).toISOString(),
  raw: { views }, calc: {}, latest: null,
});
const text = (s) => String(s).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

test('Next is the first board row that needs him, left to right and newest first, linked like the board links it', () => {
  const b = board({
    scripts: [row('s1', 'writing'), row('s2', 'record', { editable: true })],
    making: [row('m1', 'review')],
    ready: [row('r1', 'ready')],
  });
  assert.deepEqual(nextStep(b, ['m1', 'r1', 's2']), { kind: 'record', id: 's2', title: 'Clip s2', lang: '', to: 'edit' });
  assert.deepEqual(nextStep(b, ['m1', 'r1']), { kind: 'review', id: 'm1', title: 'Clip m1', lang: '', to: 'review' });
  assert.deepEqual(nextStep(b, ['r1']), { kind: 'ready', id: 'r1', title: 'Clip r1', lang: '', to: 'post' });
  assert.equal(nextStep(b, []), null, 'nothing needs him');
  assert.equal(nextStep(b, ['gone']), null, 'an id not on the board is not invented');
});

test('a posted video with an upload that needs one tap is a "fix" step that opens Post; a record step without an edit opens Script', () => {
  const b = board({ scripts: [row('s1', 'record')], posted: [row('p1', 'live')] });
  assert.deepEqual(nextStep(b, ['p1']), { kind: 'fix', id: 'p1', title: 'Clip p1', lang: '', to: 'post' });
  assert.equal(nextStep(b, ['s1']).to, 'script');
  assert.ok(Object.isFrozen(nextStep(b, ['s1'])));
});

test('the stages that need him are the shared "needs you" stages', () => {
  assert.deepEqual([...NEED_STAGES], [...YOU_STAGES]);
});

test('the Next sentence links the title, escaped, and says plainly when nothing needs him', () => {
  const s = String(blockView({ next: { kind: 'review', id: 'a b', title: 'Tom & <Jerry>', lang: 'hi-Latn', to: 'review' }, numbers: { failed: true }, now }));
  assert.match(s, /<a class="vl" href="#\/review\/a%20b" lang="hi-Latn">Tom &amp; &lt;Jerry&gt;<\/a>/);
  assert.match(s, /<p class="hb-next"><a [^>]+>Tom &amp; &lt;Jerry&gt;<\/a> needs your check\.<\/p>/);
  for (const kind of ['record', 'review', 'ready', 'fix']) assert.ok(B.next[kind].includes('{title}'), `${kind} names the video`);
  assert.ok(text(String(blockView({ next: null, numbers: { failed: true }, now }))).includes(B.nothing));
});

test('the numbers say quietly that they are loading, failed or not there yet: no alert, no button, no second Results link', () => {
  for (const [numbers, words] of [[undefined, T.loading], [{ failed: true }, B.failed], [{ summary: { posts: [], byTopic: [], byOpening: [] } }, T.afterFirst]]) {
    const s = String(blockView({ next: null, numbers, now }));
    assert.ok(text(s).includes(words), words);
    assert.doesNotMatch(s, /role="alert"|<button|href="#\/results"/);
  }
});

test('with posts: the best and worst of the last 7 days and the outcome row are the Results page’s own markup', () => {
  const posts = [...Array.from({ length: 7 }, (_, i) => post(i, 'instagram', 100 * (i + 1), 2 + (i % 4))), post(9, 'youtube', 50, 3)];
  const platform = defaultPlatform(posts, now);
  assert.equal(platform, 'instagram');
  const s = String(blockView({ next: null, numbers: { summary: { posts, byTopic: [], byOpening: [] } }, now }));
  assert.ok(s.includes(String(ranksView(posts, now, platform))), 'same best and worst as Results');
  assert.ok(s.includes(String(outcomesView(posts, now))), 'same outcome row as Results');
  assert.ok(text(s).includes(B.week.replace('{platform}', 'Instagram')));
  assert.equal((s.match(/<h1/g) ?? []).length, 0, 'Home keeps its one page heading');
  assert.doesNotMatch(s, /style=/);
});
