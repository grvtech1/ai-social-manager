// Real-data acceptance for the P1D D2 "Make" read model (GET make, GET looks/estimates, POST looks/mix), plan verify step.
//
// Runs the release code on a COPY of the live database (VACUUM INTO: the live file is opened read-only, never written). The copy
// is writable (Mix and Undo run on it), lives in its own folder and is removed however the run ends (also on Ctrl-C). No network,
// no worker, no publishing, and no job is ever run; the data folder of this run is throw-away too. The app's real route handlers
// answer on 127.0.0.1 (a free port, never the app's own) behind the app's own guard (createGuard: session cookie, CSRF token,
// phone refusal); like src/server.js the handler sets req.viaPhone from what the guard answers. The PC checks are the app's real
// read-only preflight, shared with the Make routes as src/server.js does.
//   node scripts/acceptance/p1d-make-reads.mjs
// Env: ASM_LIVE_DATA_DIR = folder holding the live app.db (default: this checkout's data/, else the main app's data/),
//      ASM_ACCEPT_TMP = where the copy goes (default <main app>/.worktrees/suite-tmp-r).
// Exit: 0 all checks pass (SKIP is not a failure), 1 a check failed, 2 setup problem.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { makeCopyCleanup } from './db-copy.mjs';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const MAIN_APP = path.basename(path.dirname(APP)) === '.worktrees' ? path.resolve(APP, '..', '..') : APP;
const LIVE_DATA = path.resolve(process.env.ASM_LIVE_DATA_DIR ?? (fs.existsSync(path.join(APP, 'data', 'app.db')) ? path.join(APP, 'data') : path.join(MAIN_APP, 'data')));
const LIVE_DB = path.join(LIVE_DATA, 'app.db');
const PHONE_HOST = 'laptop.tail.ts.net';
const PHONE_HEADERS = { host: PHONE_HOST, origin: `https://${PHONE_HOST}`, 'x-csrf-token': 'acceptance-csrf' };
const CAP_ITEMS = 10; // scripted videos read
const CAP_SCAN = 150; // videos looked at to find them
const WARM_CALLS = 5;
const SLOW_MS = 150; // the plan's trigger for migration 37 or an index
const KEEP = 20; // HISTORY_KEEP of src/looks/limits.js
const MS_MIN = 60_000;
const MAKE_KEYS = ['item', 'state', 'madeAs', 'canWrite', 'seconds', 'unplanned', 'pickId', 'lines', 'looks', 'availability', 'estimates', 'shots', 'voice', 'queue'];
const LINE_KEYS = ['lineId', 'n', 'role', 'text', 'start', 'end', 'look', 'source', 'rev', 'frame'];
const VOICE_KEYS = ['assetId', 'matches', 'measured', 'audioUrl'];

const results = [];
const report = (id, status, text) => { results.push({ id, status }); console.log(`${status} ${id}: ${text}`); };
const check = (id, ok, text) => report(id, ok ? 'PASS' : 'FAIL', text);
const skip = (id, text) => report(id, 'SKIP', text);
const note = (text) => console.log(`  ${text}`);
const setupFail = (msg) => { console.error(`SETUP: ${msg}`); process.exit(2); };
const mod = (p) => import(pathToFileURL(path.join(APP, p)).href);
/** Runs one check; a throw is that check's FAIL (the others still run). */
const guarded = async (id, fn) => { try { await fn(); } catch (err) { check(id, false, `crashed: ${err?.stack ?? err}`); } };
const problems = (bad) => (bad.length ? `; PROBLEMS: ${bad.slice(0, 6).join('; ')}${bad.length > 6 ? `; and ${bad.length - 6} more` : ''}` : '');
const enc = encodeURIComponent;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const parse = (text) => { try { return JSON.parse(text); } catch { return null; } };
const makeUrl = (id) => `/api/content/${enc(id)}/make`;
const looksUrl = (id) => `/api/content/${enc(id)}/looks`;

if (!fs.existsSync(LIVE_DB)) setupFail(`no live database at ${LIVE_DB} (set ASM_LIVE_DATA_DIR to the folder that holds app.db)`);
const tmpBase = process.env.ASM_ACCEPT_TMP ?? path.join(MAIN_APP, '.worktrees', 'suite-tmp-r');
fs.mkdirSync(tmpBase, { recursive: true });
const work = fs.mkdtempSync(path.join(tmpBase, 'accept-p1d-make-'));
const cleanup = makeCopyCleanup(work);
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { cleanup(); process.exit(130); });
const dataDir = path.join(work, 'data');
fs.mkdirSync(dataDir);
process.env.ASM_DATA_DIR = dataDir; // before any app module is imported (src/config.js reads it once)
process.env.ASM_NO_WORKER = '1';
const copyFile = path.join(work, 'copy.db');

/** The app's secrets store shape with nothing saved: the copy never reaches Kaggle or any account. */
const NO_SECRETS = Object.freeze({ has: () => false, get: async () => null });
const QUIET = Object.freeze({ info() {}, warn() {}, error() {}, debug() {} });

/** The app's own handlers behind the app's own guard on 127.0.0.1:<free port>. `errors` keeps every refused answer's text. */
async function serve(db, settings) {
  const { createRouter, createGuard, fail, send } = await mod('src/web/http.js');
  const { SESSION_COOKIE } = await mod('src/web/session.js');
  (await mod('src/config.js')).ensureDataDirs(); // as the app does at start
  const router = createRouter();
  const ctx = { db, getSettings: () => settings, secrets: NO_SECRETS, port: 0, log: QUIET };
  (await mod('src/web/api-looks.js')).registerLooks(router, ctx);
  (await mod('src/web/api-ai-picks.js')).registerAiPicks(router, ctx);
  const checks = (await mod('src/web/api-preflight.js')).registerPreflight(router, ctx); // the real, read-only PC checks, cached as in the app
  (await mod('src/web/api-looks-make.js')).registerLooksMake(router, ctx, { checks });
  const [csrfToken, sessionKey, errors] = ['acceptance-csrf', 'acceptance-session', []];
  let guard = null;
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      req.viaPhone = Boolean(guard(req, url.pathname)?.viaPhone);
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
  guard = createGuard({ port, csrfToken, sessionKey, phone: { host: () => PHONE_HOST, check: () => ({ id: 'dev1' }) } });
  const call = (method, p, { body, headers = {}, laptop = true } = {}) => new Promise((resolve, reject) => {
    const payload = body === undefined ? null : JSON.stringify(body);
    const h = { ...(laptop ? { cookie: `${SESSION_COOKIE}=${sessionKey}`, 'x-csrf-token': csrfToken } : {}), ...(payload ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) } : {}), ...headers };
    const req = http.request({ host: '127.0.0.1', port, method, path: p, headers: h }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const j = parse(Buffer.concat(chunks).toString('utf8'));
        if (j?.ok === false) errors.push({ status: res.statusCode, where: `${method} ${p.split('?')[0]}`, text: [j.error?.message, j.error?.hint].filter(Boolean).join(' | ') });
        resolve({ status: res.statusCode, body: j });
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
  const close = () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); });
  return { api: (method, p, body) => call(method, p, { body }), phone: (method, p, body) => call(method, p, { body, laptop: false, headers: PHONE_HEADERS }), errors, close };
}

function schemaOf(raw) {
  const objs = raw.prepare("SELECT type, name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name").all();
  return {
    versions: raw.prepare('SELECT version FROM schema_migrations ORDER BY version').all().map((r) => r.version),
    objs: objs.map((o) => `${o.type}:${o.name}`),
  };
}
const migrationsText = (s) => `${s.versions.length}/${Math.max(...s.versions)}`;

// ---- a. schema: what opening the live copy with this code applies
function schemaCheck(before, after, migrations) {
  const applied = after.versions.filter((v) => !before.versions.includes(v));
  const removed = before.objs.filter((o) => !after.objs.includes(o));
  const inCode = `${migrations.length}/${Math.max(...migrations.map((m) => m.version))}`;
  const bad = [];
  if (migrationsText(after) !== inCode) bad.push(`after opening ${migrationsText(after)} but the code has ${inCode}`);
  if (removed.length) bad.push(`objects gone after opening: ${removed}`);
  check('a. schema', bad.length === 0,
    `live copy before: migrations (count/latest) ${migrationsText(before)}; after opening with this code: ${migrationsText(after)}; in the code ${inCode}; ` +
    `applied now ${applied.length ? JSON.stringify(applied) : 'none'}; migration 37 present: ${after.versions.includes(37)}; new objects ${after.objs.filter((o) => !before.objs.includes(o)).length}${problems(bad)}`);
}

async function main() {
  const live = new DatabaseSync(LIVE_DB, { readOnly: true });
  try { live.exec(`VACUUM INTO '${copyFile.replace(/'/g, "''")}'`); } catch (err) { setupFail(`could not copy the live database: ${err.message}`); } finally { live.close(); }
  const raw = new DatabaseSync(copyFile);
  const before = schemaOf(raw);
  raw.close();
  const { openDatabase } = await mod('src/db/database.js');
  const { migrations } = await mod('src/db/migrations.js');
  const db = openDatabase(copyFile);
  schemaCheck(before, schemaOf(db.raw), migrations);
  const { loadSettings } = await mod('src/core/settings.js');
  const { settings } = loadSettings(db);
  const srv = await serve(db, settings);
  const S = { db, settings, ...srv, cat: await mod('src/looks/catalog.js'), items: [], first: null, recording: null, noScript: null, skips: {}, mix: [] };
  const run = (id, fn) => guarded(id, () => fn(S, id));
  try {
    await run('b. GET make on the newest scripted items', makeCheck);
    await run('c. timing of GET make', timingCheck);
    await run('d. estimates against the history tables', estimatesCheck);
    await run('e. Mix twice, then Undo', mixCheck);
    await run('f. approval untouched', approvalCheck);
    await run('g. phone', phoneCheck);
    await run('h. plain errors', errorCheck);
  } finally { await srv.close(); }
  db.close();
}

const snapOf = (db, cid) => ({
  versions: db.get('SELECT COUNT(*) AS n FROM content_versions WHERE content_id = ?', cid).n,
  current: db.get('SELECT current_version_id AS v FROM content_items WHERE id = ?', cid).v,
  approved: db.get('SELECT approved_version_id AS v FROM content_items WHERE id = ?', cid).v,
  active: db.get("SELECT COUNT(*) AS n FROM approvals WHERE content_id = ? AND decision = 'approved' AND revoked_at IS NULL", cid).n,
});
const rowsOf = (db, cid) => db.all('SELECT * FROM line_looks WHERE content_id = ? ORDER BY line_id', cid).map((r) => ({ ...r }));
const picksOf = (db, cid) => db.get('SELECT COUNT(*) AS n FROM ai_picks WHERE content_id = ?', cid).n;
const jobsOf = (db) => db.get('SELECT COUNT(*) AS n FROM jobs').n;
const revsOf = (lines) => Object.fromEntries(lines.map((l) => [l.lineId, l.rev]));
// The script version GET Make shows now: a Mix write must send it back (the real screen does), else it gets a 409 Reload.
const versionOf = async (api, id) => (await api('GET', makeUrl(id))).body?.data?.versionId;
const brief = (lines) => lines.map((l) => ({ lineId: l.lineId, look: l.look, source: l.source, reason: l.reason ?? '' }));
const sceneCount = (db, cid) => parse(db.get('SELECT v.package_json AS p FROM content_items i JOIN content_versions v ON v.id = i.current_version_id WHERE i.id = ?', cid)?.p)?.scenes?.length ?? null;
const timed = async (fn) => { const t = performance.now(); const r = await fn(); return { r, ms: performance.now() - t }; };
const missing = (obj, keys) => keys.filter((k) => !obj || !(k in obj));

function makeProblems(id, res, db, cat) {
  const d = res.body?.data;
  const bad = [];
  if (res.status !== 200 || res.body?.ok !== true || !d || (res.body.error ?? null) !== null) return [`${id}: status ${res.status}, envelope ${JSON.stringify(res.body)?.slice(0, 80)}`];
  const keys = missing(d, MAKE_KEYS);
  if (keys.length) bad.push(`missing keys ${keys}`);
  if (!Array.isArray(d.lines) || d.lines.length !== sceneCount(db, id)) bad.push(`${d.lines?.length} lines but the script has ${sceneCount(db, id)}`);
  const lineKeys = [...new Set((d.lines ?? []).flatMap((l) => missing(l, LINE_KEYS)))];
  if (lineKeys.length) bad.push(`line keys missing: ${lineKeys}`);
  if ((d.lines ?? []).some((l) => !Number.isFinite(l.start) || !Number.isFinite(l.end) || l.end < l.start)) bad.push('a line has no usable start/end');
  if ((d.lines ?? []).some((l) => l.look !== null && !cat.LOOK_KEYS.includes(l.look))) bad.push('a line look is outside the catalog');
  for (const k of cat.LOOK_KEYS) {
    if (!d.looks?.some((l) => l.key === k)) bad.push(`looks has no ${k}`);
    if (!d.availability?.[k] || !('available' in d.availability[k])) bad.push(`availability has no ${k}`);
    if ((d.estimates?.lines ?? []).some((row) => !row.byLook?.[k])) bad.push(`an estimate row has no ${k}`);
  }
  if (d.estimates?.lines?.length !== d.lines?.length) bad.push('estimate rows differ from lines');
  if (!Array.isArray(d.shots) || missing(d.voice, VOICE_KEYS).length || !d.queue || typeof d.queue !== 'object') bad.push('shots, voice or queue shape');
  return bad.map((b) => `${id}: ${b}`);
}

// ---- b. GET make over the newest scripted items
async function makeCheck(S, id) {
  const { db, api, cat } = S;
  const bad = [];
  const read = new Set();
  for (const { id: cid } of db.all('SELECT id FROM content_items ORDER BY created_at DESC LIMIT ?', CAP_SCAN)) {
    if (S.items.length >= CAP_ITEMS) break;
    read.add(cid);
    const { r, ms } = await timed(() => api('GET', makeUrl(cid)));
    S.first ??= { id: cid, ms };
    const state = r.body?.data?.state;
    if (r.status === 200 && state !== 'ready') {
      S.skips[state] = (S.skips[state] ?? 0) + 1;
      if (state === 'recording') S.recording ??= cid;
      if (state === 'no_script') S.noScript ??= cid;
      continue;
    }
    bad.push(...makeProblems(cid, r, db, cat));
    if (r.status === 200) { S.items.push({ id: cid, make: r.body.data, firstMs: ms }); note(`${cid} (${r.body.data.madeAs}): ${r.body.data.lines.length} lines, ${Math.round(ms)} ms${r.body.data.item?.approved ? ', approved' : ''}`); }
  }
  // None of the videos read comes from a recording: the newest one of the whole copy (the same rule: GET make says 'recording'), read only.
  for (const { id: cid } of S.recording ? [] : db.all('SELECT id FROM content_items ORDER BY created_at DESC')) {
    if (read.has(cid)) continue;
    const r = await api('GET', makeUrl(cid));
    if (r.status === 200 && r.body?.data?.state === 'recording') { S.recording = cid; break; }
  }
  if (!S.items.length) return skip(id, `no scripted video among the newest ${CAP_SCAN} (skipped by state: ${JSON.stringify(S.skips)})`);
  check(id, bad.length === 0, `${S.items.length} scripted videos read (cap ${CAP_ITEMS}); skipped by state ${JSON.stringify(S.skips)}; every answer has the { ok, data, error } envelope, the keys of make-state.js, ` +
    `lines equal to the script's scenes, and all ${cat.LOOK_KEYS.length} looks (${cat.LOOK_KEYS.join(', ')}) in looks, availability and every estimate row${problems(bad)}`);
}

// ---- c. timing: the warm median of GET make on the newest scripted item
async function timingCheck(S, id) {
  const it = S.items[0];
  if (!it) return skip(id, 'no scripted video to time');
  const { api, db } = S;
  await api('GET', makeUrl(it.id)); // warm-up
  const times = [];
  for (let i = 0; i < WARM_CALLS; i += 1) times.push((await timed(() => api('GET', makeUrl(it.id)))).ms);
  const warm = median(times);
  const types = db.all('SELECT type, COUNT(*) AS n FROM jobs GROUP BY type ORDER BY n DESC LIMIT 4').map((r) => `${r.type} ${r.n}`).join(', ');
  note(`calls (ms): ${times.map((t) => Math.round(t)).join(', ')}`);
  check(id, warm <= SLOW_MS, `${it.id}: warm median ${warm.toFixed(1)} ms of ${WARM_CALLS} calls after 1 warm-up (limit ${SLOW_MS} ms; over it means plan migration 37 or an index); ` +
    `cold first call of the run (${S.first.id}) ${Math.round(S.first.ms)} ms, first call on this item ${Math.round(it.firstMs)} ms (they include the PC reads); ${it.make.lines.length} lines; ` +
    `the copy has ${jobsOf(db)} jobs rows (${types || 'none'})`);
}

/** Hand-written SQL on the history tables: the rate of each finished run, per look (ms per shot-second; Paper drawing: ms per line). */
function handRates(db) {
  const rates = { screen: [], '3d': [], clip: [], riso: [] };
  const add = (look, ms, seconds) => { if (ms > 0 && seconds > 0) rates[look].push(ms / seconds); };
  const jobs = db.all("SELECT type, payload_json, result_json, (julianday(finished_at) - julianday(started_at)) * 86400000.0 AS ms FROM jobs WHERE status = 'succeeded' AND type IN ('shot.render', 'engine.reels') AND started_at IS NOT NULL AND finished_at IS NOT NULL");
  for (const j of jobs) {
    const payload = parse(j.payload_json);
    if (j.type === 'engine.reels') add('3d', j.ms, (payload?.range?.end ?? 0) - (payload?.range?.start ?? 0));
    else if (rates[payload?.look]) add(payload.look, j.ms, parse(j.result_json)?.seconds);
  }
  for (const r of db.all("SELECT tasks_json, (julianday(finished_at) - julianday(started_at)) * 86400000.0 AS ms FROM ai_clip_runs WHERE status = 'done' AND started_at IS NOT NULL AND finished_at IS NOT NULL")) {
    const tasks = parse(r.tasks_json);
    add('clip', r.ms, Array.isArray(tasks) ? tasks.reduce((sum, t) => sum + (t?.seconds > 0 ? t.seconds : 0), 0) : 0);
  }
  for (const r of db.all("SELECT result_json, (julianday(updated_at) - julianday(created_at)) * 86400000.0 AS ms FROM riso_steps WHERE kind = 'stills' AND status IN ('done', 'accepted')")) {
    const count = parse(r.result_json)?.count;
    if (Number.isInteger(count) && count > 0) add('riso', r.ms, count);
  }
  return rates;
}
const wholeMin = (ms) => Math.ceil(Number((ms / MS_MIN).toFixed(6)));

function lookEstimateProblems(look, rates, lines, rows) {
  const bad = [];
  for (const [i, row] of rows.entries()) {
    const e = row.byLook[look];
    const shot = look === 'riso' ? 1 : lines[i].end - lines[i].start;
    if (!rates.length) {
      if (e.basis !== 'none' || e.minutes !== null || e.label !== 'no history yet') bad.push(`${look}/${row.lineId}: no rows but "${e.label}" (${e.basis})`);
    } else if (!(shot > 0)) {
      if (e.minutes !== null) bad.push(`${look}/${row.lineId}: zero-length shot but ${e.minutes} min`);
    } else {
      const [lo, hi] = [wholeMin(Math.min(...rates) * shot), wholeMin(Math.max(...rates) * shot)];
      if (e.basis !== 'history' || !(e.minutes >= lo && e.minutes <= hi)) bad.push(`${look}/${row.lineId}: ${e.minutes} min (${e.basis}) outside ${lo}..${hi}`);
      if (!(e.samples > 0 && e.samples <= Math.min(KEEP, rates.length))) bad.push(`${look}/${row.lineId}: ${e.samples} samples for ${rates.length} rows`);
    }
  }
  return bad;
}

// ---- d. estimates: no history vs a real median, checked against the history tables by hand-written SQL
async function estimatesCheck(S, id) {
  const it = S.items[0];
  if (!it) return skip(id, 'no scripted video to estimate');
  const { api, db, cat } = S;
  const res = await api('GET', `${looksUrl(it.id)}/estimates`);
  const d = res.body?.data;
  const make = (await api('GET', makeUrl(it.id))).body.data;
  const bad = [];
  if (res.status !== 200 || res.body?.ok !== true || !Array.isArray(d?.lines)) return check(id, false, `GET estimates -> ${res.status} ${JSON.stringify(res.body)?.slice(0, 100)}`);
  if (d.lines.length !== make.lines.length) bad.push(`${d.lines.length} estimate rows for ${make.lines.length} lines`);
  if (!same(d, make.estimates)) bad.push('the estimates route and the make answer differ');
  const rates = handRates(db);
  const said = [];
  for (const look of cat.LOOK_KEYS) {
    if (['face', 'text'].includes(look)) {
      if (d.lines.some((r) => r.byLook[look]?.basis !== 'instant')) bad.push(`${look} is not instant`);
      said.push(`${look}: instant`);
      continue;
    }
    bad.push(...lookEstimateProblems(look, rates[look], make.lines, d.lines));
    const first = d.lines[0]?.byLook[look];
    said.push(`${look}: ${rates[look].length} history rows, ${rates[look].length ? `median ${median(rates[look].map((r) => r * (look === 'riso' ? 1 : make.lines[0].end - make.lines[0].start) / MS_MIN)).toFixed(2)} min for line 1, said "${first?.label}"` : `said "${first?.label}"`}`);
  }
  said.forEach((s) => note(s));
  check(id, bad.length === 0, `${it.id}: ${d.lines.length} lines, each with an estimate for all ${cat.LOOK_KEYS.length} looks; a look with no rows reads "no history yet", a look with rows has a median between the fastest and slowest row by hand-written SQL on jobs, ai_clip_runs and riso_steps${problems(bad)}`);
}

/** Undo the pick and compare what the screen shows with what it showed before the Mix. */
async function undoAndCompare(S, id, pickId, before) {
  const { api, db } = S;
  const bad = [];
  const done = await api('POST', `/api/ai-picks/${pickId}/undo?content=${enc(id)}`, {});
  const after = (await api('GET', makeUrl(id))).body.data.lines;
  if (done.status !== 200) bad.push(`undo -> ${done.status} ${done.body?.error?.message}`);
  if (!same(brief(after), brief(before.lines))) bad.push('after Undo the lines are not what they were');
  const rowsBack = same(rowsOf(db, id).map(({ rev, updated_at: t, ...r }) => r), before.rows.map(({ rev, updated_at: t, ...r }) => r));
  if (!rowsBack) bad.push('after Undo the line_looks rows differ (not counting rev and time)');
  return { bad, revsMoved: !same(rowsOf(db, id).map((r) => r.rev), before.rows.map((r) => r.rev)) };
}

/** Mix, Mix again, Undo, on one video. -> { id, madeAs, wrote, undone, approved, same, bad } */
async function mixOne(S, it) {
  const { api, db } = S;
  const id = it.id;
  const url = `${looksUrl(id)}/mix`;
  const bad = [];
  const madeAs = (await api('GET', looksUrl(id))).body?.data?.madeAs;
  const make = (await api('GET', makeUrl(id))).body.data;
  const before = { lines: make.lines, rows: rowsOf(db, id), picks: picksOf(db, id), snap: snapOf(db, id), jobs: jobsOf(db) };
  const one = await api('POST', url, { mode: 'mix', revs: revsOf(make.lines), versionId: make.versionId });
  const d1 = one.body?.data;
  if (one.status !== 201 || one.body?.ok !== true || !Array.isArray(d1?.lines) || !('pickId' in d1) || !('skipped' in d1) || !('notes' in d1)) return { id, madeAs, bad: [`Mix -> ${one.status} ${one.body?.error?.message ?? JSON.stringify(one.body)?.slice(0, 80)}`] };
  const ai = d1.lines.filter((l) => l.source === 'ai');
  if (d1.lines.length !== make.lines.length) bad.push(`Mix answered ${d1.lines.length} lines for ${make.lines.length}`);
  if (ai.some((l) => l.look === 'riso')) bad.push('the AI chose Paper drawing');
  if (madeAs === 'ai' && ai.some((l) => l.look === 'face')) bad.push('the AI chose face on a full AI video');
  if (picksOf(db, id) !== before.picks + (d1.pickId ? 1 : 0)) bad.push(`ai_picks went ${before.picks} -> ${picksOf(db, id)} for pickId ${d1.pickId}`);
  if (d1.pickId && db.get("SELECT kind FROM ai_picks WHERE id = ? AND content_id = ?", d1.pickId, id)?.kind !== 'look') bad.push(`pick ${d1.pickId} is not a look pick of this video`);
  const mid = { rows: rowsOf(db, id), picks: picksOf(db, id) };
  const two = await api('POST', url, { mode: 'mix', revs: revsOf(d1.lines), versionId: await versionOf(api, id) });
  const d2 = two.body?.data;
  if (two.status !== 201 || d2?.pickId !== null) bad.push(`second Mix -> ${two.status}, pickId ${d2?.pickId} (expected nothing new)`);
  if (!same(brief(d2?.lines ?? []), brief(d1.lines))) bad.push('second Mix gave other looks');
  if (!same(rowsOf(db, id), mid.rows) || picksOf(db, id) !== mid.picks) bad.push('second Mix wrote rows or picks');
  let revsMoved = false;
  if (d1.pickId) {
    const u = await undoAndCompare(S, id, d1.pickId, before);
    bad.push(...u.bad);
    revsMoved = u.revsMoved;
  }
  if (!same(snapOf(db, id), before.snap)) bad.push(`versions/approval changed: ${JSON.stringify(before.snap)} -> ${JSON.stringify(snapOf(db, id))}`);
  if (jobsOf(db) !== before.jobs) bad.push('a job row appeared');
  return { id, madeAs, wrote: Boolean(d1.pickId), undone: Boolean(d1.pickId) && !bad.some((b) => /Undo|undo/.test(b)), approved: Boolean(before.snap.approved), revsMoved, skipped: d1.skipped?.length ?? 0, bad: bad.map((b) => `${id}: ${b}`) };
}

// ---- e. Mix twice, then Undo (every scripted video read, on the copy)
async function mixCheck(S, id) {
  if (!S.items.length) return skip(id, 'no scripted video to mix');
  for (const it of S.items) {
    const r = await mixOne(S, it);
    S.mix.push(r);
    note(`${r.id} (${r.madeAs}): Mix wrote ${r.wrote ? 'one pick' : 'nothing new'}${r.wrote ? `, Undo ${r.undone ? 'put every line back' : 'FAILED'}${r.revsMoved ? ' (rev numbers moved on, looks equal)' : ''}` : ''}, skipped ${r.skipped ?? '?'}`);
  }
  const bad = S.mix.flatMap((r) => r.bad);
  const wrote = S.mix.filter((r) => r.wrote);
  check(id, bad.length === 0, `${S.mix.length} videos (${S.mix.filter((r) => r.madeAs === 'ai').length} full AI): Mix with the revs the screen saw -> 201; Mix again wrote nothing new and gave the same looks; the AI never chose Paper drawing, nor face on a full AI video; ` +
    `one ai_picks row per write (${wrote.length} writes); Undo put every line back on ${wrote.filter((r) => r.undone).length}/${wrote.length}; no job rows appeared${problems(bad)}`);
  if (!wrote.length) skip('e. Undo', 'no Mix wrote anything on the copy (every video already had looks), so there was nothing to undo');
}

// ---- f. approval: on approved videos Mix and Undo change no version, approval or approved version id
function approvalCheck(S, id) {
  const approved = S.mix.filter((r) => r.approved);
  if (!approved.length) return skip(id, `none of the ${S.mix.length} videos read has an approved version`);
  const bad = approved.flatMap((r) => r.bad.filter((b) => /versions\/approval/.test(b)));
  check(id, bad.length === 0, `${approved.length} approved videos (${approved.filter((r) => r.wrote).length} where Mix wrote and Undo ran): versions count, current and approved version id and active approvals are the same after Mix, Mix again and Undo${problems(bad)}`);
}

// ---- g. phone: Mix refused, reads allowed with canWrite false
async function phoneCheck(S, id) {
  const it = S.items[0];
  if (!it) return skip(id, 'no scripted video to try from the phone');
  const { api, phone, db } = S;
  const state = () => JSON.stringify([rowsOf(db, it.id), picksOf(db, it.id)]);
  const before = state();
  const mix = await phone('POST', `${looksUrl(it.id)}/mix`, { mode: 'mix', revs: revsOf(it.make.lines), versionId: await versionOf(api, it.id) });
  const [pMake, lMake, pEst] = [await phone('GET', makeUrl(it.id)), await api('GET', makeUrl(it.id)), await phone('GET', `${looksUrl(it.id)}/estimates`)];
  const e = mix.body?.error;
  const bad = [];
  if (mix.status !== 403 || !e?.message) bad.push(`phone POST mix -> ${mix.status} ${e?.code} "${e?.message}"`);
  if (pMake.status !== 200 || pMake.body?.data?.canWrite !== false) bad.push(`phone GET make -> ${pMake.status} canWrite ${pMake.body?.data?.canWrite}`);
  if (lMake.body?.data?.canWrite !== true) bad.push(`laptop GET make canWrite ${lMake.body?.data?.canWrite}`);
  if (pEst.status !== 200) bad.push(`phone GET estimates -> ${pEst.status}`);
  if (state() !== before) bad.push('the refused phone Mix changed rows or picks');
  check(id, bad.length === 0, `phone POST mix -> ${mix.status} ${e?.code} "${e?.message}"; phone GET make -> ${pMake.status} canWrite ${pMake.body?.data?.canWrite}; phone GET estimates -> ${pEst.status}; laptop canWrite ${lMake.body?.data?.canWrite}${problems(bad)}`);
}

// ---- h. every refused answer of this run reads plainly: no path, drive letter or stack
async function errorCheck(S, id) {
  const it = S.items[0];
  const mix = (cid, body) => S.api('POST', `${looksUrl(cid)}/mix`, body);
  await S.api('GET', makeUrl('cnt_does_not_exist'));
  await S.api('GET', `/api/content/a%5Cb/make`);
  if (it) {
    await mix(it.id, { mode: 'nope' });
    await mix(it.id, { mode: 'one' });
    await mix(it.id, { mode: 'mix', revs: { [it.make.lines[0].lineId]: 99999 }, versionId: await versionOf(S.api, it.id) }); // a stale line, not a stale version
    await mix(it.id, { mode: 'mix', revs: 'x' });
  }
  const refusals = [['recording video', S.recording], ['video with no script', S.noScript]];
  for (const [, cid] of refusals) if (cid) await mix(cid, { mode: 'mix' });
  const leaks = S.errors.filter((e) => /\b[A-Za-z]:[\\/]|\\|\n\s+at\s|node_modules|\.m?js:\d+|\/(?:Users|home)\//i.test(e.text));
  const bad = leaks.map((e) => `${e.where} ${e.status}: ${e.text.slice(0, 80)}`);
  if (S.errors.some((e) => !e.text)) bad.push('a refused answer has no message');
  const statuses = S.errors.reduce((o, e) => ({ ...o, [e.status]: (o[e.status] ?? 0) + 1 }), {});
  for (const [label, cid] of refusals) if (!cid) skip(`${id} (${label})`, `no ${label} among the videos read`);
  check(id, bad.length === 0 && S.errors.length > 0, `${S.errors.length} refused answers of this run read (by status ${JSON.stringify(statuses)}), ${leaks.length} with a path, drive letter or stack${problems(bad.slice(0, 3))}`);
}

let crashed = null;
try { await main(); } catch (err) { crashed = err; } finally { cleanup(); }
if (crashed) { console.error(`SETUP/CRASH: ${crashed.stack ?? crashed}`); process.exit(2); }
const count = (s) => results.filter((r) => r.status === s).length;
console.log(`\nacceptance: ${count('PASS')} pass, ${count('FAIL')} fail, ${count('SKIP')} skip; copy removed: ${!fs.existsSync(work)}`);
process.exit(count('FAIL') ? 1 : 0);
