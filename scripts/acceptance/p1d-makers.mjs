// Real-data acceptance for the P1D D5-D7 shot makers (AI clip, Paper drawing, 3D), plan PR D5/D6/D7 "verify".
//
// Runs the release code on a COPY of the live database (VACUUM INTO: the live file is opened read-only, never written; a size, mtime and
// sha256 of it are taken before and after and the run FAILS when they differ). The copy is writable (looks are picked, shots are queued, one
// apply adds a version), lives in its own folder and is removed however the run ends (also on Ctrl-C). The data folder and the reels
// folder of this run are inside that folder, so every upload, spec file and clip is throw-away too. The app's real route handlers answer on
// 127.0.0.1 (a free port, never the app's own) behind the app's own guard (createGuard: session cookie, CSRF token, phone refusal); like
// src/server.js the handler sets req.viaPhone from what the guard answers.
// NO worker runs and NO job is ever run: every job the checks queue (engine.reels, aiclips.dispatch, riso.from_content, content.render)
// stays queued in the copy. No Kaggle, no network, no render, no browser, nothing published. The Kaggle token of the AI clip checks is a FAKE
// string held by a fake secrets store (never sent anywhere: nothing dispatches); the real secrets folder is never read.
// The settings of the copy are changed in memory only (3D reels and Paper drawing on) and a throw-away Paper pack marker is written into the
// throw-away data folder. The PC checks (C: space, D: drive, Kaggle week, 3D tools) are read as they are for check b; for checks c to f they
// are ASSUMED ready (the makers' own logic is what is checked, not whether this PC is free right now); the real answers are printed as notes.
//   node scripts/acceptance/p1d-makers.mjs
// Env: ASM_LIVE_DATA_DIR = folder holding the live app.db (default: this checkout's data/, else the main app's data/),
//      ASM_ACCEPT_TMP = where the work folder goes (default <main app>/.worktrees/suite-tmp-r),
//      ASM_EXPECT_LATEST = the migration number this release must end at (default 35: no new migration in this release).
// Exit: 0 all checks pass (SKIP is not a failure), 1 a check failed, 2 setup problem.
import crypto from 'node:crypto';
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
const CAP_POOL = 60; // scripted videos read (candidates for checks c to f)
const CAP_B = 30; // of them, the ones check b reads
const CAP_SCAN = 250; // videos looked at to find them
const MIN_FREE_MB = 1300; // free space on the drive of the work folder below which nothing is started
const EXPECT_LATEST = Number(process.env.ASM_EXPECT_LATEST ?? 35);
const KNOWN_STATES = Object.freeze(['none', 'queued', 'making', 'paused', 'ready', 'failed', 'gone']);
const LOCKED = Object.freeze(['approved', 'scheduled', 'uploading', 'published']);
const FAKE_TOKEN = 'FAKE-TOKEN-NOT-A-REAL-KAGGLE-KEY';
const TOKEN_KEY = 'kaggle_api_token'; // accounts.js ACCOUNT_SLOTS[1]
const ONE_AT_A_TIME = 'One AI clip is made at a time for this video. It starts when the one being made is done.'; // adapters/clip.js
const GOOD_SHOT = 'A person sits at a wooden desk and types on a laptop in a bright room.';
const URL_SHOT = 'A person opens the website https://example.com on a laptop in a bright room.';
const LEAK = /\b[A-Za-z]:[\\/]|\\|\n\s+at\s|node_modules|\.m?js:\d+|\/(?:Users|home)\//i;

const results = [];
const report = (id, status, text) => { results.push({ id, status }); console.log(`${status} ${id}: ${text}`); };
const check = (id, ok, text) => report(id, ok ? 'PASS' : 'FAIL', text);
const skip = (id, text) => report(id, 'SKIP', text);
const note = (text) => console.log(`  ${text}`);
const setupFail = (msg) => { console.error(`SETUP: ${msg}`); process.exit(2); };
const mod = (p) => import(pathToFileURL(path.join(APP, p)).href);
/** Runs one check; a throw is that check's FAIL (the others still run). */
const guarded = async (id, fn) => { try { await fn(); } catch (err) { check(id, false, `crashed: ${err?.stack ?? err}`); } };
const problems = (bad) => (bad.length ? `; PROBLEMS: ${bad.slice(0, 8).join('; ')}${bad.length > 8 ? `; and ${bad.length - 8} more` : ''}` : '');
const enc = encodeURIComponent;
const parse = (text) => { try { return JSON.parse(text); } catch { return null; } };
const makeUrl = (id) => `/api/content/${enc(id)}/make`;
const looksUrl = (id) => `/api/content/${enc(id)}/looks`;
const shotUrl = (id, lineId, tail) => `/api/content/${enc(id)}/shots/${enc(lineId)}/${tail}`;
const errOf = (res) => `${res.status} ${res.body?.error?.code ?? '-'} "${res.body?.error?.message ?? ''}"`;
const revsOf = (lines) => Object.fromEntries(lines.map((l) => [l.lineId, l.rev]));
const fold = (s) => (process.platform === 'win32' ? String(s).toLowerCase() : String(s));
const detailTexts = (details) => (Array.isArray(details) ? details.flatMap((d) => [d?.path, d?.message].filter((x) => typeof x === 'string' && x)) : []);
const stringsOf = (v, out = []) => {
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => stringsOf(x, out));
  else if (v && typeof v === 'object') Object.values(v).forEach((x) => stringsOf(x, out));
  return out;
};

// ---- the live database is only fingerprinted (read-only), before and after
async function fingerprint(file) {
  const st = fs.statSync(file);
  const sha256 = await new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(file).on('data', (c) => h.update(c)).on('end', () => resolve(h.digest('hex'))).on('error', reject);
  });
  return { size: st.size, mtimeMs: st.mtimeMs, sha256 };
}
const fingerText = (f) => `${f.size} bytes, mtime ${new Date(f.mtimeMs).toISOString()}, sha256 ${f.sha256.slice(0, 16)}...`;
function liveAppRunning() {
  try {
    const pid = Number(fs.readFileSync(path.join(LIVE_DATA, 'app.pid'), 'utf8').trim());
    if (!Number.isInteger(pid) || pid < 1) return null;
    process.kill(pid, 0);
    return pid;
  } catch {
    return null;
  }
}

if (!fs.existsSync(LIVE_DB)) setupFail(`no live database at ${LIVE_DB} (set ASM_LIVE_DATA_DIR to the folder that holds app.db)`);
const tmpBase = path.resolve(process.env.ASM_ACCEPT_TMP ?? path.join(MAIN_APP, '.worktrees', 'suite-tmp-r'));
fs.mkdirSync(tmpBase, { recursive: true });
const freeMb = () => { const st = fs.statfsSync(tmpBase); return Number(st.bavail) * Number(st.bsize) / (1024 * 1024); };
const startFree = freeMb();
if (startFree < MIN_FREE_MB) setupFail(`only ${Math.round(startFree)} MB free on the drive of ${tmpBase}; this run needs ${MIN_FREE_MB} MB. Nothing was started.`);
const liveBefore = await fingerprint(LIVE_DB);
const work = fs.mkdtempSync(path.join(tmpBase, 'accept-p1d-makers-'));
const cleanup = makeCopyCleanup(work);
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { cleanup(); process.exit(130); });
const dataDir = path.join(work, 'data');
const reelsRoot = path.join(work, 'reels');
fs.mkdirSync(dataDir);
fs.mkdirSync(reelsRoot);
process.env.ASM_DATA_DIR = dataDir; // before any app module is imported (src/config.js reads it once)
process.env.ASM_REELS_PROJECTS_ROOT = reelsRoot; // the 3D specs and the Paper pictures live here, never in the real reels folder
process.env.ASM_NO_WORKER = '1';
const copyFile = path.join(work, 'copy.db');

const QUIET = Object.freeze({ info() {}, warn() {}, error() {}, debug() {} });
/** What the PC is taken to be: 'real' (settings and the PC as they are), 'enabled' (3D, Paper and a fake clip token on, the PC read as it is), 'assumed' (the PC checks all ready). */
const pc = { mode: 'real', real: null, enabled: null };
const clock = { t: Date.now() }; // the caches of the PC reads (a minute) are skipped by moving this clock when the mode changes
const FORCED_OK = Object.freeze(['disk', 'drive-d', 'drive', 'kaggle']);
const FAKE_SECRETS = Object.freeze({ has: (key) => pc.mode !== 'real' && key === TOKEN_KEY, get: async (key) => (pc.mode !== 'real' && key === TOKEN_KEY ? FAKE_TOKEN : null) });

function setMode(mode) {
  pc.mode = mode;
  clock.t += 120_000;
  if (mode === 'assumed') { // the Paper pack marker the app reads (getActivePack): only the name of a pack, in the throw-away data folder
    const dir = path.join(dataDir, 'riso-engine');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'active.json'), JSON.stringify({ sha12: '0123456789ab', activatedAt: new Date().toISOString() }));
  }
}

/** The app's own handlers behind the app's own guard on 127.0.0.1:<free port>. `errors` keeps every refused answer's text. */
async function serve(db) {
  const { createRouter, createGuard, fail, send } = await mod('src/web/http.js');
  const { SESSION_COOKIE } = await mod('src/web/session.js');
  const { defaultReaders } = await mod('src/looks/make-signals.js');
  (await mod('src/config.js')).ensureDataDirs(); // as the app does at start
  const router = createRouter();
  const getSettings = () => (pc.mode === 'real' ? pc.real : pc.enabled);
  const ctx = { db, getSettings, secrets: FAKE_SECRETS, port: 0, log: QUIET };
  (await mod('src/web/api-looks.js')).registerLooks(router, ctx);
  const realChecks = (await mod('src/web/api-preflight.js')).registerPreflight(router, ctx, { now: () => clock.t });
  const checks = () => {
    const list = realChecks();
    if (pc.mode !== 'assumed' || !Array.isArray(list)) return list;
    return [...list.filter((c) => !FORCED_OK.includes(c?.id)), ...FORCED_OK.map((id) => ({ id, ok: true, level: 'ok', message: '', fix: '' }))];
  };
  const deps = {
    engineMissing: (c) => (pc.mode === 'assumed' ? [] : defaultReaders.engineMissing(c)),
    kaggleOver: (c) => (pc.mode === 'assumed' ? false : defaultReaders.kaggleOver(c)),
    hasBrowser: (c) => (pc.mode === 'assumed' ? true : defaultReaders.hasBrowser(c)),
  };
  const looksMake = (await mod('src/web/api-looks-make.js')).registerLooksMake(router, ctx, { checks, deps, now: () => clock.t });
  (await mod('src/web/api-shots-make.js')).registerShotsMake(router, ctx, looksMake); // as src/server.js does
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
  /** -> { status, headers, bytes (Buffer), body (the parsed JSON envelope, or null for a file) } */
  const call = (method, p, { body, headers = {}, laptop = true } = {}) => new Promise((resolve, reject) => {
    const payload = body === undefined ? null : JSON.stringify(body);
    const h = { ...(laptop ? { cookie: `${SESSION_COOKIE}=${sessionKey}`, 'x-csrf-token': csrfToken } : {}), ...(payload ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) } : {}), ...headers };
    const req = http.request({ host: '127.0.0.1', port, method, path: p, headers: h }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const bytes = Buffer.concat(chunks);
        const j = String(res.headers['content-type'] ?? '').includes('json') ? parse(bytes.toString('utf8')) : null;
        if (j?.ok === false) errors.push({ status: res.statusCode, where: `${method} ${p.split('?')[0]}`, text: [j.error?.message, j.error?.hint, ...detailTexts(j.error?.details)].filter(Boolean).join(' | ') });
        resolve({ status: res.statusCode, headers: res.headers, bytes, body: j });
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
  return { versions: raw.prepare('SELECT version FROM schema_migrations ORDER BY version').all().map((r) => r.version) };
}
const migrationsText = (s) => `${s.versions.length}/${Math.max(...s.versions)}`;

// ---- reads of the copy
const snapOf = (db, cid) => ({
  versions: db.get('SELECT COUNT(*) AS n FROM content_versions WHERE content_id = ?', cid).n,
  current: db.get('SELECT current_version_id AS v FROM content_items WHERE id = ?', cid).v,
  approved: db.get('SELECT approved_version_id AS v FROM content_items WHERE id = ?', cid).v,
  active: db.get("SELECT COUNT(*) AS n FROM approvals WHERE content_id = ? AND decision = 'approved' AND revoked_at IS NULL", cid).n,
});
const diffSnap = (db, cid, was) => {
  const now = snapOf(db, cid);
  return Object.keys(was).filter((k) => was[k] !== now[k]).map((k) => `${cid}: ${k} ${was[k]} -> ${now[k]}`);
};
const totalsOf = (db) => ({
  jobs: db.get('SELECT COUNT(*) AS n FROM jobs').n,
  versions: db.get('SELECT COUNT(*) AS n FROM content_versions').n,
  approvals: db.get("SELECT COUNT(*) AS n FROM approvals WHERE decision = 'approved' AND revoked_at IS NULL").n,
});
const jobIds = (db) => new Set(db.all('SELECT id FROM jobs').map((r) => r.id));
const newJobs = (db, was) => db.all('SELECT id, type, status, payload_json FROM jobs ORDER BY created_at, id').filter((j) => !was.has(j.id));
const countType = (jobs, type) => jobs.filter((j) => j.type === type).length;
const activeEngine = (db) => db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'engine.reels' AND status IN ('queued', 'running', 'paused')").n;
const postsSig = (db, exceptId) => JSON.stringify(db.all('SELECT * FROM posts WHERE content_id != ? ORDER BY id', exceptId));
const postCount = (db, id) => db.get('SELECT COUNT(*) AS n FROM posts WHERE content_id = ?', id).n;
const shotOf = (make, lineId) => (make?.shots ?? []).find((s) => s.lineId === lineId) ?? null;
const runsOf = (db, id) => db.all('SELECT * FROM ai_clip_runs WHERE content_id = ? ORDER BY created_at, id', id);
const stepsOf = (db, versionId) => db.all("SELECT * FROM riso_steps WHERE kind = 'stills' AND input_key = ?", `content:${versionId}`);

async function main() {
  const live = new DatabaseSync(LIVE_DB, { readOnly: true });
  try { live.exec(`VACUUM INTO '${copyFile.replace(/'/g, "''")}'`); } catch (err) { setupFail(`could not copy the live database: ${err.message}`); } finally { live.close(); }
  const raw = new DatabaseSync(copyFile);
  const before = schemaOf(raw);
  raw.close();
  const { openDatabase } = await mod('src/db/database.js');
  const { migrations } = await mod('src/db/migrations.js');
  const db = openDatabase(copyFile);
  const after = schemaOf(db.raw);
  const { loadSettings } = await mod('src/core/settings.js');
  const { settings } = loadSettings(db);
  pc.real = settings;
  pc.enabled = { ...settings, engineReels: { ...settings.engineReels, enabled: true }, risoReels: { ...settings.risoReels, enabled: true } }; // in memory only
  const srv = await serve(db);
  const S = {
    db, ...srv, before, after, migrations, pool: [], skips: {}, snaps: {}, used: new Set(), touched: new Set(), totals: totalsOf(db), jobs0: jobIds(db),
    posts0: null, fillers: 0, riso: null, clips: null, applied: null,
    currentVersion: (await mod('src/content/store.js')).currentVersion,
    starterShot: (await mod('src/cloud/ai-clips-rules.js')).starterShot,
    enqueueEngineJob: (await mod('src/jobs/engine-reels-enqueue.js')).enqueueEngineJob,
    maxActive: (await mod('src/jobs/engine-reels-enqueue.js')).MAX_ACTIVE_JOBS,
    disclosure: (await mod('src/web/engine-reels-support.js')).DISCLOSURE,
    uploads: (await mod('src/config.js')).paths.uploads,
  };
  const postsBefore = db.all('SELECT * FROM posts ORDER BY id'); // taken now: the comparison in check g is against this
  S.posts0 = (exceptId) => JSON.stringify(postsBefore.filter((p) => p.content_id !== exceptId));
  S.allPosts0 = JSON.stringify(postsBefore);
  const run = (id, fn) => guarded(id, () => fn(S, id));
  try {
    await loadPool(S);
    await run('a. migrations', migrationCheck);
    await run('b. make read', makeReadCheck);
    setMode('assumed');
    await run('c0. 3D too long flag', longThreeDCheck);
    await run('c. 3D', threeDCheck);
    await run('d. Paper drawing', paperCheck);
    await run('e. AI clip', clipCheck);
    await run('f. Next: Post', applyCheck);
    await run('g. nothing else moved', restCheck);
    await run('g. plain refusals', plainCheck);
  } finally { await srv.close(); }
  db.close();
}

/** The newest scripted videos (state ready) with their GET make answers, and a snapshot of each one's versions and approvals. */
async function loadPool(S) {
  const { db, api } = S;
  for (const { id } of db.all('SELECT id FROM content_items ORDER BY created_at DESC LIMIT ?', CAP_SCAN)) {
    if (S.pool.length >= CAP_POOL) break;
    const r = await api('GET', makeUrl(id));
    const state = r.body?.data?.state;
    if (r.status !== 200) { S.skips[`http ${r.status}`] = (S.skips[`http ${r.status}`] ?? 0) + 1; continue; }
    if (state !== 'ready') { S.skips[state] = (S.skips[state] ?? 0) + 1; continue; }
    S.pool.push({ id, make: r.body.data });
    S.snaps[id] = snapOf(db, id);
  }
}

// ---- a. migrations: the release adds none
function migrationCheck(S, id) {
  const { before, after, migrations, totals } = S;
  const applied = after.versions.filter((v) => !before.versions.includes(v));
  const inCode = `${migrations.length}/${Math.max(...migrations.map((m) => m.version))}`;
  const latest = Math.max(...after.versions);
  const bad = [];
  if (applied.length) bad.push(`opening the copy with this code applied ${JSON.stringify(applied)}`);
  if (migrationsText(after) !== migrationsText(before)) bad.push(`copy ${migrationsText(before)} -> ${migrationsText(after)} after opening`);
  if (migrationsText(after) !== inCode) bad.push(`after opening ${migrationsText(after)} but the code has ${inCode}`);
  if (latest !== EXPECT_LATEST) bad.push(`latest migration ${latest}, expected ${EXPECT_LATEST}`);
  if (!S.pool.length) bad.push(`no scripted video among the newest ${CAP_SCAN} (skipped by state: ${JSON.stringify(S.skips)})`);
  check(id, bad.length === 0, `live copy (count/latest) ${migrationsText(before)}; after opening with this code ${migrationsText(after)}; in the code ${inCode}; expected latest ${EXPECT_LATEST}; applied now ${applied.length ? JSON.stringify(applied) : 'none'}; ` +
    `before the checks: ${totals.jobs} jobs, ${totals.versions} content_versions, ${totals.approvals} active approvals; ${S.pool.length} scripted videos found (cap ${CAP_POOL}), skipped by state ${JSON.stringify(S.skips)}${problems(bad)}`);
}

// ---- b. the Make read: every shot a known state, every unavailable maker says why and what to do, no path, the phone reads it too
async function makeReadCheck(S, id) {
  const { api, phone, db } = S;
  const bad = [];
  const reasons = {};
  const states = {};
  let hinglish = 0;
  let phoneOk = 0;
  const items = S.pool.slice(0, CAP_B);
  for (const it of items) {
    const r = await api('GET', makeUrl(it.id));
    const d = r.body?.data;
    if (r.status !== 200 || r.body?.ok !== true) { bad.push(`${it.id}: GET make -> ${errOf(r)}`); continue; }
    if (db.get('SELECT language FROM content_items WHERE id = ?', it.id)?.language === 'hinglish') hinglish += 1;
    for (const s of d.shots) {
      states[s.state] = (states[s.state] ?? 0) + 1;
      if (!KNOWN_STATES.includes(s.state)) bad.push(`${it.id} line ${s.lineId}: unknown state "${s.state}"`);
    }
    for (const look of ['3d', 'riso', 'clip']) {
      const a = d.availability?.[look];
      if (!a) { bad.push(`${it.id}: no availability for ${look}`); continue; }
      if (a.available === true) continue;
      const key = `${look} ${a.available === false ? 'unavailable' : 'not checked'}: ${a.reason} | ${a.fix}`;
      reasons[key] = (reasons[key] ?? 0) + 1;
      if (typeof a.reason !== 'string' || !a.reason.trim() || typeof a.fix !== 'string' || !a.fix.trim()) bad.push(`${it.id}: ${look} has no reason/fix (${JSON.stringify(a)})`);
    }
    const texts = stringsOf({ availability: d.availability, shots: d.shots, queue: d.queue, voice: d.voice });
    const leak = texts.find((t) => LEAK.test(t));
    if (leak) bad.push(`${it.id}: a path-like text "${leak.slice(0, 60)}"`);
    const p = await phone('GET', makeUrl(it.id));
    if (p.status === 200 && p.body?.ok === true && p.body.data?.canWrite === false) phoneOk += 1;
    else bad.push(`${it.id}: phone GET make -> ${errOf(p)} canWrite ${p.body?.data?.canWrite}`);
  }
  if (!items.length) bad.push('no scripted video to read');
  note(`b. reasons the three makers gave (settings as saved in the copy, no token, the PC as it is): ${JSON.stringify(reasons)}`);
  setMode('enabled');
  const probe = items[0] ? (await api('GET', makeUrl(items[0].id))).body?.data?.availability : null;
  note(`b. with 3D and Paper on and a fake clip token, the PC read as it really is now, first video: ${JSON.stringify(Object.fromEntries(['3d', 'riso', 'clip'].map((k) => [k, probe?.[k]?.available === true ? 'ready' : `${probe?.[k]?.available}: ${probe?.[k]?.reason} | ${probe?.[k]?.fix}`])))}`);
  check(id, bad.length === 0 && items.length > 0, `${items.length} scripted videos: GET make 200 for ${items.length - bad.filter((b) => b.includes('GET make')).length}; shot states ${JSON.stringify(states)} (all known); ` +
    `each of 3d, riso and clip not ready gave a reason and a fix; no path or stack text in availability, shots, queue or voice; the phone read ${phoneOk}/${items.length} (canWrite false); ${hinglish} Hinglish videos among them${problems(bad)}`);
}

// ---- looks: his own picks through the app's own route
async function putLook(S, id, lineId, look) {
  const make = (await S.api('GET', makeUrl(id))).body?.data;
  const line = make?.lines?.find((l) => l.lineId === lineId);
  if (!line) return { status: 0, body: { error: { code: 'no_line', message: `line ${lineId} not found` } } };
  return S.api('PUT', `${looksUrl(id)}/${enc(lineId)}`, { look, rev: line.rev });
}
/** Every line gets `fallback` except the ones named in `picks` ({ lineId: look }). Returns the refused answers' texts. */
async function setLooks(S, id, picks, fallback) {
  const lines = (await S.api('GET', makeUrl(id))).body?.data?.lines ?? [];
  const bad = [];
  for (const line of lines) {
    const r = await putLook(S, id, line.lineId, picks[line.lineId] ?? fallback);
    if (r.status !== 200) bad.push(`PUT look ${line.lineId} -> ${errOf(r)}`);
  }
  return bad;
}
const freshLines = async (S, id) => (await S.api('GET', makeUrl(id))).body?.data?.lines ?? [];
// The script version GET Make shows now: a Remake or Next: Post write must send it back (the real screen does), else it gets a 409 Reload.
const freshVersion = async (S, id) => (await S.api('GET', makeUrl(id))).body?.data?.versionId;

const itemRow = (db, id) => db.get('SELECT state, language, approved_version_id FROM content_items WHERE id = ?', id);
const rankOf = (S, p) => (isQuiet(p) ? (postCount(S.db, p.id) === 0 ? 0 : 1) : 2);
const isQuiet = (p) => !p.make.item.approved && !p.make.item.scheduled;
const free = (S) => S.pool.filter((p) => !S.used.has(p.id)).sort((a, b) => rankOf(S, a) - rankOf(S, b));

// ---- c0. the 3D "too long" flag: every line of the pool has a boolean long3d, and a flagged line's 3D shot is refused by the server
async function longThreeDCheck(S, id) {
  const { api, db } = S;
  const bad = [];
  const all = S.pool.flatMap((p) => p.make.lines.map((l) => ({ p, l })));
  const notBool = all.filter(({ l }) => typeof l.long3d !== 'boolean');
  if (notBool.length) bad.push(`${notBool.length} line(s) without a boolean long3d`);
  const long = all.filter(({ l }) => l.long3d === true);
  const it = free(S).find((p) => p.make.lines.some((l) => l.long3d === true));
  if (!it) return check(id, bad.length === 0, `${all.length} lines read, ${long.length} flagged; no free video with a flagged line, so no refusal was tried (SKIP of the press)${problems(bad)}`);
  S.used.add(it.id);
  const line = it.make.lines.find((l) => l.long3d === true);
  const snap = snapOf(db, it.id);
  bad.push(...(await setLooks(S, it.id, { [line.lineId]: '3d' }, 'text')));
  const jobs0 = jobIds(db);
  const r = await api('POST', shotUrl(it.id, line.lineId, 'remake'), { versionId: await freshVersion(S, it.id) });
  const text = String(r.body?.error?.message ?? '');
  if (r.status !== 422 || !/too long for a 3D shot/.test(text)) bad.push(`POST remake of the flagged line -> ${errOf(r)} (wanted 422 too long)`);
  if (newJobs(db, jobs0).length !== 0) bad.push('the refused press added a job row');
  const after = (await freshLines(S, it.id)).find((l) => l.lineId === line.lineId);
  if (after?.long3d !== true) bad.push(`GET make after the look change: long3d ${after?.long3d}`);
  bad.push(...diffSnap(db, it.id, snap));
  S.touched.add(it.id);
  check(id, bad.length === 0, `${all.length} lines read in ${S.pool.length} videos, ${long.length} flagged too long for 3D; ${it.id} line ${line.lineId} (board ${line.start}-${line.end} s): look 3d set by PUT, POST remake -> ${r.status} "${text}", no job row added${problems(bad)}`);
}
// ---- c. 3D
async function threeDCheck(S, id) {
  const { api, phone, db } = S;
  // a 3D shot is one line of at most 15 s (spec-from-line SHOT_SECONDS); 14 s leaves room for the board's rounding
  const shortLines = (p) => p.make.lines.filter((l) => Number.isFinite(l.start) && Number.isFinite(l.end) && l.end - l.start > 0 && l.end - l.start <= 14);
  const it = free(S).find((p) => p.make.lines.length >= 3 && shortLines(p).length >= 2);
  if (!it) return skip(id, 'no scripted video with 3 or more lines, two of them short enough (14 s or less) for a 3D shot');
  S.used.add(it.id);
  const active0 = activeEngine(db);
  if (active0 >= S.maxActive) return skip(id, `the copy already holds ${active0} engine jobs waiting or running (the queue holds ${S.maxActive}), so a 3D shot cannot be queued first`);
  const [l1, l2] = shortLines(it).map((l) => l.lineId);
  const snap = snapOf(db, it.id);
  const bad = await setLooks(S, it.id, { [l1]: '3d', [l2]: '3d' }, 'text');
  const jobs0 = jobIds(db);
  const r1 = await api('POST', shotUrl(it.id, l1, 'remake'), { versionId: await freshVersion(S, it.id) });
  const d1 = r1.body?.data;
  const fresh = newJobs(db, jobs0);
  const engines = fresh.filter((j) => j.type === 'engine.reels');
  const payload = parse(engines[0]?.payload_json ?? '') ?? {};
  const wantDir = path.join(fs.realpathSync.native(reelsRoot), '_shots', it.id, l1);
  const insideDir = (f) => typeof f === 'string' && !path.relative(wantDir, f).startsWith('..') && !path.isAbsolute(path.relative(wantDir, f));
  if (r1.status !== 202 || !d1?.job?.id) bad.push(`POST remake -> ${errOf(r1)}`);
  if (fresh.length !== 1 || engines.length !== 1) bad.push(`new job rows: ${JSON.stringify(fresh.map((j) => j.type))} (wanted exactly one engine.reels)`);
  if (engines[0] && (engines[0].status !== 'queued' || engines[0].id !== d1?.job?.id)) bad.push(`the engine job is ${engines[0].status}, answer named ${d1?.job?.id}`);
  if (payload.mode !== 'preview') bad.push(`payload.mode ${payload.mode}`);
  if (payload.contentId !== it.id) bad.push(`payload.contentId ${payload.contentId}`);
  if (JSON.stringify(payload.disclosureProfile) !== JSON.stringify(S.disclosure)) bad.push(`disclosureProfile ${JSON.stringify(payload.disclosureProfile)}`);
  if (fold(payload.projectDir) !== fold(wantDir)) bad.push(`projectDir is not <reels>/_shots/<video>/<line>: ${path.relative(work, String(payload.projectDir))}`);
  const specThere = insideDir(payload.specFile) && fs.existsSync(payload.specFile) && Boolean(parse(fs.readFileSync(payload.specFile, 'utf8')));
  if (!specThere) bad.push('the spec file is not written (valid JSON) inside the shot folder');
  const again = await api('POST', shotUrl(it.id, l1, 'remake'), { versionId: await freshVersion(S, it.id) });
  const jobsAfter1 = db.get('SELECT COUNT(*) AS n FROM jobs').n;
  if (again.status !== 409 || again.body?.error?.code !== 'shot_job_exists') bad.push(`same press again -> ${errOf(again)}`);
  if (newJobs(db, jobs0).length !== 1) bad.push('the refused second press added a job row');
  const shot = shotOf((await api('GET', makeUrl(it.id))).body?.data, l1);
  if (shot?.state !== 'queued' || !Number.isInteger(shot?.position)) bad.push(`GET make shot is ${JSON.stringify({ state: shot?.state, position: shot?.position })}`);
  const ph = await phone('POST', shotUrl(it.id, l2, 'remake'), { versionId: await freshVersion(S, it.id) });
  if (ph.status !== 403) bad.push(`phone POST remake -> ${errOf(ph)}`);
  // fill the engine queue to its limit with the app's own enqueue, then a remake of the other line must wait
  let filled = 0;
  while (activeEngine(db) < S.maxActive && filled < 5) {
    filled += 1;
    const dir = path.join(reelsRoot, '_acceptance-fillers', `f${filled}`);
    S.enqueueEngineJob(db, { projectDir: dir, specFile: path.join(dir, 'f.spec.json'), mode: 'preview', contentId: 'cnt_acceptance_filler' });
  }
  S.fillers = filled;
  const jobsFull = db.get('SELECT COUNT(*) AS n FROM jobs').n;
  const r2 = await api('POST', shotUrl(it.id, l2, 'remake'), { versionId: await freshVersion(S, it.id) });
  const d2 = r2.body?.data;
  if (activeEngine(db) !== S.maxActive) bad.push(`the engine queue holds ${activeEngine(db)}, wanted ${S.maxActive}`);
  if (r2.status !== 200 || d2?.shot?.state !== 'wait' || d2?.job !== null) bad.push(`remake with the queue full -> ${errOf(r2)} ${JSON.stringify({ state: d2?.shot?.state, job: d2?.job })}`);
  if (typeof d2?.wait?.message !== 'string' || !d2.wait.message) bad.push('the wait answer has no message');
  if (db.get('SELECT COUNT(*) AS n FROM jobs').n !== jobsFull) bad.push('the remake that had to wait added a job row');
  bad.push(...diffSnap(db, it.id, snap));
  S.threeD = { id: it.id, line: l1 };
  S.touched.add(it.id);
  check(id, bad.length === 0, `${it.id} line ${l1}: look 3d set by PUT; POST remake -> ${r1.status}, new rows ${JSON.stringify(fresh.map((j) => `${j.type}:${j.status}`))}, mode ${payload.mode}, disclosureProfile ${JSON.stringify(payload.disclosureProfile)}, ` +
    `projectDir ${path.relative(work, String(payload.projectDir)).replaceAll('\\', '/')}, spec file ${specThere ? 'written' : 'MISSING'}; same press again -> ${again.status} ${again.body?.error?.code} (jobs ${jobsAfter1}); ` +
    `phone remake -> ${ph.status}; engine queue filled with ${filled} job(s) to ${activeEngine(db)}/${S.maxActive} (${active0} there before); line ${l2} remake -> ${r2.status} state ${d2?.shot?.state}, job ${JSON.stringify(d2?.job)}, no new row; versions/approvals of the video unchanged${problems(bad)}`);
}

// ---- d. Paper drawing
async function paperCheck(S, id) {
  const { api, db } = S;
  const STATES = ['scripted', 'rendered', 'review_required', 'failed'];
  const hinglish = free(S).filter((p) => itemRow(db, p.id)?.language === 'hinglish' && STATES.includes(itemRow(db, p.id).state) && !itemRow(db, p.id).approved_version_id && p.make.lines.length >= 2);
  const others = free(S).filter((p) => itemRow(db, p.id)?.language !== 'hinglish');
  const bad = [];
  let started = null;
  const tried = [];
  for (const cand of hinglish.slice(0, 8)) {
    const [l1, l2] = cand.make.lines.map((l) => l.lineId);
    const jobs0 = jobIds(db);
    const eps0 = db.get('SELECT COUNT(*) AS n FROM riso_episodes').n;
    const snap = snapOf(db, cand.id);
    // A video made into a Paper reel before has stills rows already: remember them (id, state), count only what this press adds.
    const versionId = S.currentVersion(db, cand.id).id;
    const was = stepsOf(db, versionId).map((s) => ({ id: s.id, status: s.status }));
    const r = await api('POST', shotUrl(cand.id, l1, 'remake'), { look: 'riso', versionId: await freshVersion(S, cand.id) });
    if (r.status !== 202) { tried.push(`${cand.id}: ${errOf(r)}`); continue; }
    started = { cand, l1, l2, r, jobs0, eps0, snap, versionId, was };
    break;
  }
  if (started) {
    const { cand, l1, l2, r, jobs0, eps0, snap, versionId, was } = started;
    S.used.add(cand.id);
    S.touched.add(cand.id);
    const wasIds = new Set(was.map((s) => s.id));
    const newSteps = () => stepsOf(db, versionId).filter((s) => !wasIds.has(s.id));
    const steps = newSteps();
    const fresh = newJobs(db, jobs0);
    const riso = fresh.filter((j) => j.type === 'riso.from_content');
    const earlierNow = was.map((w) => stepsOf(db, versionId).find((s) => s.id === w.id)?.status ?? 'gone'); // the earlier rows' states after the press
    const earlier = was.length ? `${was.length} earlier row${was.length === 1 ? '' : 's'}: ${earlierNow.join(', ')}` : 'no earlier row';
    if (steps.length !== 1) bad.push(`new riso_steps stills rows for this version: ${steps.length} (wanted 1; ${earlier})`);
    if (earlierNow.some((st) => ['queued', 'running', 'paused'].includes(st))) bad.push(`an earlier stills row is still working: ${earlierNow.join(', ')}`);
    if (earlierNow.includes('gone')) bad.push(`an earlier stills row is gone: ${earlierNow.join(', ')}`);
    if (fresh.length !== 1 || riso.length !== 1) bad.push(`new job rows ${JSON.stringify(fresh.map((j) => j.type))} (wanted exactly one riso.from_content)`);
    if (riso[0] && (riso[0].status !== 'queued' || riso[0].id !== r.body?.data?.job?.id)) bad.push(`the Paper job is ${riso[0].status}, answer named ${r.body?.data?.job?.id}`);
    if (steps[0] && steps[0].job_id !== riso[0]?.id) bad.push('the new stills step does not name the job');
    const second = await api('POST', shotUrl(cand.id, l2, 'remake'), { look: 'riso', versionId: await freshVersion(S, cand.id) });
    const steps2 = newSteps();
    const fresh2 = newJobs(db, jobs0);
    if (second.status !== 202 || second.body?.data?.job?.id !== riso[0]?.id) bad.push(`second Paper line -> ${errOf(second)} job ${second.body?.data?.job?.id} (the first run is ${riso[0]?.id})`);
    if (steps2.length !== 1 || fresh2.length !== 1) bad.push(`after the second Paper line: ${steps2.length} new stills rows, ${fresh2.length} new jobs (wanted 1 and 1)`);
    const pick = await setLooks(S, cand.id, { [l1]: 'riso', [l2]: 'riso' }, 'text');
    bad.push(...pick);
    const make = (await api('GET', makeUrl(cand.id))).body?.data;
    const s1 = shotOf(make, l1);
    const s2 = shotOf(make, l2);
    if (![s1, s2].every((s) => s && ['queued', 'making'].includes(s.state))) bad.push(`GET make: Paper shots are ${JSON.stringify([s1?.state, s2?.state])}`);
    bad.push(...diffSnap(db, cand.id, snap));
    S.riso = { id: cand.id, l1, l2 };
    check(id, bad.length === 0, `${cand.id} (Hinglish) lines ${l1}, ${l2}: first POST remake -> ${r.status}, ${steps.length} new riso_steps stills row (${earlier}), new rows ${JSON.stringify(fresh.map((j) => `${j.type}:${j.status}`))}, riso_episodes ${eps0} -> ${db.get('SELECT COUNT(*) AS n FROM riso_episodes').n}; ` +
      `second Paper line -> ${second.status}, same job ${second.body?.data?.job?.id === riso[0]?.id}, still ${steps2.length} new stills row and ${fresh2.length} job; GET make states ${s1?.state}/${s2?.state}; versions/approvals unchanged${problems(bad)}`);
  } else if (!hinglish.length) {
    skip(id, 'no Hinglish scripted video among the videos read, so no Paper run can be started (availability is checked in b)');
  } else {
    skip(id, `no Hinglish video could start a Paper run (${tried.slice(0, 4).join('; ')}); availability is checked in b`);
  }
  // a video that is not Hinglish: Paper unavailable up front, the press refused, nothing queued
  const other = others.find((p) => p.make.lines.length >= 1);
  if (!other) return skip(`${id} (not Hinglish)`, 'no scripted video that is not Hinglish among the videos read');
  const probe = (await api('GET', makeUrl(other.id))).body?.data;
  const a = probe?.availability?.riso;
  const jobs1 = jobIds(db);
  const press = await api('POST', shotUrl(other.id, other.make.lines[0].lineId, 'remake'), { look: 'riso', versionId: await freshVersion(S, other.id) });
  const bad2 = [];
  if (a?.available !== false || !/Hinglish/.test(a?.reason ?? '') || !a?.fix) bad2.push(`availability.riso is ${JSON.stringify(a)}`);
  if (press.status !== 409 || press.body?.error?.code !== 'look_unavailable') bad2.push(`POST remake -> ${errOf(press)}`);
  if (newJobs(db, jobs1).length || stepsOf(db, S.currentVersion(db, other.id).id).length) bad2.push('the refused press queued something');
  check(`${id} (not Hinglish)`, bad2.length === 0, `${other.id} (language ${itemRow(db, other.id).language}): availability.riso ${a?.available} "${a?.reason}" fix "${a?.fix}"; POST remake riso -> ${errOf(press)}; nothing queued${problems(bad2)}`);
}

// ---- e. AI clip with a fake token
function clipPlanFor(S, p) {
  const row = itemRow(S.db, p.id);
  const pkg = S.currentVersion(S.db, p.id)?.package;
  if (!row || LOCKED.includes(row.state) || !pkg || !isQuiet(p) || p.make.lines.length < 4) return null;
  const usable = p.make.lines.slice(1).map((l) => ({ lineId: l.lineId, scene: pkg.scenes.find((s) => s.id === l.lineId) }))
    .filter((x) => x.scene && x.scene.role !== 'demo' && x.scene.visual?.type !== 'media')
    .map((x) => ({ lineId: x.lineId, hasShot: Boolean(S.starterShot(x.scene)) }));
  const a = usable.find((u) => !u.hasShot);
  const rest = usable.filter((u) => u.lineId !== a?.lineId);
  return a && rest.length >= 2 ? { a: a.lineId, b: rest[0].lineId, c: rest[1].lineId } : null;
}

async function clipCheck(S, id) {
  const { api, db } = S;
  const cand = free(S).find((p) => clipPlanFor(S, p));
  if (!cand) return skip(id, 'no unlocked scripted video with 4 or more lines where one usable line has no written shot (and two more usable lines)');
  const plan = clipPlanFor(S, cand);
  S.used.add(cand.id);
  S.touched.add(cand.id);
  const snap = snapOf(db, cand.id);
  const jobs0 = jobIds(db);
  const bad = [];
  const av = (await api('GET', makeUrl(cand.id))).body?.data?.availability?.clip;
  if (av?.available !== true) bad.push(`availability.clip is ${JSON.stringify(av)} (a fake token is saved)`);
  const quiet = () => newJobs(db, jobs0).length === 0 && runsOf(db, cand.id).length === 0;
  // 1. no written shot and no body shot: refused in plain words, nothing queued
  const none = await api('POST', shotUrl(cand.id, plan.a, 'remake'), { look: 'clip', versionId: await freshVersion(S, cand.id) });
  if (none.status < 400 || none.status > 499 || !none.body?.error?.message) bad.push(`no shot at all -> ${errOf(none)}`);
  else if (!/shot|shows|write/i.test(none.body.error.message)) bad.push(`the refusal does not say what to do: "${none.body.error.message}"`);
  if (!quiet()) bad.push('the refused press (no shot) left a run or a job');
  // 2. a body shot naming a web address
  const addr = await api('POST', shotUrl(cand.id, plan.a, 'remake'), { look: 'clip', shot: URL_SHOT, versionId: await freshVersion(S, cand.id) });
  if (addr.status < 400 || addr.status > 499 || !/web address/i.test(addr.body?.error?.message ?? '')) bad.push(`shot with a web address -> ${errOf(addr)}`);
  if (!quiet()) bad.push('the refused press (web address) left a run or a job');
  // 3. a body shot: 202, one run (preview), one dispatch job queued
  const ok1 = await api('POST', shotUrl(cand.id, plan.a, 'remake'), { look: 'clip', shot: GOOD_SHOT, versionId: await freshVersion(S, cand.id) });
  const runs1 = runsOf(db, cand.id);
  const task = parse(runs1[0]?.tasks_json ?? '')?.[0];
  const fresh1 = newJobs(db, jobs0);
  const dispatch1 = fresh1.filter((j) => j.type === 'aiclips.dispatch');
  if (ok1.status !== 202 || !ok1.body?.data?.job?.id) bad.push(`POST remake with a shot -> ${errOf(ok1)}`);
  if (runs1.length !== 1 || runs1[0].status !== 'queued' || runs1[0].id !== ok1.body?.data?.job?.id) bad.push(`ai_clip_runs rows ${JSON.stringify(runs1.map((r) => r.status))}, answer named ${ok1.body?.data?.job?.id}`);
  if (task?.preview !== true || task?.sceneId !== plan.a) bad.push(`task is ${JSON.stringify({ preview: task?.preview, sceneId: task?.sceneId })}`);
  if (fresh1.length !== 1 || dispatch1.length !== 1 || dispatch1[0].status !== 'queued' || parse(dispatch1[0].payload_json)?.runId !== runs1[0]?.id) bad.push(`new job rows ${JSON.stringify(fresh1.map((j) => `${j.type}:${j.status}`))} (wanted one queued aiclips.dispatch for the run)`);
  // 4. a second clip line while the first run is active: the Make-screen wording
  const second = await api('POST', shotUrl(cand.id, plan.b, 'remake'), { look: 'clip', shot: GOOD_SHOT, versionId: await freshVersion(S, cand.id) });
  if (second.status !== 409 || second.body?.error?.code !== 'clip_run_active') bad.push(`second clip line while one is active -> ${errOf(second)}`);
  else if (second.body.error.message !== ONE_AT_A_TIME) bad.push(`clip_run_active says "${second.body.error.message}"`);
  if (runsOf(db, cand.id).length !== 1 || newJobs(db, jobs0).length !== 1) bad.push('the refused second clip line added a run or a job');
  // 5. the first run ends (simulated on the copy: the worker never runs); the second line is accepted
  const ended = new Date().toISOString();
  db.run("UPDATE ai_clip_runs SET status = 'failed', error = ?, finished_at = ?, updated_at = ? WHERE id = ?", 'Simulated end of the run by the acceptance script (no worker runs).', ended, ended, runs1[0]?.id);
  const ok2 = await api('POST', shotUrl(cand.id, plan.b, 'remake'), { look: 'clip', shot: GOOD_SHOT, versionId: await freshVersion(S, cand.id) });
  if (ok2.status !== 202) bad.push(`second clip line once the first ended -> ${errOf(ok2)}`);
  // 6. a third distinct clip line: the limit
  const third = await api('POST', shotUrl(cand.id, plan.c, 'remake'), { look: 'clip', shot: GOOD_SHOT, versionId: await freshVersion(S, cand.id) });
  if (third.status !== 409 || third.body?.error?.code !== 'clip_limit') bad.push(`third distinct clip line -> ${errOf(third)}`);
  const runs3 = runsOf(db, cand.id);
  const dispatch3 = newJobs(db, jobs0).filter((j) => j.type === 'aiclips.dispatch');
  if (runs3.length !== 2 || dispatch3.length !== 2 || newJobs(db, jobs0).length !== 2) bad.push(`runs ${runs3.length}, dispatch jobs ${dispatch3.length}, all new jobs ${newJobs(db, jobs0).length} (wanted 2, 2, 2)`);
  if (dispatch3.some((j) => j.status !== 'queued')) bad.push('a dispatch job is not queued');
  bad.push(...diffSnap(db, cand.id, snap));
  S.clips = { id: cand.id, ...plan, runA: runs1[0]?.id, runB: runs3[1]?.id, dispatch: dispatch3.length };
  check(id, bad.length === 0, `${cand.id} (fake token, availability.clip ${av?.available}) line ${plan.a} has no written shot: no body shot -> ${none.status} "${none.body?.error?.message}"; web address -> ${addr.status} "${addr.body?.error?.message}"; nothing queued by either; ` +
    `with a body shot -> ${ok1.status}, ai_clip_runs ${runs1.length} row (preview ${task?.preview}), aiclips.dispatch ${dispatch1.length} queued; second line while active -> ${second.status} ${second.body?.error?.code} "${second.body?.error?.message}"; ` +
    `after the first run ended (simulated): second line -> ${ok2.status}; third line -> ${third.status} ${third.body?.error?.code}; ${runs3.length} runs, ${dispatch3.length} dispatch jobs, all queued; versions/approvals unchanged${problems(bad)}`);
}

// ---- f. Next: Post (apply)
const box = (type, ...parts) => {
  const body = Buffer.concat(parts);
  const head = Buffer.alloc(8);
  head.writeUInt32BE(8 + body.length, 0);
  head.write(type, 4, 'latin1');
  return Buffer.concat([head, body]);
};
/** A tiny MP4 skeleton (ftyp, moov with an empty mvhd, mdat): what the app's file check (sniffMedia) reads; it is not a playable video. */
const tinyMp4 = () => Buffer.concat([box('ftyp', Buffer.from('isom'), Buffer.alloc(4), Buffer.from('isomiso2mp41')), box('moov', box('mvhd', Buffer.alloc(100))), box('mdat', Buffer.alloc(16))]);

async function applyOn(S, id, confirm = false) {
  const make = (await S.api('GET', makeUrl(id))).body?.data;
  return S.api('POST', `${looksUrl(id)}/apply`, { revs: revsOf(make?.lines ?? []), versionId: make?.versionId, confirm });
}

async function applyCheck(S, id) {
  const { api, db, phone } = S;
  const bad = [];
  const parts = [];
  // 3D line and Paper line: not supported by Next: Post
  for (const [label, found, look, lineId] of [['3D', S.threeD, '3d', S.threeD?.line], ['Paper', S.riso, 'riso', S.riso?.l1]]) {
    if (!found) { skip(`${id} (${label} line)`, `no ${label} video was set up by the earlier check`); continue; }
    const snap = snapOf(db, found.id);
    const jobs0 = jobIds(db);
    const set = await setLooks(S, found.id, { [lineId]: look }, 'text');
    const r = await applyOn(S, found.id);
    const miss = [...set];
    if (r.status !== 409 || r.body?.error?.code !== 'look_unsupported') miss.push(`apply -> ${errOf(r)}`);
    miss.push(...diffSnap(db, found.id, snap));
    if (newJobs(db, jobs0).length) miss.push('the refused apply queued a job');
    check(`${id} (${label} line)`, miss.length === 0, `${found.id}: line ${lineId} is ${look}, every other line Text card: POST apply -> ${errOf(r)}; no version, approval or job added${problems(miss)}`);
  }
  const c = S.clips;
  if (!c) return skip(`${id} (AI clip)`, 'no AI clip video was set up by check e');
  const snap = snapOf(db, c.id);
  const set = await setLooks(S, c.id, { [c.a]: 'clip' }, 'text');
  bad.push(...set);
  // the second run is cancelled on the copy (a cancelled run holds nothing), so only the first clip line is in play
  const now = new Date().toISOString();
  db.run("UPDATE ai_clip_runs SET status = 'cancelled', updated_at = ? WHERE id = ?", now, c.runB);
  const jobs0 = jobIds(db);
  const notMade = await applyOn(S, c.id);
  if (notMade.status !== 409 || notMade.body?.error?.code !== 'shots_not_made') bad.push(`apply with a clip line not made -> ${errOf(notMade)}`);
  bad.push(...diffSnap(db, c.id, snap));
  if (newJobs(db, jobs0).length) bad.push('the refused apply queued a job');
  parts.push(`clip line ${c.a} not made -> ${errOf(notMade)}`);
  // fake ONE finished preview run: an ai_video asset (a tiny MP4 in the throw-away uploads folder) and the run marked done, as the worker would
  const assetId = `ast_accept_${crypto.randomBytes(4).toString('hex')}`;
  fs.mkdirSync(S.uploads, { recursive: true });
  const file = path.join(S.uploads, `${assetId}.mp4`);
  const bytes = tinyMp4();
  fs.writeFileSync(file, bytes);
  const ts = new Date().toISOString();
  db.run(
    `INSERT INTO assets (id, kind, path, original_name, sha256, origin, license, attribution, usage_rights, rights_note, platforms_allowed_json, voice_consent, illustrative, privacy_checked, content_id, created_at, meta_json)
     VALUES (?, 'ai_video', ?, ?, ?, 'generated', 'acceptance', 'AI-generated: acceptance', 'owned', 'Made by the acceptance script on the copy', ?, 0, 1, 0, ?, ?, ?)`,
    assetId, file, `ai-clip-${c.a}.mp4`, crypto.createHash('sha256').update(bytes).digest('hex'), JSON.stringify(['youtube', 'instagram']), c.id, ts, JSON.stringify({ runId: c.runA, sceneId: c.a, shot: GOOD_SHOT }),
  );
  db.run("UPDATE ai_clip_runs SET status = 'done', error = NULL, result_json = ?, finished_at = ?, updated_at = ? WHERE id = ?", JSON.stringify({ clips: [{ sceneId: c.a, assetId }], attached: [], failed: [] }), ts, ts, c.runA);
  const make = (await api('GET', makeUrl(c.id))).body?.data;
  const shot = shotOf(make, c.a);
  if (shot?.state !== 'ready' || !String(shot?.previewUrl ?? '').includes(assetId)) bad.push(`GET make: the clip shot is ${JSON.stringify({ state: shot?.state, previewUrl: shot?.previewUrl })}`);
  const versionsBefore = snap.versions;
  const done = await applyOn(S, c.id);
  const snapAfter = snapOf(db, c.id);
  const version = S.currentVersion(db, c.id);
  const scene = version?.package?.scenes?.find((s) => s.id === c.a);
  const newRows = newJobs(db, jobs0);
  S.applied = { id: c.id, assetId };
  if (done.status !== 202 || !done.body?.data?.versionId) bad.push(`apply with the clip made -> ${errOf(done)}`);
  if (snapAfter.versions !== versionsBefore + 1) bad.push(`versions ${versionsBefore} -> ${snapAfter.versions} (wanted +1)`);
  if (snapAfter.current !== done.body?.data?.versionId || snapAfter.current === snap.current) bad.push('the current version is not the new one');
  if (scene?.broll?.kind !== 'ai' || scene?.broll?.assetId !== assetId) bad.push(`scene ${c.a} broll is ${JSON.stringify({ kind: scene?.broll?.kind, assetId: scene?.broll?.assetId })}`);
  if (version?.package?.disclosures?.syntheticVideo !== true) bad.push(`disclosures.syntheticVideo is ${version?.package?.disclosures?.syntheticVideo}`);
  if (newRows.some((j) => j.status !== 'queued')) bad.push(`a job of the apply is not queued: ${JSON.stringify(newRows.map((j) => `${j.type}:${j.status}`))}`);
  S.applyJobs = newRows;
  const line = (await freshLines(S, c.id)).find((l) => l.lineId === c.a);
  if (line?.look !== 'clip' || line?.inVideo !== true) bad.push(`GET make: line ${c.a} look ${line?.look}, inVideo ${line?.inVideo}`);
  // the clip is served as video/mp4, to the laptop and the phone; the same asset id under another video is 404
  const url = `/api/content/${enc(c.id)}/clips/${enc(assetId)}`;
  const got = await api('GET', url);
  const type = String(got.headers['content-type'] ?? '');
  if (got.status !== 200 || !type.startsWith('video/mp4') || got.bytes.length !== bytes.length) bad.push(`GET clip -> ${got.status} ${type} ${got.bytes.length} bytes (wanted ${bytes.length})`);
  const onPhone = await phone('GET', url);
  if (onPhone.status !== 200 || !String(onPhone.headers['content-type'] ?? '').startsWith('video/mp4')) bad.push(`phone GET clip -> ${onPhone.status}`);
  const stranger = S.pool.find((p) => p.id !== c.id);
  const other = stranger ? await api('GET', `/api/content/${enc(stranger.id)}/clips/${enc(assetId)}`) : null;
  if (!stranger) parts.push('no other video to try the asset under');
  else if (other.status !== 404) bad.push(`the asset id under another video -> ${other.status}`);
  check(`${id} (AI clip)`, bad.length === 0, `${c.id}: ${parts.join('; ')}; fake finished preview run on line ${c.a} (asset ${assetId}, ${bytes.length}-byte MP4 skeleton in the throw-away uploads folder); GET make clip shot ${shot?.state}; POST apply -> ${done.status}, ` +
    `versions ${versionsBefore} -> ${snapAfter.versions}, scene broll ${scene?.broll?.kind} asset ${scene?.broll?.assetId === assetId ? 'the fake one' : scene?.broll?.assetId}, disclosures.syntheticVideo ${version?.package?.disclosures?.syntheticVideo}, new jobs ${JSON.stringify(newRows.map((j) => `${j.type}:${j.status}`))}; ` +
    `GET clip -> ${got.status} ${type} (phone ${onPhone.status}); the same asset under ${stranger?.id ?? '-'} -> ${other?.status ?? '-'}${problems(bad)}`);
}

// ---- g. nothing else moved
function restCheck(S, id) {
  const { db } = S;
  const bad = [];
  const touched = new Set([...S.touched]);
  for (const [cid, was] of Object.entries(S.snaps)) {
    if (S.applied?.id === cid) continue; // its one new version is checked in f
    bad.push(...diffSnap(db, cid, was));
  }
  const now = totalsOf(db);
  const applied = S.applied ? 1 : 0;
  if (now.versions !== S.totals.versions + applied) bad.push(`content_versions ${S.totals.versions} -> ${now.versions} (wanted +${applied})`);
  if (now.approvals !== S.totals.approvals) bad.push(`active approvals ${S.totals.approvals} -> ${now.approvals}`);
  const except = S.applied?.id ?? '';
  if (postsSig(db, except) !== S.posts0(except)) bad.push('a posts row of another video changed');
  if (S.applied && postCount(db, S.applied.id) !== 0) bad.push(`the applied video now has ${postCount(db, S.applied.id)} posts row(s)`);
  if (!S.applied && JSON.stringify(db.all('SELECT * FROM posts ORDER BY id')) !== S.allPosts0) bad.push('a posts row changed');
  const fresh = newJobs(db, S.jobs0);
  const byType = fresh.reduce((o, j) => ({ ...o, [j.type]: (o[j.type] ?? 0) + 1 }), {});
  const want = { 'engine.reels': (S.threeD ? 1 + S.fillers : 0), 'riso.from_content': S.riso ? 1 : 0, 'aiclips.dispatch': S.clips?.dispatch ?? 0, 'content.render': S.applyJobs?.filter((j) => j.type === 'content.render').length ?? 0 };
  for (const [type, n] of Object.entries(want)) if ((byType[type] ?? 0) !== n) bad.push(`new ${type} jobs ${byType[type] ?? 0}, wanted ${n}`);
  for (const type of Object.keys(byType)) if (!(type in want) && !S.applyJobs?.some((j) => j.type === type)) bad.push(`an unexpected new job type: ${type} x${byType[type]}`);
  const ran = fresh.filter((j) => j.status !== 'queued');
  if (ran.length) bad.push(`jobs that are not queued: ${JSON.stringify(ran.map((j) => `${j.type}:${j.status}`))}`);
  check(id, bad.length === 0, `${Object.keys(S.snaps).length} videos compared (versions, current and approved version ids, active approvals); touched by the checks: ${touched.size} videos (${[...touched].join(', ')}), the apply video ${S.applied?.id ?? 'none'}; ` +
    `content_versions ${S.totals.versions} -> ${now.versions}; active approvals ${S.totals.approvals} -> ${now.approvals}; posts rows of other videos unchanged; new jobs ${JSON.stringify(byType)}, all queued: ${ran.length === 0}${problems(bad)}`);
}

// ---- g. every refused answer of this run reads plainly: no path, drive letter or stack
function plainCheck(S, id) {
  const { errors } = S;
  const bad = [];
  const leaks = errors.filter((e) => LEAK.test(e.text));
  for (const e of leaks) bad.push(`${e.where} ${e.status}: ${e.text.slice(0, 90)}`);
  if (errors.some((e) => !e.text)) bad.push('a refused answer has no message');
  const statuses = errors.reduce((o, e) => ({ ...o, [e.status]: (o[e.status] ?? 0) + 1 }), {});
  check(id, bad.length === 0 && errors.length > 0, `${errors.length} refused answers of this run read (by status ${JSON.stringify(statuses)}), ${leaks.length} with a path, drive letter or stack${problems(bad)}`);
}

let crashed = null;
try { await main(); } catch (err) { crashed = err; } finally { cleanup(); }
// the live database: unchanged, byte for byte (size, mtime, sha256)
const liveAfter = await fingerprint(LIVE_DB);
const same = liveBefore.size === liveAfter.size && liveBefore.mtimeMs === liveAfter.mtimeMs && liveBefore.sha256 === liveAfter.sha256;
check('live database untouched', same, `before ${fingerText(liveBefore)}; after ${fingerText(liveAfter)}${same ? '' : `; the live app ${liveAppRunning() ? `is running (pid ${liveAppRunning()}) and may have written it itself` : 'is not running'}`}`);
if (crashed) { console.error(`SETUP/CRASH: ${crashed.stack ?? crashed}`); process.exit(2); }
const count = (s) => results.filter((r) => r.status === s).length;
console.log(`\nacceptance: ${count('PASS')} pass, ${count('FAIL')} fail, ${count('SKIP')} skip; work folder removed: ${!fs.existsSync(work)}; ${Math.round(startFree)} MB free at the start`);
process.exit(count('FAIL') ? 1 : 0);
