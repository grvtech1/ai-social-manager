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

// ---------- ONE definition of "videos", "live" and "needs you" (real-data finding, 6 Nov) ----------
// His real data copy: 75 content rows, 6 cancelled, so 69 tracked; 18 published; 4 of the published have a failed upload; 9 ideas.
// Today said 69 videos / Live 18, the Videos page said 60 videos / Live 14 ("Show all 14"), Stats said "18 of 18" but "From 17 videos".
function hisData() {
  const mk = (state, extra = {}) => item(state, extra);
  const live = Array.from({ length: 18 }, () => mk('published'));
  const items = [
    ...Array.from({ length: 3 }, () => mk('idea')), ...Array.from({ length: 6 }, () => mk('researched')),
    ...Array.from({ length: 23 }, () => mk('scripted')), mk('rejected'), mk('failed'), // a render that failed: no posts
    ...Array.from({ length: 11 }, () => mk('review_required')), ...Array.from({ length: 6 }, () => mk('approved')),
    ...live, ...Array.from({ length: 6 }, () => mk('cancelled')),
  ];
  const posts = [
    // every published video has a published post; some are on 3 platforms, some on 1 (imported by hand: mode manual)
    ...live.map((v, i) => ({ ...post(v.id, 'youtube', 'published'), mode: i % 5 === 0 ? 'manual' : 'api' })),
    ...live.slice(0, 14).map((v) => post(v.id, 'instagram', 'published')), ...live.slice(0, 14).map((v) => post(v.id, 'facebook', 'published')),
    // four live videos whose Facebook or Instagram upload failed: they stay live, and each needs one tap
    post(live[14].id, 'instagram', 'failed', 'Instagram could not process this video'), post(live[15].id, 'facebook', 'failed', 'Facebook upload failed'),
    post(live[16].id, 'facebook', 'failed', 'Facebook upload failed'), post(live[17].id, 'facebook', 'failed', 'Facebook upload failed'),
  ];
  return { items, posts, videos: M.buildVideos({ items, posts }) };
}

test('his real data shape: 69 videos (cancelled left out), 18 live counted once each, 46 need you, 60 can be listed', () => {
  const { videos } = hisData();
  const s = M.snapshot({ videos, overview: { alerts: [] } });
  assert.deepEqual(s.counts, { idea: 9, writing: 0, record: 24, editing: 1, review: 11, ready: 6, scheduled: 0, live: 18 });
  assert.equal(s.total, 69, 'the 6 cancelled rows are not videos');
  assert.equal(s.needsYou, 46, '24 record + 11 review + 6 ready + 4 live with a failed upload + 1 render that failed');
  assert.equal(s.live, 18, 'live = videos with at least one platform; a video on 3 platforms, or on 1 by hand, counts once');
  assert.equal(s.ideas, 9);
  assert.equal(s.listed, 60, 'what the Videos list can show: every video except the ideas');
});

test('live and needs you overlap on purpose, and the numbers say how: liveShelf + liveNeedsYou = live', () => {
  const { videos } = hisData();
  const s = M.snapshot({ videos, overview: { alerts: [] } });
  assert.equal(s.liveNeedsYou, 4, 'live videos that also need him (a failed upload)');
  assert.equal(s.liveShelf, 14, 'the Live shelf of the Videos page holds the others');
  assert.equal(s.liveShelf + s.liveNeedsYou, s.live, 'so the strip (18) and the shelf (14) are the same set, 4 of them listed under Needs you');
  assert.equal(M.liveVideos(videos).length, s.live, 'Stats counts "published videos" with liveVideos()');
  assert.deepEqual(M.liveVideos(videos).map((v) => v.state), Array(18).fill('published'));
});

test('partition: needs, working, scheduled, live, ideas are a partition of every video (each in exactly one); the sizes are in the snapshot', () => {
  const { videos } = hisData();
  const p = M.partition(videos);
  const ids = Object.values(p).flatMap((list) => list.map((v) => v.id));
  assert.equal(new Set(ids).size, ids.length, 'no video twice');
  assert.equal(ids.length, videos.length, 'no video lost');
  const s = M.snapshot({ videos, overview: { alerts: [] } });
  assert.deepEqual(s.parts, { needs: 46, working: 0, scheduled: 0, live: 14, ideas: 9 });
  assert.equal(Object.values(s.parts).reduce((a, b) => a + b, 0), s.total);
  assert.deepEqual(p.needs.map((v) => v.id), M.needsYou(videos).map((v) => v.id), 'needs is the core needsYou(), nothing else');
});

test('partition over every mix of states (seeded, bounded): a partition, and live = liveShelf + liveNeedsYou', () => {
  let seed = 6112026;
  const next = (max) => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed % max; };
  for (let round = 0; round < 100; round++) {
    const items = Array.from({ length: next(50) }, () => item(STATES[next(STATES.length)]));
    const posts = items.filter(() => next(3) === 0).map((it) => post(it.id, ['youtube', 'instagram', 'facebook'][next(3)], ['failed', 'published', 'scheduled', 'held_for_review'][next(4)], next(2) ? 'error' : null));
    const jobs = items.filter(() => next(5) === 0).map((it) => ({ id: `j${++n}`, type: ['content.script', 'takes.join'][next(2)], status: 'running', payload: { contentId: it.id } }));
    const videos = M.buildVideos({ items, posts, jobs });
    const s = M.snapshot({ videos, overview: null });
    const p = M.partition(videos);
    const ids = Object.values(p).flatMap((list) => list.map((v) => v.id));
    assert.equal(ids.length, videos.length, `round ${round}: every video in a group`);
    assert.equal(new Set(ids).size, ids.length, `round ${round}: none twice`);
    assert.equal(s.liveShelf + s.liveNeedsYou, s.live, `round ${round}`);
    assert.equal(s.listed + s.ideas, s.total);
    assert.equal(M.liveVideos(videos).length, s.counts.live);
  }
});

test('the edge cases on their own: a cancelled video, a video live on one platform only, an imported one, a duplicate title', () => {
  const items = [
    item('cancelled', { id: 'gone' }),
    item('published', { id: 'one' }), item('published', { id: 'three' }), item('published', { id: 'by-hand' }),
    item('published', { id: 'twin-a', title: 'PHP2Shell: websites ka khatarnaak bug' }), item('published', { id: 'twin-b', title: 'PHP2Shell: websites ka khatarnaak bug' }),
  ];
  const posts = [
    post('one', 'youtube', 'published'), post('one', 'instagram', 'failed', 'Instagram could not process this video'), // live on ONE platform, the other failed
    post('three', 'youtube', 'published'), post('three', 'instagram', 'published'), post('three', 'facebook', 'published'),
    { ...post('by-hand', 'youtube', 'published'), mode: 'manual' }, // an imported / hand-recorded post is a published video like any other
    post('twin-a', 'youtube', 'published'), post('twin-b', 'youtube', 'published'),
  ];
  const videos = M.buildVideos({ items, posts });
  const s = M.snapshot({ videos, overview: null });
  assert.equal(s.total, 5, 'the cancelled one is not a video');
  assert.equal(s.live, 5, '5 videos, not 8 posts: live is per video, and two videos with the same title are two videos');
  assert.deepEqual([s.liveNeedsYou, s.liveShelf, s.needsYou], [1, 4, 1], 'only the one with the failed upload also needs him');
  assert.deepEqual(s.parts, { needs: 1, working: 0, scheduled: 0, live: 4, ideas: 0 });
});

test('Stats and the strip count the same videos: every video with a published post is live, whatever its state says right now', () => {
  const states = ['published', 'uploading', 'scheduled', 'approved', 'failed'];
  const items = states.map((s) => item(s, { id: `s-${s}` }));
  const posts = items.map((it) => post(it.id, 'youtube', 'published'));
  const videos = M.buildVideos({ items, posts });
  const published = new Set(posts.map((p) => p.content_id)); // what Stats counts: videos with at least one published post
  assert.deepEqual(M.liveVideos(videos).map((v) => v.id).sort(), [...published].sort());
  assert.equal(M.snapshot({ videos, overview: null }).live, 5);
});

test('the definitions are written in plain English next to the numbers', () => {
  for (const key of ['video', 'listed', 'live', 'needsYou']) {
    assert.equal(typeof M.DEFINITIONS[key], 'string', key);
    assert.ok(M.DEFINITIONS[key].length > 40, key);
  }
  assert.match(M.DEFINITIONS.live, /once/);
  assert.match(M.DEFINITIONS.listed, /idea/i);
});

test('a video counts in one frame only', () => {
  const videos = M.buildVideos({ items: STATES.map((s) => item(s)) });
  const g = M.groupByFrame(videos);
  const seen = M.FRAMES.flatMap((f) => g[f.key].map((v) => v.id));
  assert.equal(new Set(seen).size, seen.length);
  assert.equal(seen.length, videos.length);
});
