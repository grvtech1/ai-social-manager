// W3.2 S5: the block under the Home board. "Next" is a keyed sentence with a link (its order: test/v5-home-next.test.js); the numbers
// are the Results page's own (same functions, same platform default).
import test from 'node:test';
import assert from 'node:assert/strict';
import { nextView, numbersView } from '../public/v5/features/home/block.view.js';
import { ranksView, defaultPlatform, outcomesView } from '../public/v5/features/results/results.view.js';
import { STRINGS } from '../public/v5/strings/en.js';

const B = STRINGS.home.block;
const T = STRINGS.results;
const now = Date.parse('2026-12-16T12:00:00Z');
const post = (id, platform, views, days) => ({
  contentId: 'v' + id, title: 'Clip ' + id, platform, publishedAt: new Date(now - days * 86400000).toISOString(),
  raw: { views }, calc: {}, latest: null,
});
const text = (s) => String(s).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

test('the Next sentence links the title, escaped, and says plainly when nothing needs him', () => {
  const s = String(nextView({ kind: 'review', id: 'a b', title: 'Tom & <Jerry>', lang: 'hi-Latn', to: 'review' }));
  assert.match(s, /<a class="vl" href="#\/review\/a%20b" lang="hi-Latn">Tom &amp; &lt;Jerry&gt;<\/a>/);
  assert.match(s, /<p class="hb-next"><a [^>]+>Tom &amp; &lt;Jerry&gt;<\/a> needs your check\.<\/p>/);
  for (const kind of ['record', 'rejected', 'review', 'ready', 'fix', 'check', 'failed']) assert.ok(B.next[kind].includes('{title}'), `${kind} names the video`);
  assert.ok(text(String(nextView(null))).includes(B.nothing));
  // A one-tap fix can be a failed render (no post at all) or a failed post: the words fit both.
  assert.doesNotMatch(B.next.fix, /post/i);
});

test('the numbers say quietly that they are loading, failed or not there yet: no alert, no button, no second Results link', () => {
  for (const [numbers, words] of [[undefined, T.loading], [{ failed: true }, B.failed], [{ summary: { posts: [], byTopic: [], byOpening: [] } }, T.afterFirst]]) {
    const s = String(numbersView(numbers, now));
    assert.ok(text(s).includes(words), words);
    assert.doesNotMatch(s, /role="alert"|<button|href="#\/results"/);
  }
});

test('with posts: the best and worst of the last 7 days and the outcome row are the Results page’s own markup', () => {
  const posts = [...Array.from({ length: 7 }, (_, i) => post(i, 'instagram', 100 * (i + 1), 2 + (i % 4))), post(9, 'youtube', 50, 3)];
  const platform = defaultPlatform(posts, now);
  assert.equal(platform, 'instagram');
  const s = String(numbersView({ summary: { posts, byTopic: [], byOpening: [] } }, now));
  assert.ok(s.includes(String(ranksView(posts, now, platform))), 'same best and worst as Results');
  assert.ok(s.includes(String(outcomesView(posts, now))), 'same outcome row as Results');
  assert.ok(text(s).includes(B.week.replace('{platform}', 'Instagram')));
  assert.equal((s.match(/<h1/g) ?? []).length, 0, 'Home keeps its one page heading');
  assert.doesNotMatch(s, /style=/);
});
