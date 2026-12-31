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
// Eight videos is the least a side needs before the app may name it (core/claim.js).
const eight = (from, step = 10) => Array.from({ length: 8 }, (_, i) => from + i * step);
const same = value => Array(8).fill(value);
const text = s => String(s).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
const say = posts => text(nextView(nextStep(posts)));

const IG = { platform: 'instagram' };
const open = (opening, skip, views = 500) => post(null, views, { ...IG, opening, calc: { skip_rate: skip } });
const opens = (opening, skips, views) => skips.map(s => open(opening, s, views));
const skips = from => Array.from({ length: 10 }, (_, i) => from + i);

test('a kind of video is guessed from its title, so even ten clear videos on both sides are a hint, and the page says it is a guess', () => {
  const posts = [...many('News', ten(500)), ...many('Problem → fix', ten(100))];
  const r = nextStep(posts);
  assert.deepEqual([r.kind, r.by, r.platform, r.groups[0].label, r.groups[0].median, r.groups[0].n], ['hint', 'topic', 'youtube', 'News', 545, 10]);
  const s = say(posts);
  assert.ok(s.includes('The app guesses the kind from words in the title and can be wrong. Open “Which videos?” to check.'), s);
  assert.doesNotMatch(s, /strong sign/);
});

test('the guess is said with every answer that names a kind or an opening', () => {
  const answers = { close: [...many('News', eight(500)), ...many('Problem → fix', eight(505))], few: many('News', [500, 510]),
    hint: [...many('News', eight(500)), ...many('Problem → fix', eight(100))] };
  for (const [kind, posts] of Object.entries(answers)) {
    assert.equal(nextStep(posts).kind, kind);
    assert.ok(say(posts).includes(T.guess.topic), kind);
  }
  assert.ok(say([...opens('A story', skips(10)), ...opens('Talks to the viewer', skips(60))]).includes(T.guess.opening));
});

test('an opening is guessed too: ten clear videos on both sides are still a hint', () => {
  const clear = [...opens('A story', skips(10)), ...opens('Talks to the viewer', skips(60))];
  assert.equal(nextStep(clear).kind, 'hint');
  assert.ok(say(clear).includes('This is a hint, not a rule. It comes from 10 videos and 10 videos.') && say(clear).includes(T.guess.opening));
  assert.doesNotMatch(say(clear), /strong sign/);
});

test('a near tie has no leader: a typical number inside the range of the other kind, or a gap too small to matter', () => {
  const pair = (a, b) => nextStep([...many('News', a), ...many('Problem → fix', b)]).kind;
  const spread = [1, 1, 199, 199, 199, 1000, 1000, 1000];
  assert.equal(pair(eight(200, 1), spread), 'close', 'one typical number inside the other range is enough');
  assert.equal(pair(spread, eight(140, 1)), 'close');
  assert.equal(pair(same(6), same(1)), 'close', 'six views against one');
  assert.equal(pair(eight(1200, 1), eight(1000, 1)), 'close', 'a fifth more is not a real gap');
  assert.equal(pair(eight(1300, 1), eight(1000, 1)), 'hint');
  assert.equal(nextStep([...opens('A story', same(30)), ...opens('Talks to the viewer', same(33))]).kind, 'close', 'three points of skip rate');
  assert.equal(nextStep([...opens('A story', same(30)), ...opens('Talks to the viewer', same(36))]).kind, 'hint');
});

test('a skip rate from fewer than 100 views is not counted', () => {
  const seen = [...opens('A story', eight(10, 1)), ...opens('Talks to the viewer', eight(60, 1))];
  assert.deepEqual([nextStep(seen).by, nextStep(seen).kind], ['opening', 'hint']);
  const unseen = nextStep([...opens('A story', eight(10, 1), 99), ...opens('Talks to the viewer', eight(60, 1), 99)]);
  assert.notEqual(unseen.by, 'opening');
  const mixed = nextStep([...seen, ...opens('A story', [90, 91, 92, 93], 40)]);
  assert.deepEqual([mixed.groups[0].label, mixed.groups[0].median, mixed.groups[0].n, mixed.unread], ['A story', 13.5, 8, 4]);
});

test('eight videos of each kind can give a hint, and typical numbers inside the range of each other give no leader', () => {
  assert.equal(nextStep([...many('News', eight(400, 50)), ...many('Problem → fix', eight(100, 25))]).kind, 'hint');
  assert.equal(nextStep([...many('News', [100, 150, 200, 260, 300, 400, 500, 600]), ...many('Problem → fix', [90, 140, 190, 250, 290, 500, 600, 700])]).kind, 'close');
});

test('seven videos of each kind are one short, however far apart they are', () => {
  const r = nextStep([...many('News', eight(900).slice(1)), ...many('Problem → fix', eight(100).slice(1))]);
  assert.deepEqual([r.kind, r.need.map(n => n.n)], ['few', [1, 1]]);
});

test('two videos of a kind are never compared: the answer says how many more of which kind', () => {
  const r = nextStep([...many('News', [900, 800]), post('Problem → fix', 10)]);
  assert.equal(r.kind, 'few');
  assert.deepEqual(r.need, [{ label: 'News', n: 6 }, { label: 'Problem → fix', n: 7 }]);
  const s = say([...many('News', [900, 800]), post('Problem → fix', 10)]);
  assert.ok(s.includes(T.few) && s.includes('6 more “News”') && s.includes('7 more “Problem → fix”'), s);
  assert.doesNotMatch(s, /strong sign|hint/);
});

test('one kind only asks for another kind and names no kind that has no number', () => {
  const posts = many('News', [100, 200, 300, 400]);
  assert.deepEqual(nextStep(posts).need, []);
  assert.ok(say(posts).includes('The only kind the app could tell so far is “News”. Make 8 of another kind to compare.'));
});

test('one kind and unsorted others: the page never says that all videos are of one kind', () => {
  const s = say([...many('News', [100, 200, 300, 400]), post(null, 50), post(null, 60)]);
  assert.doesNotMatch(s, /all your videos/i);
  assert.ok(s.includes('The only kind the app could tell so far is “News”') && s.includes('2 videos are not counted: their titles do not show what kind they are.'), s);
});

test('no 72 hour number is a wait, not a zero', () => {
  assert.equal(nextStep([post('News', null)]).kind, 'waiting');
  assert.equal(nextStep([]).kind, 'waiting');
  assert.ok(say([post('News', null)]).includes('1 video is posted, but it has no number from about 3 days after posting.'));
  const three = [...many('News', [null, null]), post(null, null, IG)];
  assert.ok(say(three).includes('3 videos are posted, but none has a number from about 3 days after posting.'));
  assert.doesNotMatch(say(three), /numbers come|will/i, 'it promises nothing');
  assert.ok(say([post('News', 5, { sample: true })]).includes(T.waitingNone));
});

test('videos without a number are counted and said beside the ones that have it', () => {
  const posts = [...many('News', eight(500)), ...many('Problem → fix', eight(100)), ...many('News', [null, null])];
  assert.equal(nextStep(posts).unread, 2);
  assert.ok(say(posts).includes('2 videos have no number from about 3 days after posting.'));
});

test('medians under 5 views are too low to compare', () => {
  assert.equal(nextStep([...many('News', same(4)), ...many('Problem → fix', [0, 1, 1, 1, 1, 1, 1, 1])]).kind, 'low');
});

test('samples, trial reels and an older version of the same video are not counted', () => {
  const again = post('News', 500);
  const r = nextStep([...many('News', eight(500).slice(1)), again, { ...again, raw: { views: 1 }, publishedAt: '2026-11-01T00:00:00Z' },
    ...many('Problem → fix', eight(100)), post('News', 9999, { sample: true }), post('News', 9999, { trial: 'MANUAL' })]);
  assert.deepEqual([r.groups[0].n, r.groups[0].median, r.trials], [8, 535, 1]);
});

test('a title the app could not sort is counted as left out, and said', () => {
  const posts = [...many('News', eight(500)), ...many('Problem → fix', eight(100)), post(null, 7), post(null, 9)];
  assert.equal(nextStep(posts).unknown, 2);
  assert.ok(say(posts).includes('2 videos are not counted'));
});

test('when no title shows its kind the page says so instead of drawing an empty list', () => {
  const posts = [post(null, 7), post(null, 9)];
  assert.equal(nextStep(posts).kind, 'few');
  assert.ok(say(posts).includes('2 videos are not counted'));
  assert.doesNotMatch(String(nextView(nextStep(posts))), /<ul|<h3/);
});

test('the platform that can say something wins over the one with more videos, and the page says which one it is about', () => {
  const quiet = [...many('News', [1, 2, 3, 4, 2, 3, 2, 3]), ...many('Problem → fix', [1, 1, 2, 2, 1, 1, 2, 1])];
  const loud = [...many('News', eight(900), IG), ...many('Problem → fix', eight(300), IG)];
  assert.equal(nextStep(quiet).kind, 'low');
  const r = nextStep([...quiet, ...loud]);
  assert.deepEqual([r.kind, r.platform, r.n], ['hint', 'instagram', 16]);
  assert.ok(say([...quiet, ...loud]).startsWith('What to do next, from your Instagram numbers'));
  assert.deepEqual(r.differs, [], 'YouTube has no leader to name');
});

test('between equally strong platforms the one with the most measured videos is used, and another platform with another leader is named', () => {
  const ig = IG;
  const posts = [...many('News', [...eight(500), 580]), ...many('Problem → fix', eight(100)),
    ...many('News', eight(10), ig), ...many('Problem → fix', eight(900), ig)];
  const r = nextStep(posts);
  assert.equal(r.platform, 'youtube');
  assert.deepEqual(r.differs, [{ platform: 'instagram', label: 'Problem → fix' }]);
  assert.ok(say(posts).includes('On Instagram “Problem → fix” is ahead'));
});

test('the opening is compared by skip rate, where lower is better, and wins only when the kinds have no leader', () => {
  const openings = [...opens('A story', skips(10)), ...opens('Talks to the viewer', skips(60))];
  const r = nextStep(openings);
  assert.deepEqual([r.kind, r.by, r.platform, r.groups[0].label], ['hint', 'opening', 'instagram', 'A story']);
  const topics = [...many('News', eight(400, 50)), ...many('Problem → fix', eight(100, 25))];
  assert.equal(nextStep([...topics, ...openings]).by, 'topic');
  const tied = [...many('News', eight(100)), ...many('Problem → fix', eight(101))];
  assert.equal(nextStep([...tied, ...openings]).by, 'opening');
});

test('the evidence names every kind with its number, its count and its own videos, without an inline style', () => {
  const posts = [...many('News', eight(500)), ...many('Problem → fix', eight(100)), post('<img>', 3)];
  const out = String(nextView(nextStep(posts)));
  assert.equal(out.match(/<li class="res-kind/g).length, 3);
  assert.ok(text(out).includes('535') && text(out).includes('8 videos') && out.includes(posts[0].title));
  assert.doesNotMatch(out, /style=|<img|NaN|undefined|null/);
  assert.match(out, /<h2[^>]*data-lead[^>]*tabindex="-1"|<h2[^>]*tabindex="-1"[^>]*data-lead/);
});
