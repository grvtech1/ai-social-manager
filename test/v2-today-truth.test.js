// R4-V2 P4-B1: the Today page tells the truth (plan 5.4, "tests first"). Dependency-free: node built-ins only.
// - 6 failed uploads + a paused worker are BOTH in Problems; the day line never says "All clear" then.
// - "All checks passed" only when the warnings are known to be 0; never beside accepted warnings.
// - empty -> "Nothing needs you right now."
// - the counts truth: badge = day summary = strip caption = needsYou(); the strip adds up to the total.
// - the loader asks the endpoints of the brief through the shared query (dedupe, abort on route change) and one slow extra does not blank the page.
// The view's markup is checked as a string through a tiny document stub (the primitives import the v1 lib.js, which reads `document` once).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as M from '../public/v2/shared/status-model.js';

globalThis.document = { querySelector: () => null, addEventListener() {}, documentElement: { dataset: {} }, getElementById: () => null };
globalThis.window = globalThis;
globalThis.localStorage = { getItem: () => null, setItem() {} };

const { buildToday, loadToday, publishInput, TODAY_QUERIES } = await import('../public/v2/features/today/today.api.js');
const { todayHtml } = await import('../public/v2/features/today/today.view.js');
const { STRINGS: S } = await import('../public/v2/strings/en.js');

let n = 0;
const item = (state, extra = {}) => ({ id: `v${++n}`, title: `Video ${n}`, state, state_reason: '', updated_at: `2026-11-0${1 + (n % 5)}T10:00:00.000Z`, current_version_id: 'ver1', targetPlatforms: ['youtube', 'instagram'], ...extra });
const post = (content_id, platform, state, last_error = null) => ({ id: `p${++n}`, content_id, platform, state, version_id: 'ver1', last_error, updated_at: '2026-11-02T10:00:00.000Z' });
const many = (count, state) => Array.from({ length: count }, () => item(state));
const CONNECTED = { youtube: { status: 'connected' }, instagram: { status: 'connected' }, facebook: { status: 'connected' } };
const NOW = Date.parse('2026-11-06T09:00:00.000Z');

const FAIL_ALERT = { level: 'danger', text: 'Posts that failed: 6.', action: 'publishing' };
const PAUSED_ALERT = { level: 'warn', text: 'Background work is paused. Resume it on the System page.', action: 'operations' };

/** inputs of buildToday() from raw API rows; `over` replaces any input. */
function inputs({ items = [], posts = [], jobs = [], alerts = [], over = {} } = {}) {
  const overview = { alerts, worker: { running: true }, counts: {} };
  const videos = M.buildVideos({ items, posts, jobs });
  return { snapshot: M.snapshot({ videos, overview }), overview, accounts: CONNECTED, settings: null, pulse: null, running: [], brief: null, mine: null, detail: null, ...over };
}
const build = (x) => buildToday(x, { now: NOW, tz: 'Asia/Kolkata' });

/** 6 failed uploads on live videos and a paused worker. */
function sixFailedAndPaused() {
  const live = many(6, 'published');
  const posts = live.map((v) => post(v.id, 'instagram', 'failed', 'Instagram could not process this video'));
  return inputs({ items: [...live, item('review_required')], posts, alerts: [FAIL_ALERT, PAUSED_ALERT] });
}

test('6 failed uploads and a paused worker are both in Problems, danger first', () => {
  const t = build(sixFailedAndPaused());
  const ids = t.problems.map((r) => r.id);
  assert.ok(ids.includes('uploads'), 'failed uploads row');
  assert.ok(ids.includes('worker-paused'), 'paused worker row');
  assert.match(t.problems.find((r) => r.id === 'uploads').short, /^6 uploads failed/);
  assert.equal(t.problems[0].severity, 'danger');
  assert.equal(t.problems.at(-1).severity, 'warning');
  assert.ok(t.problems.every((r) => r.button && (r.button.action || r.button.href)), 'every problem has one way to act');
});

test('aiPause in inputs adds an ai-paused warning row to problems; an expired pause does not', () => {
  const future = new Date(NOW + 60_000).toISOString();
  const past = new Date(NOW - 1).toISOString();
  const withPause = build(inputs({ over: { aiPause: { model: 'claude-3', reason: 'cost', until: future } } }));
  assert.ok(withPause.problems.some((r) => r.id === 'ai-paused'), 'ai-paused row present when pause is active');
  const expired = build(inputs({ over: { aiPause: { model: 'claude-3', reason: 'cost', until: past } } }));
  assert.equal(expired.problems.some((r) => r.id === 'ai-paused'), false, 'no row when pause has expired');
});

test('with problems the day line never says all clear and the hero never claims it either', () => {
  const t = build(sixFailedAndPaused());
  assert.equal(t.empty, false);
  assert.match(t.summary, /2 problems to fix first/);
  const all = JSON.stringify(t);
  assert.doesNotMatch(all, /All clear/);
  assert.doesNotMatch(all, /All checks passed/);
});

test('a server alert that has no row of its own still becomes a row (a problem is never dropped)', () => {
  const extra = { level: 'danger', text: 'The video tools (FFmpeg) are missing, so videos cannot be made. Run scripts\\setup.ps1 to fix it.', action: 'operations' };
  const t = build(inputs({ items: many(2, 'idea'), alerts: [PAUSED_ALERT, extra] }));
  assert.equal(t.problems.length, 2);
  assert.ok(t.problems.some((r) => /FFmpeg/.test(`${r.short} ${r.detail}`)));
});

test('nothing at all -> "Nothing needs you right now." and the all-clear line', () => {
  const t = build(inputs());
  assert.equal(t.empty, true);
  assert.equal(t.hero.kind, 'none');
  assert.equal(t.hero.title, 'Nothing needs you right now.');
  assert.equal(t.hero.accent, 'you');
  assert.deepEqual(t.problems, []);
  assert.match(t.summary, /^All clear/);
});

test('no video needs you but a problem exists -> the hero still says nothing needs you, and points at the problems', () => {
  const t = build(inputs({ items: many(3, 'idea'), alerts: [PAUSED_ALERT] }));
  assert.equal(t.hero.kind, 'none');
  assert.equal(t.hero.title, 'Nothing needs you right now.');
  assert.match(t.hero.context, /problems/);
  assert.equal(t.empty, false);
});

// ---------- "All checks passed" ----------
const readyInputs = (detail) => inputs({ items: [item('approved')], over: { detail } });
const factTexts = (t) => t.hero.facts.map((f) => f.text);

test('ready video with 3 accepted warnings says "3 warnings accepted" and never "All checks passed"', () => {
  const t = build(readyInputs({ warnings: 3, durationS: 38, urlsFb: false, fbNeedsReview: false }));
  assert.equal(t.hero.kind, 'ready');
  assert.ok(factTexts(t).includes('3 warnings accepted'));
  assert.ok(!factTexts(t).some((x) => /All checks passed/.test(x)));
});

test('ready video with 0 warnings says "All checks passed"; unknown warnings say nothing about checks', () => {
  assert.ok(factTexts(build(readyInputs({ warnings: 0, durationS: 38 }))).includes('All checks passed'));
  const unknown = factTexts(build(readyInputs({ warnings: null, durationS: 38 })));
  assert.ok(!unknown.some((x) => /check|warning/i.test(x)));
  assert.ok(!factTexts(build(readyInputs(null))).some((x) => /check|warning/i.test(x)));
});

test('one warning is singular', () => {
  assert.ok(factTexts(build(readyInputs({ warnings: 1, durationS: 30 }))).includes('1 warning accepted'));
});

// ---------- the one primary action per kind (X5) ----------
test('primary action by kind: stopped -> release, ready -> publish, review and record -> open the video, account -> settings', () => {
  const stopped = build(inputs({ items: [item('approved')], alerts: [{ level: 'danger', text: 'Emergency stop is ON — nothing will be published.', action: 'operations' }] }));
  assert.equal(stopped.hero.kind, 'stopped');
  assert.equal(stopped.hero.primary.action, 'release');

  const ready = build(readyInputs(null));
  assert.equal(ready.hero.primary.action, 'publish');
  assert.equal(ready.hero.secondary.href, `#/videos/${ready.hero.video.id}`);

  const review = build(inputs({ items: [item('review_required')] }));
  assert.equal(review.hero.kind, 'review');
  assert.equal(review.hero.primary.href, `#/videos/${review.hero.video.id}`);

  const record = build(inputs({ items: [item('scripted')] }));
  assert.equal(record.hero.kind, 'record');
  assert.equal(record.hero.primary.href, `#/videos/${record.hero.video.id}`);

  const account = build(inputs({ items: [item('approved')], over: { accounts: { youtube: { status: 'expired' }, instagram: { status: 'expired' }, facebook: { status: 'expired' } } } }));
  assert.equal(account.hero.kind, 'account');
  assert.equal(account.hero.primary.href, '#/settings/accounts');
});

test('the primary video is the NEWEST approved one (an old stuck video must not hide today\'s), and "more" says how many else are ready', () => {
  const older = item('approved', { updated_at: '2026-10-01T10:00:00.000Z' });
  const newest = item('approved', { updated_at: '2026-11-09T10:00:00.000Z' });
  const t = build(inputs({ items: [item('approved'), older, newest] }));
  assert.equal(t.hero.video.id, newest.id);
  assert.match(t.hero.context, /2 more are ready too\./);
});

test('Ready and coming up: every ready video newest first (5 rows), then the scheduled ones soonest first, none hidden behind the lead', () => {
  const stuck = item('approved', { updated_at: '2026-10-01T10:00:00.000Z' });
  const fresh = item('approved', { updated_at: '2026-11-05T10:00:00.000Z' });
  const mid = item('approved', { updated_at: '2026-11-03T10:00:00.000Z' });
  const later = item('scheduled', { updated_at: '2026-11-04T10:00:00.000Z' });
  const sooner = item('scheduled', { updated_at: '2026-11-04T11:00:00.000Z' });
  const untimed = item('scheduled', { updated_at: '2026-11-04T12:00:00.000Z' });
  const posts = [
    { ...post(later.id, 'youtube', 'scheduled'), scheduled_at: '2026-11-12T13:00:00.000Z' },
    { ...post(sooner.id, 'youtube', 'scheduled'), scheduled_at: '2026-11-07T13:00:00.000Z' },
    post(untimed.id, 'youtube', 'scheduled'),
  ];
  const t = build(inputs({ items: [stuck, fresh, mid, later, sooner, untimed], posts }));
  assert.deepEqual(t.queue.ready.items.map((r) => r.id), [fresh.id, mid.id, stuck.id]);
  assert.equal(t.queue.ready.items[0].next, true);
  assert.equal(t.queue.ready.items[1].next, false);
  assert.equal(t.queue.ready.count, 3);
  assert.deepEqual(t.queue.upcoming.items.map((r) => r.id), [sooner.id, later.id, untimed.id]);
  assert.match(t.queue.upcoming.items[0].when, /Sat 7 Nov/);
  assert.equal(t.queue.upcoming.items[2].when, 'time not set');
  const markup = String(todayHtml(t));
  assert.match(markup, /Ready and coming up/);
  assert.match(markup, /Ready to publish/);
  assert.match(markup, /Coming up/);
  assert.match(markup, new RegExp(`href="#/videos/${stuck.id}"`)); // the stuck one is still listed with its own button
});

test('Ready and coming up shows at most 5 rows per group and says how many more; it is absent when nothing is ready or scheduled', () => {
  const ready = Array.from({ length: 8 }, (_, i) => item('approved', { updated_at: `2026-11-0${i + 1}T10:00:00.000Z` }));
  const t = build(inputs({ items: ready }));
  assert.equal(t.queue.ready.items.length, 5);
  assert.equal(t.queue.ready.more, 3);
  assert.equal(t.queue.ready.items[0].id, ready[7].id);
  const none = build(inputs({ items: [item('scripted')] }));
  assert.equal(none.queue.ready.count + none.queue.upcoming.count, 0);
  assert.doesNotMatch(String(todayHtml(none)), /Ready and coming up/);
});

// ---------- the counts truth ----------
test('counts truth: badge = day summary = strip caption = needsYou(); the strip sums to the total', () => {
  const live = many(5, 'published');
  const items = [...many(4, 'idea'), ...many(3, 'scripted'), item('review_required'), item('approved'), ...live];
  const posts = [post(live[0].id, 'instagram', 'failed', 'x'), post(live[1].id, 'youtube', 'failed', 'x')];
  const t = build(inputs({ items, posts, alerts: [FAIL_ALERT] }));
  const need = M.needsYou(t.snapshot.videos).length;
  assert.equal(t.badge.videos, need);
  assert.equal(t.day.needsYou, need);
  assert.equal(t.film.needsYou, need);
  assert.equal(t.badge.problems, t.problems.length);
  assert.equal(Object.values(t.film.counts).reduce((a, b) => a + b, 0), items.length);
  const markup = String(todayHtml(t));
  assert.match(markup, new RegExp(`<span class="mono">${need} need you</span>`));
  assert.match(markup, new RegExp(`Your pipeline · ${items.length} videos`));
});

test('Ready to record is the Record stage: its count is the strip Record count, 5 rows at most, oldest first', () => {
  const rec = Array.from({ length: 8 }, (_, i) => item('scripted', { updated_at: `2026-10-0${i + 1}T10:00:00.000Z` }));
  const t = build(inputs({ items: rec }));
  assert.equal(t.record.count, t.film.counts.record);
  assert.equal(t.record.count, 8);
  assert.equal(t.record.items.length, 5);
  assert.equal(t.record.items[0].id, rec[0].id);
  assert.equal(t.record.more, 3);
});

test('Videos in progress lists what the app is making (writing, editing), with their stage', () => {
  const a = item('scripted');
  const b = item('scripted');
  const jobs = [{ id: 'j1', type: 'content.script', status: 'running', payload: { contentId: a.id } }, { id: 'j2', type: 'content.render', status: 'queued', payload: { contentId: b.id } }];
  const t = build(inputs({ items: [a, b, item('idea')], jobs }));
  assert.deepEqual(t.working.map((v) => v.stage).sort(), ['editing', 'writing']);
});

test('jobs line: running jobs and the failures of the last 24 hours, from /api/jobs and /api/ops/pulse', () => {
  const pulse = { types24h: [{ type: 'a', total: 6, succeeded: 3, failed: 3 }, { type: 'b', total: 2, succeeded: 1, failed: 1 }], types7d: [], errorGroups: [] };
  const t = build(inputs({ alerts: [PAUSED_ALERT], over: { running: [{ id: 'j1' }, { id: 'j2' }], pulse } }));
  assert.equal(t.jobsLine, '2 jobs are running. 4 jobs failed in the last 24 hours.');
  assert.equal(build(inputs({ over: { running: [{ id: 'j1' }] } })).jobsLine, '1 job is running.');
  assert.equal(build(inputs()).jobsLine, '');
});

test('plan and my videos: shaped from /api/brief and /api/my-videos, links kept to in-app hashes only', () => {
  const brief = { sections: [{ key: 'make', title: 'What to make today', lines: ['A', 'B', 'C'], href: '#/research' }, { key: 'x', title: 'Odd', lines: ['z'], href: 'javascript:alert(1)' }] };
  const mine = { folder: 'x', videos: [{ name: 'a.mp4', title: 'Posted one', publishedAt: '2026-11-05T10:00:00.000Z', posts: [{ platform: 'youtube', views: 82 }, { platform: 'instagram', views: null }] }] };
  const t = build(inputs({ over: { brief, mine } }));
  assert.equal(t.plan[0].title, 'What to make today');
  assert.deepEqual(t.plan[0].lines, ['A', 'B']);
  assert.equal(t.plan[1].href, null, 'a link that is not an in-app hash is dropped');
  assert.deepEqual(t.mine[0].chips, [{ platform: 'YT', views: '82' }, { platform: 'IG', views: '' }]);
});

test('the strip line is the date in the app time zone', () => {
  assert.equal(build(inputs()).strip, 'Fri 6 Nov');
});

// ---------- the view: one primary, no inline anything, escaped ----------
const EVIL = '<img src=x onerror=alert(1)>"\'&';

test('markup: problems band first, exactly one primary button and one lead card, text escaped, no inline style or handler', () => {
  const t = build(inputs({ items: [item('approved', { title: EVIL }), ...many(2, 'scripted')], alerts: [FAIL_ALERT, PAUSED_ALERT], over: { detail: { warnings: 2, durationS: 40 } } }));
  const markup = String(todayHtml(t));
  assert.ok(markup.indexOf('class="pband') < markup.indexOf('class="next'), 'the band comes before the lead card');
  assert.equal((markup.match(/class="next"/g) ?? []).length, 1);
  assert.equal((markup.match(/btn-neo/g) ?? []).length, 1, 'one primary');
  assert.ok(!markup.includes('<img'), 'a title cannot inject markup');
  assert.ok(markup.includes('&lt;img'));
  assert.doesNotMatch(markup, /<[^<>]*\s(?:style|on[a-z]+)=/i, 'no inline style or handler attribute on any tag');
  assert.doesNotMatch(markup, /javascript:/i);
});

test('markup: empty page has the lead card and no problems band', () => {
  const markup = String(todayHtml(build(inputs())));
  assert.ok(markup.includes('Nothing needs <em>you</em> right now.'));
  assert.ok(!markup.includes('class="pband'));
  assert.equal((markup.match(/btn-neo/g) ?? []).length, 1);
});

// ---------- the loader ----------
function fakeDeps(table, { failing = [] } = {}) {
  const calls = [];
  const api = async (method, p) => {
    calls.push(`${method} ${p}`);
    if (failing.includes(p)) throw new Error(`boom ${p}`);
    return structuredClone(table[p] ?? null);
  };
  const asked = [];
  const ask = (key, fetcher, opts) => { asked.push({ key, opts }); return fetcher({ signal: opts?.signal ?? null }); };
  const snap = M.snapshot({ videos: M.buildVideos({ items: [item('approved')] }), overview: { alerts: [] } });
  const appData = { load: async () => {}, store: { get: () => ({ status: 'ready', snapshot: snap }) } };
  return { calls, asked, deps: { api, ask, appData, settings: { publishing: { platforms: ['youtube'] } } } };
}
const TABLE = {
  '/api/overview': { alerts: [], worker: { running: true }, counts: {} },
  '/api/ops/pulse': { types24h: [], types7d: [], errorGroups: [] },
  '/api/jobs?status=running': [],
  '/api/accounts': CONNECTED,
  '/api/brief': { sections: [] },
  '/api/my-videos': { videos: [] },
  '/api/preflight': { checks: [] }, // v3 step 0: the read-only preflight panel joins the band (test/v2-today-preflight.test.js)
};

test('loader: asks exactly the Today endpoints through query(), the shared overview under the shared key', async () => {
  const { calls, asked, deps } = fakeDeps({ ...TABLE, [`/api/content/${'v' + (n + 1)}`]: { qc: { checks: [{ status: 'warn' }, { status: 'pass' }, { status: 'fail' }] }, item: { scheduled_at: '2026-11-08T13:00:00.000Z' }, render: { duration_s: 41.2 }, urls: { fb: null } } });
  const got = await loadToday(deps);
  assert.deepEqual([...calls].filter((c) => !c.startsWith('GET /api/content/')).sort(), Object.keys(TABLE).map((p) => `GET ${p}`).sort());
  assert.ok(asked.some((a) => a.key === 'app:overview'), 'overview shares the store key (one request)');
  assert.ok(asked.every((a) => a.key.startsWith('today:') || a.key.startsWith('app:')));
  assert.equal(got.detail?.warnings, 2, 'warn and fail both count as accepted warnings, as v1 does');
  assert.equal(got.detail?.durationS, 41.2);
  assert.equal(got.detail?.plannedAt, '2026-11-08T13:00:00.000Z', 'the item planned time is kept');
  assert.ok(got.snapshot && got.overview);
  assert.ok(asked.filter((a) => a.key.startsWith('today:')).every((a) => TODAY_QUERIES.includes(a.key) || a.key.startsWith('today:detail:')), 'every Today key is listed in TODAY_QUERIES');
});

test('loader: a failing extra (brief, my videos, pulse, jobs, accounts, detail) does not stop Today', async () => {
  const { deps } = fakeDeps(TABLE, { failing: ['/api/brief', '/api/my-videos', '/api/ops/pulse', '/api/jobs?status=running', '/api/accounts'] });
  const got = await loadToday(deps);
  assert.equal(got.brief, null);
  assert.equal(got.mine, null);
  assert.equal(got.pulse, null);
  assert.deepEqual(got.running, []);
  assert.equal(got.accounts, null);
  assert.ok(got.snapshot);
});

test('loader: a failing overview is an error (the page shows its retry box), and an abort is not swallowed', async () => {
  const { deps } = fakeDeps(TABLE, { failing: ['/api/overview'] });
  await assert.rejects(() => loadToday(deps), /boom/);
  const aborted = { ...deps, ask: async () => { throw new DOMException('The request was cancelled.', 'AbortError'); } };
  await assert.rejects(() => loadToday(aborted), (e) => e.name === 'AbortError');
});

test('loader: the extras are asked at the same time as the overview, not after it (5 Dec perf: one round, not two)', async () => {
  const { calls, deps } = fakeDeps(TABLE);
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const realApi = deps.api;
  deps.api = async (method, p) => { if (p === '/api/overview') await gate; return realApi(method, p); };
  const done = loadToday(deps);
  await new Promise((resolve) => setTimeout(resolve, 10));
  for (const p of ['/api/ops/pulse', '/api/jobs?status=running', '/api/accounts', '/api/brief', '/api/my-videos']) {
    assert.ok(calls.includes(`GET ${p}`), `${p} is asked while the overview is still on its way`);
  }
  release();
  const got = await done;
  assert.ok(got.snapshot && got.overview);
});

test('loader: a failing overview with extras already asked still rejects once, with no stray rejection', async () => {
  const stray = [];
  const onStray = (err) => stray.push(err);
  process.on('unhandledRejection', onStray);
  try {
    const { deps } = fakeDeps(TABLE, { failing: ['/api/overview'] });
    const aborting = { ...deps, ask: (key, fetcher, opts) => (key === 'app:overview' ? deps.ask(key, fetcher, opts) : Promise.reject(new DOMException('The request was cancelled.', 'AbortError'))) };
    await assert.rejects(() => loadToday(aborting), /boom/);
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.deepEqual(stray, []);
  } finally {
    process.off('unhandledRejection', onStray);
  }
});

test('loader: the video detail is asked only for the ready video that will be the lead card', async () => {
  const { calls, deps } = fakeDeps(TABLE);
  await loadToday(deps);
  assert.equal(calls.filter((c) => c.startsWith('GET /api/content/')).length, 1);
  const none = fakeDeps(TABLE);
  none.deps.appData.store.get = () => ({ status: 'ready', snapshot: M.snapshot({ videos: M.buildVideos({ items: [item('scripted')] }), overview: { alerts: [] } }) });
  await loadToday(none.deps);
  assert.equal(none.calls.filter((c) => c.startsWith('GET /api/content/')).length, 0);
});

test('publishInput maps a ready video and its detail to what the publish sheet takes', () => {
  const t = build(readyInputs({ warnings: 0, durationS: 95, urlsFb: true, fbNeedsReview: true }));
  const input = publishInput(t.hero.video, { accounts: CONNECTED, settings: { x: 1 }, detail: { durationS: 95, urlsFb: true, fbNeedsReview: true }, posts: [] });
  assert.equal(input.video.id, t.hero.video.id);
  assert.equal(input.video.durationS, 95);
  assert.equal(input.video.fbReady, true);
  assert.equal(input.video.fbNeedsReview, true);
  assert.equal(input.video.plannedAt, null, 'no planned time -> null');
  const planned = publishInput(t.hero.video, { detail: { plannedAt: '2026-11-08T13:00:00.000Z' } });
  assert.equal(planned.video.plannedAt, '2026-11-08T13:00:00.000Z', 'the planned time of the item reaches the sheet');
  assert.deepEqual(input.video.targetPlatforms, ['youtube', 'instagram']);
  assert.equal(input.accounts, CONNECTED);
  assert.equal(publishInput(t.hero.video, { settings: {} }).posts, null, 'null: the sheet loads the posts itself');
});

// ---------- house rules for the files of this package ----------
const FILES = ['today.route.js', 'today.api.js', 'today.view.js'].map((f) => path.join(import.meta.dirname, '..', 'public', 'v2', 'features', 'today', f));
const code = (f) => fs.readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

test('house rules: no confirm(, no variable named style, no inline style or handler, files under 400 lines, strings come from the today block', () => {
  for (const f of FILES) {
    const src = code(f);
    assert.doesNotMatch(src, /\bconfirm\(/, f);
    assert.doesNotMatch(src, /\b(?:const|let|var)\s+style\b/, f);
    assert.doesNotMatch(src, /\.style\b|setAttribute\(\s*['"]style|\sstyle=/, f);
    assert.doesNotMatch(src, /\bon(?:click|error|load)\s*=/i, f);
    assert.doesNotMatch(src, /data-look|reelpop/i, f);
    assert.ok(fs.readFileSync(f, 'utf8').split('\n').length <= 400, `${f} is at most 400 lines`);
  }
  assert.ok(S.today.hero.none.title);
});

test('only one route row is needed and it is a v2 row that loads this package', async () => {
  const route = await import('../public/v2/features/today/today.route.js');
  assert.equal(typeof route.render, 'function');
  assert.equal(route.ROUTE_ROW.key, 'today');
  assert.equal(route.ROUTE_ROW.kind, 'v2');
  assert.equal(route.ROUTE_ROW.nav, 'today');
});

// ---------- the route: load, repaint, actions (a stub page; no browser) ----------
const { createStore } = await import('../public/v2/core/store.js');
const { render, uploadsTarget } = await import('../public/v2/features/today/today.route.js');

function stubPage() {
  const listeners = [];
  return { html: '', attrs: {}, listeners, set innerHTML(v) { this.html = String(v); }, setAttribute(k, v) { this.attrs[k] = v; }, querySelector: () => null, querySelectorAll: () => [], contains: () => false, ownerDocument: null, addEventListener(t, fn) { if (t === 'click') listeners.push(fn); } };
}
const flush = () => new Promise((r) => setImmediate(r));

function harness(initial) {
  const store = createStore({ status: 'idle', snapshot: null, error: null });
  const log = { loads: [], api: [], said: [], went: [], confirms: [], events: [] };
  let current = initial;
  const flags = { failApi: false, confirm: true, sheet: 'now', sheetFails: false };
  const appData = { store, load: async ({ force } = {}) => { log.loads.push(Boolean(force)); store.patch({ snapshot: { at: log.loads.length } }); } };
  const deps = {
    appData, say: (k, t) => log.said.push(`${k}: ${t}`), go: (h) => log.went.push(h),
    api: async (m, p, b) => { if (flags.failApi) throw new Error('nope'); log.api.push(`${m} ${p} ${JSON.stringify(b)}`); return p.includes('emergency-stop') ? { emergencyStop: Boolean(b.on) } : {}; },
    confirm: async (o) => { log.confirms.push(o); return flags.confirm; },
    fire: (ev) => log.events.push(`${ev.type}:${JSON.stringify(ev.detail ?? null)}`),
    load: async () => { if (current instanceof Error) throw current; return current; },
    importSheet: async () => { if (flags.sheetFails) throw new Error('chunk'); return { openPublish: (input) => { log.sheet = input; return { closed: Promise.resolve({ mode: flags.sheet, postIds: ['p1'] }) }; } }; },
  };
  const click = async (page, action, href = null) => {
    const el = { tagName: href ? 'A' : 'BUTTON', getAttribute: (k) => (k === 'data-action' ? action : k === 'href' ? href : null), setAttribute() {}, removeAttribute() {} };
    const ev = { target: { closest: (sel) => (sel === '[data-action]' || sel.includes(`"${action}"`) ? el : null) }, preventDefault() { ev.prevented = true; } };
    await Promise.all(page.listeners.map((fn) => fn(ev)));
    return ev;
  };
  return { deps, log, click, flags, set: (x) => { current = x; }, store };
}

test('route: paints the page into the detached container and marks it as the Today screen', async () => {
  const h = harness(inputs());
  const page = stubPage();
  await render(page, [], {}, h.deps);
  assert.equal(page.attrs['data-screen'], 'today');
  assert.ok(page.html.includes('Nothing needs <em>you</em> right now.'));
});

test('route: a failed first load paints ONE retry box (no throw) and says it assertively; Try again loads the page', async () => {
  const h = harness(new Error('down'));
  const page = stubPage();
  await render(page, [], {}, h.deps);
  assert.ok(page.html.includes('class="errbox"') && page.html.includes('data-action="retry"'));
  assert.ok(h.log.said[0].startsWith('assertive: Today could not be loaded'));
  h.set(inputs());
  await h.click(page, 'retry');
  assert.ok(page.html.includes('class="next"'));
});

test('route: Release asks first (Cancel by default); Cancel sends nothing', async () => {
  const h = harness(inputs({ items: [item('approved')], alerts: [{ level: 'danger', text: 'Emergency stop is ON — nothing will be published.', action: 'operations' }] }));
  const page = stubPage();
  await render(page, [], {}, h.deps);
  h.flags.confirm = false;
  await h.click(page, 'release');
  assert.equal(h.log.confirms.length, 1);
  assert.equal(h.log.confirms[0].title, 'Release publishing?');
  assert.equal(h.log.confirms[0].cancelLabel, 'Cancel');
  assert.deepEqual(h.log.api, [], 'nothing is sent after Cancel');
  assert.ok(!page.html.includes('data-slot="status"'), 'and nothing is shown');
});

test('route: Release posts the release, reloads, refreshes the top-bar pill, and shows and announces the result', async () => {
  const h = harness(inputs({ items: [item('approved')], alerts: [{ level: 'danger', text: 'Emergency stop is ON — nothing will be published.', action: 'operations' }] }));
  const page = stubPage();
  await render(page, [], {}, h.deps);
  assert.ok(page.html.includes('data-action="release"'));
  await h.click(page, 'release');
  assert.deepEqual(h.log.api, ['POST /api/ops/emergency-stop {"on":false}']);
  assert.ok(h.log.loads.includes(true), 'a forced reload of the shared data');
  assert.ok(h.log.said.includes('polite: Publishing is released.'));
  assert.deepEqual(h.log.events, ['app:estop-changed:{"emergencyStop":false}', 'app:settings-changed:null']);
  assert.match(page.html, /data-slot="status"[^>]*data-tone="ok"[^>]*>[^<]*Publishing is released./, 'a sighted user sees it');
});

test('route: Resume posts the worker resume and refreshes the pill; the result is visible', async () => {
  const h = harness(inputs({ items: many(2, 'idea'), alerts: [PAUSED_ALERT] }));
  const page = stubPage();
  await render(page, [], {}, h.deps);
  await h.click(page, 'resume');
  assert.deepEqual(h.log.api, ['POST /api/ops/pause {"component":"worker","paused":false}']);
  assert.deepEqual(h.log.events, ['app:settings-changed:null']);
  assert.ok(page.html.includes('Background work is running again.'));
});

test('route: when Release, Resume or Publish fails, a sighted user SEES the failure (error box) and it is announced; the next try clears it', async () => {
  const stopped = { level: 'danger', text: 'Emergency stop is ON — nothing will be published.', action: 'operations' };
  const cases = [
    ['release', inputs({ items: [item('approved')], alerts: [stopped] }), (h) => { h.flags.failApi = true; }],
    ['resume', inputs({ items: many(2, 'idea'), alerts: [PAUSED_ALERT] }), (h) => { h.flags.failApi = true; }],
    ['publish', Object.assign(readyInputs(null), { settings: { publishing: { postTimes: {} } } }), (h) => { h.flags.sheetFails = true; }],
  ];
  for (const [action, data, breakIt] of cases) {
    const h = harness(data);
    const page = stubPage();
    await render(page, [], {}, h.deps);
    breakIt(h);
    await h.click(page, action);
    assert.match(page.html, /data-slot="status"[^>]*data-tone="error"/, `${action}: a visible error`);
    assert.ok(page.html.includes('That did not work. Try again, or open System.'), `${action}: the words`);
    assert.ok(h.log.said.includes('assertive: That did not work. Try again, or open System.'), `${action}: still announced`);
    h.flags.failApi = false;
    h.flags.sheetFails = false;
    await h.click(page, action);
    assert.ok(!page.html.includes('data-tone="error"'), `${action}: a new try clears the old error`);
  }
});

test('route: a scheduled publish shows "Scheduled." on the page; Publish-now shows the live moment', async () => {
  const lead = readyInputs(null);
  lead.settings = { publishing: { postTimes: {} } };
  const h = harness(lead);
  h.flags.sheet = 'scheduled';
  const page = stubPage();
  await render(page, [], {}, h.deps);
  await h.click(page, 'publish');
  await flush();
  assert.ok(page.html.includes('data-tone="ok"') && page.html.includes('Scheduled.'));
  assert.ok(!page.html.includes('Live now'));
});

test('route: the uploads button opens the video that needs one tap; none -> the ready list', async () => {
  const live = item('published');
  const t = inputs({ items: [live, item('idea')], posts: [post(live.id, 'instagram', 'failed', 'x')], alerts: [FAIL_ALERT] });
  assert.equal(uploadsTarget(t.snapshot.videos), `#/videos/${live.id}`);
  assert.equal(uploadsTarget(inputs({ items: [item('idea')] }).snapshot.videos), '#/videos?stage=ready');
  const h = harness(t);
  const page = stubPage();
  await render(page, [], {}, h.deps);
  await h.click(page, 'uploads');
  assert.deepEqual(h.log.went, [`#/videos/${live.id}`]);
});

test('route: Publish opens the sheet for the lead video, then shows the live moment and announces it', async () => {
  const lead = readyInputs({ warnings: 0, durationS: 30, urlsFb: false });
  lead.settings = { publishing: { postTimes: {} } };
  const h = harness(lead);
  const page = stubPage();
  await render(page, [], {}, h.deps);
  await h.click(page, 'publish');
  await flush();
  assert.equal(h.log.sheet.video.id, lead.snapshot.videos[0].id);
  assert.equal(h.log.sheet.video.durationS, 30);
  assert.deepEqual(h.log.sheet.video.targetPlatforms, ['youtube', 'instagram']);
  assert.ok(page.html.includes('Live now'), 'the lead card is the live moment');
  assert.ok(h.log.said.includes('polite: Done. The video is going out.'));
  await h.click(page, 'ackpub');
  assert.ok(!page.html.includes('Live now'), 'Done goes back to the normal lead card');
});

test('route: a change in the shared data repaints once; the same data does not; destroy stops listening', async () => {
  const h = harness(inputs());
  const page = stubPage();
  let paints = 0;
  Object.defineProperty(page, 'innerHTML', { set(v) { paints += 1; this.html = String(v); }, get() { return this.html; } });
  const page2 = await render(page, [], {}, h.deps);
  assert.equal(paints, 1);
  h.store.patch({ snapshot: { at: 'same data, new object' } });
  await flush();
  assert.equal(paints, 1, 'identical page, no repaint');
  h.set(inputs({ items: [item('review_required')] }));
  h.store.patch({ snapshot: { at: 'changed' } });
  await flush();
  assert.equal(paints, 2);
  assert.ok(page.html.includes('Review the <em>next</em> video.'));
  page2.destroy();
  h.set(inputs({ items: [item('approved')] }));
  h.store.patch({ snapshot: { at: 'after destroy' } });
  await flush();
  assert.equal(paints, 2, 'a closed page is not painted again');
});

test('route: Publish without loaded settings says so instead of opening a broken sheet', async () => {
  const h = harness(readyInputs(null));
  const page = stubPage();
  await render(page, [], {}, h.deps);
  await h.click(page, 'publish');
  assert.equal(h.log.sheet, undefined);
  assert.ok(h.log.said.includes('assertive: That did not work. Try again, or open System.'));
});

// ---------- the lead card stays inside the plan's height budget (the browser test measures it; this guards the cause) ----------
test('header: ONE h1, the v5 strip line "Today · <date>", then the day line; no second big title', () => {
  const markup = String(todayHtml(build(inputs())));
  assert.equal((markup.match(/<h1\b/g) ?? []).length, 1);
  assert.match(markup, /<h1 class="strip mono"[^>]*tabindex="-1">Today · Fri 6 Nov<\/h1>/);
  assert.ok(markup.indexOf('class="page-sub"') > markup.indexOf('<h1'), 'the day line follows the h1');
  assert.ok(!markup.includes('class="title"'), 'no display title above the band');
});

test('css: the stack spaces its children once, the lead poster is compact and a phone hides it (as the v5 prototype does)', () => {
  const css = fs.readFileSync(path.join(import.meta.dirname, '..', 'public', 'v2', 'css', 'features', 'today.css'), 'utf8');
  assert.match(css, /\.tday-stack > :is\(\.pband, \.next\) \{ margin-bottom: 0; \}/, 'no double spacing (the primitives add a margin, the stack a gap)');
  assert.match(css, /\.tday-stack \.next \{[^}]*grid-template-columns: minmax\(0, 1fr\) 9rem;/, 'poster column is 9rem, not 10.5rem');
  const phone = css.slice(css.indexOf('@media (max-width: 47.99rem)'));
  assert.match(phone, /\.tday-stack \.next \{[^}]*grid-template-columns: minmax\(0, 1fr\);/, 'one column on a phone');
  assert.match(phone, /\.tday-stack \.hero-poster \{ display: none; \}/, 'the poster is decorative and goes on a phone');
});

// ---------- the pipeline tiles hold with 2-3 digit counts and long labels (real data: "24 Record", "6 Ready", "Scheduled") ----------
const filmCss = () => fs.readFileSync(path.join(import.meta.dirname, '..', 'public', 'v2', 'css', 'features', 'today.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const escapeRe = (text) => text.replace(/[.[\]()|*+?^${}\\]/g, '\\$&');
const ruleBody = (css, selector) => new RegExp(`${escapeRe(selector)}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? '';

test('tiles: number, YOU chip and label are laid out in a wrapping flex row, so the chip sits BESIDE the number and the label has its own row', () => {
  const css = filmCss();
  const frame = ruleBody(css, '[data-kind="v2"] .film-frames .frame');
  assert.match(frame, /display:\s*flex/);
  assert.match(frame, /flex-wrap:\s*wrap/);
  assert.match(ruleBody(css, '[data-kind="v2"] .frame .pn'), /order:\s*1/);
  const chip = ruleBody(css, '[data-kind="v2"] .frame .chip');
  assert.match(chip, /order:\s*2/);
  assert.match(chip, /position:\s*static\s*!important/, 'the look pins the chip over the tile (absolute, later layer): this one rule needs !important');
  const label = ruleBody(css, '[data-kind="v2"] .frame .pl');
  assert.match(label, /order:\s*3/);
  assert.match(label, /flex:\s*1 1 100%/, 'the label always has a row of its own');
  assert.match(label, /overflow-wrap:\s*break-word/, 'a long label wraps, it is never cut');
});

test('tiles: 8 across only on a wide window; 4 below 1024 px; 3 on a phone (so "Scheduled" and a 3-digit count with its chip fit)', () => {
  const css = filmCss();
  const at = (query) => { const i = css.indexOf(`@media (${query})`); return i < 0 ? '' : css.slice(i, css.indexOf('\n}\n', i)); };
  assert.match(at('max-width: 63.99rem'), /\.film-frames \{ grid-template-columns: repeat\(4, minmax\(0, 1fr\)\) !important; \}/);
  assert.match(at('max-width: 47.99rem'), /\.film-frames \{ grid-template-columns: repeat\(3, minmax\(0, 1fr\)\) !important; \}/);
});

// ---------- on a phone: a stop and a pause are fine; Release and Resume are laptop actions (the server refuses them, 6 Nov 2026) ----------
const STOPPED_ALERT = { level: 'danger', text: 'Emergency stop is ON — nothing will be published.', action: 'operations' };
const PHONE_HOST = 'laptop.tail1234.ts.net';
const buildPhone = (x) => buildToday(x, { now: NOW, tz: 'Asia/Kolkata', laptop: false });
const buttonsFor = (markup, action) => String(markup).match(new RegExp(`<button[^>]*data-action="${action}"[^>]*>`, 'g')) ?? [];

test('phone: the Release in the lead card is unavailable with "Only on the laptop"; the laptop keeps it live', () => {
  const x = inputs({ items: [item('approved')], alerts: [STOPPED_ALERT] });
  const phone = buildPhone(x);
  assert.equal(phone.hero.kind, 'stopped');
  assert.equal(phone.hero.primary.action, 'release');
  assert.equal(phone.hero.primary.disabledReason, 'Only on the laptop');
  assert.equal(S.today.onlyLaptop, 'Only on the laptop');
  assert.equal(build(x).hero.primary.disabledReason, undefined, 'the laptop is unchanged');
  assert.equal(buildToday(x, { now: NOW, tz: 'Asia/Kolkata' }).hero.primary.disabledReason, undefined, 'no setting means the laptop');
});

test('phone: Release and Resume in the problems list are unavailable too, each with its own id; every other problem is untouched', () => {
  const x = inputs({ items: [...many(2, 'published'), item('approved')], posts: [], alerts: [STOPPED_ALERT, PAUSED_ALERT, FAIL_ALERT] });
  const laptop = build(x).problems;
  const phone = buildPhone(x).problems;
  assert.equal(phone.length, laptop.length);
  const locked = phone.filter((r) => r.button?.disabledReason);
  assert.deepEqual(locked.map((r) => r.button.action).sort(), ['release', 'resume']);
  for (const r of locked) assert.equal(r.button.disabledReason, 'Only on the laptop');
  assert.equal(new Set(locked.map((r) => r.button.id)).size, 2, 'the reasons do not share an id with the lead card');
  phone.forEach((r, i) => { if (!locked.includes(r)) assert.deepEqual(r, laptop[i]); });
});

test('phone: markup has an unavailable Release with the reason written beside it; no id is used twice; the laptop has none of it', () => {
  const x = inputs({ items: [item('approved')], alerts: [STOPPED_ALERT, PAUSED_ALERT] });
  const phone = String(todayHtml(buildPhone(x)));
  const releases = buttonsFor(phone, 'release');
  assert.equal(releases.length, 2, 'the lead card and the problems list');
  for (const b of [...releases, ...buttonsFor(phone, 'resume')]) assert.match(b, /aria-disabled="true"/);
  assert.equal((phone.match(/<span class="btn-why" id="[^"]+">Only on the laptop<\/span>/g) ?? []).length, 3, 'Release twice and Resume once, each written out');
  const ids = [...phone.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(ids.filter((id, i) => ids.indexOf(id) !== i), [], 'no duplicate ids');
  const laptop = String(todayHtml(build(x)));
  assert.equal(laptop.includes('Only on the laptop'), false);
  for (const b of [...buttonsFor(laptop, 'release'), ...buttonsFor(laptop, 'resume')]) assert.doesNotMatch(b, /aria-disabled/);
});

test('route: on the phone address Release and Resume are shown unavailable; on the laptop addresses (and with no address, as in a test) they are live', async () => {
  const stopped = inputs({ items: [item('approved')], alerts: [STOPPED_ALERT] });
  const on = async (hostname) => { const h = harness(stopped); const page = stubPage(); await render(page, [], {}, { ...h.deps, ...(hostname === undefined ? {} : { hostname }) }); return page.html; };
  assert.ok((await on(PHONE_HOST)).includes('Only on the laptop'));
  for (const host of ['127.0.0.1', 'localhost', '[::1]', undefined]) assert.equal((await on(host)).includes('Only on the laptop'), false, String(host));
});

test('route on a phone: pressing the unavailable Release asks nothing and sends nothing', async () => {
  const h = harness(inputs({ items: [item('approved')], alerts: [STOPPED_ALERT] }));
  const page = stubPage();
  await render(page, [], {}, { ...h.deps, hostname: PHONE_HOST });
  const el = { tagName: 'BUTTON', getAttribute: (k) => (k === 'data-action' ? 'release' : k === 'aria-disabled' ? 'true' : null), setAttribute() {}, removeAttribute() {} };
  const ev = { target: { closest: (sel) => (sel === '[data-action]' || sel.includes('"release"') ? el : null) }, preventDefault() {} };
  await Promise.all(page.listeners.map((fn) => fn(ev)));
  assert.deepEqual(h.log.api, [], 'no request');
  assert.equal(h.log.confirms.length, 0, 'no question');
  assert.equal(h.log.events.length, 0);
});

test('isLaptopHost lives in shared/ (Today and Settings ask the same question); an unknown host is the phone', async () => {
  const shared = await import('../public/v2/shared/laptop-host.js');
  for (const h of ['127.0.0.1', 'localhost', '[::1]', '::1']) assert.equal(shared.isLaptopHost(h), true, h);
  for (const h of [PHONE_HOST, '192.168.1.5', '', undefined, null, 'localhost.evil.com']) assert.equal(shared.isLaptopHost(h), false, String(h));
  const settings = await import('../public/v2/features/settings/settings-b.logic.js');
  assert.equal(settings.isLaptopHost, shared.isLaptopHost, 'one function, not two copies');
});
