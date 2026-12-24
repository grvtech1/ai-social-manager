// UI3 step 5a (review F12): "What to do next" on Results, worked out from the owner's own numbers only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { nextStep } from '../public/v5/features/results/next.model.js';
import { nextView } from '../public/v5/features/results/next.view.js';
import { STRINGS } from '../public/v5/strings/en.js';

const T = STRINGS.results.next;
const T0 = Date.parse('2026-12-01T00:00:00Z');
let seq = 0;
const post = (topic, views, extra = {}) => {
  seq += 1;
  return { contentId: 'v' + seq, title: 'Clip ' + seq, platform: 'youtube', publishedAt: new Date(T0 + seq * 3600000).toISOString(),
    raw: views === null ? {} : { views }, calc: {}, topic, opening: null, trial: null, sample: false, ...extra };
};
const many = (topic, list, extra) => list.map(v => post(topic, v, extra));
const ten = from => Array.from({ length: 10 }, (_, i) => from + i * 10);
const text = s => String(s).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
const say = posts => text(nextView(nextStep(posts)));

test('ten videos on both sides and no overlap is a strong sign', () => {
  const r = nextStep([...many('News', ten(500)), ...many('Problem → fix', ten(100))]);
  assert.deepEqual([r.kind, r.by, r.platform, r.groups[0].label, r.groups[0].median, r.groups[0].n], ['firm', 'topic', 'youtube', 'News', 545, 10]);
});

test('nine videos on one side, or overlapping middle halves, is only a hint', () => {
  assert.equal(nextStep([...many('News', ten(500).slice(1)), ...many('Problem → fix', ten(100))]).kind, 'hint');
  const wide = [10, 20, 30, 300, 400, 500, 600, 700, 800, 900];
  const lower = [5, 10, 20, 30, 40, 60, 350, 460, 480, 500];
  assert.equal(nextStep([...many('News', wide), ...many('Problem → fix', lower)]).kind, 'hint');
});

test('three videos of each kind give a hint, and typical numbers inside the range of each other give no leader', () => {
  assert.equal(nextStep([...many('News', [400, 500, 600]), ...many('Problem → fix', [100, 200, 300])]).kind, 'hint');
  assert.equal(nextStep([...many('News', [100, 260, 600]), ...many('Problem → fix', [90, 250, 700])]).kind, 'close');
});

test('two videos of a kind are never compared: the answer says how many more of which kind', () => {
  const r = nextStep([...many('News', [900, 800]), post('Problem → fix', 10)]);
  assert.equal(r.kind, 'few');
  assert.deepEqual(r.need, [{ label: 'News', n: 1 }, { label: 'Problem → fix', n: 2 }]);
  const s = say([...many('News', [900, 800]), post('Problem → fix', 10)]);
  assert.ok(s.includes(T.few) && s.includes('1 more “News”') && s.includes('2 more “Problem → fix”'), s);
  assert.doesNotMatch(s, /strong sign|hint/);
});

test('one kind only asks for another kind and names no kind that has no number', () => {
  const posts = many('News', [100, 200, 300, 400]);
  assert.deepEqual(nextStep(posts).need, []);
  assert.ok(say(posts).includes(T.needOther));
});

test('no 72 hour number is a wait, not a zero', () => {
  assert.equal(nextStep([post('News', null)]).kind, 'waiting');
  assert.equal(nextStep([]).kind, 'waiting');
  assert.ok(say([post('News', null)]).includes(T.waiting));
});

test('medians under 5 views are too low to compare', () => {
  assert.equal(nextStep([...many('News', [4, 4, 4]), ...many('Problem → fix', [0, 1, 1])]).kind, 'low');
});

test('samples, trial reels and an older version of the same video are not counted', () => {
  const again = post('News', 500);
  const r = nextStep([...many('News', [500, 510]), again, { ...again, raw: { views: 1 }, publishedAt: '2026-11-01T00:00:00Z' },
    ...many('Problem → fix', [100, 110, 120]), post('News', 9999, { sample: true }), post('News', 9999, { trial: 'MANUAL' })]);
  assert.deepEqual([r.groups[0].n, r.groups[0].median, r.trials], [3, 500, 1]);
});

test('a title the app could not sort is counted as left out, and said', () => {
  const posts = [...many('News', [500, 510, 520]), ...many('Problem → fix', [100, 110, 120]), post(null, 7), post(null, 9)];
  assert.equal(nextStep(posts).unknown, 2);
  assert.ok(say(posts).includes('2 videos are not counted'));
});

test('when no title shows its kind the page says so instead of drawing an empty list', () => {
  const posts = [post(null, 7), post(null, 9)];
  assert.equal(nextStep(posts).kind, 'few');
  assert.ok(say(posts).includes('2 videos are not counted'));
  assert.doesNotMatch(String(nextView(nextStep(posts))), /<ul|<h3/);
});

test('the platform with the most measured videos is used, and another platform with another leader is named', () => {
  const ig = { platform: 'instagram' };
  const posts = [...many('News', [500, 510, 520, 530]), ...many('Problem → fix', [100, 110, 120]),
    ...many('News', [10, 20, 30], ig), ...many('Problem → fix', [900, 910, 920], ig)];
  const r = nextStep(posts);
  assert.equal(r.platform, 'youtube');
  assert.deepEqual(r.differs, [{ platform: 'instagram', label: 'Problem → fix' }]);
  assert.ok(say(posts).includes('On Instagram “Problem → fix” is ahead'));
});

test('the opening is compared by skip rate, where lower is better, and wins only when it is the stronger sign', () => {
  const open = (opening, skip) => post(null, null, { platform: 'instagram', opening, calc: { skip_rate: skip } });
  const openings = [...ten(20).map(v => open('A story', v / 5)), ...ten(400).map(v => open('Talks to the viewer', v / 5))];
  const r = nextStep(openings);
  assert.deepEqual([r.kind, r.by, r.platform, r.groups[0].label], ['firm', 'opening', 'instagram', 'A story']);
  const topics = [...many('News', [400, 500, 600]), ...many('Problem → fix', [100, 200, 300])];
  assert.equal(nextStep([...topics, ...openings]).by, 'opening');
  assert.equal(nextStep([...topics, ...openings.slice(0, 5), ...openings.slice(10, 15)]).by, 'topic');
});

test('the evidence names every kind with its number, its count and its own videos, without an inline style', () => {
  const posts = [...many('News', [500, 510, 520]), ...many('Problem → fix', [100, 110, 120]), post('<img>', 3)];
  const out = String(nextView(nextStep(posts)));
  assert.equal(out.match(/<li class="res-kind/g).length, 3);
  assert.ok(text(out).includes('510') && text(out).includes('3 videos') && out.includes(posts[0].title));
  assert.doesNotMatch(out, /style=|<img|NaN|undefined|null/);
  assert.match(out, /<h2[^>]*data-lead[^>]*tabindex="-1"|<h2[^>]*tabindex="-1"[^>]*data-lead/);
});
