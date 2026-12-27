// UI3 Results as a drawing: the markup. Nothing on it claims more than the numbers hold; a fault is said, never shown as zero.
import test from 'node:test';
import assert from 'node:assert/strict';
import { resultsView } from '../public/v5/features/results/results.view.js';
import { drawSection, drawBody } from '../public/v5/features/results/draw.view.js';
import { groupsSection } from '../public/v5/features/results/groups.view.js';
import { askedSection, actView } from '../public/v5/features/results/asked.view.js';
import { askedModel, endOf } from '../public/v5/features/results/asked.model.js';
import { costModel } from '../public/v5/features/results/cost.model.js';
import { costView } from '../public/v5/features/results/cost.view.js';
import { ASKED, COST, DRAW, FRESH, GROUPS } from '../public/v5/strings/en.results-draw.js';
import * as WORDS from '../public/v5/strings/en.results-draw.js';

const now = Date.parse('2026-12-20T12:00:00Z');
const post = (id, views, rest = {}) => ({ contentId: id, title: 'Clip ' + id, platform: 'youtube',
  publishedAt: new Date(now - 5 * 86_400_000).toISOString(), raw: { views }, calc: {}, latest: null, ...rest });
const many = list => list.map((v, i) => post('v' + i, v));
const pick = { platform: 'youtube', metric: 'views' };
const text = s => String(s).replace(/<svg[\s\S]*?<\/svg>/g, ' ').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
const count = (s, part) => String(s).split(part).length - 1;

test('each bar is a link to its video, and its words say the name, the day and the number', () => {
  const out = String(drawBody(many([120, 80]), pick, false));
  assert.match(out, /<a href="#\/post\/v0">/);
  assert.match(text(out), /Clip v0 15 Dec 120/);
  assert.doesNotMatch(out, /style=/);
});

test('one mark in red for the one that stands out, with words for it', () => {
  const out = String(drawBody(many([100, 110, 900, 90, 120]), pick, false));
  assert.equal(count(out, 'class="dw-ring"'), 1);
  assert.equal(count(out, DRAW.standout.views), 1);
  assert.match(out, /class="dw-row is-mark"><a href="#\/post\/v2">/);
  assert.ok(!out.includes(DRAW.flat));
});

test('few videos are said, and nothing is marked or called usual from them', () => {
  const two = String(drawBody(many([5, 500]), pick, false));
  assert.ok(two.includes('Only 2 videos here. Too few to say what is usual.'));
  assert.ok(!two.includes('dw-axis') && !two.includes('dw-ring'));
  const four = String(drawBody(many([5, 500, 5, 5]), pick, false));
  assert.ok(four.includes('Only 4 videos here, so the usual value can still move a lot.'));
  assert.ok(!four.includes('dw-ring'));
});

test('a number a platform does not have is said in words, not drawn as zero', () => {
  const out = String(drawBody(many([500]), { platform: 'instagram', metric: 'views' }, false));
  assert.ok(out.includes('No number to draw for Instagram yet.'));
  assert.ok(!out.includes('dw-row'));
  const skip = String(drawSection(many([500]), null, now, pick));
  assert.match(skip, /data-draw-metric="skipped" aria-pressed="false" aria-controls="dw-body" hidden/);
});

test('one line says when the newest numbers of each platform came, or that it could not be read', () => {
  const out = String(drawSection(many([1]), {
    youtube: { posts: 1, lastCollectedAt: new Date(now - 3 * 3_600_000).toISOString() },
    instagram: { posts: 2, lastCollectedAt: null }, facebook: { posts: 0, lastCollectedAt: null },
  }, now));
  assert.ok(out.includes('Newest numbers: YouTube 3 hours ago · Instagram none yet · Facebook nothing posted.'));
  assert.ok(String(drawSection(many([1]), undefined, now)).includes(FRESH.failed));
});

test('a long list shows the best and the weakest with one press for the middle', () => {
  const posts = many(Array.from({ length: 20 }, (_, i) => 1000 - i));
  const out = String(drawBody(posts, pick, false));
  assert.equal(count(out, 'class="dw-row'), 12);
  assert.ok(out.includes('Show 8 more in between'));
  assert.ok(out.includes('<ol class="dw-bars" start="17">'));
  assert.equal(count(drawBody(posts, pick, true), 'class="dw-row'), 20);
});

test('a title is escaped everywhere, and Hinglish is marked', () => {
  const posts = many([1, 2, 3]).map(p => ({ ...p, title: 'Kya hai <img>', topic: '<script>' }));
  const out = String(drawBody(posts, pick, false)) + String(groupsSection(posts, pick));
  assert.doesNotMatch(out, /<img|<script/);
  assert.match(out, /lang="hi-Latn"/);
});

test('a group under 5 videos says so and shows no value; its videos open under it', () => {
  const posts = [...many([10, 20, 30, 40, 50]).map(p => ({ ...p, topic: 'News' })), post('z', 900, { topic: 'Story' })];
  const out = String(groupsSection(posts, pick));
  assert.ok(out.includes('YouTube, Views. Change these above the bars.'));
  const summaries = [...out.matchAll(/<summary>([\s\S]*?)<\/summary>/g)].map(m => text(m[1]));
  assert.ok(summaries.includes('News 5 videos usual 30'), summaries.join(' | '));
  assert.ok(summaries.includes('Story 1 video, too few to say'), summaries.join(' | '));
  assert.match(out, /<a href="#\/post\/z">/);
  assert.equal(count(out, GROUPS.guess), 1); // said once for both guessed ways (polish round: a sentence is said once)
  assert.match(out, /href="#\/learned"/);
});

test('no words of this part tell him what he should do', () => {
  const said = v => (typeof v === 'string' ? [v] : Object.values(v).flatMap(said)); // the words shown, not the keys
  const words = Object.values(WORDS).flatMap(said).join(' | ');
  assert.doesNotMatch(words, /you should|you must|try to|better than|best time/i);
  assert.doesNotMatch(words, /[—–]/);
});

test('questions: the first 3 in sight, one press each, and one already made says so', () => {
  const list = [1, 2, 3, 4].map(i => ({ id: 'c' + i, text: `How <b>${i}?`, platform: 'youtube', idea: i === 2 ? 1 : 0 }));
  const out = String(askedSection(list));
  assert.equal(count(out, 'data-ra-make='), 3);
  assert.equal(count(out, ASKED.had), 1);
  assert.equal(count(out, '<li class="ra-item" hidden>'), 1);
  assert.ok(out.includes('Show 1 more question<'));
  assert.doesNotMatch(out, /<b>\d/);
});

test('questions: none, unreadable and the cut at 15 each have their own words', () => {
  assert.ok(String(askedSection([])).includes(ASKED.none));
  const bad = String(askedSection(undefined));
  assert.ok(bad.includes(ASKED.unread));
  assert.ok(!bad.includes(ASKED.none), 'a fault is not "no question"');
  const full = Array.from({ length: 15 }, (_, i) => ({ id: 'c' + i, text: 'Q?', platform: 'instagram' }));
  assert.ok(String(askedSection(full)).includes('Only the newest 15 are here.'));
  assert.deepEqual(askedModel([null, {}, { id: 'a', text: '  ' }]), []);
});

test('after a press: saving, saved, refused and unknown', () => {
  const q = { id: 'c1', text: 'How?', saved: false };
  assert.match(String(actView(q, 'saving')), /aria-busy="true"/);
  assert.ok(String(actView(q, 'saved')).includes(ASKED.saved));
  assert.ok(!String(actView(q, 'saved')).includes('<button'));
  assert.ok(String(actView(q, { failed: 'Not found.' })).includes('Could not save the video idea: Not found. Try again.'));
  assert.ok(String(actView(q, 'unknown')).includes(ASKED.unknown));
  assert.equal(endOf({ status: 404 }), 'refused');
  for (const err of [{ status: 500 }, { code: 'timeout' }, { code: 'offline' }, {}]) assert.equal(endOf(err), 'unknown');
});

const efficiency = (over = {}) => ({ days: 30, approvedVideos: 4, timedVideos: 3, avgMinutesPerVideo: 40, totalMinutes: 120,
  costUsd: 0.48, costPerVideo: 0.12, ...over });
const cost = over => text(costView(costModel(efficiency(over))));

test('time and money say how many videos they are from', () => {
  const out = cost();
  assert.ok(out.includes('About 40 minutes a video. From 3 of 4 videos you approved.'), out);
  assert.ok(out.includes('About $0.12 a video. $0.48 spent in all, shared over the 4 videos you approved.'), out);
  assert.ok(cost({ approvedVideos: 1, timedVideos: 1 }).includes('From the 1 video you approved.'));
});

test('zero money reads "Nothing spent"; no minutes and no video are said, not shown as 0', () => {
  assert.ok(cost({ costUsd: 0, costPerVideo: 0 }).includes(COST.nothing));
  const none = cost({ timedVideos: 0, avgMinutesPerVideo: null, totalMinutes: 0 });
  assert.ok(none.includes(COST.noMinutes));
  assert.doesNotMatch(none, /\b0 minutes/);
  const nothing = cost({ approvedVideos: 0, timedVideos: 0, avgMinutesPerVideo: null, costPerVideo: null });
  assert.ok(nothing.includes(COST.noVideo));
  assert.ok(nothing.includes('$0.48 spent, and no video approved'), nothing);
  assert.ok(cost({ costPerVideo: 0, costUsd: 0.01 }).includes(COST.tiny));
});

test('an answer that cannot be read is a failed read with a retry, never zero', () => {
  for (const bad of [null, {}, efficiency({ costUsd: null }), efficiency({ avgMinutesPerVideo: null }), efficiency({ approvedVideos: '4' })]) {
    assert.equal(costModel(bad), null);
  }
  const out = String(costView(null));
  assert.ok(out.includes(COST.failed) && out.includes('data-rc-retry'));
  assert.doesNotMatch(text(out), /Nothing spent|\$0/);
});

test('the Results page holds the drawing, the groups, the questions and the time box, and no drawing without videos', () => {
  const summary = { posts: many([1, 2]), byTopic: [], byOpening: [], audienceQuestions: [] };
  const out = String(resultsView({ summary }, now));
  for (const id of ['dw-title', 'rg-title', 'ra-title', 'rc-title']) assert.equal(count(out, `id="${id}"`), 1, id);
  assert.ok(out.indexOf('dw-title') < out.indexOf('res-all-title'), 'the drawing stands above the list');
  const empty = String(resultsView({ summary: { posts: [], byTopic: [], byOpening: [] } }, now));
  assert.ok(!empty.includes('dw-title'));
});
