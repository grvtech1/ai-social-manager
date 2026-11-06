// R4-V2 P4-B3: the counts truth (plan X6). One number, four places: the Videos badge (app:counts), the day summary, the film strip
// caption and needsYou(). The strip adds up to the total. The fixture has the shape of the v4/v5 prototype data (MEASURED there: 12 need
// you, strip 66 = total 66). Dependency-free: node built-ins only; the film strip primitive is imported through a tiny document stub.
import test from 'node:test';
import assert from 'node:assert/strict';
import { STATES } from '../src/content/states.js';
import * as M from '../public/v2/shared/status-model.js';

globalThis.document = { querySelector: () => null, addEventListener() {}, documentElement: { dataset: {} }, getElementById: () => null };
globalThis.window = globalThis;
globalThis.localStorage = { getItem: () => null, setItem() {} };
const { filmStrip } = await import('../public/v2/ui/film-strip.js');

let n = 0;
const item = (state, extra = {}) => ({ id: `v${++n}`, title: `Video ${n}`, state, state_reason: '', updated_at: '2026-11-01T10:00:00.000Z', current_version_id: 'ver1', targetPlatforms: ['youtube', 'instagram'], ...extra });
const post = (content_id, platform, state, last_error = null) => ({ id: `p${++n}`, content_id, platform, state, version_id: 'ver1', last_error, updated_at: '2026-11-02T10:00:00.000Z' });
const many = (count, state, extra) => Array.from({ length: count }, () => item(state, extra));

/** The v5 prototype data as DB rows: 12 ideas, 1 writing, 8 record, 2 editing, 1 review, 1 ready, 0 scheduled, 41 live = 66. */
function v5Fixture() {
  const live = many(41, 'published');
  const [gov, cursor, breach, compare, models] = live;
  const items = [...many(12, 'idea'), item('scripted', { id: 'w' }), ...many(8, 'scripted'), item('scripted', { id: 'e1' }), item('scripted', { id: 'e2' }), item('review_required'), item('approved'), ...live];
  const jobs = [
    { id: 'j1', type: 'content.script', status: 'running', payload: { contentId: 'w' } },
    { id: 'j2', type: 'takes.join', status: 'running', payload: { contentId: 'e1' } },
    { id: 'j3', type: 'voice.poll', status: 'running', payload: { contentId: 'e2' } },
  ];
  const posts = [
    post(gov.id, 'instagram', 'failed', 'Instagram could not process this video'), post(cursor.id, 'instagram', 'failed', 'The upload took too long and stopped'),
    post(cursor.id, 'facebook', 'failed', 'This video is longer than a Facebook Reel can be'),
    post(breach.id, 'instagram', 'scheduled', 'Instagram was busy (retrying)'), post(compare.id, 'instagram', 'scheduled', 'Instagram was busy (retrying)'), post(models.id, 'instagram', 'scheduled', 'Instagram was busy (retrying)'),
  ];
  const overview = { alerts: [
    { level: 'danger', text: 'Posts that failed: 3.', action: 'publishing' },
    { level: 'warn', text: 'Background work is paused. Resume it on the System page.', action: 'operations' },
    { level: 'warn', text: 'YouTube sign-in ends Sun 8 Nov. Reconnect now; it takes about 1 minute.', action: 'publishing' },
  ], worker: { running: false } };
  return { videos: M.buildVideos({ items, posts, jobs }), overview };
}

// The ONE place that reads the rendered strip. It reads structure, never words (the wording has singular and plural forms and may change):
// the number inside each data-pn frame, and the digits of the two caption elements (the h2#h-film title, then the span next to it).
function stripNumbers(markup) {
  const text = String(markup);
  const frames = Object.fromEntries([...text.matchAll(/data-pn="([a-z]+)"[^>]*>(\d+)</g)].map((m) => [m[1], Number(m[2])]));
  const cap = /<h2[^>]*id="h-film"[^>]*>[^<]*?(\d+)[^<]*<\/h2><span[^>]*>[^<]*?(\d+)[^<]*<\/span>/.exec(text);
  return { frames, total: Number(cap?.[1]), needsYou: Number(cap?.[2]) };
}

test('v5-shaped fixture: the strip is 12 / 8 / 1 / 2 / 1 / 1 / 0 / 41 = 66 and 12 videos need you', () => {
  const { videos, overview } = v5Fixture();
  const s = M.snapshot({ videos, overview });
  assert.deepEqual(s.counts, { idea: 12, writing: 1, record: 8, editing: 2, review: 1, ready: 1, scheduled: 0, live: 41 });
  assert.equal(s.total, 66);
  assert.equal(M.countsTotal(s.counts), videos.length);
  assert.equal(s.needsYou, 12, '8 record + 1 review + 1 ready + 2 live videos with a one-tap failure (the 3 retried ones do not count)');
  assert.equal(s.needsYouIds.length, 12);
});

test('counts truth: badge = day summary = strip caption = needsYou()', () => {
  const { videos, overview } = v5Fixture();
  const s = M.snapshot({ videos, overview });
  const direct = M.needsYou(videos).length;
  const badge = M.appCountsDetail(s).videos;
  const day = M.daySummary(s);
  assert.equal(direct, 12);
  assert.deepEqual([badge, day.needsYou, s.needsYou], [12, 12, 12]);
  assert.equal(day.parts[day.parts.length - 2].strong, '12 videos', 'the day line carries the same number');
  assert.equal(s.total, videos.length, 'the strip adds up to the number of videos');
});

test('the film strip draws the snapshot numbers (one loose structural check: frame data, and the digits of the caption)', () => {
  const { videos, overview } = v5Fixture();
  const s = M.snapshot({ videos, overview });
  const drawn = stripNumbers(filmStrip({ counts: s.counts, needsYou: s.needsYou }));
  assert.deepEqual(drawn.frames, s.counts, 'every frame shows its count');
  assert.deepEqual([drawn.total, drawn.needsYou], [s.total, s.needsYou], 'the caption numbers are the snapshot numbers');
  // singular and plural wording must not change the digits that are read
  for (const [counts, you] of [[{}, 0], [{ idea: 1 }, 1], [{ record: 2, live: 1 }, 2], [{ idea: 12, live: 54 }, 12]]) {
    const d = stripNumbers(filmStrip({ counts, needsYou: you }));
    assert.deepEqual([d.total, d.needsYou], [Object.values(counts).reduce((a, b) => a + b, 0), you]);
  }
});

test('problems truth: the Today badge = the rows in the band = problemCount', () => {
  const { videos, overview } = v5Fixture();
  const s = M.snapshot({ videos, overview });
  assert.equal(s.problems.length, 3);
  assert.deepEqual(s.problems.map((r) => r.id), ['uploads', 'worker-paused', 'alert-2']);
  assert.equal(s.problemCount, 3);
  assert.equal(M.appCountsDetail(s).problems, 3);
  assert.equal(M.daySummary(s).problems, 3);
  assert.equal(s.problems[0].short, '6 uploads failed · 3 need you', 'v5 band wording; 3 one-tap uploads on 2 videos, 3 retried');
  assert.match(M.daySummary(s).text, /^3 problems to fix first · 12 videos need you · nothing scheduled yet$/);
});

test('app:counts payload: problems and videos always, inbox and posts only when given', () => {
  const s = M.snapshot({ ...v5Fixture() });
  assert.deepEqual(M.appCountsDetail(s), { problems: 3, videos: 12 });
  assert.deepEqual(M.appCountsDetail(s, { inbox: 4, posts: 1 }), { problems: 3, videos: 12, inbox: 4, posts: 1 });
});

test('day summary wording: singular, plural, scheduled, and the all-clear sentence', () => {
  const one = M.snapshot({ videos: M.buildVideos({ items: [item('approved'), item('scheduled'), item('uploading')] }), overview: { alerts: [{ level: 'warn', text: 'Disk is nearly full.', action: 'operations' }] } });
  assert.equal(M.daySummary(one).text, '1 problem to fix first · 1 video needs you · 2 videos scheduled');
  assert.deepEqual(M.daySummary(one).parts.map((p) => p.strong), ['1 problem', '1 video', '2 videos']);
  const clear = M.snapshot({ videos: M.buildVideos({ items: [item('published')] }), overview: { alerts: [] } });
  assert.deepEqual([M.daySummary(clear).empty, M.daySummary(clear).text], [true, 'All clear. No problems, nothing waiting for you, nothing scheduled.']);
  const empty = M.snapshot({ videos: [], overview: null });
  assert.deepEqual([empty.total, empty.needsYou, empty.problemCount, M.daySummary(empty).empty], [0, 0, 0, true]);
  const only = M.snapshot({ videos: [], overview: { alerts: [{ level: 'danger', text: 'Emergency stop is ON — nothing will be published.', action: 'operations' }] } });
  assert.equal(M.daySummary(only).empty, false, 'a problem is never "all clear"');
  assert.equal(only.stopped, true);
});

test('the strip sum is the number of videos and every number comes from one snapshot, for every mix of states (seeded, 150 rounds, bounded)', () => {
  let seed = 20261106;
  const next = (max) => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed % max; };
  for (let round = 0; round < 150; round++) {
    const items = Array.from({ length: next(40) }, () => item(STATES[next(STATES.length)]));
    const posts = items.filter(() => next(3) === 0).map((it) => post(it.id, ['youtube', 'instagram', 'facebook'][next(3)], ['failed', 'missed', 'published', 'scheduled', 'held_for_review'][next(5)], next(2) ? 'error text' : null));
    const jobs = items.filter(() => next(4) === 0).map((it) => ({ id: `j${++n}`, type: ['content.script', 'takes.join', 'content.covers'][next(3)], status: ['running', 'queued', 'paused', 'failed'][next(4)], payload: { contentId: it.id } }));
    const videos = M.buildVideos({ items, posts, jobs });
    const s = M.snapshot({ videos, overview: { alerts: [], worker: { running: true } } });
    const tracked = items.filter((i) => i.state !== 'cancelled').length;
    assert.equal(videos.length, tracked);
    assert.equal(s.total, tracked, `round ${round}: strip sum = total`);
    assert.equal(s.needsYou, M.needsYou(videos).length);
    assert.equal(new Set(s.needsYouIds).size, s.needsYouIds.length, 'distinct');
    assert.ok(s.needsYou <= tracked);
    assert.equal(M.appCountsDetail(s).videos, s.needsYou);
    assert.equal(M.daySummary(s).needsYou, s.needsYou);
    const g = M.groupByFrame(videos);
    for (const f of M.FRAMES) assert.equal(g[f.key].length, s.counts[f.key], `${f.key}`);
  }
});

test('a video counts in one frame only', () => {
  const videos = M.buildVideos({ items: STATES.map((s) => item(s)) });
  const g = M.groupByFrame(videos);
  const seen = M.FRAMES.flatMap((f) => g[f.key].map((v) => v.id));
  assert.equal(new Set(seen).size, seen.length);
  assert.equal(seen.length, videos.length);
});
