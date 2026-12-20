// Real-data acceptance for the P1D D8 "Next: Post" apply (POST /api/content/:id/looks/apply), plan PR D8 "verify".
//
// Runs the release code on a COPY of the live database that the CALLER makes first (VACUUM INTO). This script never opens the live
// file: it refuses data/app.db (by name, by path and by file identity) and works only on the path it is given. The copy IS
// written (looks are picked, shots are made, versions and jobs are added, approvals and posts are set up for checks 5 and 6), so
// it must be a throw-away file. The app's real route handlers answer on 127.0.0.1 (a free port, never the app's own) behind the
// app's own guard (createGuard: session cookie, CSRF token, phone refusal). No worker loop runs: the only job that is run is a
// shot.render (a Real screen shot, in-process through the real handler, the real page capture when the page is not on file, capped
// at 3 minutes). No content.render job is ever run, nothing is published, no account is reached. The data folder of this run
// (preview pictures, captures) is throw-away too and is removed however the run ends (also on Ctrl-C); the copy is left to the caller.
//   node scripts/acceptance/p1d-apply.mjs <path to the copy .db>
// Env: ASM_ACCEPT_TMP = where this run's throw-away data folder goes (default: the folder of the copy).
// Checks: 1 real videos picked (Your face, full AI video, a Real screen line) - 2 looks picked and Real screen shot made -
//   2c (Real screen only, after its first apply) make it again twice: each is a real fresh capture (a new page_still, named in the
//   job result), and the next apply puts exactly that page in; a blocked capture is a FAIL with its plain reason, not a skip -
//   3 apply: ONE new version, ONE content.render job keyed on it, valid package, scenes match the picks - 4 apply again: 202, job
//   null, no version - 5 approved and scheduled: 409 needs_confirm and nothing written, then confirm takes the OK back and stops
//   the schedule - 6 a post scheduled_remote: 409 post_in_flight even with confirm - 7 no captured page: 409 no_page_for_line with
//   details.shots - 8 the phone: the write is blocked (phone.js rule) and writes nothing, the read works - 9 plain refusals and no
//   path, asset file path or stack text in any answer.
// Exit: 0 all checks pass (SKIP is not a failure), 1 a check failed, 2 setup problem.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { makeCopyCleanup } from './db-copy.mjs';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const MAIN_APP = path.basename(path.dirname(APP)) === '.worktrees' ? path.resolve(APP, '..', '..') : APP;
const PHONE_HOST = 'laptop.tail.ts.net';
const PHONE_HEADERS = { host: PHONE_HOST, origin: `https://${PHONE_HOST}`, 'x-csrf-token': 'acceptance-csrf' };
const CAP_POOL = 40; // scripted videos read
const CAP_SCAN = 200; // videos looked at to find them
const CAP_PROBE_ITEMS = 30; // videos whose lines are looked at for a page
const CAPTURE_CAP_MS = 3 * 60_000; // the real captures of check 2 (Real screen) together: one cap, not one per try
const MAX_TRIES = 3; // candidates (a video and a line a source page says) check 2 tries before it skips
const MIN_FREE_MB = 1200; // free space below which no capture is tried
const ENDED = ['uploading', 'published'];
const IN_FLIGHT = ['uploading', 'needs_reconciliation', 'scheduled_remote', 'processing_remote'];

const results = [];
const report = (id, status, text) => { results.push({ id, status }); console.log(`${status} ${id}: ${text}`); };
const check = (id, ok, text) => report(id, ok ? 'PASS' : 'FAIL', text);
const skip = (id, text) => report(id, 'SKIP', text);
const setupFail = (msg) => { console.error(`SETUP: ${msg}`); process.exit(2); };
const mod = (p) => import(pathToFileURL(path.join(APP, p)).href);
/** Runs one check; a throw is that check's FAIL (the others still run). */
const guarded = async (id, fn) => { try { await fn(); } catch (err) { check(id, false, `crashed: ${err?.stack ?? err}`); } };
const problems = (bad) => (bad.length ? `; PROBLEMS: ${bad.slice(0, 6).join('; ')}${bad.length > 6 ? `; and ${bad.length - 6} more` : ''}` : '');
const enc = encodeURIComponent;
const parse = (text) => { try { return JSON.parse(text); } catch { return null; } };
const makeUrl = (id) => `/api/content/${enc(id)}/make`;
const looksUrl = (id) => `/api/content/${enc(id)}/looks`;
const applyUrl = (id) => `${looksUrl(id)}/apply`;
const shotUrl = (id, lineId, tail) => `/api/content/${enc(id)}/shots/${enc(lineId)}/${tail}`;
const errOf = (res) => `${res.status} ${res.body?.error?.code ?? '-'} "${res.body?.error?.message ?? ''}"`;
const revsOf = (lines) => Object.fromEntries(lines.map((l) => [l.lineId, l.rev]));
// The script version GET Make shows now: a Remake or Next: Post write must send it back (the real screen does), else it gets a 409 Reload.
const versionOf = async (api, id) => (await api('GET', makeUrl(id))).body?.data?.versionId;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ---- the copy: given, never the live file
const copyArg = process.argv[2];
if (!copyArg) setupFail('give the path of a COPY of the database: node scripts/acceptance/p1d-apply.mjs <copy.db> (make it with VACUUM INTO; never pass data/app.db)');
const copyFile = path.resolve(copyArg);
const sameFile = (a, b) => {
  try {
    const x = fs.statSync(a);
    const y = fs.statSync(b);
    return x.ino !== 0 && x.ino === y.ino && x.dev === y.dev;
  } catch { return false; }
};
function refuseLive(file) {
  const lives = [path.join(APP, 'data', 'app.db'), path.join(MAIN_APP, 'data', 'app.db')];
  if (process.env.ASM_LIVE_DATA_DIR) lives.push(path.join(path.resolve(process.env.ASM_LIVE_DATA_DIR), 'app.db'));
  const lower = (p) => p.toLowerCase();
  if (path.basename(file).toLowerCase() === 'app.db' || lives.some((l) => lower(path.resolve(l)) === lower(file) || sameFile(file, l))) {
    setupFail(`refusing to run on ${path.basename(file)}: this script writes. Make a copy (VACUUM INTO) under another name and pass that.`);
  }
}
refuseLive(copyFile);
if (!fs.existsSync(copyFile) || !fs.statSync(copyFile).isFile()) setupFail('the copy does not exist (or is not a file)');
const realCopy = fs.realpathSync(copyFile);
if (realCopy !== copyFile) refuseLive(realCopy);

const tmpBase = process.env.ASM_ACCEPT_TMP ? path.resolve(process.env.ASM_ACCEPT_TMP) : path.dirname(copyFile);
fs.mkdirSync(tmpBase, { recursive: true });
const work = fs.mkdtempSync(path.join(tmpBase, 'accept-p1d-apply-'));
const cleanup = makeCopyCleanup(work);
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { cleanup(); process.exit(130); });
const dataDir = path.join(work, 'data');
fs.mkdirSync(dataDir);
process.env.ASM_DATA_DIR = dataDir; // before any app module is imported (src/config.js reads it once)
process.env.ASM_NO_WORKER = '1';

const NO_SECRETS = Object.freeze({ has: () => false, get: async () => null });
const QUIET = Object.freeze({ info() {}, warn() {}, error() {}, debug() {} });

/** The app's own handlers behind the app's own guard on 127.0.0.1:<free port>. `bodies` keeps every answer's text. */
async function serve(db, settings) {
  const { createRouter, createGuard, fail, send } = await mod('src/web/http.js');
  const { SESSION_COOKIE } = await mod('src/web/session.js');
  (await mod('src/config.js')).ensureDataDirs(); // as the app does at start
  const router = createRouter();
  const ctx = { db, getSettings: () => settings, secrets: NO_SECRETS, port: 0, log: QUIET };
  (await mod('src/web/api-looks.js')).registerLooks(router, ctx);
  const checks = (await mod('src/web/api-preflight.js')).registerPreflight(router, ctx); // the real, read-only PC checks, cached as in the app
  const looksMake = (await mod('src/web/api-looks-make.js')).registerLooksMake(router, ctx, { checks });
  (await mod('src/web/api-shots-make.js')).registerShotsMake(router, ctx, looksMake); // as src/server.js does
  const [csrfToken, sessionKey, bodies] = ['acceptance-csrf', 'acceptance-session', []];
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
  /** -> { status, headers, bytes, body (the parsed JSON envelope, or null) } */
  const call = (method, p, { body, headers = {}, laptop = true } = {}) => new Promise((resolve, reject) => {
    const payload = body === undefined ? null : JSON.stringify(body);
    const h = { ...(laptop ? { cookie: `${SESSION_COOKIE}=${sessionKey}`, 'x-csrf-token': csrfToken } : {}), ...(payload ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) } : {}), ...headers };
    const req = http.request({ host: '127.0.0.1', port, method, path: p, headers: h }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const bytes = Buffer.concat(chunks);
        const isJson = String(res.headers['content-type'] ?? '').includes('json');
        const text = isJson ? bytes.toString('utf8') : '';
        const j = isJson ? parse(text) : null;
        bodies.push({ method, path: p.split('?')[0], status: res.statusCode, text, json: j });
        resolve({ status: res.statusCode, headers: res.headers, bytes, body: j });
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
  const close = () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); });
  return { api: (method, p, body) => call(method, p, { body }), phone: (method, p, body) => call(method, p, { body, laptop: false, headers: PHONE_HEADERS }), bodies, close };
}

// ---- reads of the copy
const jobsCount = (db) => db.get('SELECT COUNT(*) AS n FROM jobs').n;
const renderJobs = (db) => db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'content.render'").n;
const versionsOf = (db, id) => db.get('SELECT COUNT(*) AS n FROM content_versions WHERE content_id = ?', id).n;
/** What a refused or empty apply must leave exactly as it was: versions, the OK, the posts, the job rows. */
const stateOf = (db, id) => JSON.stringify({
  item: db.get('SELECT current_version_id, approved_version_id, state FROM content_items WHERE id = ?', id),
  approvals: db.all('SELECT id, version_id, revoked_at, revoked_reason FROM approvals WHERE content_id = ? ORDER BY id', id),
  posts: db.all('SELECT id, state, version_id, scheduled_at, last_error FROM posts WHERE content_id = ? ORDER BY id', id),
  versions: versionsOf(db, id),
  jobs: jobsCount(db),
});
const shotOf = (make, lineId) => (make?.shots ?? []).find((s) => s.lineId === lineId) ?? null;
const freeMb = () => { const st = fs.statfsSync(work); return Number(st.bavail) * Number(st.bsize) / (1024 * 1024); };
/** True when the video can still get a new version: not being posted or posted, and no post of it is on a platform's side. */
const openVideo = (db, id) => {
  const item = db.get('SELECT state FROM content_items WHERE id = ?', id);
  const post = db.get(`SELECT 1 AS found FROM posts WHERE content_id = ? AND state IN (${IN_FLIGHT.map(() => '?').join(',')}) LIMIT 1`, id, ...IN_FLIGHT);
  return Boolean(item) && !ENDED.includes(item.state) && !post;
};

async function main() {
  const raw = new DatabaseSync(copyFile);
  const before = raw.prepare('SELECT version FROM schema_migrations ORDER BY version').all().map((r) => r.version);
  raw.close();
  const { openDatabase } = await mod('src/db/database.js');
  const db = openDatabase(copyFile);
  const after = db.raw.prepare('SELECT version FROM schema_migrations ORDER BY version').all().map((r) => r.version);
  const { loadSettings } = await mod('src/core/settings.js');
  const { settings } = loadSettings(db);
  const srv = await serve(db, settings);
  const S = {
    db, settings, ...srv, before, after, pool: [], skips: {}, recording: null, targets: {}, touched: new Set(), usedFresh: new Set(), sequence: 0, screenCands: [], read: new Set(),
    currentVersion: (await mod('src/content/store.js')).currentVersion,
    renderScreen: (await mod('src/looks/adapters/screen-render.js')).renderScreen,
    validatePackage: (await mod('src/content/package-schema.js')).validatePackage,
    shownLook: (await mod('src/looks/from-storyboard.js')).lookOfPoint,
    phoneBlocked: (await mod('src/web/phone.js')).phoneBlocked,
  };
  const run = (id, fn) => guarded(id, () => fn(S, id));
  try {
    await loadPool(S);
    S.recording ??= (await findBeyond(S, (id, make) => make.state === 'recording'))?.id ?? null;
    await run('1. real videos', pickVideos);
    await prepare(S, 'face');
    await prepare(S, 'ai');
    await prepare(S, 'screen');
    await applyFlow(S, 'face');
    await applyFlow(S, 'ai');
    await run('7. no captured page', noPageCheck); // before the Real screen video is applied: its page is then still to be put in
    await applyFlow(S, 'screen');
    await run('5. confirm', confirmCheck);
    await run('6. post in flight', inFlightCheck);
    await run('8. phone', phoneCheck);
    await run('9. plain refusals', refusalCheck);
    await run('9. no leaks', leakCheck);
  } finally { await srv.close(); }
  db.close();
}

/** The newest scripted videos (state ready, with lines) with their GET make answers. */
async function loadPool(S) {
  const { db, api } = S;
  for (const { id } of db.all('SELECT id FROM content_items ORDER BY created_at DESC LIMIT ?', CAP_SCAN)) {
    if (S.pool.length >= CAP_POOL) break;
    S.read.add(id);
    const r = await api('GET', makeUrl(id));
    const state = r.body?.data?.state;
    if (r.status !== 200) { S.skips[`http ${r.status}`] = (S.skips[`http ${r.status}`] ?? 0) + 1; continue; }
    if (state !== 'ready' || r.body.data.lines.length < 2) {
      S.skips[state] = (S.skips[state] ?? 0) + 1;
      if (state === 'recording') S.recording ??= id;
      continue;
    }
    S.pool.push({ id, make: r.body.data });
  }
}

/** The newest video of the whole copy, past the ones read, whose GET make answer `ok(id, make)` accepts (read only). -> { id, make } or null */
async function findBeyond(S, ok) {
  for (const { id } of S.db.all('SELECT id FROM content_items ORDER BY created_at DESC')) {
    if (S.read.has(id)) continue;
    const r = await S.api('GET', makeUrl(id));
    if (r.status === 200 && r.body?.data && ok(id, r.body.data)) return { id, make: r.body.data };
  }
  return null;
}

const quiet = (it) => !it.make.item.approved && !it.make.item.scheduled; // a video with no OK to take back is easier to read
const usable = (S, it) => openVideo(S.db, it.id) && it.make.canWrite === true;

/** What the capture would do for one line: 'capture' (it needs the page), 'cached' (a captured page of the video is there), or null. */
async function probe(S, it, line) {
  const version = S.currentVersion(S.db, it.id);
  const scene = version?.package?.scenes?.find((s) => s.id === line.lineId);
  if (!scene || S.shownLook(scene, null).look === 'screen') return null; // a page already in the video needs no capture
  let asked = false;
  const capture = async () => { asked = true; throw Object.assign(new Error('probe: no capture is made'), { code: 'probe' }); };
  try {
    await S.renderScreen({ db: S.db, log: () => {} }, { contentId: it.id, versionId: version.id, lineId: line.lineId, look: 'screen' }, { pkg: version.package, scene, capture });
    return 'cached';
  } catch {
    return asked ? 'capture' : null;
  }
}

/**
 * Lines a source page says word for word, on videos where Real screen is available: up to MAX_TRIES, the first line of each video
 * before a second line of one (a video's lines often quote one page). The first one is the line this check always took.
 * When no line needs the page but one has a captured page of the video, that one alone. -> { list } or { why }
 */
async function findScreenLines(S) {
  const cands = S.pool.filter((p) => usable(S, p) && p.make.availability?.screen?.available === true);
  if (!cands.length) return { why: `Real screen is not available on this PC or on any video read (${S.pool[0]?.make.availability?.screen?.reason ?? 'no reason given'})` };
  const firsts = [];
  const more = [];
  let cached = null;
  for (const it of [...cands.filter(quiet), ...cands.filter((p) => !quiet(p))].slice(0, CAP_PROBE_ITEMS)) {
    if (firsts.length >= MAX_TRIES) break;
    let seen = false;
    for (const line of it.make.lines) {
      const kind = await probe(S, it, line);
      if (kind === 'capture') { (seen ? more : firsts).push({ it, line, kind }); seen = true; }
      if (kind === 'cached' && !cached) cached = { it, line, kind };
    }
  }
  const list = [...firsts, ...more].slice(0, MAX_TRIES);
  if (list.length) return { list };
  return cached ? { list: [cached] } : { why: `no line of the ${Math.min(cands.length, CAP_PROBE_ITEMS)} videos with Real screen is quoted word for word by a source` };
}

const targetOf = (c) => ({ id: c.it.id, lineId: c.line.lineId, kind: c.kind, make: c.it.make });

// ---- 1. the real videos
async function pickVideos(S, id) {
  const found = await findScreenLines(S);
  S.screenCands = found.list ?? []; // check 2 (screen) goes down this list when a page cannot be shown
  if (found.list) S.targets.screen = targetOf(found.list[0]);
  const taken = new Set(Object.values(S.targets).map((t) => t.id));
  const faceOk = (p) => p.make.madeAs === 'face' && p.make.availability?.face?.available !== false;
  for (const [kind, ok] of [['face', faceOk], ['ai', (p) => p.make.madeAs === 'ai']]) {
    let it = [...S.pool.filter(quiet), ...S.pool.filter((p) => !quiet(p))].find((p) => !taken.has(p.id) && usable(S, p) && ok(p));
    // none among the newest ones read: the newest such video of the whole copy (the same rule as the pool: ready, 2 or more lines)
    if (!it && kind === 'face') it = await findBeyond(S, (id, make) => make.state === 'ready' && make.lines.length >= 2 && !taken.has(id) && usable(S, { id, make }) && faceOk({ make }));
    if (it) { S.targets[kind] = { id: it.id, make: it.make }; taken.add(it.id); }
  }
  const text = (kind) => (S.targets[kind] ? `${S.targets[kind].id} (${S.targets[kind].make.lines.length} lines${quiet({ make: S.targets[kind].make }) ? '' : ', has an OK or a schedule'})` : 'none');
  check(id, Object.keys(S.targets).length > 0,
    `${S.pool.length} scripted videos read (cap ${CAP_POOL}, skipped by state ${JSON.stringify(S.skips)}); Your face: ${text('face')}; full AI video: ${text('ai')}; Real screen: ${S.targets.screen ? `${text('screen')} line ${S.targets.screen.lineId}, ${S.targets.screen.kind === 'capture' ? 'the page must be captured' : 'a captured page of the video is on file'}` : found.why}`);
  for (const kind of ['face', 'ai', 'screen']) if (!S.targets[kind]) skip(`1. ${kind}`, kind === 'screen' ? found.why : `no ${kind === 'face' ? 'Your face' : 'full AI'} video among the videos read (the checks that need it are skipped)`);
}

// ---- 2. the looks of one video and (Real screen) its shot
/** The look of each line: Real screen on its line, Your face and Text card on the rest; at least one line must change. */
function planFor(S, target) {
  const { make } = target;
  const version = S.currentVersion(S.db, target.id);
  const faceOk = make.madeAs === 'face' && make.availability?.face?.available !== false;
  const textOk = make.availability?.text?.available !== false;
  if (!faceOk && !textOk) return null;
  const picks = make.lines.map((l, i) => (l.lineId === target.lineId ? 'screen' : (faceOk && (i % 2 === 0 || !textOk) ? 'face' : 'text')));
  const shown = (l) => S.shownLook(version.package.scenes.find((s) => s.id === l.lineId), null).look;
  if (make.lines.every((l, i) => shown(l) === picks[i])) {
    const k = make.lines.findIndex((l) => l.lineId !== target.lineId);
    if (k < 0) return null;
    const other = picks[k] === 'face' ? 'text' : 'face';
    if (!(other === 'face' ? faceOk : textOk)) return null;
    picks[k] = other;
  }
  return picks;
}

/** PUT the picks (only the lines that differ), then read Make again. -> { make, bad } */
async function pickLooks(S, target, picks) {
  const bad = [];
  let make = (await S.api('GET', makeUrl(target.id))).body?.data;
  for (const [i, l] of make.lines.entries()) {
    if (l.look === picks[i]) continue;
    const r = await S.api('PUT', `${looksUrl(target.id)}/${enc(l.lineId)}`, { look: picks[i], rev: l.rev });
    if (r.status !== 200) bad.push(`PUT ${l.lineId} ${picks[i]} -> ${errOf(r)}`);
  }
  make = (await S.api('GET', makeUrl(target.id))).body?.data;
  for (const [i, l] of make.lines.entries()) if (l.look !== picks[i]) bad.push(`${l.lineId} is ${l.look}, not ${picks[i]}`);
  return { make, bad };
}

/** Runs one shot.render in-process through the real handler (the real capture when the page is not on file). `capMs` = the time allowed (what is left of the cap). */
async function runShotJob(S, jobId, capMs = CAPTURE_CAP_MS) {
  const { db } = S;
  const { addEvent, complete, fail, getJob } = await mod('src/jobs/queue.js');
  const { createHandlers } = await mod('src/jobs/handlers.js');
  const { AppError } = await mod('src/core/errors.js');
  const job = getJob(db, jobId);
  const handler = createHandlers({ db, secrets: NO_SECRETS, getSettings: () => S.settings })['shot.render'];
  const now = new Date().toISOString();
  db.run("UPDATE jobs SET status = 'running', attempts = attempts + 1, started_at = ?, updated_at = ? WHERE id = ? AND status = 'queued'", now, now, job.id);
  const controller = new AbortController();
  let timer = null;
  const capped = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const err = new AppError('job_timeout', `The shot did not finish within ${CAPTURE_CAP_MS / 60_000} minutes.`, { retryable: false });
      controller.abort(err);
      reject(err);
    }, capMs);
  });
  const t0 = performance.now();
  try {
    const ctx = { job, signal: controller.signal, log: (message, data, level = 'info') => addEvent(db, job.id, level, message, data), heartbeat: () => {} };
    const result = await Promise.race([handler(job.payload, ctx), capped]);
    complete(db, job.id, result ?? null);
    return { result, failure: null, secs: Math.round((performance.now() - t0) / 100) / 10 };
  } catch (err) {
    fail(db, job.id, err, { retryable: false });
    return { result: null, failure: err, secs: Math.round((performance.now() - t0) / 100) / 10 };
  } finally { clearTimeout(timer); }
}

/** An explanation when too little room is left for a page capture of this target, else null. */
const lowDisk = (target) => (target.kind === 'capture' && freeMb() < MIN_FREE_MB ? `only ${Math.round(freeMb())} MB free on the drive of the temp folder (a capture needs ${MIN_FREE_MB} MB)` : null);

/** The host name of the page a source gives for a line (never the whole address); '?' when it cannot be read. */
async function pageHost(S, id, lineId) {
  try {
    const { pageChoice, evidenceMap } = await mod('src/looks/adapters/screen-render.js');
    const pkg = S.currentVersion(S.db, id).package;
    const source = pkg.sources.find((s) => s.id === pageChoice(pkg, evidenceMap(S.db, pkg), lineId)?.page?.sourceId);
    return new URL(source.url).hostname || '?';
  } catch { return '?'; }
}

/** Makes the Real screen shot of the line: the remake route, then the job (`capMs` = what is left of the cap). -> an explanation when it cannot be made, else null. */
async function makeScreenShot(S, target, capMs) {
  const r = await S.api('POST', shotUrl(target.id, target.lineId, 'remake'), { look: 'screen', versionId: await versionOf(S.api, target.id) });
  if (r.status !== 202 || !r.body?.data?.job?.id) return `POST remake -> ${errOf(r)}`;
  const done = await runShotJob(S, r.body.data.job.id, capMs);
  if (done.failure) return `the shot.render job failed after ${done.secs} s: ${done.failure.code} "${done.failure.message}"${done.failure.code === 'screen_capture_failed' ? ' (the page could not be captured from this PC)' : ''}`;
  const shot = shotOf((await S.api('GET', makeUrl(target.id))).body?.data, target.lineId);
  if (shot?.state !== 'ready') return `GET make: the shot is ${JSON.stringify(shot)}`;
  target.secs = done.secs;
  return null;
}

/** Check 2 of one kind: the looks are picked (and the Real screen shot made). Sets target.picks and target.ready. */
async function prepare(S, kind) {
  const id = `2. looks and shots (${kind})`;
  const first = S.targets[kind];
  if (!first) return;
  await guarded(id, async () => {
    // Real screen: up to MAX_TRIES candidates (not a video the other checks work on), under ONE cap; the first that gives a shot counts.
    const deadline = performance.now() + CAPTURE_CAP_MS;
    const busy = new Set(['face', 'ai'].map((k) => S.targets[k]?.id));
    const queue = [first, ...(kind === 'screen' ? S.screenCands.slice(1, MAX_TRIES).filter((c) => !busy.has(c.it.id)).map(targetOf) : [])];
    const failed = [];
    for (const [k, target] of queue.entries()) {
      const left = deadline - performance.now();
      if (left <= 0) { failed.push(`the ${CAPTURE_CAP_MS / 60_000}-minute cap was used up, so ${queue.length - k} candidate(s) were not tried`); break; }
      S.targets[kind] = target;
      const label = kind === 'screen' ? `${target.id} line ${target.lineId} (page host ${await pageHost(S, target.id, target.lineId)})` : target.id;
      const picks = planFor(S, target);
      if (!picks) { failed.push(`${label}: no two looks to choose between (Your face and Text card are not both usable)`); continue; }
      const { make, bad } = await pickLooks(S, target, picks);
      S.touched.add(target.id);
      const low = !bad.length && kind === 'screen' ? lowDisk(target) : null;
      if (low) { failed.push(`${label}: ${low}`); break; }
      const why = !bad.length && kind === 'screen' ? await makeScreenShot(S, target, left) : null;
      if (why) { failed.push(`${label}: ${why}`); continue; }
      target.picks = picks;
      target.make = make;
      target.ready = bad.length === 0;
      const earlier = failed.length ? `; ${failed.length} earlier candidate(s) could not be shown: ${failed.join('; ')}` : '';
      return check(id, bad.length === 0, `${target.id}: ${picks.join(', ')}${kind === 'screen' ? `; shot of line ${target.lineId} made in ${target.secs} s (${target.kind === 'capture' ? 'real page capture' : 'a captured page of the video was reused'})${earlier}` : ''}${problems(bad)}`);
    }
    S.targets[kind] = first; // none could be made: the later checks see the first one, not ready
    skip(id, `${failed.join('; ')}${kind === 'screen' ? '; the Real screen checks are skipped' : ''}`);
  });
}

// ---- 3 and 4. apply, then apply again
const BASE_KEYS = ['job', 'versionId'];

async function applyCheck(S, kind, target) {
  const { db, api } = S;
  const id = `3. apply (${kind})`;
  const old = S.currentVersion(db, target.id);
  const versions = versionsOf(db, target.id);
  const renders = renderJobs(db);
  const jobs = jobsCount(db);
  const confirm = target.make.item.approved || target.make.item.scheduled;
  const r = await api('POST', applyUrl(target.id), { revs: revsOf(target.make.lines), versionId: await versionOf(api, target.id), ...(confirm ? { confirm: true } : {}) });
  const bad = [];
  if (r.status !== 202 || r.body?.ok !== true) bad.push(`POST apply -> ${errOf(r)}`);
  const now = S.currentVersion(db, target.id);
  const d = r.body?.data;
  if (!same(Object.keys(d ?? {}).sort(), BASE_KEYS)) bad.push(`answer keys ${JSON.stringify(Object.keys(d ?? {}))}`);
  if (versionsOf(db, target.id) !== versions + 1) bad.push(`versions ${versions} -> ${versionsOf(db, target.id)} (exactly one new)`);
  if (d?.versionId !== now.id || now.id === old.id) bad.push(`versionId ${d?.versionId} is not the new current version ${now.id}`);
  const rows = db.all('SELECT id, status FROM jobs WHERE idempotency_key = ?', `render:${now.id}`);
  if (rows.length !== 1 || d?.job?.id !== rows[0]?.id) bad.push(`content.render jobs keyed on the new version: ${rows.length}, the answer names ${d?.job?.id}`);
  if (renderJobs(db) !== renders + 1) bad.push(`content.render jobs ${renders} -> ${renderJobs(db)}`);
  if (jobsCount(db) !== jobs + 1) bad.push(`all jobs ${jobs} -> ${jobsCount(db)} (only the render may be added)`);
  const valid = S.validatePackage(now.package);
  if (!valid.ok) bad.push(`validatePackage: ${JSON.stringify(valid.issues?.slice?.(0, 2))}`);
  const kept = [];
  const changed = [];
  if (now.package.scenes.length !== old.package.scenes.length) bad.push('the number of scenes changed');
  for (const [i, line] of target.make.lines.entries()) {
    const was = old.package.scenes.find((s) => s.id === line.lineId);
    const is = now.package.scenes.find((s) => s.id === line.lineId);
    const pick = target.picks[i];
    if (!is) { bad.push(`${line.lineId} is gone`); continue; }
    if (was.narration !== is.narration) bad.push(`${line.lineId}: the words changed`);
    const shown = S.shownLook(is, null).look;
    if (S.shownLook(was, null).look === pick) {
      kept.push(line.lineId);
      if (!same(was, is)) bad.push(`${line.lineId}: not picked to change but the scene changed`);
    } else {
      changed.push(line.lineId);
      if (shown !== pick) bad.push(`${line.lineId}: picked ${pick}, the video shows ${shown}`);
    }
    if (pick === 'screen') {
      const asset = is.broll?.kind === 'page' ? db.get("SELECT kind, content_id FROM assets WHERE id = ?", is.broll.assetId) : null;
      if (!asset || asset.kind !== 'page_still' || asset.content_id !== target.id) bad.push(`${line.lineId}: the page is not a captured page_still of this video`);
    }
  }
  if (!same(old.package.topic, now.package.topic)) bad.push('the topic changed');
  S.touched.add(target.id);
  target.applied = bad.length === 0;
  check(id, bad.length === 0, `${target.id}: 202, one new version ${now.id}, render job ${d?.job?.id} (${d?.job?.status}) keyed render:${now.id}; package valid; ${changed.length} lines changed to their pick (${changed.join(', ')}), ${kept.length} already showed it and stayed byte for byte${confirm ? '; the video had an OK or a schedule: confirm:true was sent' : ''}${problems(bad)}`);
}

async function repeatCheck(S, kind, target) {
  const { db, api } = S;
  const id = `4. no change (${kind})`;
  const make = (await api('GET', makeUrl(target.id))).body?.data;
  const state = stateOf(db, target.id);
  const r = await api('POST', applyUrl(target.id), { revs: revsOf(make.lines), versionId: make.versionId });
  const bad = [];
  const current = S.currentVersion(db, target.id);
  if (r.status !== 202 || r.body?.ok !== true) bad.push(`POST apply -> ${errOf(r)}`);
  if (r.body?.data?.job !== null) bad.push(`job is ${JSON.stringify(r.body?.data?.job)}`);
  if (r.body?.data?.versionId !== current.id) bad.push(`versionId ${r.body?.data?.versionId} is not the current version`);
  if (stateOf(db, target.id) !== state) bad.push('a version, a job, the OK or a post changed');
  target.make = make;
  check(id, bad.length === 0, `${target.id}: ${r.status}, job ${JSON.stringify(r.body?.data?.job)}, version ${r.body?.data?.versionId}; versions, jobs, OK and posts as they were${problems(bad)}`);
}

// ---- 2c. make it again: a real fresh capture (a NEW page_still), then apply puts exactly that page in; twice, the newest wins
const pageIds = (db, id) => db.all("SELECT id FROM assets WHERE kind = 'page_still' AND content_id = ? ORDER BY created_at, rowid", id).map((r) => r.id);

/** One round: remake the line through the route, run the job (a real capture), apply. -> the asset that went in, or null (bad has why). */
async function makeAgainRound(S, target, round, bad) {
  const { db, api } = S;
  const had = new Set(pageIds(db, target.id));
  const r = await api('POST', shotUrl(target.id, target.lineId, 'remake'), { look: 'screen', versionId: await versionOf(api, target.id) });
  if (r.status !== 202 || !r.body?.data?.job?.id) { bad.push(`round ${round}: POST remake -> ${errOf(r)}`); return null; }
  const jobId = r.body.data.job.id;
  if (parse(db.get('SELECT payload_json FROM jobs WHERE id = ?', jobId).payload_json)?.fresh !== true) bad.push(`round ${round}: the job does not say fresh`);
  const done = await runShotJob(S, jobId);
  if (done.failure) { bad.push(`round ${round}: the page could not be captured again after ${done.secs} s: ${done.failure.code} "${done.failure.message}"`); return null; }
  const added = pageIds(db, target.id).filter((id) => !had.has(id));
  if (added.length !== 1) bad.push(`round ${round}: ${added.length} new page_still assets (exactly one expected)`);
  const [asset] = added;
  if (!asset || done.result?.assetId !== asset) bad.push(`round ${round}: the job result names ${done.result?.assetId}, the new asset is ${asset}`);
  const make = (await api('GET', makeUrl(target.id))).body?.data;
  if (shotOf(make, target.lineId)?.state !== 'ready') bad.push(`round ${round}: GET make: the shot is ${JSON.stringify(shotOf(make, target.lineId))}`);
  const versions = versionsOf(db, target.id);
  const confirm = make.item.approved || make.item.scheduled;
  const a = await api('POST', applyUrl(target.id), { revs: revsOf(make.lines), versionId: make.versionId, ...(confirm ? { confirm: true } : {}) });
  if (a.status !== 202 || !a.body?.data?.job) bad.push(`round ${round}: POST apply -> ${errOf(a)}${a.status === 202 ? ', job null (no change)' : ''}`);
  if (versionsOf(db, target.id) !== versions + 1) bad.push(`round ${round}: versions ${versions} -> ${versionsOf(db, target.id)} (exactly one new)`);
  const used = S.currentVersion(db, target.id).package.scenes.find((s) => s.id === target.lineId)?.broll?.assetId;
  if (used !== asset) bad.push(`round ${round}: the video uses ${used}, not the new asset ${asset}`);
  return asset;
}

async function makeAgainCheck(S, target) {
  const id = '2c. make it again (screen)';
  if (freeMb() < MIN_FREE_MB) return skip(id, `only ${Math.round(freeMb())} MB free on the drive of the temp folder (a capture needs ${MIN_FREE_MB} MB)`);
  const bad = [];
  const first = await makeAgainRound(S, target, 1, bad);
  const second = first ? await makeAgainRound(S, target, 2, bad) : null;
  if (first && second && first === second) bad.push('the second make again gave the same asset');
  S.touched.add(target.id);
  check(id, bad.length === 0, `${target.id} line ${target.lineId}: make again -> a real fresh capture (new asset ${first}), apply put exactly that page in (one new version); again -> ${second}, apply put in the newest${problems(bad)}`);
}

async function applyFlow(S, kind) {
  const target = S.targets[kind];
  if (!target) return;
  if (!target.ready) return skip(`3. apply (${kind})`, 'the looks of this video were not set (see check 2)');
  await guarded(`3. apply (${kind})`, () => applyCheck(S, kind, target));
  if (!target.applied) return skip(`4. no change (${kind})`, 'the first apply did not go through');
  await guarded(`4. no change (${kind})`, () => repeatCheck(S, kind, target));
  if (kind === 'screen') await guarded('2c. make it again (screen)', () => makeAgainCheck(S, target));
}

// ---- the videos for 5 and 6: one line flips between Your face and Text card, so there is a change to put in
const flipTarget = (S) => ['face', 'screen', 'ai'].map((k) => S.targets[k]).find((t) => t?.applied && t.make.madeAs === 'face' && t.make.availability?.face?.available !== false);

async function flipLine(S, target) {
  const make = (await S.api('GET', makeUrl(target.id))).body?.data;
  const line = make.lines.find((l) => l.lineId !== target.lineId && l.look === 'text') ?? make.lines.find((l) => l.lineId !== target.lineId && l.look === 'face');
  if (!line) return { why: 'no Your face or Text card line to change' };
  const to = line.look === 'text' ? 'face' : 'text';
  const r = await S.api('PUT', `${looksUrl(target.id)}/${enc(line.lineId)}`, { look: to, rev: line.rev });
  if (r.status !== 200) return { why: `PUT ${line.lineId} ${to} -> ${errOf(r)}` };
  return { line, to, make: (await S.api('GET', makeUrl(target.id))).body?.data };
}

/**
 * A video no check has applied yet, with every line set to Text card so that apply has something to put in (checks 5 and 6 when no
 * applied Your face video is there). `used` = ids already taken by an earlier fresh check. -> { id, make, what } or { why }.
 */
async function freshChange(S, used) {
  const taken = new Set(Object.values(S.targets).map((t) => t?.id));
  const seen = { applied: 0, notQuiet: 0, noText: 0, alreadyCards: 0, failed: 0 };
  for (const it of S.pool) {
    if (used.has(it.id) || taken.has(it.id)) { seen.applied += 1; continue; }
    if (!quiet(it) || !usable(S, it)) { seen.notQuiet += 1; continue; }
    if (it.make.availability?.text?.available === false) { seen.noText += 1; continue; }
    const version = S.currentVersion(S.db, it.id);
    const cards = (l) => S.shownLook(version.package.scenes.find((s) => s.id === l.lineId), null).look === 'text';
    if (it.make.lines.every(cards)) { seen.alreadyCards += 1; continue; }
    const { make, bad } = await pickLooks(S, it, it.make.lines.map(() => 'text'));
    if (bad.length) { seen.failed += 1; continue; }
    used.add(it.id);
    S.touched.add(it.id);
    return { id: it.id, make, what: `a full ${make.madeAs === 'ai' ? 'AI ' : ''}video not applied before, every line set to Text card` };
  }
  return { why: `no unapplied video with a changeable line among the ${S.pool.length} read (taken by earlier checks ${seen.applied}, with an OK or a schedule or not usable ${seen.notQuiet}, no Text card here ${seen.noText}, already all cards ${seen.alreadyCards}, looks could not be set ${seen.failed})` };
}

/** The video for check 5 or 6: a line of an applied Your face video flipped, else a fresh video set to Text card. */
async function changeable(S, used) {
  const target = flipTarget(S);
  const flip = target ? await flipLine(S, target) : { why: 'no applied Your face video' };
  if (!flip.why) return { id: target.id, make: flip.make, what: `an applied video, line ${flip.line.lineId} -> ${flip.to}` };
  const fresh = await freshChange(S, used);
  return fresh.why ? { why: `${flip.why}; ${fresh.why}` } : fresh;
}

/** An OK on the current version and a post of it, as the app writes them (on the copy only). */
function approveAndPost(S, id, { platform, state }) {
  const { db } = S;
  S.sequence += 1;
  const version = S.currentVersion(db, id);
  const now = new Date().toISOString();
  const approval = `apr_acc_${S.sequence}`;
  db.run("INSERT INTO approvals (id, content_id, version_id, content_hash, decision, reviewer, created_at) VALUES (?, ?, ?, ?, 'approved', 'owner', ?)", approval, id, version.id, version.content_hash ?? 'h', now);
  db.run('UPDATE content_items SET approved_version_id = ? WHERE id = ?', version.id, id);
  const post = `pst_acc_${S.sequence}`;
  db.run("INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, scheduled_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'api', ?, ?, ?)", post, id, platform, version.id, approval, state, new Date(Date.now() + 86_400_000).toISOString(), now, now);
  return { approval, post, version };
}

// ---- 5. approved and scheduled: ask first, then take the OK back and stop the schedule
async function confirmCheck(S, id) {
  const { db, api } = S;
  const target = await changeable(S, S.usedFresh);
  if (target.why) return skip(id, target.why);
  const { approval, post } = approveAndPost(S, target.id, { platform: 'youtube', state: 'scheduled' });
  const revs = revsOf(target.make.lines);
  const state = stateOf(db, target.id);
  const versions = versionsOf(db, target.id);
  const ask = await api('POST', applyUrl(target.id), { revs, versionId: await versionOf(api, target.id) });
  const bad = [];
  if (ask.status !== 409 || ask.body?.error?.code !== 'needs_confirm') bad.push(`without confirm -> ${errOf(ask)}`);
  if (ask.body?.error?.details?.approved !== true || ask.body?.error?.details?.scheduled !== true) bad.push(`details ${JSON.stringify(ask.body?.error?.details)}`);
  if (!/scheduled post will stop/i.test(ask.body?.error?.message ?? '')) bad.push('the warning does not say the scheduled post will stop');
  if (stateOf(db, target.id) !== state) bad.push('the refused call wrote something');
  const go = await api('POST', applyUrl(target.id), { revs, confirm: true, versionId: await versionOf(api, target.id) });
  if (go.status !== 202 || go.body?.ok !== true) bad.push(`with confirm -> ${errOf(go)}`);
  const now = S.currentVersion(db, target.id);
  if (versionsOf(db, target.id) !== versions + 1 || go.body?.data?.versionId !== now.id) bad.push('not exactly one new version');
  if (db.get('SELECT approved_version_id AS v FROM content_items WHERE id = ?', target.id).v !== null) bad.push('the OK is still on the video');
  const row = db.get('SELECT revoked_at FROM approvals WHERE id = ?', approval);
  if (!row?.revoked_at) bad.push('the approval row is not revoked');
  const posted = db.get('SELECT state FROM posts WHERE id = ?', post);
  if (posted?.state !== 'cancelled') bad.push(`the local schedule is ${posted?.state}, not cancelled`);
  if (db.all('SELECT id FROM jobs WHERE idempotency_key = ?', `render:${now.id}`).length !== 1) bad.push('no single render job for the new version');
  S.touched.add(target.id);
  check(id, bad.length === 0, `${target.id} (${target.what}, approved with a local scheduled post): without confirm ${errOf(ask)}, nothing written; with confirm ${go.status}, new version ${go.body?.data?.versionId}, OK taken back (approved_version_id null, approval revoked), post ${post} now ${posted?.state}${problems(bad)}`);
}

// ---- 6. a post that is already on the platform's side: never, not even with confirm
async function inFlightCheck(S, id) {
  const { db, api } = S;
  const target = await changeable(S, S.usedFresh); // a separate fresh video from check 5 when no applied Your face video is there
  if (target.why) return skip(id, target.why);
  approveAndPost(S, target.id, { platform: 'youtube', state: 'scheduled_remote' });
  const revs = revsOf(target.make.lines);
  const state = stateOf(db, target.id);
  const bad = [];
  const answers = [];
  for (const body of [{ revs }, { revs, confirm: true }]) {
    const r = await api('POST', applyUrl(target.id), { ...body, versionId: await versionOf(api, target.id) });
    answers.push(errOf(r));
    if (r.status !== 409 || r.body?.error?.code !== 'post_in_flight') bad.push(`${body.confirm ? 'with' : 'without'} confirm -> ${errOf(r)}`);
    if (r.body?.error?.details?.state !== 'scheduled_remote') bad.push(`details ${JSON.stringify(r.body?.error?.details)}`);
    if (stateOf(db, target.id) !== state) bad.push(`${body.confirm ? 'with' : 'without'} confirm: something was written`);
  }
  check(id, bad.length === 0, `${target.id} (${target.what}; a youtube post is scheduled_remote): ${answers.join(' | ')}; nothing written either time${problems(bad)}`);
}

// ---- 7. the page its shot used is gone: 409 no_page_for_line naming the shot (never another capture he did not see)
/**
 * The page_still the newest Real screen job of this line (current version, the line's current words) used, from the job's result;
 * null when none is on record. The same job apply reads (src/looks/apply-service.js LAST_SHOT).
 */
function recordedAssetOf(db, contentId, versionId, lineId, textHash) {
  const row = db.get(
    `SELECT result_json FROM jobs WHERE type = 'shot.render' AND status = 'succeeded'
     AND CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.contentId') END = ?
     AND CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.versionId') END = ?
     AND CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.lineId') END = ?
     AND CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.look') END = 'screen'
     AND CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.textHash') END = ?
     ORDER BY COALESCE(finished_at, updated_at) DESC, rowid DESC LIMIT 1`, contentId, versionId, lineId, textHash,
  );
  const assetId = parse(row?.result_json ?? 'null')?.assetId;
  return typeof assetId === 'string' ? assetId : null;
}

async function noPageCheck(S, id) {
  const { db, api } = S;
  const target = S.targets.screen;
  if (!target?.ready) return skip(id, 'no Real screen video was made ready (see checks 1 and 2)');
  const version = S.currentVersion(db, target.id);
  const { lineHash } = await mod('src/looks/text-hash.js');
  const scene = version.package.scenes.find((s) => s.id === target.lineId);
  const assetId = scene ? recordedAssetOf(db, target.id, version.id, target.lineId, lineHash(scene.narration)) : null;
  const asset = assetId ? db.get("SELECT id, path FROM assets WHERE id = ? AND kind = 'page_still' AND content_id = ?", assetId, target.id) : null;
  if (!asset) return skip(id, `${target.id}: the shot of line ${target.lineId} has no page_still on record in its job result (${assetId ?? 'none'})`);
  // Everything that can throw is read first; the copy is changed by the first statement inside the try and put back in the finally.
  const make = (await api('GET', makeUrl(target.id))).body?.data;
  const state = stateOf(db, target.id);
  let r = null;
  try {
    // The page's file is "moved" in the copy's row only (the file itself is never touched); the row is put back right after.
    db.run("UPDATE assets SET path = path || '.moved-by-check-7' WHERE id = ?", asset.id);
    r = await api('POST', applyUrl(target.id), { revs: revsOf(make.lines), versionId: make.versionId });
  } finally {
    db.run('UPDATE assets SET path = ? WHERE id = ?', asset.path, asset.id); // the page is back for check 3
  }
  const bad = [];
  if (r.status !== 409 || r.body?.error?.code !== 'no_page_for_line') bad.push(`POST apply -> ${errOf(r)}`);
  if (!same(r.body?.error?.details?.shots, [target.lineId])) bad.push(`details.shots ${JSON.stringify(r.body?.error?.details?.shots)}, expected ${JSON.stringify([target.lineId])}`);
  if (!/^Shots? [\d, and]+ ha(s|ve) no captured page to show\.$/.test(r.body?.error?.message ?? '')) bad.push(`message "${r.body?.error?.message}"`);
  if (!/Make this shot again/.test(r.body?.error?.hint ?? '')) bad.push(`hint "${r.body?.error?.hint}" does not tell him to make the shot again`);
  const unchanged = stateOf(db, target.id) === state;
  if (!unchanged) bad.push('the refused call wrote something');
  if (db.get('SELECT path FROM assets WHERE id = ?', asset.id)?.path !== asset.path) bad.push('the asset row was not put back');
  check(id, bad.length === 0, `${target.id}: the page its shot used (${asset.id}, named in the job result) was made unusable in the copy's row (put back after): ${errOf(r)}, details.shots ${JSON.stringify(r.body?.error?.details?.shots)}, hint "${r.body?.error?.hint ?? ''}"; versions, jobs, OK and posts unchanged: ${unchanged}${problems(bad)}`);
}

// ---- 8. the phone: phone.js blocks the write; the read works
async function phoneCheck(S, id) {
  const { db, api, phone } = S;
  const target = Object.values(S.targets).find((t) => t?.make);
  const bad = [];
  const applyPath = '/api/content/cnt_x/looks/apply';
  if (S.phoneBlocked('POST', applyPath) !== true) bad.push('phone.js does not block POST .../looks/apply');
  if (S.phoneBlocked('GET', '/api/content/cnt_x/make') !== false) bad.push('phone.js blocks GET .../make (the phone may read it)');
  let write = 'not tried (no video)';
  let read = 'not tried';
  if (target) {
    const make = (await api('GET', makeUrl(target.id))).body?.data;
    const state = stateOf(db, target.id);
    const w = await phone('POST', applyUrl(target.id), { revs: revsOf(make.lines), confirm: true, versionId: make.versionId });
    write = errOf(w);
    if (w.status !== 403 || !w.body?.error?.message) bad.push(`phone POST apply -> ${errOf(w)}`);
    if (stateOf(db, target.id) !== state) bad.push('the phone call wrote something');
    const g = await phone('GET', makeUrl(target.id));
    read = `${g.status}, canWrite ${g.body?.data?.canWrite}`;
    if (g.status !== 200 || g.body?.data?.canWrite !== false) bad.push(`phone GET make -> ${read}`);
  }
  check(id, bad.length === 0, `phone.js: POST .../looks/apply blocked ${S.phoneBlocked('POST', applyPath)}, GET .../make blocked ${S.phoneBlocked('GET', '/api/content/cnt_x/make')}; phone POST apply with confirm -> ${write}, nothing written; phone GET make -> ${read}${problems(bad)}`);
}

// ---- 9. refusals are plain, then no answer of the whole run leaks a path or a stack
async function refusalCheck(S, id) {
  const { api } = S;
  const it = Object.values(S.targets).find((t) => t?.make) ?? S.pool[0];
  const lines = it?.make.lines ?? [];
  const versionId = it ? await versionOf(api, it.id) : undefined; // so the stale-revs refusal below is about the revs, not the version
  const tries = [
    ['unknown video', 404, null, 'POST', applyUrl('cnt_does_not_exist'), { revs: {} }],
    ['bad video id', 400, null, 'POST', '/api/content/a%5Cb/looks/apply', { revs: {} }],
    ['no revs', 422, null, 'POST', it ? applyUrl(it.id) : applyUrl('x'), {}],
    ['an extra key', 422, null, 'POST', it ? applyUrl(it.id) : applyUrl('x'), { revs: {}, extra: 1 }],
    ['confirm that is not true or false', 422, null, 'POST', it ? applyUrl(it.id) : applyUrl('x'), { revs: {}, confirm: 'yes' }],
    ['revs that are not the screen', 409, 'conflict', 'POST', it ? applyUrl(it.id) : applyUrl('x'), { revs: revsOf(lines.slice(1)), versionId }],
  ];
  if (S.recording) tries.push(['a video from a recording', 409, 'not_make_video', 'POST', applyUrl(S.recording), { revs: {} }]);
  const bad = [];
  for (const [label, status, code, method, p, body] of tries) {
    if (!it && label !== 'unknown video' && label !== 'bad video id') continue;
    const r = await api(method, p, body);
    if (r.status !== status || (code && r.body?.error?.code !== code) || !r.body?.error?.message) bad.push(`${label}: ${errOf(r)} (expected ${status}${code ? ` ${code}` : ''})`);
  }
  if (!S.recording) skip('9. recording video', 'no video from a recording among the videos read');
  check(id, bad.length === 0, `${tries.length} refusals provoked, each a ${tries.map((t) => t[1]).join('/')} with a message${problems(bad)}`);
}

const LEAKS = Object.freeze([
  ['a drive path', /(^|[^A-Za-z])[A-Za-z]:[\\/](?!\/)/],
  ['a backslash path', /\\/],
  ['a home folder', /\/(?:Users|home)\//i],
  ['a stack line', /\n\s+at \S|\bat\s.*\(.*:\d+:\d+\)/],
  ['node_modules', /node_modules/],
  ['a source file line', /\.m?js:\d+/],
  ['an OS or database error code', /\b(?:ENOENT|EACCES|EPERM|EBUSY|SQLITE_\w+)\b/],
]);
const stringsOf = (v) => (typeof v === 'string' ? [v] : v && typeof v === 'object' ? Object.entries(v).flatMap(([k, x]) => [k, ...stringsOf(x)]) : []);

async function leakCheck(S, id) {
  const { db, bodies } = S;
  const bad = [];
  // The strong test, on every answer: no folder of this run or the app, and no file path of an asset of a video that was touched.
  const strong = new Set([dataDir, work, APP, MAIN_APP, copyFile, path.dirname(copyFile)].filter((p) => p.length > 8));
  const names = new Set(); // the bare file names of those assets: looked for in the refusals and apply answers only
  for (const cid of S.touched) {
    for (const { path: file } of db.all('SELECT path FROM assets WHERE content_id = ? AND path IS NOT NULL', cid)) {
      if (String(file).length >= 8 && /[\\/]/.test(file)) strong.add(String(file));
      const name = path.basename(String(file));
      if (name.length >= 10 && name.includes('.')) names.add(name);
    }
  }
  const variants = (p) => [p, p.replaceAll('\\', '\\\\'), p.replaceAll('\\', '/')].map((x) => x.toLowerCase());
  const needles = [...strong].flatMap(variants);
  // The pattern test, on every refusal and on every apply and remake answer (the screens' own texts are not scanned for patterns).
  const answers = bodies.filter((b) => b.text);
  const plain = answers.filter((b) => b.status >= 400 || (b.method === 'POST' && /\/(looks\/apply|remake)$/.test(b.path)));
  for (const b of answers) {
    const text = b.text.toLowerCase();
    const hit = needles.find((n) => text.includes(n)) ?? (plain.includes(b) ? [...names].map((n) => n.toLowerCase()).find((n) => text.includes(n)) : undefined);
    if (hit) bad.push(`${b.method} ${b.path} ${b.status}: holds "${hit.slice(0, 60)}"`);
  }
  for (const b of plain) {
    for (const [label, re] of LEAKS) {
      const found = stringsOf(b.json).find((s) => re.test(s));
      if (found) bad.push(`${b.method} ${b.path} ${b.status}: ${label} in "${found.slice(0, 70)}"`);
    }
  }
  const refused = answers.filter((b) => b.status >= 400);
  const applies = answers.filter((b) => /\/looks\/apply$/.test(b.path));
  check(id, bad.length === 0 && applies.length > 0, `${answers.length} answers of this run read (${applies.length} apply answers, ${refused.length} refusals); ${needles.length / 3 | 0} folder and asset file paths looked for in all of them; ${LEAKS.length} patterns (drive path, backslash, home folder, stack line, node_modules, source line, OS or database error code) looked for in ${plain.length} refusals and apply and remake answers${problems(bad)}`);
}

let crashed = null;
try { await main(); } catch (err) { crashed = err; } finally { cleanup(); }
if (crashed) { console.error(`SETUP/CRASH: ${crashed.stack ?? crashed}`); process.exit(2); }
const count = (s) => results.filter((r) => r.status === s).length;
console.log(`\nacceptance: ${count('PASS')} pass, ${count('FAIL')} fail, ${count('SKIP')} skip; throw-away data folder removed: ${!fs.existsSync(work)}`);
if (!count('FAIL') && !count('PASS')) { console.log('NOTHING RAN: every check was skipped'); process.exit(1); }
console.log(count('FAIL') ? 'FAILED' : `ALL PASS${count('SKIP') ? ` (${count('SKIP')} skipped: see the SKIP lines)` : ''}`);
process.exit(count('FAIL') ? 1 : 0);
