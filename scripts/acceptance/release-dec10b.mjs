// Real-data acceptance for the 10 Dec PR 2 release (v5 Post screen behind ui=3), gate step 4.
//
// Runs the release code on a COPY of the live database (VACUUM INTO: the live file is opened read-only and never written).
// The copy is writable (a caption save is tried on it) and lives in its own folder under the app's .worktrees/suite-tmp-a,
// removed however the run ends (also on Ctrl-C). No network, no worker, no publishing; the app's data folder for this run is a
// throw-away folder too. The app's real route handlers answer over a local HTTP server bound to 127.0.0.1 on a free port.
//
//   node scripts/acceptance/release-dec10b.mjs
// Env: ASM_LIVE_DATA_DIR = the folder holding the live app.db (from a worktree set it to the main app's data folder),
//      ASM_ACCEPT_TMP = where the copy goes (default <main app>/.worktrees/suite-tmp-a).
// Exit: 0 all checks pass (SKIP is not a failure), 1 a check failed, 2 setup problem.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { makeCopyCleanup } from './db-copy.mjs';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const LIVE_DATA = path.resolve(process.env.ASM_LIVE_DATA_DIR ?? path.join(APP, 'data'));
const LIVE_DB = path.join(LIVE_DATA, 'app.db');
const BAD_TEXT = /\bundefined\b|\bNaN\b|\bnull\b|\[object Object\]/;

const results = [];
const report = (id, status, text) => {
  results.push({ id, status });
  console.log(`${status} ${id}: ${text}`);
};
const check = (id, ok, text) => report(id, ok ? 'PASS' : 'FAIL', text);
const skip = (id, text) => report(id, 'SKIP', text);
const setupFail = (msg) => { console.error(`SETUP: ${msg}`); process.exit(2); };
const mod = (p) => import(pathToFileURL(path.join(APP, p)).href);

// Child mode (check d): the cover files sit in the live media folder, which the app reaches only through its data folder, so
// this child runs with ASM_DATA_DIR = the live folder and ONLY reads: the database is the copy opened read-only, the one route
// called is GET /api/renders/:id/covers (it lists files), nothing is logged or written. Prints one JSON line.
if (process.argv[2] === '--covers') {
  const ro = new DatabaseSync(process.argv[3], { readOnly: true });
  const db = { get: (sql, ...p) => ro.prepare(sql).get(...p), all: (sql, ...p) => ro.prepare(sql).all(...p) };
  const { api, close } = await serve(db, {}, ['covers']);
  const out = [];
  try {
    const renders = db.all(`SELECT r.id FROM content_items c JOIN renders r ON r.id = (SELECT x.id FROM renders x WHERE x.version_id = c.current_version_id AND x.status = 'succeeded' AND x.dir IS NOT NULL ORDER BY x.created_at DESC LIMIT 1) ORDER BY c.updated_at DESC LIMIT 200`);
    for (const { id } of renders) out.push({ id, ...(await api('GET', `/api/renders/${encodeURIComponent(id)}/covers`)) });
  } finally { await close(); ro.close(); }
  console.log(JSON.stringify(out));
  process.exit(0);
}

if (!fs.existsSync(LIVE_DB)) setupFail(`no live database at ${LIVE_DB} (set ASM_LIVE_DATA_DIR to the folder that holds app.db)`);

const tmpBase = process.env.ASM_ACCEPT_TMP ?? path.resolve(APP, '..', '..', '.worktrees', 'suite-tmp-a');
fs.mkdirSync(tmpBase, { recursive: true });
const work = fs.mkdtempSync(path.join(tmpBase, 'accept-dec10b-'));
const cleanup = makeCopyCleanup(work);
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { cleanup(); process.exit(130); });
const dataDir = path.join(work, 'data');
fs.mkdirSync(dataDir);
process.env.ASM_DATA_DIR = dataDir;
process.env.ASM_NO_WORKER = '1';
const copyFile = path.join(work, 'copy.db');

const counts = (db) => Object.fromEntries(['content_items', 'content_versions', 'renders', 'approvals', 'posts'].map((t) => [t, db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n]));

/** The app's own handlers on 127.0.0.1:<free port>; returns { api(method, path, body) -> { status, body }, close }. */
async function serve(db, settings, which = ['content', 'growth']) {
  const { createRouter, fail, send } = await mod('src/web/http.js');
  const router = createRouter();
  const ctx = { db, getSettings: () => settings, secrets: {}, port: 0 };
  if (which.includes('content')) (await mod('src/web/api-content.js')).registerContent(router, ctx);
  if (which.includes('growth')) (await mod('src/web/api-growth.js')).registerGrowth(router, ctx);
  if (which.includes('covers')) (await mod('src/web/api-covers.js')).registerCovers(router, ctx);
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      const match = router.match(req.method, url.pathname);
      if (match) return await match.handler(req, res, match.params, url);
      return send(res, 404, 'not found');
    } catch (err) { fail(res, err); }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const api = async (method, p, body) => {
    const r = await fetch(`${base}${p}`, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    let j = null;
    try { j = await r.json(); } catch { /* a non-JSON answer: body stays null */ }
    return { status: r.status, body: j };
  };
  const close = () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); });
  return { api, close };
}

const texts = (o) => JSON.stringify(o, (k, v) => (k === 'body' || k === 'pkg' ? undefined : v));

async function main() {
  const live = new DatabaseSync(LIVE_DB, { readOnly: true });
  try { live.exec(`VACUUM INTO '${copyFile.replace(/'/g, "''")}'`); } catch (err) { setupFail(`could not copy the live database: ${err.message}`); } finally { live.close(); }

  // ---- a. no new migration in this release: the copy opens with the same schema and the same rows
  const raw = new DatabaseSync(copyFile);
  const before = counts(raw);
  const versionBefore = raw.prepare('SELECT MAX(version) AS v FROM schema_migrations').get().v;
  raw.close();
  const { openDatabase } = await mod('src/db/database.js');
  const db = openDatabase(copyFile);
  const after = counts(db.raw);
  const versionAfter = db.get('SELECT MAX(version) AS v FROM schema_migrations').v;
  const same = Object.keys(before).every((k) => before[k] === after[k]);
  check('a. schema', versionAfter === versionBefore && same, `schema ${versionBefore} -> ${versionAfter}, rows ${JSON.stringify(after)} unchanged: ${same}`);

  const { loadSettings } = await mod('src/core/settings.js');
  const { settings } = loadSettings(db);
  const { api, close } = await serve(db, settings);
  try {
    await postChecks(db, settings, api);
  } finally { await close(); }
  db.close();
}

async function postChecks(db, settings, api) {
  const v5 = (p) => import(pathToFileURL(path.join(APP, 'public', 'v5', ...p.split('/'))).href);
  const { fromDetail, headLine } = await v5('features/post/post.data.js');
  const { platformRows, mainAction, whenLabel } = await v5('features/post/post.model.js');
  const { coverChoices, COVER_LIMIT } = await v5('features/post/cover.model.js');

  // ---- b. the Post route is wired in the v5 router
  const routesSrc = fs.readFileSync(path.join(APP, 'public', 'v5', 'core', 'routes.js'), 'utf8');
  check('b. route', /post:\s*\(\)\s*=>\s*import\('\.\.\/features\/post\/post\.route\.js'\)/.test(routesSrc) && fs.existsSync(path.join(APP, 'public', 'v5', 'features', 'post', 'post.route.js')),
    'public/v5/core/routes.js loads features/post/post.route.js');

  // ---- c. the Post model for every video, from the real API answers
  const postsAns = await api('GET', '/api/posts');
  const posts = postsAns.body?.data ?? [];
  const ids = db.all("SELECT id FROM content_items WHERE state != 'cancelled' ORDER BY updated_at DESC").map((r) => r.id);
  const connected = { instagram: { status: 'connected' }, youtube: { status: 'connected' }, facebook: { status: 'connected' } };
  const now = Date.now();
  const tally = { http: 0, rows: 0, noReason: 0, badText: 0, withApproval: 0, ready: 0, blockedWithReason: 0, slotLabel: 0, noVersion: 0 };
  const firstBad = [];
  for (const id of ids) {
    const d = await api('GET', `/api/content/${encodeURIComponent(id)}`);
    if (d.status !== 200 || !d.body?.ok) { tally.http += 1; if (firstBad.length < 3) firstBad.push(`${id}: HTTP ${d.status}`); continue; }
    const m = fromDetail({ detail: d.body.data, accounts: null, settings, posts, now });
    if (!m.versionId) tally.noVersion += 1;
    for (const accounts of [null, connected]) {
      const rows = platformRows({ ...m.rowsInput, accounts });
      if (rows.length !== 3) tally.rows += 1;
      if (rows.some((r) => !r.canPost && !r.reason)) tally.noReason += 1;
      const main = mainAction({ rows, choice: 'slot', slot: m.slot, tz: m.tz, now, approvalId: m.approvalId });
      const shown = texts({ rows, head: headLine(rows), main, title: m.title });
      if (BAD_TEXT.test(shown.replace(/"(fix|reason|body|lang|renderId|approvalId|versionId|videoUrl|posterUrl)":null/g, ''))) {
        tally.badText += 1;
        if (firstBad.length < 3) firstBad.push(`${id}: ${shown.slice(0, 160)}`);
      }
      if (accounts) {
        if (m.approvalId) tally.withApproval += 1;
        if (!main.disabled) tally.ready += 1;
        else if (main.reason) tally.blockedWithReason += 1;
        if (m.slot?.date && whenLabel(m.slot, { now, tz: m.tz })) tally.slotLabel += 1;
      }
    }
  }
  const blockedSilent = ids.length - tally.http - tally.ready - tally.blockedWithReason;
  check('c. post model', postsAns.status === 200 && tally.http === 0 && tally.rows === 0 && tally.noReason === 0 && tally.badText === 0 && blockedSilent === 0,
    `${ids.length} videos: HTTP errors ${tally.http}, wrong row count ${tally.rows}, Off rows without a reason ${tally.noReason}, undefined/NaN/null in shown text ${tally.badText}; ` +
    `with all accounts connected: ${tally.withApproval} have a current OK, ${tally.ready} main button on, ${tally.blockedWithReason} off with a reason, ${blockedSilent} off without one; ` +
    `${tally.slotLabel} slot labels; ${tally.noVersion} without a version${firstBad.length ? `; first problems: ${firstBad.join(' | ')}` : ''}`);

  // ---- d. covers: chosenBy is 'ai' | 'owner' | null and agrees with chosen (read-only child: see the top of the file)
  const child = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', fileURLToPath(import.meta.url), '--covers', copyFile],
    { encoding: 'utf8', cwd: APP, env: { ...process.env, ASM_DATA_DIR: LIVE_DATA, ASM_NO_WORKER: '1' }, maxBuffer: 64 * 1024 * 1024 });
  let renders = [];
  try { renders = JSON.parse(child.stdout.trim().split('\n').pop()); } catch { check('d. covers', false, `the read-only child failed: exit ${child.status} ${child.stderr.slice(0, 300)}`); }
  const by = { ai: 0, owner: 0, none: 0 };
  let coverBad = 0;
  let coverHttp = 0;
  let overLimit = 0;
  let withRuns = 0;
  for (const c of renders) {
    const { id } = c;
    if (c.status !== 200) { coverHttp += 1; if (coverHttp === 1) console.log(`   first covers error (${id}): ${c.status} ${JSON.stringify(c.body?.error ?? c.body)}`); continue; }
    const a = c.body.data;
    if (a.runs?.length) withRuns += 1;
    if (!['ai', 'owner', null].includes(a.chosenBy) || (a.chosen == null && a.chosenBy != null)) coverBad += 1;
    by[a.chosenBy ?? 'none'] += 1;
    if (coverChoices(a).length > COVER_LIMIT) overLimit += 1;
  }
  if (!renders.length) skip('d. covers', 'no render of a current version in the copy');
  else check('d. covers', coverHttp === 0 && coverBad === 0 && overLimit === 0,
    `${renders.length} renders (${withRuns} with cover runs): chosenBy ai ${by.ai}, owner ${by.owner}, none ${by.none}; inconsistent ${coverBad}, HTTP errors ${coverHttp}, more than ${COVER_LIMIT} choices ${overLimit}`);

  // ---- e. caption save from a stale copy: 409 version_stale, nothing saved; from the current copy: saved (on the COPY)
  const item = db.get(`SELECT c.id, c.current_version_id AS cur, (SELECT v.id FROM content_versions v WHERE v.content_id = c.id AND v.id != c.current_version_id ORDER BY v.version_no DESC LIMIT 1) AS old
    FROM content_items c WHERE c.state != 'cancelled' AND c.current_version_id IS NOT NULL
    AND (SELECT COUNT(*) FROM content_versions v WHERE v.content_id = c.id) >= 2 ORDER BY c.updated_at DESC LIMIT 1`);
  if (!item) { skip('e. package 409', 'no video with two versions in the copy'); return; }
  const n = () => db.get('SELECT COUNT(*) AS n FROM content_versions WHERE content_id = ?', item.id).n;
  const detail = (await api('GET', `/api/content/${encodeURIComponent(item.id)}`)).body.data;
  const pkg = detail.version.package;
  const edited = { ...pkg, platforms: { ...pkg.platforms, instagram: { ...pkg.platforms.instagram, caption: `${pkg.platforms.instagram?.caption ?? ''} (acceptance)` } } };
  const v0 = n();
  const stale = await api('PUT', `/api/content/${encodeURIComponent(item.id)}/package`, { package: edited, note: 'acceptance stale', expectedVersionId: item.old });
  const v1 = n();
  const fresh = await api('PUT', `/api/content/${encodeURIComponent(item.id)}/package`, { package: edited, note: 'acceptance current', expectedVersionId: item.cur });
  const v2 = n();
  const msg = String(stale.body?.error?.message ?? '');
  check('e. package 409', stale.status === 409 && stale.body?.error?.code === 'version_stale' && msg && !BAD_TEXT.test(msg) && v1 === v0 && fresh.status === 200 && v2 === v0 + 1,
    `video ${item.id}: stale save -> ${stale.status} ${stale.body?.error?.code} "${msg}", versions ${v0} -> ${v1}; current save -> ${fresh.status}, versions -> ${v2}${fresh.status !== 200 ? ` (${JSON.stringify(fresh.body?.error)})` : ''}`);
}

let crashed = null;
try { await main(); } catch (err) { crashed = err; } finally { cleanup(); }
if (crashed) { console.error(`SETUP/CRASH: ${crashed.stack ?? crashed}`); process.exit(2); }
const failed = results.filter((r) => r.status === 'FAIL').length;
console.log(`\n${results.filter((r) => r.status === 'PASS').length} pass, ${failed} fail, ${results.filter((r) => r.status === 'SKIP').length} skip; copy removed: ${!fs.existsSync(work)}`);
process.exit(failed ? 1 : 0);
