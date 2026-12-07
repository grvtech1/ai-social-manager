// R4-V2 P4-B2: the logic of the Videos pages (public/v2/features/videos/*). Dependency-free: node built-ins only.
// The views draw through core/dom.js, which pulls in the v1 lib.js; lib.js reads `document` once when it loads, so the small fake DOM of
// test/v2-fake-dom.mjs stands in for the page here (the same trick as test/v2-ui-primitives.test.js, with elements the widgets can build). The data core (shared/status-model.js) is the one source of every number:
// these tests check that the page groups, filters and counts exactly what the core counts.
// It imports the data core of P4-B3 (shared/status-model.js, core/query.js, core/store.js, core/jobs.js), so it runs once B3 is merged.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/v2-videos-logic.test.js
import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createDocument, press, FakeElement, FakeEvent } from './v2-fake-dom.mjs';
import { parseRules, declarations } from './v2-css-util.mjs';

const fdoc = createDocument();
globalThis.document = fdoc;
globalThis.window = globalThis;
globalThis.localStorage = { getItem: () => null, setItem() {} };

const ROOT = path.resolve(import.meta.dirname, '..');
const FEATURE = path.join(ROOT, 'public', 'v2', 'features', 'videos');
const load = (name) => import(`../public/v2/features/videos/${name}.js`);
const core = await import('../public/v2/shared/status-model.js');
const { STRINGS } = await import('../public/v2/strings/en.js');
const api = await load('videos.api');
const listView = await load('list.view');
const detailView = await load('detail.view');
const scheduleView = await load('schedule.view');
const S = (x) => String(x);

// ---------- a fixture of the v5 shape: 66 videos, 12 of them need you ----------
const NOW = Date.parse('2026-11-06T12:00:00Z');
const TZ = 'Asia/Kolkata';
const daysAgo = (n) => new Date(NOW - n * 86_400_000).toISOString();
let seq = 0;
const item = (state, extra = {}) => {
  seq += 1;
  return { id: `c${seq}`, title: `Video ${seq}`, state, updated_at: daysAgo(seq % 9), current_version_id: `v${seq}`, target_platforms_json: '["youtube","instagram"]', ...extra };
};
function v5Fixture() {
  seq = 0;
  const items = [];
  const posts = [];
  const jobs = [];
  const add = (n, state, more = () => ({}), onAdd = () => {}) => {
    for (let i = 0; i < n; i += 1) { const c = item(state, more(i)); items.push(c); onAdd(c, i); }
  };
  const job = (c, type, status = 'running') => jobs.push({ id: `j${jobs.length}`, type, status, payload: { contentId: c.id } });
  add(20, 'idea');
  add(2, 'scripted', () => ({}), (c) => job(c, 'content.script'));
  add(5, 'scripted'); // record
  add(3, 'scripted', () => ({}), (c) => job(c, 'content.render')); // editing
  add(3, 'review_required');
  add(2, 'approved');
  add(3, 'scheduled', () => ({}), (c, i) => posts.push({ id: `p${posts.length}`, content_id: c.id, platform: 'youtube', state: 'scheduled', version_id: c.current_version_id, scheduled_at: new Date(NOW + (i + 1) * 86_400_000 + 3_600_000).toISOString(), updated_at: daysAgo(1) }));
  add(28, 'published', () => ({}), (c, i) => {
    posts.push({ id: `p${posts.length}`, content_id: c.id, platform: 'youtube', state: 'published', version_id: c.current_version_id, published_at: daysAgo(3 + i), updated_at: daysAgo(3 + i) });
    if (i < 2) posts.push({ id: `p${posts.length}`, content_id: c.id, platform: 'instagram', state: 'failed', last_error: 'upload went wrong', version_id: c.current_version_id, updated_at: daysAgo(1) });
  });
  return { items, posts, jobs };
}
const fixtureVideos = () => { const f = v5Fixture(); return core.buildVideos({ items: f.items, posts: f.posts, jobs: f.jobs }); };

// ---------- the address ----------
test('parseAddress: id, a valid stage, the view and a valid tab; anything else is ignored', () => {
  // 9 Nov fix: Newest ('recent') is the default view; By stage is named (?view=stage); show is the chip (v2-videos-recent.test.js)
  assert.deepEqual({ ...api.parseAddress([], {}) }, { id: null, stage: null, view: 'recent', show: null, tab: null });
  assert.deepEqual({ ...api.parseAddress(['c7'], { tab: 'script', stage: 'review', view: 'schedule' }) }, { id: 'c7', stage: 'review', view: 'schedule', show: null, tab: 'script' });
  assert.equal(api.parseAddress([], { stage: 'publishing' }).stage, null, 'publishing is not a strip frame');
  assert.equal(api.parseAddress([], { stage: 'nope', view: 'x' }).stage, null);
  assert.equal(api.parseAddress([], { view: 'x' }).view, 'recent');
  assert.equal(api.parseAddress([], { view: 'stage' }).view, 'stage');
  assert.equal(api.parseAddress(['c1'], { tab: 'qc' }).tab, null, 'a v1 tab name is not a v2 tab');
});

// ---------- grouping: the page counts what the core counts ----------
test('the fixture itself has the v5 shape: 66 videos, 12 need you', () => {
  const videos = fixtureVideos();
  assert.equal(videos.length, 66);
  assert.equal(core.needsYou(videos).length, 12);
  assert.deepEqual({ ...core.counts(videos) }, { idea: 20, writing: 2, record: 5, editing: 3, review: 3, ready: 2, scheduled: 3, live: 28 });
});

test('groupVideos: group counts equal counts() and needsYou(); every video is in exactly one place', () => {
  const videos = fixtureVideos();
  const counts = core.counts(videos);
  const g = api.groupVideos(videos);
  assert.deepEqual({ ...api.groupTotals(g) }, { needs: 12, working: 5, scheduled: 3, live: 26, ideas: 0 });
  assert.equal(g.needs.length, core.needsYou(videos).length, 'Needs you = needsYou()');
  assert.equal(g.working.length, counts.writing + counts.editing);
  assert.equal(g.scheduled.length, counts.scheduled);
  assert.equal(g.live.length + 2, counts.live, 'two live videos have a failed upload: they sit in Needs you, not in Live');
  const total = Object.values(api.groupTotals(g)).reduce((a, b) => a + b, 0) + counts.idea;
  assert.equal(total, core.countsTotal(counts), 'the groups plus the ideas are the strip total');
  const ids = Object.values(g).flatMap((list) => list.map((v) => v.id));
  assert.equal(new Set(ids).size, ids.length, 'no video twice');
  const snap = core.snapshot({ videos, overview: { alerts: [] } });
  assert.equal(g.needs.length, snap.needsYou, 'the group number is the badge number');
});

test('groupVideos: Needs you is ordered Ready, Review, Fix, Record; Live is newest first', () => {
  const g = api.groupVideos(fixtureVideos());
  const stages = g.needs.map((v) => (core.overlay(v)?.kind === 'fix' ? 'fix' : core.stage(v)));
  assert.deepEqual(stages, ['ready', 'ready', 'review', 'review', 'review', 'fix', 'fix', 'record', 'record', 'record', 'record', 'record']);
  const live = g.live.map((v) => Date.parse(v.posts[0].publishedAt));
  assert.deepEqual(live, [...live].sort((a, b) => b - a));
});

test('groupVideos with a stage filter: the list holds exactly counts()[stage] videos', () => {
  const videos = fixtureVideos();
  const counts = core.counts(videos);
  for (const stage of ['writing', 'record', 'editing', 'review', 'ready', 'scheduled', 'live']) {
    const total = Object.values(api.groupTotals(api.groupVideos(videos, { stage }))).reduce((a, b) => a + b, 0);
    assert.equal(total, counts[stage], stage);
  }
  const ideas = api.groupVideos(videos, { stage: 'idea' });
  assert.equal(ideas.ideas.length, counts.idea, 'the strip links its Idea frame here: the ideas are listed');
  assert.equal(Object.values(api.groupTotals(ideas)).reduce((a, b) => a + b, 0), counts.idea);
  assert.equal(api.groupVideos(videos).ideas.length, 0, 'without that stage the ideas stay on the Ideas page');
});

test('groupVideos with a search: title match, any case; the count comes from the same list', () => {
  const videos = fixtureVideos();
  const g = api.groupVideos(videos, { query: '  VIDEO 6' });
  const expected = videos.filter((v) => v.title.toLowerCase().includes('video 6') && core.frameOf(v) !== 'idea');
  assert.equal(Object.values(api.groupTotals(g)).reduce((a, b) => a + b, 0), expected.length);
  assert.equal(api.groupVideos(videos, { query: 'zzz' }).needs.length, 0);
  assert.equal(api.searchSummary(1), '1 video found');
  assert.equal(api.searchSummary(8), '8 videos found');
  assert.equal(api.searchSummary(0), '0 videos found');
});

// ---------- the shelves: Live shows 6 (3 on the phone) with "Show all N" ----------
test('shelfPlan: Live shows 6, or 3 on the phone, and says how many are hidden; Show all lifts it; a search or stage filter never caps', () => {
  const g = api.groupVideos(fixtureVideos());
  const live = (plan) => plan.find((p) => p.key === 'live');
  assert.equal(live(api.shelfPlan(g, { phone: false })).rows.length, 6);
  assert.equal(live(api.shelfPlan(g, { phone: false })).hidden, 20);
  assert.equal(live(api.shelfPlan(g, { phone: true })).rows.length, 3);
  assert.equal(live(api.shelfPlan(g, { phone: true })).hidden, 23);
  assert.equal(live(api.shelfPlan(g, { phone: true })).total, 26, 'the header number is the whole group');
  assert.equal(live(api.shelfPlan(g, { phone: true, showAllLive: true })).rows.length, 26);
  assert.equal(live(api.shelfPlan(g, { phone: true, filtered: true })).rows.length, 26);
});

test('shelfPlan: on the phone only 2 of the waiting recordings show, the rest hide behind "Show them"; no group is dropped', () => {
  const g = api.groupVideos(fixtureVideos());
  const needs = (plan) => plan.find((p) => p.key === 'needs');
  assert.equal(needs(api.shelfPlan(g, { phone: false })).rows.length, 12);
  assert.equal(needs(api.shelfPlan(g, { phone: true })).rows.length, 9);
  assert.equal(needs(api.shelfPlan(g, { phone: true })).hidden, 3);
  assert.equal(needs(api.shelfPlan(g, { phone: true })).hiddenKind, 'record');
  assert.equal(needs(api.shelfPlan(g, { phone: true, showAllRecord: true })).rows.length, 12);
  assert.deepEqual(api.shelfPlan(g, {}).map((p) => p.key), ['needs', 'working', 'scheduled', 'live']);
  assert.deepEqual(api.shelfPlan(api.groupVideos([]), {}), [], 'an empty group is not drawn');
});

// ---------- J / K ----------
test('moveSelection: J goes down, K goes up, both stop at the ends; with nothing selected both start at the first row', () => {
  const ids = ['a', 'b', 'c'];
  assert.equal(api.moveSelection(ids, 'a', 1), 'b');
  assert.equal(api.moveSelection(ids, 'b', 1), 'c');
  assert.equal(api.moveSelection(ids, 'c', 1), 'c');
  assert.equal(api.moveSelection(ids, 'c', -1), 'b');
  assert.equal(api.moveSelection(ids, 'a', -1), 'a');
  assert.equal(api.moveSelection(ids, null, 1), 'a');
  assert.equal(api.moveSelection(ids, null, -1), 'a');
  assert.equal(api.moveSelection(ids, 'gone', 1), 'a');
  assert.equal(api.moveSelection([], 'a', 1), null);
});

test('visibleIds: the rows on screen, in order, are what J and K walk (a hidden Live row is not walked)', () => {
  const g = api.groupVideos(fixtureVideos());
  const plan = api.shelfPlan(g, { phone: false });
  const ids = api.visibleIds(plan);
  assert.equal(ids.length, 12 + 5 + 3 + 6);
  assert.deepEqual(ids.slice(0, 12), g.needs.map((v) => v.id));
});

// ---------- rows ----------
test('agoText: today, yesterday, N days ago; an unreadable date says nothing', () => {
  assert.equal(api.agoText(daysAgo(0), NOW), 'today');
  assert.equal(api.agoText(daysAgo(1), NOW), 'yesterday');
  assert.equal(api.agoText(daysAgo(4), NOW), '4 days ago');
  assert.equal(api.agoText('', NOW), '');
  assert.equal(api.agoText('nope', NOW), '');
});

test('rowMeta: a failed upload names the platform; live names its age; scheduled names the time', () => {
  const videos = fixtureVideos();
  const by = (pred) => videos.find(pred);
  const failed = by((v) => core.overlay(v)?.kind === 'fix');
  assert.deepEqual({ ...api.rowMeta(failed, { now: NOW, tz: TZ }) }, { stage: 'fix', text: 'Instagram upload failed' });
  const live = by((v) => core.stage(v) === 'live' && !core.overlay(v));
  assert.match(api.rowMeta(live, { now: NOW, tz: TZ }).text, /^Live (today|yesterday|\d+ days ago)$/);
  assert.equal(api.rowMeta(live, { now: NOW, tz: TZ }).stage, 'live');
  const scheduled = by((v) => core.stage(v) === 'scheduled');
  assert.equal(api.rowMeta(scheduled, { now: NOW, tz: TZ }).stage, 'scheduled');
  assert.match(api.rowMeta(scheduled, { now: NOW, tz: TZ }).text, /^tomorrow, \d{1,2}:\d{2} (AM|PM)$/);
  const ready = by((v) => core.stage(v) === 'ready');
  assert.match(api.rowMeta(ready, { now: NOW, tz: TZ }).text, /^Approved /);
  assert.equal(api.rowMeta(by((v) => core.stage(v) === 'review'), { now: NOW, tz: TZ }).text.startsWith('Ready for review'), true);
  assert.equal(api.rowMeta(by((v) => core.stage(v) === 'writing'), { now: NOW, tz: TZ }).text, 'Script is being written');
});

// ---------- schedule ----------
test('scheduleSlots: the next 3 usual-time slots name the video in each, or are free; later videos follow', () => {
  const mk = (id, iso) => core.toVideo({ id, title: `T ${id}`, state: 'scheduled', updated_at: iso, current_version_id: 'v' }, { posts: [{ id: `p${id}`, content_id: id, platform: 'youtube', state: 'scheduled', version_id: 'v', scheduled_at: iso, updated_at: iso }] });
  const videos = [mk('a', '2026-11-07T13:00:00Z'), mk('b', '2026-11-12T13:00:00Z')];
  const plan = api.scheduleSlots(videos, { now: NOW, tz: TZ, time: '18:30', count: 3 });
  assert.equal(plan.slots.length, 3);
  assert.deepEqual(plan.slots.map((s) => s.videoId), [null, 'a', null]);
  assert.deepEqual(plan.slots.map((s) => s.label), ['today, 6:30 PM', 'tomorrow, 6:30 PM', 'Sun 8 Nov, 6:30 PM']);
  assert.deepEqual(plan.later.map((v) => v.id), ['b']);
  assert.deepEqual(api.scheduleSlots([], { now: NOW, tz: TZ, time: '18:30', count: 3 }).later, []);
});

// ---------- the video page: checks, the player and the approve gate ----------
function detailFixture(over = {}) {
  const check = (id, status, extra = {}) => ({ id, label: `Check ${id}`, group: 'g', status, detail: `detail ${id}`, ...extra });
  const checks = [
    ...['p1', 'p2', 'p3', 'p4', 'p5'].map((id) => check(id, 'pass')),
    check('w1', 'warn', { label: 'Loudness', detail: 'Peak is high at 18.20 s and again at 22.70 s' }),
    check('w2', 'warn', { label: 'Captions', detail: 'One caption is long' }),
    ...['m1', 'm2', 'm3', 'm4', 'm5', 'm6'].map((id) => check(id, 'manual')),
  ];
  const scenes = ['hook', 'context', 'explanation', 'explanation', 'takeaway', 'cta'].map((role, i) => ({ id: `s${i}`, role, narration: `Line ${i + 1} of the script` }));
  return {
    item: { id: 'c9', title: 'Claude <b>memory</b>', state: 'review_required', current_version_id: 'v1', language: 'hinglish', target_platforms_json: '["youtube","instagram"]' },
    version: { id: 'v1', version_no: 1, created_by: 'ai', package: { language: 'hinglish', scenes, generation: { method: 'ai', model: 'gemini' } } },
    render: { id: 'r1', duration_s: 42, timings: { scenes: [0, 7, 12, 20, 30, 36].map((start, i) => ({ start, end: start + 5, words: [], i })) } },
    qc: { id: 'q1', render_id: 'r1', result: 'warn', checks },
    urls: { video: '/media/v.mp4', cover: '/media/c.png' },
    next: { action: 'approve', who: 'you', text: 'Review and approve.' },
    qcOverridable: [], costs: 0.14,
    ...over,
  };
}
const reviewVideo = (d = detailFixture()) => core.toVideo(d.item, { posts: [], jobs: [] });

test('timeChips: every "12.34 s" in a check detail becomes a seek chip with an m:ss label', () => {
  assert.deepEqual(api.timeChips('Peak is high at 18.20 s and again at 22.70 s').map((c) => ({ ...c })), [{ t: 18.2, label: '0:18' }, { t: 22.7, label: '0:22' }]);
  assert.deepEqual(api.timeChips('at 75.00 s'), [{ t: 75, label: '1:15' }]);
  assert.deepEqual(api.timeChips('nothing here'), []);
  assert.deepEqual(api.timeChips(undefined), []);
});

test('qcView: passed, warnings, failures and manual checks are split; failures split again into must-fix and overridable', () => {
  const d = detailFixture();
  d.qc.checks.push({ id: 'f1', label: 'Rights', group: 'g', status: 'fail', detail: 'x' }, { id: 'f2', label: 'Hook', group: 'g', status: 'fail', detail: 'y' });
  d.qcOverridable = ['f2'];
  const q = api.qcView(d);
  assert.equal(q.passed.length, 5);
  assert.equal(q.warns.length, 2);
  assert.equal(q.manual.length, 6);
  assert.deepEqual(q.mustFix.map((c) => c.id), ['f1']);
  assert.deepEqual(q.overridable.map((c) => c.id), ['f2']);
  assert.equal(api.qcView({ ...d, qc: null }), null);
});

test('chaptersFrom: one step per scene at its start time, named by its role; a repeated role is numbered', () => {
  const chapters = api.chaptersFrom(detailFixture());
  assert.deepEqual(chapters.map((c) => c.at), [0, 7, 12, 20, 30, 36]);
  assert.deepEqual(chapters.map((c) => c.label), ['Hook', 'Context', 'Explanation 1', 'Explanation 2', 'Takeaway', 'Call to action']);
  assert.deepEqual(api.chaptersFrom(detailFixture({ render: { id: 'r1', duration_s: 42 } })), []);
});

test('approveGate: "Tick 6 checks" -> "Tick 1 more check" -> enabled; a failure or the missing "I watched this version" tick comes first', () => {
  const gate = (o) => api.approveGate({ manual: 6, ticked: 0, mustFix: 0, needTick: 0, ...o });
  assert.deepEqual({ ...gate({}) }, { enabled: false, reason: 'Tick 6 checks to approve', left: 6 });
  assert.equal(gate({ ticked: 2 }).reason, 'Tick 4 more checks to approve');
  assert.equal(gate({ ticked: 5 }).reason, 'Tick 1 more check to approve');
  assert.deepEqual({ ...gate({ ticked: 6 }) }, { enabled: true, reason: '', left: 0 });
  assert.equal(gate({ ticked: 6, needTick: 1 }).reason, 'Tick "I watched this version" to approve');
  assert.equal(gate({ ticked: 6, needTick: 1, mustFix: 1 }).reason, 'Fix 1 check to approve', 'a check that must be fixed comes before the tick');
  assert.equal(gate({ manual: 0, ticked: 0 }).enabled, true, 'nothing to tick: nothing to wait for');
  assert.equal(gate({ ticked: 9 }).left, 0, 'never negative');
});

test('canApprove: only a video in review whose checks ran on its latest render, with no check that must be fixed', () => {
  assert.equal(api.canApprove(detailFixture()), true);
  assert.equal(api.canApprove(detailFixture({ qc: null })), false);
  assert.equal(api.canApprove(detailFixture({ item: { ...detailFixture().item, state: 'approved' } })), false);
  const stale = detailFixture(); stale.qc = { ...stale.qc, render_id: 'old' };
  assert.equal(api.canApprove(stale), false, 'the checks ran on an older render');
  const bad = detailFixture(); bad.qc = { ...bad.qc, result: 'fail', checks: [...bad.qc.checks, { id: 'f1', label: 'Rights', status: 'fail', detail: '' }] };
  assert.equal(api.canApprove(bad), false, 'a failure that cannot be overridden');
  bad.qcOverridable = ['f1'];
  assert.equal(api.canApprove(bad), true, 'a failure he may override with a reason');
});

test('approvePayload: the version, every warning and the manual checks he TICKED acknowledged, and his one tick as accept (no typed reasons)', () => {
  const d = detailFixture();
  d.qc.checks.push({ id: 'f2', label: 'Hook', group: 'g', status: 'fail', detail: 'y' });
  d.qcOverridable = ['f2'];
  d.qcAccept = { renderId: 'r1', versionId: 'v1', acceptable: [{ id: 'f2', finding: 'abcd' }], hard: [], accepted: null, stale: null };
  const body = api.approvePayload(d, 'r1|f2:abcd', undefined, new Set(['m1', 'm2', 'm3', 'm4', 'm5', 'm6']));
  assert.equal(body.versionId, 'v1');
  assert.deepEqual([...body.acknowledged].sort(), ['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'w1', 'w2']);
  // final review L2: a manual check he did not tick is never sent (the server then refuses the approval)
  assert.deepEqual([...api.approvePayload(d, '', undefined, new Set(['m2', 'nope'])).acknowledged].sort(), ['m2', 'w1', 'w2']);
  assert.deepEqual([...api.approvePayload(d, '').acknowledged].sort(), ['w1', 'w2'], 'nothing ticked: only the warnings');
  assert.deepEqual(body.accept, { renderId: 'r1', checks: [{ id: 'f2', finding: 'abcd' }] });
  assert.equal(body.overrides, undefined);
  assert.equal(api.approvePayload(d, '').accept, undefined, 'no tick, no accept');
  assert.equal(api.approvePayload(d, 'r0|f2:abcd').accept, undefined, 'a tick for an older render is not sent');
});

// Real-data preview of wave 4: "1 warnings accepted". One check, one warning, one to check yourself are singular; two or more are plural; none is "0 ... " in plural.
test('statusModel: the review and ready sentences count in the singular and the plural ("1 check passed", "1 warning accepted")', () => {
  const check = (id, status) => ({ id, label: `Check ${id}`, group: 'g', status, detail: `detail ${id}` });
  const withChecks = (checks, state) => { const base = detailFixture(); return detailFixture({ item: { ...base.item, state }, qc: { ...base.qc, checks } }); };
  const one = [check('p1', 'pass'), check('w1', 'warn'), check('m1', 'manual')];
  const none = [check('p1', 'pass'), check('p2', 'pass')];
  const ready = (checks) => { const d = withChecks(checks, 'approved'); return api.statusModel(d, reviewVideo(d), { now: NOW, tz: TZ }).sub; };
  const review = (checks) => { const d = withChecks(checks, 'review_required'); return api.statusModel(d, reviewVideo(d), { now: NOW, tz: TZ, ticked: new Set() }).sub; };
  assert.equal(ready(one), '1 check passed · 1 warning accepted');
  assert.equal(ready(none), '2 checks passed · 0 warnings accepted');
  assert.equal(ready(detailFixture().qc.checks), '5 checks passed · 2 warnings accepted');
  assert.equal(review(one), '1 check passed · 1 warning to accept · 1 to check yourself');
  assert.equal(review(detailFixture().qc.checks), '5 checks passed · 2 warnings to accept · 6 to check yourself');
  for (const sub of [ready(one), review(one)]) assert.doesNotMatch(sub, /\b1 (checks|warnings)\b/, 'no "1 warnings"');
});

test('statusModel: one sentence and at most one button per stage; the Approve button carries the gate reason', () => {
  const d = detailFixture();
  const review = api.statusModel(d, reviewVideo(d), { now: NOW, tz: TZ, ticked: new Set() });
  assert.equal(review.stage, 'review');
  assert.equal(review.line, 'Watch once with sound.');
  assert.equal(review.sub, '5 checks passed · 2 warnings to accept · 6 to check yourself');
  assert.equal(review.primary.action, 'approve');
  assert.equal(review.primary.label, 'Approve');
  assert.equal(review.primary.disabledReason, 'Tick 6 checks to approve');
  const ticked = api.statusModel(d, reviewVideo(d), { now: NOW, tz: TZ, ticked: new Set(['m1', 'm2', 'm3', 'm4', 'm5', 'm6']) });
  assert.equal(ticked.primary.disabledReason, undefined, 'all ticked: the button is enabled');

  const approved = detailFixture({ item: { ...d.item, state: 'approved' } });
  const ready = api.statusModel(approved, reviewVideo(approved), { now: NOW, tz: TZ });
  assert.equal(ready.stage, 'ready');
  assert.deepEqual({ label: ready.primary.label, action: ready.primary.action }, { label: 'Publish or schedule…', action: 'publish' });

  const scripted = detailFixture({ item: { ...d.item, state: 'scripted' }, qc: null, render: null, urls: {} });
  const record = api.statusModel(scripted, reviewVideo(scripted), { now: NOW, tz: TZ });
  assert.equal(record.stage, 'record');
  assert.equal(record.primary.action, 'record');

  const writing = core.toVideo({ ...d.item, state: 'scripted' }, { jobs: [{ id: 'j', type: 'content.script', status: 'running', payload: { contentId: 'c9' } }] });
  const model = api.statusModel(scripted, writing, { now: NOW, tz: TZ });
  assert.equal(model.stage, 'writing');
  assert.equal(model.primary, null, 'the app is working: nothing to press');
  assert.equal(model.line, 'The app is writing the script.');
});

test('publishing separates an earlier live post from a cancelled attempt and the new approval', () => {
  const d = detailFixture({ posts: [
    { platform: 'instagram', version_id: 'v1', approval_id: 'old', state: 'cancelled' },
    { platform: 'youtube', version_id: 'v0', state: 'published', published_at: '2026-11-08T05:30:00Z' },
    { platform: 'facebook', version_id: 'v1', state: 'needs_reconciliation' },
  ] });
  const video = { ...reviewVideo(d), targets: ['youtube', 'instagram'] };
  const review = api.buildDetailModel(d, video, { tz: TZ });
  const read = ({ destinations }) => destinations.map((p) => [p.platform, p.key, p.locked]);
  assert.deepEqual(read(review), [
    ['youtube', 'published', 'Published'], ['instagram', 'review', ''], ['facebook', 'reconcile', 'Check the platform'],
  ]);
  assert.equal(review.destinations[0].earlier, true);
  assert.equal(review.destinations[1].previous, 'Previous attempt cancelled');

  const approved = { ...d, item: { ...d.item, state: 'approved' }, approvals: [{ version_id: 'v1', render_id: d.render.id, id: 'new', decision: 'approved' }] };
  const ready = api.buildDetailModel(approved, { ...video, state: 'approved' }, { tz: TZ });
  assert.equal(ready.defaultTab, 'publishing');
  assert.deepEqual(read(ready), [
    ['youtube', 'published', 'Published'], ['instagram', 'ready', ''], ['facebook', 'reconcile', 'Check the platform'],
  ]);
});

const heldPosts = () => [
  { id: 'ig', platform: 'instagram', state: 'failed', version_id: 'v1', approval_id: 'old',
    last_error: 'The approval for this post was revoked or replaced' },
  { id: 'yt', platform: 'youtube', state: 'held_for_review', version_id: 'v1', approval_id: 'old',
    last_error: 'Held: 3 sources were unverifiable' },
];

test('statusModel: old publish attempts leave the current review and its approval checks accessible', () => {
  const d = detailFixture({ posts: heldPosts() });
  const video = core.toVideo(d.item, { posts: d.posts });
  const ticked = new Set(d.qc.checks.filter((c) => c.status === 'manual').map((c) => c.id));
  const reviewing = api.statusModel(d, video, { ticked });
  assert.equal(reviewing.overlay, null);
  assert.equal(reviewing.primary.action, 'approve');
  assert.equal(reviewing.primary.disabledReason, undefined);
  assert.ok(api.statusModel(d, video).primary.disabledReason, 'the creator must still tick the checks');

  const blocked = { ...d, qc: { ...d.qc, result: 'fail', checks: [
    ...d.qc.checks, { id: 'sources.fresh', status: 'fail' },
  ] } };
  assert.equal(api.statusModel(blocked, video, { ticked }).primary.locked, true);
});

test('statusModel: after reapproval the video can be published again and current failures can still be retried', () => {
  const d = detailFixture({ posts: heldPosts() });
  d.item = { ...d.item, state: 'approved' };
  d.approvals = [{ id: 'new', decision: 'approved', version_id: 'v1', render_id: d.render.id }];
  const model = () => api.statusModel(d, core.toVideo(d.item, { posts: d.posts }));
  assert.equal(model().overlay, null);
  assert.equal(model().primary.action, 'publish');

  d.posts.push({ id: 'fb', platform: 'facebook', state: 'failed', version_id: 'v1',
    approval_id: 'new', last_error: 'upload went wrong' });
  assert.equal(model().primary.action, 'retry-post');
  assert.equal(model().primary.postId, 'fb');
});

test('statusModel: a failed upload is "Needs a fix" with a Try again button for that post; a paused worker is said, not hidden', () => {
  const d = detailFixture({ item: { ...detailFixture().item, state: 'published' }, qc: null });
  const video = core.toVideo(d.item, { posts: [
    { id: 'pa', content_id: 'c9', platform: 'youtube', state: 'published', version_id: 'v1', published_at: daysAgo(2), updated_at: daysAgo(2) },
    { id: 'pb', content_id: 'c9', platform: 'instagram', state: 'failed', last_error: 'upload went wrong', version_id: 'v1', updated_at: daysAgo(1) },
  ] });
  const m = api.statusModel(d, video, { now: NOW, tz: TZ });
  assert.equal(m.overlay, 'fix');
  assert.match(m.line, /^Needs a fix: /);
  assert.deepEqual({ label: m.primary.label, action: m.primary.action, postId: m.primary.postId }, { label: 'Try again', action: 'retry-post', postId: 'pb' });
  const writing = core.toVideo({ ...d.item, state: 'scripted' }, { jobs: [{ id: 'j', type: 'content.script', status: 'queued', payload: { contentId: 'c9' } }] });
  const paused = api.statusModel(d, writing, { now: NOW, tz: TZ, workerPaused: true });
  assert.equal(paused.overlay, 'wait');
  assert.equal(paused.sub, 'Waiting: background work is paused.');
});

test('buildDetailModel: the page head, the player, the tabs and the gate come out of one video page answer', () => {
  const d = detailFixture();
  const m = api.buildDetailModel(d, reviewVideo(d), { now: NOW, tz: TZ, ticked: new Set(['m1']) });
  assert.equal(m.id, 'c9');
  assert.equal(m.title, 'Claude <b>memory</b>', 'the model holds the raw text; the view escapes it');
  assert.equal(m.lang, 'hi-Latn');
  assert.equal(m.editHref, '#/videos/c9/edit');
  assert.equal(m.defaultTab, 'checks');
  assert.equal(m.player.src, '/media/v.mp4');
  assert.equal(m.player.duration, 42);
  assert.deepEqual(m.player.warnings.map((w) => [w.at, w.state]), [[18.2, 'open'], [22.7, 'open']]);
  assert.equal(m.gate.reason, 'Tick 5 more checks to approve');
  assert.equal(m.script.lines.length, 6);
  assert.equal(m.script.lang, 'hi-Latn');
  const none = api.buildDetailModel(detailFixture({ urls: {}, render: null }), reviewVideo(), { now: NOW, tz: TZ });
  assert.equal(none.player, null, 'no rendered video: a poster, no player');
  assert.equal(none.editHref, null, '"Edit video" is hidden until there is a video');
  const scripted = detailFixture({ item: { ...d.item, state: 'scripted' } });
  assert.equal(api.buildDetailModel(scripted, reviewVideo(scripted), { now: NOW, tz: TZ }).defaultTab, 'script');
});

// ---------- the views draw what the models say, escaped ----------
test('list view: rows are links with data-jk, the selected one is aria-current, a Hinglish title carries lang, titles are escaped', () => {
  const videos = fixtureVideos();
  const evil = core.toVideo({ id: 'evil', title: '<img src=x onerror=alert(1)>', state: 'approved', updated_at: daysAgo(1), current_version_id: 'v' }, {});
  const out = listView.renderList({ videos: [...videos, { ...evil, lang: 'hi-Latn' }], selectedId: 'evil', query: '', stage: null, phone: false, showAllLive: false, showAllRecord: false, now: NOW, tz: TZ });
  const text = S(out.html);
  assert.ok(!text.includes('<img'), 'no raw markup from a title');
  assert.ok(text.includes('&lt;img'));
  assert.match(text, /<a class="vrow" data-jk="evil" href="#\/videos\/evil" aria-current="true">/);
  assert.match(text, /lang="hi-Latn"/);
  assert.equal(out.total, 12 + 1 + 5 + 3 + 26, 'the page total counts the extra ready video');
  assert.ok(out.ids.includes('evil'));
  assert.match(text, /Show all 26/);
  assert.match(text, /<h2 class="vgroup-h mono">/);
});

test('list view: a stage filter, an idea stage and an empty search each say what happened', () => {
  const videos = fixtureVideos();
  const base = { videos, selectedId: null, query: '', phone: false, showAllLive: false, showAllRecord: false, now: NOW, tz: TZ };
  assert.match(S(listView.filterChipHtml({ stage: 'review', n: 3 })), /Showing Review · 3/);
  assert.match(S(listView.filterChipHtml({ stage: 'review', n: 3 })), /href="#\/videos"/);
  assert.equal(S(listView.filterChipHtml({ stage: null, n: 0 })), '');
  const ideaList = listView.renderList({ ...base, stage: 'idea' });
  assert.match(S(ideaList.html), /<h2 class="vgroup-h mono"><span>Ideas<\/span><span>20<\/span><\/h2>/, 'the group says Ideas and how many');
  assert.equal((S(ideaList.html).match(/class="vrow"/g) ?? []).length, 20);
  assert.equal(ideaList.total, 20);
  const none = listView.renderList({ ...base, query: 'zzz' });
  assert.match(S(none.html), /No video matches &quot;zzz&quot;\./);
  assert.equal(none.total, 0);
  assert.match(S(listView.renderList({ ...base, videos: [] }).html), /Your first video starts here/);
});

test('detail view: the tools are visible buttons in the page (no More menu); the old page is the "Covers, shot sheet, hook check" button, id encoded', async () => {
  // 9 Nov fix (group 2): the quiet "More tools" link to the old page is gone; 7 Dec: the More menu is gone too (v2-videos-actions.test.js)
  const d = detailFixture();
  const video = reviewVideo(d);
  const actsModel = await import('../public/v2/features/videos/actions.model.js');
  const actsView = await import('../public/v2/features/videos/actions.view.js');
  const m = { ...api.buildDetailModel(d, video, { now: NOW, tz: TZ, ticked: new Set() }), actions: actsModel.videoActions(actsModel.actionInput(d, video)) };
  const text = S(detailView.detailHtml(m));
  assert.doesNotMatch(text, /More tools<\/a>|\/tools"|pp-menu|data-slot="menu"/, 'no link to the old page and no menu on the video page');
  assert.match(text, /data-action="act-regenerate">(?:<svg[^>]*><use href="#i-[a-z-]+"\/><\/svg>)?Regenerate…<\/button>/);
  assert.match(text, /data-action="act-reject">Reject…<\/button>/);
  assert.match(text, /data-action="act-moreTools">Covers, shot sheet, hook check<\/button>/);
  let went = null;
  await actsView.runAction('moreTools', { id: 'a b/c', actions: m.actions, go: (h) => { went = h; } });
  assert.equal(went, '#/videos/a%20b%2Fc/tools');
});

// 7 Dec: where the tools panel sits. The status box (what is wrong, what to do) is first and the panel is directly under it, before the tabs,
// at every stage (record, failed, review, ready). On a phone in review and publishing mountDetail moves it after the tabs (v2-videos-browser).
test('detail view: the tools panel sits in the grid right after the status box and before the tabs at every stage', async () => {
  const actsModel = await import('../public/v2/features/videos/actions.model.js');
  const place = (d, video) => {
    const m = { ...api.buildDetailModel(d, video, { now: NOW, tz: TZ, ticked: new Set() }), actions: actsModel.videoActions(actsModel.actionInput(d, video)) };
    return S(detailView.detailHtml(m));
  };
  const order = (text, names) => names.map((n) => text.indexOf(n));
  const inc = (xs) => xs.every((x, i) => x >= 0 && (i === 0 || x > xs[i - 1]));
  const rec = detailFixture({ item: { ...detailFixture().item, state: 'scripted' }, render: null, urls: {}, qc: null });
  const recText = place(rec, reviewVideo(rec));
  assert.ok(inc(order(recText, ['data-slot="status"', 'class="vd-tools"', 'data-slot="player"', 'data-slot="tabs"', 'data-slot="numbers"'])), 'status, tools, then the picture and the tabs');
  assert.ok(recText.indexOf('class="vd-tools"') > recText.indexOf('class="vd-grid"'), 'the panel is a part of the grid, not above it');
  assert.equal((recText.match(/class="vd-tools"/g) ?? []).length, 1);
  const d = detailFixture();
  const reviewText = place(d, reviewVideo(d));
  assert.ok(inc(order(reviewText, ['data-slot="status"', 'class="vd-tools"', 'data-slot="player"', 'data-slot="tabs"', 'data-slot="numbers"', 'data-slot="bar"'])), 'review: the same place, right under the status box');
  assert.ok(reviewText.indexOf('class="vd-tools"') > reviewText.indexOf('class="vd-grid"'), 'review: a part of the grid');
  const failed = detailFixture({ item: { ...detailFixture().item, state: 'failed', state_reason: 'Render failed: x' }, render: null, urls: {}, qc: null });
  const failedText = place(failed, reviewVideo(failed));
  assert.ok(inc(order(failedText, ['data-slot="status"', 'class="vd-tools"', 'data-slot="player"', 'data-slot="tabs"'])), 'a failed video: status, tools, then the tabs');
  const ready = detailFixture({ item: { ...detailFixture().item, state: 'approved', approved_version_id: 'v1' } });
  const readyText = place(ready, reviewVideo(ready));
  assert.ok(inc(order(readyText, ['data-slot="status"', 'class="vd-tools"', 'data-slot="tabs"', 'data-slot="player"', 'data-slot="numbers"'])), 'publishing: the same place, before the tabs');
  assert.equal((readyText.match(/class="vd-tools"/g) ?? []).length, 1);
});

// 7 Dec: a failed video with no voice. "Make it again" only failed again; the status box says what is missing and offers the two ways to get a voice.
const NO_VOICE_WHY = [
  'Render failed: Uploaded narration is handled separately',
  'Render failed: No AI voice for this version yet',
  'Render failed: No IndicF5 narration for this version yet',
  'Render failed: Waiting for your voice recording',
  'Render failed: This video has no voice yet. Make the AI voice or record it yourself, then make the video again.',
];
const failedWith = (reason) => {
  const d = detailFixture({ item: { ...detailFixture().item, state: 'failed', state_reason: reason }, render: null, urls: {}, qc: null, posts: [] });
  return api.statusModel(d, core.toVideo(d.item, { posts: [] }), { now: NOW, tz: TZ });
};
test('statusModel: a failed video with no voice says so, and offers "Make the AI voice" and "Record yourself" (not "Make it again")', () => {
  for (const why of NO_VOICE_WHY) {
    const m = failedWith(why);
    assert.equal(m.overlay, 'fix', why);
    assert.equal(m.line, 'This video has no voice yet.', why);
    assert.equal(m.sub, 'Make the AI voice, or record it yourself. Then make the video again.', why);
    assert.deepEqual({ label: m.primary.label, action: m.primary.action }, { label: 'Make the AI voice', action: 'act-fullai' }, why);
    assert.deepEqual({ label: m.secondary.label, action: m.secondary.action }, { label: 'Record yourself', action: 'record' }, why);
  }
});
test('statusModel: any other render failure still says what went wrong and offers "Make it again"', () => {
  const m = failedWith('Render failed: ffmpeg stopped at 12 s');
  assert.equal(m.line, 'Needs a fix: Render failed: ffmpeg stopped at 12 s');
  assert.deepEqual({ label: m.primary.label, action: m.primary.action }, { label: 'Make it again', action: 'retry-render' });
  assert.equal(m.secondary, undefined);
});
test('isNoVoice is the one place that knows the five sentences (the helper behind the status box)', () => {
  const shared = fs.readFileSync(path.join(ROOT, 'public', 'js', 'no-voice.js'), 'utf8');
  for (const part of ['Uploaded narration is handled separately', 'This video has no voice yet', 'No AI voice for this version yet', 'No IndicF5 narration for this version yet', 'Waiting for your voice recording']) assert.ok(shared.includes(part), `public/js/no-voice.js knows "${part}"`);
  assert.doesNotMatch(fs.readFileSync(path.join(ROOT, 'public', 'v2', 'features', 'videos', 'no-voice.model.js'), 'utf8'), /Uploaded narration/, 'the v2 helper does not keep a second copy');
  for (const why of NO_VOICE_WHY) assert.equal(api.isNoVoice(why), true, why);
  for (const why of ['', null, undefined, 'Render failed: ffmpeg stopped', 'Instagram upload went wrong']) assert.equal(api.isNoVoice(why), false, String(why));
  // the four sentences the server says today (and the new one) are written where the page reads them
  for (const [file, sentence] of [['media/tts.js', 'This video has no voice yet.'], ['media/tts-indicf5.js', 'No AI voice for this version yet'], ['media/tts-indicf5.js', 'No IndicF5 narration for this version yet'], ['media/render.js', 'Waiting for your voice recording']]) {
    assert.ok(fs.readFileSync(path.join(ROOT, 'src', ...file.split('/')), 'utf8').includes(sentence), `${file} says "${sentence}"`);
    assert.equal(api.isNoVoice(`Render failed: ${sentence}`), true, sentence);
  }
});

test('detail view: one primary button, a visible gate reason, the Edit video link, the back link and escaped text', () => {
  const d = detailFixture();
  const m = api.buildDetailModel(d, reviewVideo(d), { now: NOW, tz: TZ, ticked: new Set() });
  const text = S(detailView.detailHtml(m));
  assert.ok(!text.includes('<b>memory'), 'the title is escaped');
  assert.ok(text.includes('Claude &lt;b&gt;memory&lt;/b&gt;'));
  assert.equal((text.match(/class="btn btn-neo/g) ?? []).length, 1, 'one primary button');
  assert.match(text, /data-action="open-checks"[^>]*aria-describedby="vd-primary-why">Go to 6 checks/, 'the reason is read with the button');
  assert.doesNotMatch(text, /data-action="approve"/);
  assert.match(text, /Tick 6 checks to approve/);
  assert.match(text, /href="#\/videos\/c9\/edit"/);
  assert.match(text, /class="btn btn-quiet back" href="#\/videos"/);
  assert.match(text, /lang="hi-Latn"/);
  assert.doesNotMatch(text, /\sstyle=/);
});

test('detail view: the checks panel lists the 6 manual checks as checkboxes and the warnings with a seek chip each', () => {
  const d = detailFixture();
  const m = api.buildDetailModel(d, reviewVideo(d), { now: NOW, tz: TZ, ticked: new Set(['m2']) });
  const panel = S(detailView.checksPanelHtml(m));
  assert.equal((panel.match(/type="checkbox"/g) ?? []).length, 6);
  assert.equal((panel.match(/type="checkbox"[^>]* checked/g) ?? []).length, 1, 'a tick he made stays ticked');
  assert.equal((panel.match(/data-seek="/g) ?? []).length, 2, 'the loudness warning names two moments');
  assert.match(panel, /Play from 0:18/);
  assert.match(panel, /5 checks passed/);
  assert.match(panel, /2 warnings/);
});

test('schedule view: slots, a free slot and the later list', () => {
  const plan = { slots: [{ label: 'today, 6:30 PM', videoId: null, title: '' }, { label: 'tomorrow, 6:30 PM', videoId: 'a', title: 'Alpha' }], later: [{ id: 'b', title: 'Beta', lang: '', label: 'Thu 12 Nov, 6:30 PM' }] };
  const text = S(scheduleView.scheduleHtml(plan));
  assert.match(text, /Next 3 slots/);
  assert.match(text, /Free slot/);
  assert.match(text, /href="#\/videos\/a"/);
  assert.match(text, /Later/);
  assert.match(S(scheduleView.scheduleHtml({ slots: [], later: [] })), /Nothing is scheduled yet/);
});

// ---------- added after the first GREEN: every stage draws, failures ask for a reason, the phone list hides recordings ----------
test('detail view: every stage of a video draws one title, at most one primary button and the stage in the tracker', () => {
  const base = detailFixture();
  const cases = [
    ['idea', { state: 'idea' }, {}], ['writing', { state: 'scripted' }, { jobs: [{ id: 'j', type: 'content.script', status: 'running', payload: { contentId: 'c9' } }] }],
    ['record', { state: 'scripted' }, {}], ['editing', { state: 'scripted' }, { jobs: [{ id: 'j', type: 'content.render', status: 'running', payload: { contentId: 'c9' } }] }],
    ['review', { state: 'review_required' }, {}], ['ready', { state: 'approved' }, {}],
    ['scheduled', { state: 'scheduled' }, { posts: [{ id: 'p', content_id: 'c9', platform: 'youtube', state: 'scheduled', version_id: 'v1', scheduled_at: '2026-11-07T13:00:00Z', updated_at: daysAgo(1) }] }],
    ['publishing', { state: 'uploading' }, {}],
    ['live', { state: 'published' }, { posts: [{ id: 'p', content_id: 'c9', platform: 'youtube', state: 'published', version_id: 'v1', published_at: daysAgo(2), updated_at: daysAgo(2) }] }],
  ];
  for (const [stage, item, inputs] of cases) {
    const d = detailFixture({ item: { ...base.item, ...item } });
    const m = api.buildDetailModel(d, core.toVideo(d.item, inputs), { now: NOW, tz: TZ });
    assert.equal(m.stage, stage);
    const text = S(detailView.detailHtml(m));
    assert.equal((text.match(/<h2 class="vd-title"/g) ?? []).length, 1, `${stage}: one title`);
    assert.ok((text.match(/class="btn btn-neo/g) ?? []).length <= 1, `${stage}: at most one primary button`);
    assert.match(text, new RegExp(`Stage \\d of 8 · `), `${stage}: the tracker says the stage in words`);
    assert.ok(S(detailView.checksPanelHtml(m)).length > 0, `${stage}: the Checks tab draws`);
  }
});

test('checks panel after approval says so, and keeps the passed checks and the accepted warnings', () => {
  const d = detailFixture({ item: { ...detailFixture().item, state: 'approved' } });
  const m = api.buildDetailModel(d, core.toVideo(d.item, {}), { now: NOW, tz: TZ });
  const panel = S(detailView.checksPanelHtml(m));
  assert.match(panel, /Approved, version 1/);
  assert.match(panel, /Accepted when you approved\./);
  assert.equal((panel.match(/type="checkbox"/g) ?? []).length, 0, 'nothing is left to tick');
  assert.equal(S(detailView.checksPanelHtml(api.buildDetailModel(detailFixture({ qc: null }), reviewVideo(), { now: NOW, tz: TZ }))).includes('Nothing to check yet'), true);
});

test('checks panel: a failure that must be fixed says how and why there is no tick; the one he may accept has no reason field and waits for the fix', () => {
  const d = detailFixture();
  d.qc.checks.push({ id: 'rights.x', label: 'Rights', group: 'g', status: 'fail', detail: 'x', fix: 'Replace the clip' }, { id: 'hook.y', label: 'Hook strength', group: 'g', status: 'fail', detail: 'y' });
  d.qcOverridable = ['hook.y'];
  d.qcAccept = { renderId: 'r1', versionId: 'v1', acceptable: [{ id: 'hook.y', finding: 'f0' }], hard: [{ id: 'rights.x', why: 'Rights: every clip needs recorded usage rights.' }], accepted: null, stale: null };
  const m = api.buildDetailModel(d, reviewVideo(d), { now: NOW, tz: TZ });
  const panel = S(detailView.checksPanelHtml(m));
  assert.match(panel, /1 check must be fixed first/);
  assert.match(panel, /How to fix: Replace the clip/);
  assert.match(panel, /No tick for this one\. Rights: every clip needs recorded usage rights\./);
  assert.match(panel, /1 check did not pass/);
  assert.doesNotMatch(panel, /data-reason|<textarea/, 'no reason box');
  assert.doesNotMatch(panel, /data-accept/, 'no tick while a hard check is there');
  assert.match(panel, /Fix the checks above first\. Then one tick can accept these\./);
  assert.equal(m.gate.reason, 'Fix 1 check to approve', 'the must-fix failure comes first');
});

test('list view on the phone: only 2 waiting recordings show, the rest are counted in a sentence with a Show them button', () => {
  const out = listView.renderList({ videos: fixtureVideos(), selectedId: null, query: '', stage: null, phone: true, showAllLive: false, showAllRecord: false, now: NOW, tz: TZ });
  const text = S(out.html);
  assert.match(text, /3 more wait for your recording/);
  assert.match(text, /Show them/);
  assert.match(text, /23 more live videos/);
  assert.equal(out.ids.length, 9 + 5 + 3 + 3);
  const all = listView.renderList({ videos: fixtureVideos(), selectedId: null, query: '', stage: null, phone: true, showAllLive: true, showAllRecord: true, now: NOW, tz: TZ });
  assert.doesNotMatch(S(all.html), /Show them|more live videos/);
  assert.equal(all.ids.length, 12 + 5 + 3 + 26);
});

test('list view: a stage filter lists only that stage, with no caps; the schedule view draws the slot rows', () => {
  const videos = fixtureVideos();
  const live = listView.renderList({ videos, selectedId: null, query: '', stage: 'live', phone: true, showAllLive: false, showAllRecord: false, now: NOW, tz: TZ });
  assert.equal(live.total, core.counts(videos).live);
  assert.equal(live.ids.length, 28, 'no cap while a stage is chosen');
  const none = listView.renderList({ videos: videos.filter((v) => core.frameOf(v) !== 'ready'), selectedId: null, query: '', stage: 'ready', phone: false, showAllLive: false, showAllRecord: false, now: NOW, tz: TZ });
  assert.match(S(none.html), /No videos in Ready right now\./);
  const plan = api.scheduleSlots(videos, { now: NOW, tz: TZ, time: '18:30', count: 3 });
  assert.equal(plan.slots.filter((s) => s.videoId).length, 2, 'the fixture schedules a video at the usual time on two of the next three days');
  assert.equal((S(scheduleView.scheduleHtml(plan)).match(/class="vrow"/g) ?? []).length, 3 + plan.later.length);
});

// ---------- the route against a recording DOM: the glue between the data core, the views and the keyboard ----------
// The fake DOM keeps innerHTML as a string and has no HTML parser, so the page's own parts are prepared elements the route finds by
// selector; what the test reads is the markup each part was given and what was sent to the server. (The browser test draws the real thing.)
Object.defineProperty(FakeElement.prototype, 'innerHTML', { set(v) { this.html = String(v); }, get() { return this.html ?? ''; }, configurable: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tick = () => sleep(120);
const until = async (cond, tries = 60) => { for (let i = 0; i < tries && !(await cond()); i += 1) await sleep(50); }; // bounded: 3 s
const ready = (p) => until(() => p.list() !== '' && p.detail().includes('vd-title'));
let hashNow = '#/videos';
globalThis.location = { get hash() { return hashNow; }, set hash(v) { hashNow = v; } };
globalThis.history = { replaceState: (a, b, url) => { hashNow = url; } };
globalThis.matchMedia = () => ({ matches: false });
globalThis.getComputedStyle = () => ({ fontSize: '16px' });
globalThis.dispatchEvent = () => true;
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
for (const id of ['announce-polite', 'alert-region']) { const el = fdoc.createElement('div'); el.id = id; fdoc.body.append(el); }

const server = { fail: false, failPosts: false, refuse: null, video: null, sent: [] };
const fx = v5Fixture();
const answer = (data) => ({ json: async () => ({ ok: true, data }), status: 200 });
globalThis.fetch = async (url, opts = {}) => {
  const p = String(url).split('?')[0];
  if (opts.method && opts.method !== 'GET' && server.refuse) return { json: async () => ({ ok: false, error: server.refuse }), status: 409 };
  if (opts.method && opts.method !== 'GET') { server.sent.push({ method: opts.method, path: p, body: JSON.parse(opts.body ?? 'null') }); return answer({}); }
  if (server.fail && p === '/api/content') throw new Error('offline');
  if (p === '/api/overview') return answer({ alerts: [], worker: { running: true }, counts: {} });
  if (p === '/api/content') return answer(fx.items);
  if (server.failPosts && p === '/api/posts') throw new Error('offline');
  if (p === '/api/posts') return answer(fx.posts);
  if (p === '/api/accounts') return answer({});
  if (p.startsWith('/api/jobs')) return answer(fx.jobs);
  const row = fx.items.find((c) => p === `/api/content/${c.id}`);
  const review = row?.state === 'review_required';
  const d = detailFixture({ item: { ...detailFixture().item, ...row, language: 'en' } });
  if (server.video && review) d.urls = { video: server.video };
  return answer(review ? d : { ...d, qc: null, render: null, urls: {}, next: { action: 'none', text: 'Next.' } });
};

// What detailHtml() puts inside #vdetail that the route and mountDetail look for: the slots, the status box with its button, the checks.
function paintParts(detail) {
  const make = (tag, attrs = {}) => { const el = fdoc.createElement(tag); Object.entries(attrs).forEach(([k, v]) => el.setAttribute(k, v)); return el; };
  const status = make('div', { 'data-slot': 'status' });
  const fillStatus = (markup) => {
    const box = make('div', { class: 'statusbox' });
    const primary = markup.match(/<button[^>]*id="vd-primary"[^>]*data-action="([^"]+)"[^>]*>([^<]*)<\/button>/);
    if (primary) {
      const b = make('button', { id: 'vd-primary', class: 'btn btn-neo', 'data-action': primary[1] });
      b.textContent = primary[2];
      box.append(b);
    }
    if (markup.includes('id="vd-primary-why"')) box.append(make('span', { id: 'vd-primary-why' }));
    box.append(make('p', { class: 'status-line' }));
    status.replaceChildren(box);
  };
  fillStatus('<button id="vd-primary" data-action="open-checks">Go to 6 checks</button><span id="vd-primary-why"></span>');
  Object.defineProperty(status, 'innerHTML', { configurable: true, get() { return this.html ?? ''; }, set(v) { this.html = String(v); fillStatus(this.html); } });
  const boxes = ['m1', 'm2', 'm3', 'm4', 'm5', 'm6'].map((id) => { const b = make('input', { 'data-manual': id }); b.checked = false; return b; });
  detail.replaceChildren(make('div', { 'data-slot': 'player' }), make('div', { 'data-slot': 'tabs' }), make('div', { 'data-slot': 'error' }), make('div', { 'data-slot': 'tracker' }), status, make('div', { 'data-slot': 'bar', hidden: '' }), make('span', { id: 'manual-h' }), ...boxes);
}

const pages = [];
afterEach(() => { pages.splice(0).forEach((close) => close()); }); // a failed assertion must not leave a page listening to the keys
function openPage(hash = '#/videos') {
  hashNow = hash;
  const page = fdoc.createElement('div');
  fdoc.body.append(page);
  const part = (tag, attrs = {}) => { const el = fdoc.createElement(tag); Object.entries(attrs).forEach(([k, v]) => el.setAttribute(k, v)); page.append(el); return el; };
  const spots = { '#vlist': part('div'), '#vfilter': part('div'), '.vids': part('div'), '.vwrap': part('div'), '.page-head .strip': part('p'), '#vsearch': part('input', { id: 'vsearch' }) };
  spots['.vwrap'].clientWidth = 1200;
  const detail = part('div');
  spots['#vdetail'] = detail;
  // #vdetail is one element for the life of the page; every paint of a video gives it new children (as innerHTML does in a browser)
  Object.defineProperty(detail, 'innerHTML', { configurable: true, get() { return this.html ?? ''; }, set(v) { this.html = String(v); paintParts(this); } });
  paintParts(detail);
  page.querySelector = (sel) => spots[sel] ?? null;
  page.querySelectorAll = () => [];
  const handle = routeMod.render(page, hash.replace(/^#\//, '').split('?')[0].split('/').slice(1), Object.fromEntries(new URLSearchParams(hash.split('?')[1] ?? '')));
  const close = () => { handle.destroy(); page.remove(); };
  pages.push(close);
  return {
    page, spots, handle, close, list: () => spots['#vlist'].innerHTML, detail: () => detail.innerHTML,
    get boxes() { return [...detail.querySelectorAll('[data-manual]')]; },
    get primary() { return detail.querySelector('#vd-primary'); },
    get slots() { return ['player', 'tabs', 'error', 'status', 'tracker'].map((n) => detail.querySelector(`[data-slot="${n}"]`)); },
  };
}
const routeMod = await load('videos.route');
const rowsIn = (html) => (html.match(/class="vrow"/g) ?? []).length;
const selectedId = (html) => (html.match(/data-jk="([^"]+)"[^>]*aria-current="true"/) ?? [])[1];
const titleOf = (html) => (html.match(/vd-title"[^>]*>([^<]*)/) ?? [])[1];
const said = (id) => fdoc.getElementById(id).textContent;

test('route: when the videos cannot be loaded the list says so, offers Try again and tells the assertive region', async (t) => {
  t.after(() => { server.fail = false; });
  server.fail = true;
  const p = openPage();
  await until(() => p.list().includes('could not be loaded') && said('alert-region') !== '');
  assert.match(p.list(), /Your videos could not be loaded\./);
  assert.match(p.list(), /data-action="retry-load"/);
  assert.match(said('alert-region'), /could not be loaded/);
  p.close();
  server.fail = false;
});

test('route: By stage - the groups and the first video draw on a wide screen, with the numbers of the core', async () => {
  const p = openPage('#/videos?view=stage');
  await ready(p);
  assert.equal(rowsIn(p.list()), 12 + 5 + 3 + 6);
  assert.equal(p.spots['.page-head .strip'].textContent, 'Videos · 46 videos, 20 more are ideas', 'the list shows 46; the 20 ideas are said, as Today counts them');
  assert.equal(selectedId(p.list()), api.visibleIds(api.shelfPlan(api.groupVideos(fixtureVideos()), {}))[0], 'the first row is selected');
  assert.match(p.detail(), /<h2 class="vd-title"/);
  assert.equal(p.spots['.vids'].classList.contains('show-detail'), false, 'no id in the address: the phone shows the list');
  p.close();
});

test('route: Newest (the default) - the 40 newest rows, the newest one selected, the chips with the core numbers', async () => {
  const p = openPage();
  await ready(p);
  assert.equal(rowsIn(p.list()), 40, '46 listed: the 40 newest, then "Show 6 older"');
  assert.match(p.list(), /6 older videos/);
  assert.equal(selectedId(p.list()), api.recentVideos(fixtureVideos())[0].id, 'the newest video is selected');
  assert.match(p.spots['#vfilter'].innerHTML, /Needs you <span class="mono">12<\/span>/, 'the chips sit above the list, with the core number');
  assert.doesNotMatch(p.list(), /vchip/);
  assert.match(p.detail(), /<h2 class="vd-title"/);
  p.close();
});

test('route: J and K move the selection and the address (replaceState), follow with the video, and stop at the ends', async () => {
  const p = openPage();
  await ready(p);
  const ids = [...p.list().matchAll(/data-jk="([^"]+)"/g)].map((m) => m[1]);
  const shows = (id) => until(() => selectedId(p.list()) === id && titleOf(p.detail()) === `Video ${id.slice(1)}`);
  press(fdoc, 'j'); await shows(ids[1]);
  assert.equal(hashNow, `#/videos/${ids[1]}`);
  assert.equal(selectedId(p.list()), ids[1]);
  assert.match(titleOf(p.detail()), new RegExp(`Video ${ids[1].slice(1)}$`));
  press(fdoc, 'j'); await shows(ids[2]);
  assert.equal(selectedId(p.list()), ids[2]);
  press(fdoc, 'k'); press(fdoc, 'k'); press(fdoc, 'k'); await shows(ids[0]);
  assert.equal(selectedId(p.list()), ids[0], 'K stops at the first row');
  assert.equal(hashNow, `#/videos/${ids[0]}`);
  p.close();
  press(fdoc, 'j'); await tick();
  assert.equal(hashNow, `#/videos/${ids[0]}`, 'after the page is closed J does nothing');
});

test('route: typing in the search filters the list and says how many were found', async () => {
  const p = openPage();
  await ready(p);
  p.spots['#vsearch'].value = 'video 6';
  p.spots['#vsearch'].dispatchEvent(new FakeEvent('input'));
  await sleep(450);
  const n = rowsIn(p.list());
  assert.equal(n, fixtureVideos().filter((v) => v.title.toLowerCase().includes('video 6') && core.frameOf(v) !== 'idea').length);
  assert.equal(said('announce-polite'), n === 1 ? '1 video found' : `${n} videos found`);
  p.close();
});

test('route: the Schedule view replaces the groups and is kept in the address', async () => {
  const p = openPage();
  await ready(p);
  const radio = fdoc.createElement('input');
  radio.name = 'vview'; radio.value = 'schedule';
  p.page.append(radio);
  radio.dispatchEvent(new FakeEvent('change'));
  await until(() => /Next 3 slots/.test(p.list()));
  assert.match(p.list(), /Next 3 slots/);
  assert.match(hashNow, /view=schedule/);
  p.close();
});

test('route: a video in review - the gate follows the ticks, and Approve sends the version and every acknowledged check', async () => {
  const p = openPage('#/videos/c31?tab=checks');
  await ready(p);
  assert.match(p.detail(), /<h2 class="vd-title"/);
  assert.equal(p.slots[1].querySelectorAll('[role="tab"]').length, 5, 'pp-tabs drew the five tabs');
  p.boxes.slice(0, 5).forEach((b) => { b.checked = true; b.dispatchEvent(new FakeEvent('change')); });
  const why = () => fdoc.getElementById('vd-primary-why')?.textContent;
  assert.equal(why(), 'Tick 1 more check to approve');
  assert.equal(p.primary.getAttribute('data-action'), 'open-checks');
  assert.equal(p.primary.textContent, 'Go to 1 check');
  assert.equal(p.spots['#vdetail'].querySelector('#manual-h').textContent, '1 to check yourself');
  p.boxes[5].checked = true; p.boxes[5].dispatchEvent(new FakeEvent('change'));
  assert.equal(p.primary.getAttribute('data-action'), 'approve', 'all six ticked: enabled');
  assert.equal(fdoc.getElementById('vd-primary-why').hidden, true);
  p.primary.click();
  await sleep(300);
  const post = server.sent.find((s) => s.path === '/api/content/c31/approve');
  assert.ok(post, 'Approve was sent');
  assert.equal(post.body.versionId, 'v1');
  assert.deepEqual([...post.body.acknowledged].sort(), ['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'w1', 'w2']);
  assert.equal(p.primary.getAttribute('aria-busy'), null, 'the button is free again');
  p.close();
});

test('route: a refused Approve shows the reason above the player and in the assertive region, and the button is free again', async () => {
  const p = openPage('#/videos/c32?tab=checks');
  await ready(p);
  p.boxes.forEach((b) => { b.checked = true; b.dispatchEvent(new FakeEvent('change')); });
  server.refuse = { message: 'Quality checks ran again', hint: 'Review them.' };
  p.primary.click();
  await sleep(300);
  assert.match(p.slots[2].innerHTML, /The video was not approved: Quality checks ran again Review them./);
  assert.match(said('alert-region'), /not approved/);
  assert.equal(p.primary.getAttribute('aria-busy'), null);
  server.refuse = null;
  p.close();
});

test('route: Record opens the recording page for that video (#/record/<id>), not the older recorder window', async () => {
  const p = openPage('#/videos/c24');
  await ready(p);
  p.primary.setAttribute('data-action', 'record');
  p.primary.removeAttribute('aria-disabled'); // this fake DOM has no capture phase, so the disabled-button guard would run first
  p.primary.click();
  await until(() => hashNow.startsWith('#/record/'));
  assert.equal(hashNow, '#/record/c24');
  assert.doesNotMatch(fs.readFileSync(path.join(FEATURE, 'videos.route.js'), 'utf8'), /openRecorder|presenter\.js/, 'the v1 recorder is no longer loaded here');
  p.close();
});

test('route: Try again on a failed upload sends the retry for that post only', async () => {
  const p = openPage('#/videos/c39');
  await ready(p);
  const failed = fx.posts.find((x) => x.content_id === 'c39' && x.state === 'failed');
  p.primary.setAttribute('data-action', 'retry-post');
  p.primary.removeAttribute('aria-disabled'); // this fake DOM has no capture phase, so the disabled-button guard would run first
  p.primary.click();
  await sleep(300);
  assert.equal(server.sent.filter((x) => x.path.endsWith('/retry')).map((x) => x.path).join(), `/api/posts/${failed.id}/retry`);
  p.close();
});

// ---------- fix round: an old paint stops listening, a change updates in place, the strip total, the publish guards ----------
const { getAppData } = await import('../public/v2/core/store.js');
const { invalidate } = await import('../public/v2/core/query.js');
const reload = async () => { invalidate('jobs:active'); await getAppData().load({ force: true }); }; // the jobs list keeps its own 1 s answer
const bump = async (job) => { fx.jobs.push(job); await reload(); }; // a job on a video changes its signature, as the poller would
const unbump = async () => { fx.jobs.pop(); await reload(); };

test('mediaKey: a state or job change keeps it; another video, version, render or video file changes it', () => {
  const d = detailFixture();
  const key = api.mediaKey(d);
  assert.equal(api.mediaKey({ ...d, item: { ...d.item, state: 'approved' } }), key);
  assert.notEqual(api.mediaKey({ ...d, urls: { video: '/media/other.mp4' } }), key);
  assert.notEqual(api.mediaKey({ ...d, render: { ...d.render, id: 'r2' } }), key);
  assert.notEqual(api.mediaKey({ ...d, item: { ...d.item, id: 'c10' } }), key);
  assert.notEqual(api.mediaKey({ ...d, version: { ...d.version, id: 'v2' } }), key);
});

test('shownCount: the strip number is the videos the list can show (the ideas are in Ideas)', () => {
  const videos = fixtureVideos();
  const snap = core.snapshot({ videos, overview: { alerts: [] } });
  assert.equal(api.shownCount(snap), 46);
  assert.equal(api.shownCount(snap), snap.listed, 'the core says how many are listed');
  assert.equal(api.shownCount(snap), Object.values(api.groupTotals(api.groupVideos(videos))).reduce((a, b) => a + b, 0));
});

test('mountDetail: a second paint of the same root does not leave the first one listening - one tick lands on one video only', () => {
  const root = fdoc.createElement('div');
  fdoc.body.append(root);
  const model = (id) => { const d = detailFixture({ item: { ...detailFixture().item, id } }); return api.buildDetailModel(d, core.toVideo(d.item, {}), { now: NOW, tz: TZ }); };
  const ticks = { a: [], b: [] };
  const deps = (k) => ({ detail: {}, refresh() {}, onTick: (id, on) => ticks[k].push([id, on]), onReason() {} });
  paintParts(root);
  detailView.mountDetail(root, model('A'), deps('a')).destroy();
  paintParts(root); // the page draws the next video into the same #vdetail
  const second = detailView.mountDetail(root, model('B'), deps('b'));
  const box = root.querySelector('[data-manual]');
  box.checked = true;
  box.dispatchEvent(new FakeEvent('change'));
  assert.deepEqual(ticks, { a: [], b: [['m1', true]] });
  second.destroy();
  for (const type of ['change', 'input', 'click']) assert.equal(root.listenerCount(type), 0, 'a destroyed paint leaves no ' + type + ' listener');
  box.dispatchEvent(new FakeEvent('change'));
  assert.equal(ticks.b.length, 1);
});

test('route: a tick made on one video does not land on the video that was open before it', async () => {
  // By stage: Review is newest first since the 9 Nov fix (c31, c32, c33), so c32 is the row after c31
  const p = openPage('#/videos/c31?tab=checks&view=stage');
  await ready(p);
  const checkedOn = () => (p.slots[1].querySelector('.pp-tabs__panel[data-tab="checks"]')?.innerHTML.match(/type="checkbox"[^>]* checked/g) ?? []).length;
  const shows = (id) => until(() => selectedId(p.list()) === id && titleOf(p.detail()) === 'Video ' + id.slice(1) && p.slots[1].children.length > 0);
  press(fdoc, 'j'); await shows('c32');
  p.boxes[0].checked = true;
  p.boxes[0].dispatchEvent(new FakeEvent('change'));
  press(fdoc, 'k'); await shows('c31');
  assert.equal(checkedOn(), 0, 'nothing was ticked on c31');
  press(fdoc, 'j'); await shows('c32');
  assert.equal(checkedOn(), 1, 'the tick is on c32');
  p.close();
});

test('route: a change to the video state or jobs updates the status in place - the player, the tab strip and the chosen tab stay', async (t) => {
  t.after(unbump);
  const p = openPage('#/videos/c31?tab=script');
  await ready(p);
  await until(() => p.slots[1].children.length > 0);
  const [playerSlot, tabsSlot] = p.slots;
  const playerEl = playerSlot.children[0];
  const tabsEl = tabsSlot.children[0];
  await bump({ id: 'jx', type: 'content.render', status: 'running', payload: { contentId: 'c31' } });
  await until(() => p.slots[3].innerHTML.includes('The app is making the video.'));
  assert.match(p.slots[3].innerHTML, /The app is making the video\./, 'the status box says what the app is doing');
  assert.match(p.slots[4].innerHTML, /Stage 4 of 8 · Editing/, 'and so does the tracker');
  assert.equal(p.slots[0], playerSlot);
  assert.equal(p.slots[0].children[0], playerEl, 'the player was not rebuilt');
  assert.equal(p.slots[1], tabsSlot);
  assert.equal(p.slots[1].children[0], tabsEl, 'the tab strip was not rebuilt');
  assert.equal(tabsEl.querySelector('[role="tab"][aria-selected="true"]').getAttribute('data-tab'), 'script', 'the chosen tab stayed');
  p.close();
});

test('route: a new video file remounts the player and the tabs', async (t) => {
  t.after(async () => { server.video = null; await unbump(); });
  const p = openPage('#/videos/c31?tab=checks');
  await ready(p);
  await until(() => p.slots[1].children.length > 0);
  const before = p.slots[1];
  server.video = '/media/other.mp4';
  await bump({ id: 'jy', type: 'content.render', status: 'running', payload: { contentId: 'c31' } });
  await until(() => p.slots[1] !== before && p.slots[1].children.length > 0);
  assert.notEqual(p.slots[1], before, 'a different file is a different player');
  p.close();
});

test('loadPublishInputs: if the posts cannot be read the sheet still opens (posts null: it checks them itself)', async (t) => {
  t.after(() => { server.failPosts = false; });
  const ok = await api.loadPublishInputs();
  assert.equal(ok.posts.length, fx.posts.length);
  server.failPosts = true;
  assert.deepEqual({ ...(await api.loadPublishInputs()) }, { accounts: {}, posts: null });
});

test('route: Publish with no settings loaded says so in plain words, never a raw TypeError', async () => {
  const p = openPage('#/videos/c34');
  await ready(p);
  p.primary.setAttribute('data-action', 'publish');
  p.primary.removeAttribute('aria-disabled');
  const asked = server.sent.length;
  p.primary.click();
  await until(() => p.slots[2].innerHTML !== '');
  assert.match(p.slots[2].innerHTML, /Publishing could not start: Settings did not load\. Reload the page to try again\./);
  assert.doesNotMatch(p.slots[2].innerHTML, /TypeError|Cannot read/);
  assert.equal(server.sent.length, asked, 'nothing was sent');
  p.close();
});

// ---------- the phone list is compact: the v5 list measured 1,903 px at 390, the first build 2,600 ----------
test('videos.css: in a narrow list a row is compact - a 44 px picture, a one-line title, the sticker and its words on one line, never under the 44 px target', () => {
  const css = fs.readFileSync(path.join(ROOT, 'public', 'v2', 'css', 'features', 'videos.css'), 'utf8');
  const narrow = parseRules(css).filter((r) => r.at === '@container vwrap (max-width: 47.99rem)');
  const rule = (sel) => Object.fromEntries(declarations(narrow.find((r) => r.sel === sel)?.body ?? '').map((d) => [d.prop, d.value]));
  const row = rule('[data-kind="v2"] .vrow');
  assert.match(row['grid-template-columns'] ?? '', /^1\.75rem /, 'an icon row (Schedule) keeps its 28 px column');
  assert.match(rule('[data-kind="v2"] .vrow:has(> .vthumb)')['grid-template-columns'] ?? '', /^2\.75rem /, '9 Nov fix: the real picture, 44 px wide (78 px tall), replaces the 28 px drawn poster');
  assert.equal(row['min-height'], 'var(--pp-target)', 'a row is never a target under 44 px');
  assert.match(row.padding ?? '', /^var\(--pp-space-1-5\) /, 'the row padding is 6 px, not 10');
  assert.equal(rule('[data-kind="v2"] .vchip')['min-height'], 'var(--pp-target)', 'a chip is a 44 px target on the phone');
  assert.equal(rule('[data-kind="v2"] .vrow .row-t')['-webkit-line-clamp'], '1', 'the title is one line');
  assert.equal(rule('[data-kind="v2"] .vrow .row-s')['flex-wrap'], 'nowrap', 'the sticker and its words stay on one line');
  assert.equal(rule('[data-kind="v2"] .vrow .row-s > :not(.tag)')['text-overflow'], 'ellipsis', 'a long sentence is cut, the sticker is not');
  assert.equal(rule('[data-kind="v2"] .vrow .row-s:has(.vplat-n)')['flex-wrap'], 'wrap', '14 Nov: chips that carry view counts do not fit beside the sticker and date on a phone: they take the next line, never clipped');
  assert.equal(rule('[data-kind="v2"] .vrow-body').gap, '0', 'title and sticker line sit 2 px apart, not 4 + 4');
  assert.equal(rule('[data-kind="v2"] .vlist').gap, 'var(--pp-space-1)');
  assert.equal(rule('[data-kind="v2"] .vgroup + .vgroup')['margin-top'], 'var(--pp-space-4)');
  assert.equal(rule('[data-kind="v2"] .more-row').padding, '0 var(--pp-space-3)');
  assert.equal(rule('[data-kind="v2"] .vtools')['margin-bottom'], 'var(--pp-space-3)');
  assert.match(css, /\.searchfield \{ position: relative; flex: 1 1 8rem; \}/, 'the search field and the view switch fit on one line at 390');
});

test('videos.css: a warning with many time chips keeps room for its words (the chips column is capped and wraps)', () => {
  // 9 Nov real-data preview: the Ray-Ban video's warning "Clean changes between pictures" had 8 chips; with an `auto` column they took the
  // whole row and the words got 0 px (cut off at the right of the video page at 820, 1280 and 1440)
  const css = fs.readFileSync(path.join(ROOT, 'public', 'v2', 'css', 'features', 'videos.css'), 'utf8');
  const rule = Object.fromEntries(declarations(parseRules(css).find((r) => !r.at && r.sel === '[data-kind="v2"] .warnlist li')?.body ?? '').map((d) => [d.prop, d.value]));
  assert.equal(rule['grid-template-columns'], 'fit-content(40%) minmax(0, 1fr)');
});

// ---------- after a redraw of the status box the keyboard is not lost ----------
test('mountDetail.update: focus on the button of the status box moves to the new button; with no button it moves to the sentence; focus elsewhere stays', () => {
  const root = fdoc.createElement('div');
  fdoc.body.append(root);
  const modelOf = (state, jobs = []) => { const d = detailFixture({ item: { ...detailFixture().item, state } }); return [api.buildDetailModel(d, core.toVideo(d.item, { jobs }), { now: NOW, tz: TZ }), d]; };
  const [review, dReview] = modelOf('review_required');
  paintParts(root);
  const ctl = detailView.mountDetail(root, review, { detail: dReview, refresh() {}, onTick() {}, onReason() {} });
  const old = root.querySelector('#vd-primary');
  old.focus();
  assert.equal(fdoc.activeElement, old);

  const [ready, dReady] = modelOf('approved');
  ctl.update(ready, dReady);
  const now = root.querySelector('#vd-primary');
  assert.notEqual(now, old, 'the button was redrawn');
  assert.equal(fdoc.activeElement, now, 'and the keyboard is on the new one (Publish or schedule)');

  const [working, dWorking] = modelOf('scripted', [{ id: 'j', type: 'content.script', status: 'running', payload: { contentId: 'c9' } }]);
  ctl.update(working, dWorking);
  assert.equal(root.querySelector('#vd-primary'), null, 'the app is working: no button');
  const line = root.querySelector('[data-slot="status"] .status-line');
  assert.equal(fdoc.activeElement, line, 'the sentence takes the focus, so a screen reader reads the new state');
  assert.equal(line.getAttribute('tabindex'), '-1');

  const box = root.querySelector('[data-manual]');
  box.focus();
  ctl.update(ready, dReady);
  assert.equal(fdoc.activeElement, box, 'focus that was not in the status box is left alone');
  ctl.destroy();
});

test('route: the keyboard stays in the status box when a job changes the video under it', async (t) => {
  t.after(unbump);
  const p = openPage('#/videos/c31?tab=checks');
  await ready(p);
  await until(() => p.slots[1].children.length > 0);
  p.primary.focus();
  assert.equal(fdoc.activeElement, p.primary);
  await bump({ id: 'jf', type: 'content.render', status: 'running', payload: { contentId: 'c31' } });
  await until(() => p.slots[3].innerHTML.includes('The app is making the video.'));
  assert.ok(p.slots[3].contains(fdoc.activeElement), 'focus is still inside the status box, not on the page body');
  assert.equal(fdoc.activeElement.className, 'status-line');
  p.close();
});

// ---------- the numbers of his real data: 69 videos, 9 ideas, 18 live (4 of them need a tap), 46 need you ----------
function hisVideos() {
  seq = 0;
  const items = [];
  const posts = [];
  const add = (n, state, on = () => {}) => { for (let i = 0; i < n; i += 1) { const c = item(state); items.push(c); on(c, i); } };
  add(9, 'idea'); add(30, 'scripted'); add(8, 'review_required'); add(4, 'approved');
  add(18, 'published', (c, i) => {
    posts.push({ id: 'p' + posts.length, content_id: c.id, platform: 'youtube', state: 'published', version_id: c.current_version_id, published_at: daysAgo(3 + i), updated_at: daysAgo(3 + i) });
    if (i < 4) posts.push({ id: 'p' + posts.length, content_id: c.id, platform: i < 2 ? 'instagram' : 'facebook', state: 'failed', last_error: 'upload went wrong', version_id: c.current_version_id, updated_at: daysAgo(1) });
  });
  return core.buildVideos({ items, posts, jobs: [] });
}

test('his data: the core says 69 videos, 60 listed, 9 ideas, 18 live of which 14 on the shelf and 4 also need a tap, 46 need you', () => {
  const snap = core.snapshot({ videos: hisVideos(), overview: { alerts: [] } });
  assert.deepEqual({ total: snap.total, ideas: snap.ideas, listed: snap.listed, live: snap.live, liveShelf: snap.liveShelf, liveNeedsYou: snap.liveNeedsYou, needsYou: snap.needsYou },
    { total: 69, ideas: 9, listed: 60, live: 18, liveShelf: 14, liveNeedsYou: 4, needsYou: 46 });
});

test('groupVideos is the core partition: needs 46, working 0, scheduled 0, live 14, and ideas only when the stage is Idea', () => {
  const videos = hisVideos();
  const parts = core.partition(videos);
  const g = api.groupVideos(videos);
  assert.deepEqual({ ...api.groupTotals(g) }, { needs: 46, working: 0, scheduled: 0, live: 14, ideas: 0 });
  assert.deepEqual([g.needs, g.live].map((x) => x.length), [parts.needs.length, parts.live.length]);
  assert.equal(api.shownCount(core.snapshot({ videos, overview: null })), 60);
  const ideas = api.groupVideos(videos, { stage: 'idea' });
  assert.deepEqual({ ...api.groupTotals(ideas) }, { needs: 0, working: 0, scheduled: 0, live: 0, ideas: 9 });
  const updated = ideas.ideas.map((v) => Date.parse(v.updatedAt));
  assert.deepEqual(updated, [...updated].sort((a, b) => b - a), 'ideas: newest first');
  assert.equal(api.groupVideos(videos, { stage: 'live' }).needs.length, 4, 'the Live filter shows the 4 live videos that need a tap under Needs you');
});

test('stripText: the videos listed, and the ideas said in words, so the page and Today read as the same number', () => {
  const snap = (listed, ideas) => ({ listed, ideas });
  assert.equal(api.stripText(snap(60, 9)), 'Videos · 60 videos, 9 more are ideas');
  assert.equal(api.stripText(snap(60, 1)), 'Videos · 60 videos, 1 more is an idea');
  assert.equal(api.stripText(snap(1, 0)), 'Videos · 1 video');
  assert.equal(api.stripText(snap(0, 3)), 'Videos · 0 videos, 3 more are ideas');
});

test('liveHeader: the Live group says the strip number (18) only when nothing narrows the list; a search or another stage says the rows it holds', () => {
  const snap = { live: 18, liveNeedsYou: 4 };
  assert.deepEqual({ ...api.liveHeader({ snapshot: snap, query: '', stage: null }) }, { count: 18, needsYou: 4 });
  assert.deepEqual({ ...api.liveHeader({ snapshot: snap, query: '  ', stage: 'live' }) }, { count: 18, needsYou: 4 });
  assert.equal(api.liveHeader({ snapshot: snap, query: 'video', stage: null }), null);
  assert.equal(api.liveHeader({ snapshot: snap, query: '', stage: 'review' }), null);
  assert.deepEqual({ ...api.liveHeader({ snapshot: { live: 5, liveNeedsYou: 0 }, query: '', stage: null }) }, { count: 5, needsYou: 0 });
});

test('list view on his data: Live says 18 with 14 on the shelf and tells where the other 4 are; the ideas list when asked', () => {
  const videos = hisVideos();
  const base = { videos, selectedId: null, query: '', stage: null, phone: false, showAllLive: false, showAllRecord: false, now: NOW, tz: TZ };
  const text = S(listView.renderList({ ...base, live: { count: 18, needsYou: 4 } }).html);
  assert.match(text, /<h2 class="vgroup-h mono"><span>Live, newest first<\/span><span>18<\/span><\/h2>/);
  assert.match(text, /4 more live videos need you and are listed above\./);
  assert.match(text, /Show all 14/, 'the shelf holds the 14');
  assert.match(S(listView.renderList({ ...base, live: { count: 15, needsYou: 1 } }).html), /1 more live video needs you and is listed above\./);
  assert.doesNotMatch(S(listView.renderList({ ...base, live: { count: 14, needsYou: 0 } }).html), /need you and (are|is) listed above/);
  assert.match(S(listView.renderList(base).html), /<h2 class="vgroup-h mono"><span>Live, newest first<\/span><span>14<\/span><\/h2>/, 'with no header given, the group says its rows');
  const ideas = listView.renderList({ ...base, stage: 'idea' });
  assert.equal(ideas.total, 9);
  assert.match(S(ideas.html), /<h2 class="vgroup-h mono"><span>Ideas<\/span><span>9<\/span><\/h2>/);
});

// ---------- wave 4: Change time on a scheduled video ----------
test('statusModel: a scheduled video has one button, Change time, and still says when it goes out', () => {
  const d = detailFixture({ item: { ...detailFixture().item, state: 'scheduled' }, qc: null });
  const video = core.toVideo(d.item, { posts: [{ id: 'p1', content_id: 'c9', platform: 'youtube', state: 'scheduled', version_id: 'v1', scheduled_at: '2026-11-07T13:00:00Z', updated_at: daysAgo(1) }] });
  const m = api.statusModel(d, video, { now: NOW, tz: TZ });
  assert.equal(m.stage, 'scheduled');
  assert.match(m.line, /^Scheduled for tomorrow, 6:30 PM\.$/);
  assert.deepEqual({ label: m.primary.label, action: m.primary.action }, { label: 'Change time', action: 'reschedule' });
});

test('route: Change time with no settings loaded says so in plain words and sends nothing', async () => {
  const p = openPage('#/videos/c36');
  await ready(p);
  p.primary.setAttribute('data-action', 'reschedule');
  p.primary.removeAttribute('aria-disabled');
  const asked = server.sent.length;
  p.primary.click();
  await until(() => p.slots[2].innerHTML !== '');
  assert.match(p.slots[2].innerHTML, /The time could not be changed: Settings did not load\. Reload the page to try again\./);
  assert.doesNotMatch(p.slots[2].innerHTML, /TypeError|Cannot read/);
  assert.equal(server.sent.length, asked);
  p.close();
});

test('route: Change time opens the dialog, sends the time as typed, closes, reloads, and the focus is back on the button', async (t) => {
  const { state: v1 } = await import('../public/js/lib.js');
  const before = v1.settings;
  v1.settings = { publishing: { timezone: 'Asia/Kolkata', postTimes: { youtube: '18:30' } } };
  t.after(() => { v1.settings = before; fdoc.querySelectorAll('dialog').forEach((x) => x.remove()); });
  const p = openPage('#/videos/c36');
  await ready(p);
  p.primary.setAttribute('data-action', 'reschedule');
  p.primary.removeAttribute('aria-disabled');
  const opener = p.primary;
  opener.focus();
  opener.click();
  await until(() => fdoc.querySelector('dialog[open]'));
  const dialog = fdoc.querySelector('dialog[open]');
  assert.ok(dialog, 'the dialog is open');
  assert.equal(dialog.querySelector('h2').textContent, 'Change time');
  const date = dialog.querySelector('#resched-date');
  const time = dialog.querySelector('#resched-time');
  date.value = '2099-01-01';
  date.dispatchEvent(new FakeEvent('input'));
  time.value = '10:00';
  time.dispatchEvent(new FakeEvent('input'));
  dialog.querySelector('[data-dialog-role="primary"]').click();
  await until(() => !fdoc.querySelector('dialog[open]'));
  const post = server.sent.filter((x) => x.path === '/api/content/c36/reschedule');
  assert.equal(post.length, 1);
  assert.deepEqual(post[0].body, { date: '2099-01-01', time: '10:00' });
  await until(() => !opener.getAttribute('aria-busy'));
  assert.equal(fdoc.activeElement, opener, 'focus is back on the Change time button');
  p.close();
});

// ---------- wave 4: the phone items of the Videos rows (R4-PHONE-PASS-PLAN-nov06: V1, V4, D1, D2) ----------
const VIDEOS_CSS = fs.readFileSync(path.join(ROOT, 'public', 'v2', 'css', 'features', 'videos.css'), 'utf8');
/** The declarations of one rule of videos.css; at = the @container / @media prelude, '' for none. */
const ruleOf = (at, sel) => Object.fromEntries(declarations(parseRules(VIDEOS_CSS).find((r) => r.at === at && r.sel === sel)?.body ?? '').map((d) => [d.prop, d.value]));
const VD_NARROW = '@container vd (max-width: 39.99rem)';
const VWRAP_NARROW = '@container vwrap (max-width: 47.99rem)';

test('V1: the search placeholder fits the field that shares a row with By stage / Schedule (about 98 px of text at 390)', () => {
  const placeholder = STRINGS.videos.toolbar.searchPlaceholder;
  assert.ok(placeholder.length <= 8, '"' + placeholder + '" is cut at 390 px; keep it short, the label says Search videos');
  assert.equal(STRINGS.videos.toolbar.searchLabel, 'Search videos', 'the accessible name is still the full one');
});

test('V4: the By stage / Schedule radios cover their label, so a tap anywhere on it lands (they measured 16 px)', () => {
  const input = ruleOf('', '[data-kind="v2"] .vtools .seg input');
  assert.deepEqual({ width: input.width, height: input.height }, { width: '100%', height: '100%' });
});

test('D1: a video with no video yet shows a small cover strip beside its note on a phone, not a 425 px poster', () => {
  const d = detailFixture({ urls: {}, render: null });
  const m = api.buildDetailModel(d, reviewVideo(d), { now: NOW, tz: TZ });
  const text = S(detailView.detailHtml(m));
  assert.match(text, /<div class="vd-draft"><div class="stage">.*<\/div><p class="vd-note">No video yet\./s);
  const draft = ruleOf(VD_NARROW, '[data-kind="v2"] .vd-draft');
  assert.equal(draft.display, 'flex');
  assert.equal(draft['align-items'], 'center');
  const stage = ruleOf(VD_NARROW, '[data-kind="v2"] .vd-draft .stage');
  assert.equal(stage.width, '3.375rem', '54 px wide is 96 px tall at 9:16');
  assert.equal(stage.margin, '0');
  assert.doesNotMatch(S(detailView.detailHtml(api.buildDetailModel(detailFixture(), reviewVideo(), { now: NOW, tz: TZ }))), /vd-draft/, 'a video that has a video draws the player, not the strip');
});

function barRoot(model, detail, extra = {}) {
  const root = fdoc.createElement('div');
  fdoc.body.append(root);
  paintParts(root);
  const watchers = [];
  const observe = (el, cb) => { const w = { el, cb, stopped: false }; watchers.push(w); return () => { w.stopped = true; }; };
  const ctl = detailView.mountDetail(root, model, { detail, refresh() {}, onTick() {}, onReason() {}, observe, ...extra });
  return { root, watchers, ctl, bar: root.querySelector('[data-slot="bar"]') };
}

test('review uses one main button and skips the duplicate action bar', () => {
  const d = detailFixture();
  const m = api.buildDetailModel(d, reviewVideo(d), { now: NOW, tz: TZ });
  const { root, watchers, bar, ctl } = barRoot(m, d);
  assert.equal(bar.hidden, true);
  assert.equal(bar.children.length, 0, 'while the real button is on the screen the bar holds nothing (one main button on the page)');
  assert.equal(watchers.length, 0, 'the original button is fixed in the phone layout');
  const primary = root.querySelector('#vd-primary');
  assert.equal(primary.getAttribute('data-action'), 'open-checks');

  root.querySelector('[data-manual]').checked = true;
  root.querySelector('[data-manual]').dispatchEvent(new FakeEvent('change'));
  assert.equal(primary.textContent, 'Go to 5 checks');
  assert.equal(primary.getAttribute('aria-describedby'), 'vd-primary-why', 'the reason is still read after a tick');
  for (const box of [...root.querySelectorAll('[data-manual]')]) { box.checked = true; box.dispatchEvent(new FakeEvent('change')); }
  assert.equal(primary.getAttribute('data-action'), 'approve');
  assert.equal(primary.getAttribute('aria-describedby'), null, 'Approve has no hidden reason to read');
  assert.equal(bar.hidden, true);
  assert.equal(bar.children.length, 0);
  ctl.destroy();
});

test('D2: a redraw of the status box watches the new button, and focus on the bar button stays on the bar', () => {
  const base = detailFixture();
  const d = detailFixture({ item: { ...base.item, state: 'approved' } });
  const m = api.buildDetailModel(d, reviewVideo(d), { now: NOW, tz: TZ });
  const { root, watchers, bar, ctl } = barRoot(m, d);
  watchers.at(-1).cb(false);
  const first = bar.querySelector('button');
  first.focus();
  assert.equal(fdoc.activeElement, first);
  const approved = detailFixture({ item: { ...d.item, state: 'approved' } });
  ctl.update(api.buildDetailModel(approved, core.toVideo(approved.item, {}), { now: NOW, tz: TZ }), approved);
  assert.equal(watchers.at(-2).stopped, true, 'the old button is no longer watched');
  assert.equal(watchers.at(-1).el, root.querySelector('#vd-primary'), 'the new one is');
  watchers.at(-1).cb(false);
  assert.equal(bar.querySelector('button').getAttribute('data-action'), 'publish');
  const now = bar.querySelector('button');
  assert.equal(fdoc.activeElement, now, 'the keyboard is still on the bar button');
  assert.notEqual(now, first, 'it is the redrawn one');
  ctl.destroy();
});

test('D2: the bar is a bottom bar on a phone only, above the bottom nav, with room left under the page and the toast lifted above it', () => {
  const bar = ruleOf(VWRAP_NARROW, '[data-kind="v2"] .vd-bar');
  assert.equal(bar.position, 'fixed');
  assert.equal(bar.bottom, 'calc(var(--pp-bottomnav-h) + env(safe-area-inset-bottom))', 'it sits on the bottom nav, not under it');
  assert.equal(bar.display, 'grid');
  assert.equal(ruleOf('', '[data-kind="v2"] .vd-bar').display, 'none', 'outside a narrow list the bar does not exist');
  assert.equal(ruleOf(VWRAP_NARROW, '[data-kind="v2"] .vd-bar__btn').width, '100%');
  assert.match(ruleOf(VWRAP_NARROW, '[data-kind="v2"] .vdetail:has(.vd-bar:not([hidden]))')['padding-bottom'] ?? '', /--pp-space-12/, 'the last lines are not hidden under the bar');
  assert.match(VIDEOS_CSS, /:root:has\(\.vd-bar:not\(\[hidden\]\), [^)]+\) \.pp-toasts \{ inset-block-end:/, 'a toast shows above either mobile action');
});

// ---------- hygiene of the package ----------
const OWN = ['videos.route.js', 'videos.api.js', 'list.view.js', 'detail.view.js', 'schedule.view.js'];
const read = (f) => fs.readFileSync(path.join(FEATURE, f), 'utf8');
const stripJs = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '');

test('the package: files under 400 lines, no confirm(, no inline style, no variable named style, no hand-made tabs or menus, no look name', () => {
  for (const f of OWN) {
    const src = read(f);
    const code = stripJs(src);
    assert.ok(src.split('\n').length <= 400, `${f} is at most 400 lines`);
    assert.doesNotMatch(code, /(?<![\w$])confirm\s*\(/, `${f}: confirm(`);
    assert.doesNotMatch(code, /(?<![\w-])style=["'`$]/, `${f}: style attribute`);
    assert.doesNotMatch(code, /setAttribute\(\s*['"]style['"]/, `${f}: setAttribute style`);
    assert.doesNotMatch(code, /\b(?:const|let|var)\s+style\b/, `${f}: a variable named style`);
    assert.doesNotMatch(code, /role['"]?\s*[:=]\s*\\?["']tab(?:list|panel)?\\?["']/, `${f}: hand-made tabs (pp-tabs is the one implementation)`);
    assert.doesNotMatch(code, /aria-haspopup|role=["']menu/, `${f}: hand-made menu`);
    assert.doesNotMatch(code, /data-look|reelpop/i, `${f}: names a look`);
  }
});

test('videos.api.js draws nothing: no static import of core/dom.js, so its logic runs without a page', () => {
  assert.doesNotMatch(stripJs(read('videos.api.js')), /^\s*import[^;]*core\/dom\.js/m);
});

test('the strings block `videos` is plain English and has the words the gate and the groups need', () => {
  const v = STRINGS.videos;
  assert.equal(v.groups.needs, 'Needs you');
  assert.equal(v.groups.working, 'App is working');
  assert.equal(v.gate.tickMore.one, 'Tick {n} more check to approve');
  assert.ok(Object.isFrozen(v));
  const words = JSON.stringify(v);
  assert.doesNotMatch(words, /\b(?:karo|nahi|abhi|kholo|dekho|wala|kaam)\b/i);
});

test('the route module imports and exports render()', async () => {
  const route = await load('videos.route');
  assert.equal(typeof route.render, 'function');
});

test('statusModel: a script waiting for the internet shows the "No internet" sentence, not "about 1 minute"', () => {
  const later = new Date(Date.now() + 120_000).toISOString(); // the overlay compares with the real clock
  const d = detailFixture({ item: { id: 'c9', title: 'T', state: 'researched', current_version_id: null, language: 'hinglish', target_platforms_json: '[]' } });
  const video = core.toVideo(d.item, { posts: [], jobs: [{ id: 'j1', type: 'content.script', status: 'queued', run_after: later, idempotency_key: 'net:c9:1', payload_json: '{"contentId":"c9"}' }] });
  const m = api.statusModel(d, video, { now: NOW, tz: TZ });
  assert.equal(m.overlay, 'wait');
  assert.match(m.sub, /No internet/);
  const plain = api.statusModel(d, core.toVideo(d.item, { posts: [], jobs: [] }), { now: NOW, tz: TZ });
  assert.ok(!/No internet/.test(plain.sub ?? ''), 'without the waiting job the sentence is the usual one');
});
