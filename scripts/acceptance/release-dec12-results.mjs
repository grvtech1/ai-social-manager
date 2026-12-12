// Real-data acceptance for the 12 Dec Results release (Compare posts at 24 h / 72 h / 7 d, "Shown in feed"), gate step 4.
//
// Runs the release code on a COPY of the live database (VACUUM INTO: the live file is opened read-only, never written). The copy
// is writable (numbers are saved on it), lives in its own folder and is removed however the run ends. No network, no worker.
// The app's real growth routes answer on 127.0.0.1 behind the app's own guard (session cookie + CSRF token).
//   node scripts/acceptance/release-dec12-results.mjs
// Env: ASM_LIVE_DATA_DIR = folder holding the live app.db (default: this checkout's data/, else the main app's data/),
//      ASM_ACCEPT_TMP = where the copy goes (default <main app>/.worktrees/suite-tmp-r).
// Exit: 0 all checks pass (SKIP is not a failure), 1 a check failed, 2 setup problem.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { makeCopyCleanup } from './db-copy.mjs';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const MAIN_APP = path.basename(path.dirname(APP)) === '.worktrees' ? path.resolve(APP, '..', '..') : APP;
const LIVE_DATA = path.resolve(process.env.ASM_LIVE_DATA_DIR ?? (fs.existsSync(path.join(APP, 'data', 'app.db')) ? path.join(APP, 'data') : path.join(MAIN_APP, 'data')));
const LIVE_DB = path.join(LIVE_DATA, 'app.db');
const HOURS = [24, 72, 168];
const ALLOWED = new Set(['views', 'shownInFeed', 'stayedToWatchPct', 'engagedViews', 'averageViewDuration', 'averageViewPercentage',
  'reach', 'reels_skip_rate', 'ig_reels_avg_watch_time', 'shares', 'saved']);

const results = [];
const report = (id, status, text) => { results.push({ id, status }); console.log(`${status} ${id}: ${text}`); };
const check = (id, ok, text) => report(id, ok ? 'PASS' : 'FAIL', text);
const skip = (id, text) => report(id, 'SKIP', text);
const setupFail = (msg) => { console.error(`SETUP: ${msg}`); process.exit(2); };
const mod = (p) => import(pathToFileURL(path.join(APP, p)).href);
const guarded = async (id, fn) => { try { await fn(); } catch (err) { check(id, false, `crashed: ${err?.stack ?? err}`); } };
const problems = (bad) => (bad.length ? `; PROBLEMS: ${bad.slice(0, 8).join('; ')}` : '');
const sha = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

if (!fs.existsSync(LIVE_DB)) setupFail(`no live database at ${LIVE_DB}`);
const tmpBase = process.env.ASM_ACCEPT_TMP ?? path.join(MAIN_APP, '.worktrees', 'suite-tmp-r');
fs.mkdirSync(tmpBase, { recursive: true });
const work = fs.mkdtempSync(path.join(tmpBase, 'accept-dec12-results-'));
const cleanup = makeCopyCleanup(work);
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { cleanup(); process.exit(130); });
const dataDir = path.join(work, 'data');
fs.mkdirSync(dataDir);
process.env.ASM_DATA_DIR = dataDir;
process.env.ASM_NO_WORKER = '1';
const copyFile = path.join(work, 'copy.db');
const NO_SECRETS = Object.freeze({ has: () => false, get: async () => null });
const QUIET = Object.freeze({ info() {}, warn() {}, error() {}, debug() {} });

async function serve(db, settings) {
  const { createRouter, createGuard, fail, send } = await mod('src/web/http.js');
  const { SESSION_COOKIE } = await mod('src/web/session.js');
  (await mod('src/config.js')).ensureDataDirs();
  const router = createRouter();
  (await mod('src/web/api-growth.js')).registerGrowth(router, { db, getSettings: () => settings, secrets: NO_SECRETS, port: 0, log: QUIET });
  const [csrfToken, sessionKey] = ['acceptance-csrf', 'acceptance-session'];
  let guard = null;
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      guard(req, url.pathname);
      const match = router.match(req.method, url.pathname);
      if (match) return await match.handler(req, res, match.params, url);
      return send(res, 404, 'not found');
    } catch (err) {
      if (!err?.status) console.error(`  500 on ${req.method} ${req.url}: ${err?.stack?.split('\n').slice(0, 3).join(' | ')}`);
      fail(res, err);
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  guard = createGuard({ port, csrfToken, sessionKey, phone: { host: () => 'laptop.tail.ts.net', check: () => null } });
  const call = (method, p, { body, cookie = true, csrf = true } = {}) => new Promise((resolve, reject) => {
    const payload = body === undefined ? null : JSON.stringify(body);
    const h = { ...(cookie ? { cookie: `${SESSION_COOKIE}=${sessionKey}` } : {}), ...(csrf ? { 'x-csrf-token': csrfToken } : {}),
      ...(payload ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) } : {}) };
    const req = http.request({ host: '127.0.0.1', port, method, path: p, headers: h }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        let j = null;
        try { j = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { /* non-JSON */ }
        resolve({ status: res.statusCode, body: j });
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
  const close = () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); });
  return { api: (method, p, body) => call(method, p, { body }), raw: call, close };
}

// ---- a. the post list matches the database
async function listCheck(S, id) {
  const r = await S.api('GET', '/api/analytics/compare');
  const posts = r.body?.data?.posts ?? [];
  const own = S.db.all(`SELECT platform, COUNT(*) n FROM posts WHERE platform IN ('youtube','instagram') AND state='published' AND published_at IS NOT NULL GROUP BY platform`);
  const tracked = S.db.all(`SELECT platform, COUNT(*) n FROM tracked_links l WHERE platform IN ('youtube','instagram') AND published_at IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM posts p WHERE p.platform=l.platform AND p.remote_id=l.remote_id AND p.state='published' AND p.published_at IS NOT NULL) GROUP BY platform`);
  const expect = {};
  for (const row of [...own, ...tracked]) expect[row.platform] = (expect[row.platform] ?? 0) + row.n;
  const got = posts.reduce((o, p) => ({ ...o, [p.platform]: (o[p.platform] ?? 0) + 1 }), {});
  const bad = [];
  if (r.status !== 200) bad.push(`status ${r.status}`);
  for (const pf of ['youtube', 'instagram']) if ((got[pf] ?? 0) !== (expect[pf] ?? 0)) bad.push(`${pf}: list ${got[pf] ?? 0}, database ${expect[pf] ?? 0}`);
  if (new Set(posts.map((p) => p.id)).size !== posts.length) bad.push('duplicate ids');
  if (posts.some((p) => !Number.isFinite(Date.parse(p.publishedAt)))) bad.push('a post without a real publish time');
  const trials = posts.filter((p) => p.trial).length;
  const trackedOnly = posts.filter((p) => p.tracked).length;
  S.posts = posts;
  check(id, bad.length === 0 && posts.length > 0, `${posts.length} posts (YouTube ${got.youtube ?? 0}, Instagram ${got.instagram ?? 0}; ${trackedOnly} tracked by link only; ${trials} Instagram Trial Reels)${problems(bad)}`);
}

const inWindow = (hours, age, windowOf) => { const [from, to] = windowOf(hours); return Number.isFinite(age) && age >= from && age <= to; };

/** Every number shown is a real row for that post in that window; every window with a real row shows a number; nothing invented. */
function verifySide(S, post, side, checkIns, bad) {
  const rows = S.db.all(`SELECT metric, value, post_age_hours, snapshot_label FROM metric_observations WHERE post_id=? AND platform=? AND metric != 'retention_curve'`, post.id, post.platform);
  for (const c of checkIns) {
    const shown = c[side];
    const real = rows.filter((row) => ALLOWED.has(row.metric) && Number.isFinite(row.value) && inWindow(c.hours, row.post_age_hours, S.windowOf)
      && (!/^\d+h$/.test(row.snapshot_label ?? '') || row.snapshot_label === `${c.hours}h`));
    const realMetrics = new Set(real.map((row) => row.metric));
    for (const [metric, v] of Object.entries(shown)) {
      if (!real.some((row) => row.metric === metric && row.value === v.value)) bad.push(`${post.title} ${c.hours}h ${metric}=${v.value} not in the database`);
    }
    for (const metric of realMetrics) if (!(metric in shown)) bad.push(`${post.title} ${c.hours}h ${metric} in the database but not shown`);
  }
  return rows.length;
}

// ---- b. real pairs: numbers come from the database, missing stays missing (never 0)
async function readCheck(S, id) {
  const bad = [];
  const notes = [];
  let pairs = 0;
  let missing = 0;
  let zeros = 0;
  for (const pf of ['youtube', 'instagram']) {
    const list = S.posts.filter((p) => p.platform === pf);
    const counted = list.map((p) => ({ p, n: S.db.get('SELECT COUNT(*) n FROM metric_observations WHERE post_id=?', p.id).n }))
      .sort((x, y) => y.n - x.n);
    const candidates = [counted.slice(0, 2), [counted[0], counted.at(-1)], list.filter((p) => p.tracked).slice(0, 2).map((p) => ({ p }))]
      .filter((pair) => pair.length === 2 && pair[0] && pair[1] && pair[0].p.id !== pair[1].p.id);
    for (const [x, y] of candidates) {
      const r = await S.api('GET', `/api/analytics/compare?a=${encodeURIComponent(x.p.id)}&b=${encodeURIComponent(y.p.id)}`);
      if (r.status !== 200) { bad.push(`${pf} pair status ${r.status} ${r.body?.error?.message ?? ''}`); continue; }
      const d = r.body.data;
      pairs += 1;
      verifySide(S, x.p, 'a', d.checkIns, bad);
      verifySide(S, y.p, 'b', d.checkIns, bad);
      for (const c of d.checkIns) for (const side of ['a', 'b']) {
        if (!Object.keys(c[side]).length) missing += 1;
        zeros += Object.values(c[side]).filter((v) => v.value === 0).length;
      }
      notes.push(`${pf}: "${x.p.title}" vs "${y.p.title}" (${d.checkIns.map((c) => `${c.hours}h ${Object.keys(c.a).length}/${Object.keys(c.b).length}`).join(', ')})`);
    }
  }
  check(id, bad.length === 0 && pairs >= 2, `${pairs} real pairs read; ${missing} empty check-ins stay empty; ${zeros} shown zeros are real database zeros; ${notes.join(' | ')}${problems(bad)}`);
}

// ---- c. saving on the copy: a past check-in with its reading age, a real zero, the other post untouched
async function saveCheck(S, id) {
  const now = Date.now();
  const age = (p) => (now - Date.parse(p.publishedAt)) / 3_600_000;
  const yt = S.posts.filter((p) => p.platform === 'youtube' && age(p) > 200);
  const ig = S.posts.find((p) => p.platform === 'instagram' && age(p) > 200);
  if (yt.length < 2 || !ig) return skip(id, 'needs two YouTube posts and one Instagram post older than 200 hours');
  const [a, b] = [yt.find((p) => !p.tracked) ?? yt[0], yt.find((p) => p.tracked) ?? yt[1]];
  const url = `/api/analytics/compare?a=${encodeURIComponent(a.id)}&b=${encodeURIComponent(b.id)}`;
  const before = (await S.api('GET', url)).body.data;
  const bad = [];
  const post = (p, body) => S.api('POST', `/api/analytics/compare/${encodeURIComponent(p.id)}/numbers`, body);
  let r = await post(a, { hours: 24, readingAgeHours: 24, values: { shownInFeed: 0, stayedPct: 41.5 } });
  if (r.status !== 201) bad.push(`save past 24h on a post: ${r.status} ${r.body?.error?.message ?? ''}`);
  r = await post(b, { hours: 72, readingAgeHours: 72.5, values: { shownInFeed: 1234 } });
  if (r.status !== 201) bad.push(`save past 72h on ${b.tracked ? 'a tracked link' : 'a post'}: ${r.status} ${r.body?.error?.message ?? ''}`);
  r = await post(ig, { hours: 24, readingAgeHours: 23, values: { skipRate: 55 } });
  if (r.status !== 201) bad.push(`save Instagram skip rate: ${r.status} ${r.body?.error?.message ?? ''}`);
  const after = (await S.api('GET', url)).body.data;
  const a24 = after.checkIns[0].a;
  if (a24.shownInFeed?.value !== 0) bad.push(`24h Shown in feed reads ${JSON.stringify(a24.shownInFeed)}, expected a real 0`);
  if (a24.stayedToWatchPct?.value !== 41.5) bad.push(`24h stayed reads ${JSON.stringify(a24.stayedToWatchPct)}`);
  if (Math.abs((a24.shownInFeed?.ageHours ?? -1) - 24) > 0.01) bad.push(`24h reading age ${a24.shownInFeed?.ageHours}, expected 24`);
  if (after.checkIns[1].b.shownInFeed?.value !== 1234) bad.push(`72h B reads ${JSON.stringify(after.checkIns[1].b.shownInFeed)}`);
  if (JSON.stringify(after.checkIns[0].b) !== JSON.stringify(before.checkIns[0].b)) bad.push('saving post A changed post B 24h');
  if (JSON.stringify(after.checkIns[2]) !== JSON.stringify(before.checkIns[2])) bad.push('7-day numbers changed');
  check(id, bad.length === 0, `saved on the copy: "${a.title}" 24h (0 shown, 41.5% stayed), "${b.title}"${b.tracked ? ' (tracked link)' : ''} 72h at 72.5 h, Instagram "${ig.title}" 24h skip 55%; read back exactly, other post and 7-day row unchanged${problems(bad)}`);
}

// ---- d. refusals: plain 4xx, never 500, nothing written
async function refuseCheck(S, id) {
  const yt = S.posts.find((p) => p.platform === 'youtube');
  const ig = S.posts.find((p) => p.platform === 'instagram');
  const young = S.posts.filter((p) => (Date.now() - Date.parse(p.publishedAt)) / 3_600_000 < 24)[0];
  const rowsBefore = S.db.get('SELECT COUNT(*) n FROM metric_observations').n;
  const enc = encodeURIComponent;
  const cases = [
    ['only one post', 'GET', `/api/analytics/compare?a=${enc(yt.id)}`, undefined, 422],
    ['same post twice', 'GET', `/api/analytics/compare?a=${enc(yt.id)}&b=${enc(yt.id)}`, undefined, 422],
    ['two platforms', 'GET', `/api/analytics/compare?a=${enc(yt.id)}&b=${enc(ig.id)}`, undefined, 422],
    ['unknown post', 'GET', `/api/analytics/compare?a=${enc(yt.id)}&b=nope`, undefined, 404],
    ['future reading age', 'POST', `/api/analytics/compare/${enc(yt.id)}/numbers`, { hours: 24, readingAgeHours: 1e9, values: { shownInFeed: 1 } }, 422],
    ['age outside window', 'POST', `/api/analytics/compare/${enc(yt.id)}/numbers`, { hours: 24, readingAgeHours: 60, values: { shownInFeed: 1 } }, 422],
    ['Instagram key on YouTube', 'POST', `/api/analytics/compare/${enc(yt.id)}/numbers`, { hours: 24, readingAgeHours: 24, values: { skipRate: 5 } }, 422],
    ['negative number', 'POST', `/api/analytics/compare/${enc(yt.id)}/numbers`, { hours: 24, readingAgeHours: 24, values: { shownInFeed: -3 } }, 422],
    ['fraction for a count', 'POST', `/api/analytics/compare/${enc(yt.id)}/numbers`, { hours: 24, readingAgeHours: 24, values: { shownInFeed: 1.5 } }, 422],
    ['percent over 100', 'POST', `/api/analytics/compare/${enc(ig.id)}/numbers`, { hours: 24, readingAgeHours: 24, values: { skipRate: 140 } }, 422],
    ['odd check-in', 'POST', `/api/analytics/compare/${enc(yt.id)}/numbers`, { hours: 48, readingAgeHours: 48, values: { shownInFeed: 1 } }, 422],
    ['unknown post save', 'POST', `/api/analytics/compare/nope/numbers`, { hours: 24, readingAgeHours: 24, values: { shownInFeed: 1 } }, 404],
  ];
  if (young) cases.push(['check-in not due', 'POST', `/api/analytics/compare/${enc(young.id)}/numbers`, { hours: 24, values: { shownInFeed: 1 } }, 422]);
  const bad = [];
  for (const [name, method, p, body, want] of cases) {
    const r = await S.api(method, p, body);
    if (r.status !== want) bad.push(`${name}: ${r.status} (want ${want}) ${r.body?.error?.message ?? ''}`);
  }
  const noCookie = await S.raw('GET', '/api/analytics/compare', { cookie: false });
  if (noCookie.status !== 401) bad.push(`no session: ${noCookie.status}`);
  const noCsrf = await S.raw('POST', `/api/analytics/compare/${enc(yt.id)}/numbers`, { csrf: false, body: { hours: 24, readingAgeHours: 24, values: { shownInFeed: 1 } } });
  if (noCsrf.status !== 403) bad.push(`no CSRF token: ${noCsrf.status}`);
  const rowsAfter = S.db.get('SELECT COUNT(*) n FROM metric_observations').n;
  if (rowsAfter !== rowsBefore) bad.push(`refused calls wrote ${rowsAfter - rowsBefore} rows`);
  check(id, bad.length === 0, `${cases.length + 2} bad requests refused with the right code, nothing written${problems(bad)}`);
}

// ---- e. the definition reaches an existing database on start
async function definitionCheck(S, id) {
  const r = await S.api('GET', '/api/analytics/definitions');
  const row = (r.body?.data ?? []).find((d) => d.platform === 'youtube' && d.metric === 'shownInFeed');
  check(id, Boolean(row) && row.label === 'Shown in feed', row ? `"${row.label}" (${row.unit})` : 'missing after seeding the copy');
}

async function main() {
  const liveHash = sha(LIVE_DB);
  const liveTime = fs.statSync(LIVE_DB).mtimeMs;
  const live = new DatabaseSync(LIVE_DB, { readOnly: true });
  try { live.exec(`VACUUM INTO '${copyFile.replace(/'/g, "''")}'`); } catch (err) { setupFail(`could not copy the live database: ${err.message}`); } finally { live.close(); }
  const { openDatabase } = await mod('src/db/database.js');
  const db = openDatabase(copyFile);
  (await mod('src/analytics/metrics.js')).seedMetricDefinitions(db); // as src/server.js does at start
  const { loadSettings } = await mod('src/core/settings.js');
  const { settings } = loadSettings(db);
  const srv = await serve(db, settings);
  const S = { db, ...srv, windowOf: (await mod('src/analytics/snapshots.js')).windowOf, posts: [] };
  const run = (id, fn) => guarded(id, () => fn(S, id));
  try {
    await run('a. post list', listCheck);
    await run('b. real pairs', readCheck);
    await run('c. save on the copy', saveCheck);
    await run('d. refusals', refuseCheck);
    await run('e. Shown in feed definition', definitionCheck);
  } finally { await srv.close(); }
  db.close();
  const same = sha(LIVE_DB) === liveHash && fs.statSync(LIVE_DB).mtimeMs === liveTime;
  check('f. live database untouched', same, same ? 'same bytes and time as before the run' : 'THE LIVE FILE CHANGED');
}

try { await main(); } finally { cleanup(); }
const failed = results.filter((r) => r.status === 'FAIL').length;
console.log(`\n${results.filter((r) => r.status === 'PASS').length} pass, ${failed} fail, ${results.filter((r) => r.status === 'SKIP').length} skip`);
process.exit(failed ? 1 : 0);
