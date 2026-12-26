// App v5 Ideas: the other six views: each a plain list with its own empty state, its own buttons and its own trouble said in words.
import test from 'node:test';
import assert from 'node:assert/strict';
import { laterView } from '../public/v5/features/ideas/later.view.js';
import { draftsView, ownFormView } from '../public/v5/features/ideas/drafts.view.js';
import { channelsView, trendingView } from '../public/v5/features/ideas/radar.view.js';
import { topicListView, topicsView } from '../public/v5/features/ideas/topics.view.js';
import { sourcesView } from '../public/v5/features/ideas/sources.view.js';
import { toStory } from '../public/v5/features/ideas/story.model.js';
import { channelRows, trendingRows } from '../public/v5/features/ideas/lists.model.js';
import { ago, NOW, topic } from './v5-ideas-fixtures.mjs';

const S = String;
const count = (text, re) => (text.match(re) ?? []).length;
const stories = (...ids) => ids.map((id) => toStory(topic(id), { now: NOW }));

test('Later: put back, make, drop; empty says so', () => {
  const page = S(laterView(stories('a', 'b'), {}));
  assert.equal(count(page, /data-act="putback"/g), 2);
  assert.equal(count(page, /data-act="make"/g), 2);
  assert.equal(count(page, /data-act="nfm"/g), 2);
  assert.match(S(laterView([], {})), /Nothing is kept for later/);
  assert.match(S(laterView(stories('a'), { asking: 'a' })), /data-reason="Wrong facts"/);
});

test('Drafts: approve, reject, ask for new ones; a draft that failed checks cannot be approved', () => {
  const data = { pool: 2, drafts: [
    { id: 'd1', status: 'pending', idea: { title: 'Kettle idea', question: 'Why boil?', takeaway: 'Less power' }, verification: { problems: [] } },
    { id: 'd2', status: 'needs_fix', idea: { title: 'Lamp idea', question: 'q', takeaway: 't' }, verification: { problems: ['A claim has no source'] } },
  ] };
  const page = S(draftsView(data, {}));
  assert.equal(count(page, /data-act="approve"/g), 1);
  assert.equal(count(page, /data-act="reject"/g), 2);
  assert.match(page, /did not pass the checks[\s\S]*A claim has no source/);
  assert.match(page, /data-act="ask"/);
  assert.match(page, /class="list-side"[\s\S]*id="own-slot"/, 'his own idea has its own side');
  assert.doesNotMatch(page, /data-act="own"/, 'the card is already there');
  assert.match(page, /2 ideas are ready to use/);
  assert.match(S(draftsView({ drafts: [], pool: 1 }, {})), /No drafts are waiting[\s\S]*|1 idea is ready/);
  assert.match(S(draftsView(data, { asking: true })), /data-act="ask"[^>]*disabled/);
  assert.match(S(draftsView(data, { say: 'New ideas could not be written: no key. Check the AI settings, then try again.', bad: true })), /role="alert"/);
});

test('Your own idea: a blank card with a title and one line, more points if he likes, the closing line shown before he presses', () => {
  const form = S(ownFormView({ values: { title: 'T1' } }));
  assert.match(form, /data-form="own"[\s\S]*name="title"[^>]*value="T1"[\s\S]*name="first"[\s\S]*name="points"/);
  assert.match(form, /The video ends with: Save this for later\./);
  assert.match(form, /With only one line, the video is very short\./, 'said as advice');
  assert.match(form, /<details>[\s\S]*<summary[\s\S]*name="points"[\s\S]*<\/details>/, 'points are folded away');
  assert.doesNotMatch(form, /data-act="own-close"/);
  assert.match(S(ownFormView({ values: { points: 'a' } })), /<details open>/);
  assert.match(S(ownFormView({ problem: 'points' })), /<details open>[\s\S]*role="alert"[\s\S]*up to 6 points/);
});

test('Trending: three lists with their actions, when it was read, a missing key and a failed part', () => {
  const data = trendingRows({
    fetchedAt: ago(2),
    google: { items: [{ query: 'parrot app', trafficLabel: '5K+', topicId: 'a', news: [{ title: 'News', url: 'https://n.example/1', source: 'N' }] }, { query: 'kettle', news: [{ title: 'K', url: 'https://n.example/2', source: 'N' }] }] },
    gnews: { items: [], error: 'HTTP 500' },
    youtube: { items: [], skipped: 'No key' },
  }, NOW);
  const page = S(trendingView(data, { now: NOW }));
  assert.match(page, /Read 2 hours ago/);
  assert.match(page, /data-act="look"/);
  assert.match(page, /data-act="make"[^>]*data-id="a"/);
  assert.match(page, /data-act="picture"[^>]*data-id="a"/);
  assert.match(page, /data-act="readnews"[^>]*data-url="https:\/\/n\.example\/2"/);
  assert.match(page, /5K\+ searches/);
  assert.match(page, /could not be read: HTTP 500/);
  assert.match(page, /need a free YouTube key/);
  assert.match(S(trendingView(trendingRows(null), {})), /Not read yet/);
  assert.match(S(trendingView(data, { looking: true })), /data-act="look"[^>]*disabled/);
});

test('Other channels: views per hour in words, Use this topic, no key and no channel', () => {
  const rows = channelRows([{ video_id: 'v1', title: 'Kettle tricks', channel: 'Chan', views: 2400, published_at: ago(2), url: 'https://y.example/v1', outlier: true }, { video_id: 'v2', title: 'Old one', channel: 'Chan', views: 3, published_at: ago(200), url: 'https://y.example/v2' }], NOW);
  const page = S(channelsView({ rows, channels: ['@chan'], keyConfigured: true }, {}));
  assert.match(page, /about 1,200 views an hour/);
  assert.match(page, /far above this channel/);
  assert.match(page, /less than 1 view an hour/);
  assert.equal(count(page, /data-act="use"/g), 2);
  assert.match(page, /never copied/);
  assert.match(S(channelsView({ rows: [], channels: [], keyConfigured: true }, {})), /You watch no channel yet/);
  const nokey = S(channelsView({ rows: [], channels: ['@c'], keyConfigured: false }, {}));
  assert.match(nokey, /needs a free YouTube key/);
  assert.match(nokey, /data-act="look"[^>]*disabled/);
});

test('All topics: search, filter, count, parts of 30, start or drop, the 200 cut', () => {
  const many = Array.from({ length: 80 }, (_, i) => topic(`m${i}`, { title: `Story ${i} about item${i} thing${i}` })).map((t) => toStory(t, { now: NOW }));
  const head = S(topicsView({ q: 'item', filter: 'all' }));
  assert.match(head, /type="search"[^>]*value="item"/);
  assert.match(head, /data-form="search"/);
  const list = S(topicListView(many, {}));
  assert.equal(count(list, /<li/g), 30);
  assert.match(list, /80 topics/);
  assert.match(list, /data-act="more-topics"[^>]*>Show 30 more/);
  assert.equal(count(S(topicListView(many, { shown: 80 })), /<li/g), 80);
  assert.match(S(topicListView([], { searching: true })), /No topic matches/);
  assert.match(S(topicListView([], {})), /No topics yet/);
  assert.match(S(topicListView(many, { capped: true })), /Only the 200 strongest/);
});

test('Sources: on or off, when it last worked, the error in simple words, add, remove asks first', () => {
  const data = [
    { id: 's1', name: 'Acme', url: 'https://acme.example/feed', enabled: true, last_fetched_at: ago(3), last_status: 'ok (9 items)' },
    { id: 's2', name: 'Beta', url: 'https://beta.example/feed', enabled: false, last_fetched_at: ago(3), last_status: 'error: HTTP 403' },
    { id: 's3', name: 'Gamma', url: 'https://g.example/feed', enabled: true },
  ];
  const page = S(sourcesView(data, { now: NOW }));
  assert.match(page, /Last worked 3 hours ago: 9 items/);
  assert.match(page, /failed: the site answered with an error \(403\)/);
  assert.match(page, /Not read yet/);
  assert.equal(count(page, /role="switch"/g), 3);
  assert.match(page, /aria-checked="false"[^>]*data-id="s2"|data-id="s2"[^>]*aria-checked="false"/);
  assert.equal(count(page, /data-act="remove"/g), 3);
  assert.match(page, /data-form="source"[\s\S]*name="name"[\s\S]*name="url"[\s\S]*name="kind"/);
  assert.match(S(sourcesView(data, { removing: 's1' })), /Remove Acme\?[\s\S]*data-act="remove-yes"/);
  const locked = S(sourcesView(data, { laptopOnly: true }));
  assert.match(locked, /at the laptop/);
  assert.doesNotMatch(locked, /data-act="remove"|data-form="source"/);
  assert.match(S(sourcesView([], {})), /No sources yet/);
});
