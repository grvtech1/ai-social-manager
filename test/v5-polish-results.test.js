// Polish round (27 Dec): Results opens with a result, everything else is short. The rules and the order, on made-up videos.
import test from 'node:test';
import assert from 'node:assert/strict';
import { bestModel } from '../public/v5/features/results/best.model.js';
import { bestView } from '../public/v5/features/results/best.view.js';
import { drawModel } from '../public/v5/features/results/draw.model.js';
import { drawBody } from '../public/v5/features/results/draw.view.js';
import { groupsAnswer, groupsBody } from '../public/v5/features/results/groups.view.js';
import { nextView } from '../public/v5/features/results/next.view.js';
import { nextStep } from '../public/v5/features/results/next.model.js';
import { dueView } from '../public/v5/features/results/due.view.js';
import { resultsView } from '../public/v5/features/results/results.view.js';
import { promptView } from '../public/v5/features/home/home.view.js';
import { home as HOME } from '../public/v5/strings/en.home.js';
import { findLines, MAX_LINES } from '../public/v5/core/find.model.js';
import { videosPage } from '../public/v5/features/videos/videos.model.js';
import { pageView } from '../public/v5/features/videos/videos.view.js';
import { labelsFor, labelsView } from '../public/v5/ui/sub-labels.js';

const now = Date.parse('2026-12-20T12:00:00Z');
const at = (days) => new Date(now - days * 86_400_000).toISOString();
const post = (id, views, { days = 5, platform = 'youtube', ...rest } = {}) => ({
  contentId: id, title: `Clip ${id}`, platform, publishedAt: at(days), raw: views === null ? {} : { views }, calc: {}, ...rest,
});
const many = (list, extra = {}) => list.map((views, i) => post(`v${i}`, views, { days: i + 3, ...extra }));
const text = (markup) => String(markup).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

test('the best video of the last 28 days is named with its views and how far above the usual it is', () => {
  const posts = [...many([395, 100, 200, 265, 232]), post('old', 9000, { days: 40 })];
  const m = bestModel(posts, now);
  assert.equal(m.kind, 'best');
  assert.equal(m.id, 'v0', 'a video older than 28 days is not the news');
  assert.equal(m.views, 395);
  assert.equal(m.platform, 'youtube');
  assert.match(text(bestView(m)), /395 views on YouTube, 1\.6 times your usual/);
  assert.match(String(bestView(m)), /<h2/); // release 11: the page has its own name as h1 ("Results"), the answer is its first h2
  assert.match(String(bestView(m)), /href="#\/post\/v0"/);
});

test('a best video near the usual, under it, or beside a tiny usual is said honestly', () => {
  assert.match(text(bestView(bestModel(many([210, 200, 195]), now))), /210 views on YouTube, about your usual/);
  const under = [...many([100, 110]), post('a', 900, { days: 40 }), post('b', 950, { days: 41 }), post('c', 990, { days: 42 })];
  assert.match(text(bestView(bestModel(under, now))), /110 views on YouTube, under your usual of 900/);
  // From ten times on, a part of a time says nothing: a whole number.
  assert.match(text(bestView(bestModel(many([12400, 245, 232, 220]), now))), /12,400 views on YouTube, 52 times your usual/);
  assert.equal(text(bestView(bestModel(many([8, 2, 1]), now))).includes('times'), false);
});

test('when no best video can be named, one sentence says what is missing and how many are needed', () => {
  const few = bestModel(many([300]), now);
  assert.equal(few.kind, 'few');
  assert.equal(few.need, 2);
  assert.match(text(bestView(few)), /No best video to name yet 1 video has numbers\. 2 more are needed\./);
  assert.match(text(bestView(bestModel(many([null, null]), now))), /No video has numbers yet\. 3 are needed\./);
  const old = bestModel(many([1, 2, 3].map(() => 50), { days: 60 }), now);
  assert.equal(old.kind, 'old');
  assert.match(text(bestView(old)), /No video from the last 28 days has numbers yet\./);
});

test('one very big video is cut, the others get a scale of their own, and a line says so', () => {
  const big = drawModel(many([12400, 400, 200, 100]), 'youtube', 'views');
  assert.equal(big.cut, 12400);
  assert.deepEqual(big.rows.map((r) => r.width), [100, 80, 40, 20]);
  const html = String(drawBody(many([12400, 400, 200, 100]), { platform: 'youtube', metric: 'views' }, false));
  assert.match(html, /The longest bar is cut: 12,400\./);
  assert.match(html, /dw-torn/);
  const near = drawModel(many([1600, 400, 200]), 'youtube', 'views');
  assert.equal(near.cut, null, 'four times the second is not yet cut');
  assert.doesNotMatch(String(drawBody(many([1600, 400]), { platform: 'youtube', metric: 'views' }, false)), /dw-torn|is cut/);
  assert.equal(drawModel(many([50, 0, 0]), 'youtube', 'views').cut, null, 'zeros give no scale');
});

test('a long number gets a wider column in every row, and the bar of the named video is the marked one', () => {
  const pick = { platform: 'youtube', metric: 'views' };
  const posts = many([124000, 245, 232]);
  const out = String(drawBody(posts, pick, false, bestModel(posts, now)));
  assert.match(out, /class="dw-chart dw-long"/);
  assert.equal(out.split(' is-lead').length - 1, 1);
  assert.match(out, /is-lead"><a href="#\/post\/v0"/);
  assert.doesNotMatch(String(drawBody(many([395, 245, 232]), pick, false)), /dw-long|is-lead/);
});

test('the closed line of the groups says which does best, or that there is not enough yet', () => {
  const pick = { platform: 'youtube', metric: 'views' };
  const of = (views, durationBucket) => views.map((v, i) => post(`${durationBucket}${i}`, v, { durationBucket }));
  const eight = from => Array.from({ length: 8 }, (_, i) => from + i * 10);
  assert.equal(groupsAnswer([...of(eight(400), '<30s'), ...of(eight(100), '45s+')], pick), 'under 30 seconds does best');
  assert.equal(groupsAnswer([...of([400, 410, 420, 430, 440], '<30s'), ...of([100, 110, 120, 130, 140], '45s+')], pick), 'too early to tell'); // five a side
  assert.equal(groupsAnswer(of([400, 410, 420, 430, 440], '<30s'), pick), 'too early to tell'); // one group: nothing to set it against
  assert.equal(groupsAnswer([...of([400, 410], '<30s'), ...of([100, 110], '45s+')], pick), 'too early to tell');
});

test('views are whole numbers', () => {
  const html = String(drawBody(many([200, 210, 255, 265]), { platform: 'youtube', metric: 'views' }, false));
  assert.match(html, /usual 233/);
  assert.doesNotMatch(html, /232\.5/);
});

test('a grouping with one group says it in words and draws no bar', () => {
  const posts = many([100, 200, 300, 400, 500], { durationBucket: '<30s', series: 'S', opening: 'A story or a fact' });
  const html = text(groupsBody(posts, { platform: 'youtube', metric: 'views' }, { S: 'AI in a minute' }));
  assert.match(html, /By length All 5 are under 30 seconds\./);
  assert.match(html, /By series All 5 are in “AI in a minute”\./);
  assert.match(html, /By topic The app could not tell the kind of any of the 5\./);
  assert.match(html, /By opening All 5 open with “A story or a fact”\./);
  assert.doesNotMatch(String(groupsBody(posts, { platform: 'youtube', metric: 'views' })), /rg-bar/);
});

test('what to do next: the numbers behind it are folded and the comments link is gone', () => {
  const posts = many([500, 510, 520], { topic: 'Tools' }).concat(many([90, 100, 110], { topic: 'News' }).map((p, i) => ({ ...p, contentId: `n${i}` })));
  const html = String(nextView(nextStep(posts)));
  assert.match(html, /<details class="res-proof">\s*<summary>/);
  assert.doesNotMatch(html, /#\/comments/);
});

test('the numbers that are due are one line until he asks for the form', () => {
  const item = { postId: 'p1', title: 'Clip a', platform: 'youtube', url: '', hours: 72, ageHours: 80, missing: ['views'], fields: [{ key: 'views', label: 'Views' }] };
  const state = { queue: [item, { ...item, postId: 'p2' }], item, draft: {}, errors: [], connected: true };
  const closed = String(dueView({ ...state, open: false }));
  assert.match(text(closed), /2 posts wait for their numbers Add them/);
  assert.doesNotMatch(closed, /data-due-form|data-due-ask/);
  const open = String(dueView({ ...state, open: true }));
  assert.match(open, /data-due-form/);
  assert.ok(open.indexOf('data-due-ask') < open.indexOf('data-due-form'), 'asking the platform stays the first thing');
});

test('the page opens with the result; everything after the drawing is one folded line each', () => {
  const summary = { posts: many([395, 100, 200, 265, 232]), audienceQuestions: [{ id: 'q1', text: 'Which app?', platform: 'youtube' }], outcomes: null };
  const html = String(resultsView({ summary }, now));
  const order = ['res-best', 'class="res-next', 'id="res-due"', 'class="dw"', 'data-res-fold="groups"', 'data-res-fold="asked"', 'data-res-fold="all"', 'data-res-fold="report"', 'data-res-fold="cost"', 'data-res-fold="more"']
    .map((mark) => html.indexOf(mark));
  assert.ok(order.every((n) => n >= 0), JSON.stringify(order));
  assert.deepEqual(order, order.toSorted((a, b) => a - b));
  assert.doesNotMatch(html, /<details[^>]*res-fold[^>]*\sopen/);
  assert.match(text(html), /What people asked · 1/);
  assert.match(text(html), /All your videos · 5/);
  assert.match(text(html), /Last 7 days and 4 weeks/);
  assert.doesNotMatch(text(html), /More numbers/);
  assert.equal(html.match(/<h1/g).length, 1);
});

test('nothing to learn from yet: one sheet, not two that say the same', () => {
  const html = String(resultsView({ summary: { posts: many([null, null]), audienceQuestions: [] } }, now));
  assert.equal(html.match(/No video has numbers yet/g).length, 1);
  assert.doesNotMatch(html, /class="res-next/);
  assert.match(html, /href="#\/home"/);
});

// ---- Videos and the labels under the bar ----
const video = (id, extra = {}) => ({ id, title: `Video ${id}`, state: 'ready', posts: [], jobs: [], coverUrl: null, updatedAt: at(1), createdAt: at(1), ...extra });
const red = (id) => video(id, { posts: [{ platform: 'youtube', state: 'failed', updatedAt: at(2) }] });

test('the headline says how many did not go out; the newest stands first and holds the one black button', () => {
  const page = videosPage([red('b'), video('a', { state: 'review_required', versionId: 'v', updatedAt: at(0) }), red('c')], {});
  const rows = page.groups[0].rows;
  assert.deepEqual(rows.map((r) => r.id), ['a', 'b', 'c'], 'the film that came in today, above the posts that failed yesterday');
  const html = String(pageView(page));
  assert.match(html, /<h1 class="sec">2 videos did not go out/);
  assert.equal(html.match(/btn y/g).length, 1);
  assert.ok(html.indexOf('btn y') < html.indexOf(rows[1].title), 'the first row');
});

test('the labels under the bar: on Home, Videos and Results and their pages, never on the steps of one video', () => {
  assert.deepEqual(labelsFor('#/home'), { names: ['ideas', 'calendar', 'files'], current: '' });
  assert.deepEqual(labelsFor('#/calendar').current, 'calendar');
  assert.deepEqual(labelsFor('#/results').names, ['comments', 'learned']);
  assert.deepEqual(labelsFor('#/files?divider=music').current, 'files');
  for (const step of ['#/edit/c1', '#/post/c1', '#/make/c1', '#/review/c1', '#/settings', '#/pictures/p1', '#view']) assert.equal(labelsFor(step), null, step);
  const html = String(labelsView(labelsFor('#/comments'), { comments: 8 }));
  assert.match(html, /<a href="#\/comments" aria-current="page">Comments<b data-waiting="comments">8<\/b><\/a>/);
  assert.match(html, />What the app learned</);
});

// ---- Home ----
test('Home: the topic box does not cut its own example, and the words say what happens', () => {
  const box = String(promptView());
  assert.match(box, /placeholder="Topic, like Gemini works for free"/);
  assert.match(box, /aria-labelledby="prompt-title"/); // the field keeps its name for a screen reader
  assert.doesNotMatch(box, /topic-eg|For example/); // no strip under the field: it looked like a list of suggestions
  assert.match(box, /First the script\. Then you choose: your own recording, an AI voice or 3D\./);
  assert.equal(HOME.now.fix.button, 'Open the post');
});

// ---- Search ----
test('search ends with "All videos with the word" when there are more than it shows', () => {
  const videos = Array.from({ length: 12 }, (_, i) => ({ id: `v${i}`, title: `Gemini tip ${i}`, href: `#/post/v${i}`, note: '' }));
  const read = { videos };
  const lines = findLines('gemini', read, { routes: {}, nameOf: () => '' });
  const last = lines.at(-1);
  assert.equal(last.label, 'All videos with “gemini” · 12');
  assert.equal(last.search, 'gemini');
  assert.match(last.href, /^#\/videos/);
  assert.ok(lines.length <= MAX_LINES + 1);
  const few = findLines('gemini', { videos: videos.slice(0, 2) }, { routes: {}, nameOf: () => '' });
  assert.equal(few.some((l) => l.kind === 'all'), false);
});
