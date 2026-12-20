// Real-data acceptance for the P1D D3 shot framework (remake route, queue position, the shot.render job, the preview), plan PR D3 "verify".
//
// Runs the release code on a COPY of the live database (VACUUM INTO: the live file is opened read-only, never written). The copy
// is writable (a remake adds a job row; One look sets Real screen on one video of the copy when none has it), lives in its own
// folder and is removed however the run ends (also on Ctrl-C). The data folder of this run is throw-away too. The app's real route
// handlers answer on 127.0.0.1 (a free port, never the app's own) behind the app's own guard (createGuard: session cookie, CSRF
// token, phone refusal); like src/server.js the handler sets req.viaPhone from what the guard answers. No worker loop runs: the
// jobs that are run (check d: the first of up to 3 candidate lines that gives a picture ends it) are shot.render jobs, run in-process
// through the real handler with the real page capture (the network: the page of the source), all together capped at 3 minutes. No
// other job type is ever run, nothing is published, no account is reached.
//   node scripts/acceptance/p1d-shots.mjs
// Env: ASM_LIVE_DATA_DIR = folder holding the live app.db (default: this checkout's data/, else the main app's data/),
//      ASM_ACCEPT_TMP = where the copy goes (default <main app>/.worktrees/suite-tmp-r),
//      ASM_EXPECT_LATEST = optional: the migration number this release must end at (check a fails when it differs).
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
// The words of a refusal's details as the person reads them (JSON would add \" escapes that look like a Windows path).
const detailTexts = (details) => (Array.isArray(details) ? details.flatMap((d) => [d?.path, d?.message].filter((x) => typeof x === 'string' && x)) : []);
const CAP_POOL = 30; // scripted videos read
const CAP_SCAN = 150; // videos looked at to find them
const CAP_PROBE_ITEMS = 30; // videos whose lines are looked at for a page
const CAPTURE_CAP_MS = 3 * 60_000; // all the real captures of check d together (one cap, not one per try)
const MAX_TRIES = 3; // candidates (a video and a line a source page says) check d tries before it gives up
const MIN_FREE_MB = 1200; // C: free space below which no capture is tried
const IMAGE_TYPE = /^image\/(jpeg|png)\b/;
const LEAKY = /\b[A-Za-z]:[\\/]|\\|\n\s+at\s|node_modules|\.m?js:\d+|\/(?:Users|home)\//i; // a path, a drive letter or a stack in a text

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
const parse = (text) => { try { return JSON.parse(text); } catch { return null; } };
const makeUrl = (id) => `/api/content/${enc(id)}/make`;
const looksUrl = (id) => `/api/content/${enc(id)}/looks`;
const shotUrl = (id, lineId, tail) => `/api/content/${enc(id)}/shots/${enc(lineId)}/${tail}`;
const errOf = (res) => `${res.status} ${res.body?.error?.code ?? '-'} "${res.body?.error?.message ?? ''}"`;

if (!fs.existsSync(LIVE_DB)) setupFail(`no live database at ${LIVE_DB} (set ASM_LIVE_DATA_DIR to the folder that holds app.db)`);
const tmpBase = process.env.ASM_ACCEPT_TMP ?? path.join(MAIN_APP, '.worktrees', 'suite-tmp-r');
fs.mkdirSync(tmpBase, { recursive: true });
const work = fs.mkdtempSync(path.join(tmpBase, 'accept-p1d-shots-'));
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
  const looksMake = (await mod('src/web/api-looks-make.js')).registerLooksMake(router, ctx, { checks });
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
  const objs = raw.prepare("SELECT type, name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name").all();
  return {
    versions: raw.prepare('SELECT version FROM schema_migrations ORDER BY version').all().map((r) => r.version),
    objs: objs.map((o) => `${o.type}:${o.name}`),
  };
}
const migrationsText = (s) => `${s.versions.length}/${Math.max(...s.versions)}`;

const snapOf = (db, cid) => ({
  versions: db.get('SELECT COUNT(*) AS n FROM content_versions WHERE content_id = ?', cid).n,
  current: db.get('SELECT current_version_id AS v FROM content_items WHERE id = ?', cid).v,
  approved: db.get('SELECT approved_version_id AS v FROM content_items WHERE id = ?', cid).v,
  active: db.get("SELECT COUNT(*) AS n FROM approvals WHERE content_id = ? AND decision = 'approved' AND revoked_at IS NULL", cid).n,
});
const totalsOf = (db) => ({
  jobs: db.get('SELECT COUNT(*) AS n FROM jobs').n,
  versions: db.get('SELECT COUNT(*) AS n FROM content_versions').n,
  approvals: db.get("SELECT COUNT(*) AS n FROM approvals WHERE decision = 'approved' AND revoked_at IS NULL").n,
});
const jobsOf = (db) => db.get('SELECT COUNT(*) AS n FROM jobs').n;
const revsOf = (lines) => Object.fromEntries(lines.map((l) => [l.lineId, l.rev]));
// The script version GET Make shows now: a Mix or Remake write must send it back (the real screen does), else it gets a 409 Reload.
const versionOf = async (api, id) => (await api('GET', makeUrl(id))).body?.data?.versionId;
const jobStatus = (db, id) => db.get('SELECT status FROM jobs WHERE id = ?', id)?.status ?? null;
const isImage = (buf) => (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) || (buf.length > 4 && buf.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])));
const shotOf = (make, lineId) => (make?.shots ?? []).find((s) => s.lineId === lineId) ?? null;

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
  const srv = await serve(db, settings);
  const S = {
    db, settings, ...srv, before, after, migrations, totals: totalsOf(db), pool: [], snaps: {}, skips: {}, recording: null, noScript: null,
    queued: null, enqueued: 0, preview: null, setLook: null, jobFailure: null, cands: [], extra: [], read: new Set(),
    currentVersion: (await mod('src/content/store.js')).currentVersion,
    renderScreen: (await mod('src/looks/adapters/screen-render.js')).renderScreen,
    previewsRoot: (await mod('src/looks/preview-files.js')).previewsRoot,
  };
  const run = (id, fn) => guarded(id, () => fn(S, id));
  try {
    await loadPool(S);
    await findRecording(S);
    await run('a. setup', setupCheck);
    await run('b. text remake', textCheck);
    await run('c. queue position', queueCheck);
    await run('d. real capture', captureCheck);
    await run('f. caps and the phone', capsCheck);
    await run('g. plain errors', errorCheck); // before e on purpose: e then also covers the refusals g provokes
    await run('e. versions and approvals untouched', approvalCheck);
  } finally { await srv.close(); }
  db.close();
}

/** The newest scripted videos (state ready) with their GET make answers, and a snapshot of each one's versions and approvals. */
async function loadPool(S) {
  const { db, api } = S;
  for (const { id } of db.all('SELECT id FROM content_items ORDER BY created_at DESC LIMIT ?', CAP_SCAN)) {
    if (S.pool.length >= CAP_POOL) break;
    S.read.add(id);
    const r = await api('GET', makeUrl(id));
    const state = r.body?.data?.state;
    if (r.status !== 200) { S.skips[`http ${r.status}`] = (S.skips[`http ${r.status}`] ?? 0) + 1; continue; }
    if (state !== 'ready') {
      S.skips[state] = (S.skips[state] ?? 0) + 1;
      if (state === 'recording') S.recording ??= id;
      if (state === 'no_script') S.noScript ??= id;
      continue;
    }
    S.pool.push({ id, make: r.body.data });
    S.snaps[id] = snapOf(db, id);
  }
}

/** When none of the videos read comes from a recording: the newest one of the whole copy (the same rule: GET make says 'recording'), read only. */
async function findRecording(S) {
  if (S.recording) return;
  for (const { id } of S.db.all('SELECT id FROM content_items ORDER BY created_at DESC')) {
    if (S.read.has(id)) continue;
    const r = await S.api('GET', makeUrl(id));
    if (r.status === 200 && r.body?.data?.state === 'recording') { S.recording = id; return; }
  }
}

// ---- a. setup: migrations unchanged, counts before
function setupCheck(S, id) {
  const { before, after, migrations, totals } = S;
  const applied = after.versions.filter((v) => !before.versions.includes(v));
  const removed = before.objs.filter((o) => !after.objs.includes(o));
  const inCode = `${migrations.length}/${Math.max(...migrations.map((m) => m.version))}`;
  const latest = Math.max(...after.versions);
  const bad = [];
  if (migrationsText(after) !== inCode) bad.push(`after opening ${migrationsText(after)} but the code has ${inCode}`);
  if (removed.length) bad.push(`objects gone after opening: ${removed}`);
  if (process.env.ASM_EXPECT_LATEST && Number(process.env.ASM_EXPECT_LATEST) !== latest) bad.push(`expected the latest migration ${process.env.ASM_EXPECT_LATEST} but it is ${latest}`);
  if (!S.pool.length) bad.push(`no scripted video among the newest ${CAP_SCAN} (skipped by state: ${JSON.stringify(S.skips)})`);
  check(id, bad.length === 0,
    `live copy before: migrations (count/latest) ${migrationsText(before)}; after opening with this code ${migrationsText(after)}; in the code ${inCode}; applied now ${applied.length ? JSON.stringify(applied) : 'none'}; ` +
    `before the checks: ${totals.jobs} jobs, ${totals.versions} content_versions, ${totals.approvals} active approvals; ${S.pool.length} scripted videos read (cap ${CAP_POOL}), skipped by state ${JSON.stringify(S.skips)}${problems(bad)}`);
}

// ---- b. text remake: ready at once, no job row
async function textCheck(S, id) {
  const { api, db, pool } = S;
  const it = pool.find((p) => p.make.lines.some((l) => l.look === 'text')) ?? pool[0];
  if (!it) return skip(id, 'no scripted video to make a Text card on');
  const line = it.make.lines.find((l) => l.look === 'text') ?? it.make.lines[0];
  const jobsBefore = jobsOf(db);
  const r = await api('POST', shotUrl(it.id, line.lineId, 'remake'), { look: 'text', versionId: await versionOf(api, it.id) });
  const d = r.body?.data;
  const bad = [];
  if (r.status !== 200 || r.body?.ok !== true) bad.push(`POST remake -> ${errOf(r)}`);
  if (d?.job !== null) bad.push(`job is ${JSON.stringify(d?.job)} (a Text card needs none)`);
  if (d?.shot?.state !== 'ready' || d?.shot?.look !== 'text') bad.push(`shot is ${JSON.stringify(d?.shot)}`);
  if (jobsOf(db) !== jobsBefore) bad.push(`jobs rows ${jobsBefore} -> ${jobsOf(db)}`);
  check(id, bad.length === 0, `${it.id} line ${line.lineId} (the line's look is ${line.look}${line.look === 'text' ? '' : ': no line of the newest videos had Text, the look was asked for in the body'}): POST remake { look: 'text' } -> ${r.status}, job ${JSON.stringify(d?.job)}, state ${d?.shot?.state}; jobs rows ${jobsBefore} -> ${jobsOf(db)}${problems(bad)}`);
}

/** What the capture would do for one line: 'capture' (it needs the page), 'cached' (a picture of the video is there), or null (no page says it). */
async function probe(S, it, line) {
  const version = S.currentVersion(S.db, it.id);
  const scene = version?.package?.scenes?.find((s) => s.id === line.lineId);
  if (!scene) return null;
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
 * The lines the page capture can work on (ones a source quotes word for word), on videos where Real screen is available: up to MAX_TRIES,
 * the first line of each video before a second line of one (a video's lines often quote one page). The first one is the line this check
 * always took. When no line needs the page but one has a captured page of the video, that one alone. -> { list } or { why }
 */
async function findLines(S) {
  const usable = S.pool.filter((p) => p.make.availability?.screen?.available === true);
  if (!usable.length) return { why: `Real screen is not available on this PC (${S.pool[0]?.make.availability?.screen?.reason ?? 'no reason given'})` };
  const firsts = [];
  const more = [];
  let cached = null;
  for (const it of usable.slice(0, CAP_PROBE_ITEMS)) {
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
  return cached ? { list: [cached] } : { why: `no line of the ${Math.min(usable.length, CAP_PROBE_ITEMS)} newest videos with Real screen is quoted word for word by a source` };
}

/** The shot lines of the video have to carry the look Real screen (a shot's state is read for the line's own look): One look on the copy when they do not. */
async function withScreenLook(S, found) {
  const { api } = S;
  let make = found.it.make;
  if (make.lines.find((l) => l.lineId === found.line.lineId)?.look !== 'screen') {
    const r = await api('POST', `${looksUrl(found.it.id)}/mix`, { mode: 'one', look: 'screen', revs: revsOf(make.lines), versionId: await versionOf(api, found.it.id) });
    if (r.status !== 201) return { why: `One look could not set Real screen on the copy of ${found.it.id}: ${errOf(r)}` };
    S.setLook = found.it.id;
    const again = await api('GET', makeUrl(found.it.id));
    make = again.body?.data;
  }
  const line = make?.lines?.find((l) => l.lineId === found.line.lineId);
  if (line?.look !== 'screen') return { why: `the line stayed ${line?.look ?? 'unknown'} after One look` };
  return { id: found.it.id, make, line };
}

// ---- c. queue position: two Real screen remakes, one waits behind the other
async function queueCheck(S, id) {
  const { api, db } = S;
  const { list, why } = await findLines(S);
  if (why) return skip(id, why);
  S.cands = list; // check d tries these in order
  const found = list[0];
  const set = await withScreenLook(S, found);
  if (set.why) return skip(id, set.why);
  const second = set.make.lines.find((l) => l.lineId !== set.line.lineId && l.look === 'screen');
  const bad = [];
  const post = async (line) => {
    const r = await api('POST', shotUrl(set.id, line.lineId, 'remake'), { look: 'screen', versionId: await versionOf(api, set.id) });
    if (r.status !== 202 || !r.body?.data?.job?.id) { bad.push(`POST remake ${line.lineId} -> ${errOf(r)}`); return null; }
    S.enqueued += 1;
    return { lineId: line.lineId, jobId: r.body.data.job.id };
  };
  const first = await post(set.line);
  const next = second && first ? await post(second) : null;
  S.queued = first ? { id: set.id, kind: found.kind, first, second: next } : null;
  const make = (await api('GET', makeUrl(set.id))).body?.data;
  const a = first ? shotOf(make, first.lineId) : null;
  const b = next ? shotOf(make, next.lineId) : null;
  const waits = (s) => s && (s.state === 'queued' || s.state === 'making');
  const shape = (e) => (e.contentId === set.id && typeof e.lineId === 'string') || (e.contentId === '' && e.lineId === null);
  if (first && (!waits(a) || !Number.isInteger(a.position) || a.position < 1)) bad.push(`first shot: ${JSON.stringify(a)}`);
  if (a && a.ahead.length !== a.position - 1) bad.push(`first shot: position ${a.position} but ${a.ahead.length} ahead`);
  if (next) {
    if (!waits(b) || !Number.isInteger(b.position) || b.position < 2) bad.push(`second shot: ${JSON.stringify(b)}`);
    if (a && b && b.position !== a.position + 1) bad.push(`second position ${b.position} is not first ${a.position} + 1`);
    if (b && b.ahead.length !== b.position - 1) bad.push(`second shot: position ${b.position} but ${b.ahead.length} ahead`);
    if (b && !b.ahead.some((e) => e.type === 'shot.render' && e.contentId === set.id && e.lineId === first?.lineId)) bad.push('the second shot does not name the first as ahead of it');
  }
  const leaked = [a, b].filter(Boolean).flatMap((s) => s.ahead).filter((e) => !shape(e));
  if (leaked.length) bad.push(`ahead names ids of another video: ${JSON.stringify(leaked.slice(0, 2))}`);
  const foreign = S.pool.filter((p) => p.id !== set.id && JSON.stringify([a, b]).includes(p.id));
  if (foreign.length) bad.push(`an answer names the video ${foreign[0].id}`);
  if (make?.queue?.waiting < (next ? 2 : 1)) bad.push(`queue says ${JSON.stringify(make?.queue)}`);
  if (!next) note('only one Real screen line on this video: the second shot (position >= 2) was not checked');
  check(id, bad.length === 0 && Boolean(first),
    `${set.id} (${found.kind === 'capture' ? 'a source page says the line and must be captured' : 'a captured page of the video exists'}${S.setLook ? '; One look set Real screen on the copy first' : ''}): ` +
    `first shot ${first?.lineId} -> ${a?.state} position ${a?.position}, ${a?.ahead?.length} ahead; second ${next?.lineId ?? '-'} -> ${b?.state ?? '-'} position ${b?.position ?? '-'}, ${b?.ahead?.length ?? '-'} ahead (other videos' jobs show as { contentId: '', lineId: null }); queue ${JSON.stringify(make?.queue)}${problems(bad)}`);
}

/** The files kept for one Real screen shot (<preview folder>/<video>/<version>/<line>.screen.<ext>). */
const previewFiles = (S, id, lineId) => {
  const dir = path.join(S.previewsRoot(), id);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { recursive: true }).map((f) => path.join(dir, String(f))).filter((f) => path.basename(f).startsWith(`${lineId}.screen.`) && fs.statSync(f).isFile());
};

/** Runs one queued shot.render job in-process through the real handler. `capMs` = what is left of check d's one cap. -> { result, failure, secs } */
async function runShotJob(S, jobId, capMs) {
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
  let result = null;
  let failure = null;
  try {
    const ctx = { job, signal: controller.signal, log: (message, data, level = 'info') => addEvent(db, job.id, level, message, data), heartbeat: () => {} };
    result = await Promise.race([handler(job.payload, ctx), capped]);
    complete(db, job.id, result ?? null);
  } catch (err) {
    failure = err;
    fail(db, job.id, err, { retryable: false });
  } finally { clearTimeout(timer); }
  return { result, failure, secs: Math.round((performance.now() - t0) / 100) / 10 };
}

/** The host name of the page a source gives for a line (never the whole address); '?' when it cannot be read. */
async function pageHost(S, id, lineId) {
  try {
    const { pageChoice, evidenceMap } = await mod('src/looks/adapters/screen-render.js');
    const pkg = S.currentVersion(S.db, id).package;
    const source = pkg.sources.find((s) => s.id === pageChoice(pkg, evidenceMap(S.db, pkg), lineId)?.page?.sourceId);
    return new URL(source.url).hostname || '?';
  } catch { return '?'; }
}

/** Queues the Real screen shot of one more candidate by the remake route (as check c does), or finds the job check c already queued for it. -> { jobId } or { code, message } */
async function queueExtra(S, c) {
  const { db, api } = S;
  const held = [S.queued.first, S.queued.second].find((q) => q && S.queued.id === c.it.id && q.lineId === c.line.lineId && jobStatus(db, q.jobId) === 'queued');
  if (held) return { jobId: held.jobId };
  const was = S.setLook;
  const make = (await api('GET', makeUrl(c.it.id))).body?.data ?? c.it.make; // the pool's read is older than check c's writes
  const set = await withScreenLook(S, { it: { ...c.it, make }, line: c.line });
  if (S.setLook !== was) S.setLook = was; // check c's own text keeps naming its video only; this video is listed in S.extra
  S.extra.push(c.it.id);
  if (set.why) return { code: 'look_not_set', message: set.why };
  const r = await api('POST', shotUrl(c.it.id, c.line.lineId, 'remake'), { look: 'screen', versionId: await versionOf(api, c.it.id) });
  if (r.status !== 202 || !r.body?.data?.job?.id) return { code: r.body?.error?.code ?? `http_${r.status}`, message: String(r.body?.error?.message ?? '') };
  S.enqueued += 1;
  return { jobId: r.body.data.job.id };
}

// ---- d. one real capture through the real shot.render handler: up to MAX_TRIES candidates, the first success counts
async function captureCheck(S, id) {
  const { db, api } = S;
  if (!S.queued) return skip(id, 'no Real screen shot was queued by check c, so there is no job to run');
  const free = (() => { const st = fs.statfsSync(work); return Number(st.bavail) * Number(st.bsize) / (1024 * 1024); })();
  if (free < MIN_FREE_MB) return skip(id, `only ${Math.round(free)} MB free on the drive of the temp folder (the capture needs ${MIN_FREE_MB} MB)`);
  const cands = S.cands.slice(0, MAX_TRIES);
  const deadline = performance.now() + CAPTURE_CAP_MS; // ONE cap for all the tries together
  const failed = [];
  let won = null;
  let stopped = '';
  for (const [k, c] of cands.entries()) {
    const left = deadline - performance.now();
    if (left <= 0) { stopped = `; the ${CAPTURE_CAP_MS / 60_000}-minute cap was used up, so ${cands.length - k} candidate(s) were not tried`; break; }
    const t = { id: c.it.id, lineId: c.line.lineId, kind: c.kind, host: await pageHost(S, c.it.id, c.line.lineId) };
    const q = k === 0 ? { jobId: S.queued.first.jobId } : await queueExtra(S, c);
    if (!q.jobId) { failed.push({ ...t, ...q }); continue; }
    const done = await runShotJob(S, q.jobId, left);
    if (!done.failure) { won = { ...t, jobId: q.jobId, result: done.result, secs: done.secs }; break; }
    const message = String(done.failure.message ?? '');
    S.errors.push({ status: done.failure.status ?? 0, where: 'job shot.render', text: message });
    S.jobFailure = done.failure;
    failed.push({ ...t, code: done.failure.code, message, secs: done.secs });
  }
  const plain = (t) => Boolean(t.message) && !LEAKY.test(t.message);
  const said = (t) => `${t.id} line ${t.lineId} (page host ${t.host}): ${t.code ?? '-'} ${plain(t) ? `"${t.message}"` : '(not a plain answer: it holds a path or a stack, or has no message)'}${t.secs === undefined ? '' : ` after ${t.secs} s`}`;
  if (!won) {
    const all = failed.map(said).join('; ');
    if (failed.length && failed.every((t) => t.code === 'screen_capture_failed' && plain(t))) return skip(id, `no page could be captured from this PC (${all}); no picture to check`);
    return check(id, false, `no picture from ${failed.length} of ${cands.length} candidate(s): ${all}${stopped}`);
  }
  const bad = failed.filter((t) => !plain(t)).map((t) => `a failed candidate's answer is not plain (${said(t)})`);
  const { secs, result } = won;
  const make = (await api('GET', makeUrl(won.id))).body?.data;
  const shot = shotOf(make, won.lineId);
  if (shot?.state !== 'ready' || typeof shot?.previewUrl !== 'string') bad.push(`GET make: the shot is ${JSON.stringify(shot)}`);
  const got = typeof shot?.previewUrl === 'string' ? await api('GET', shot.previewUrl) : null;
  const type = String(got?.headers?.['content-type'] ?? '');
  if (!got || got.status !== 200) bad.push(`GET preview -> ${got?.status}`);
  else {
    if (!IMAGE_TYPE.test(type)) bad.push(`preview content-type "${type}"`);
    if (!got.bytes.length) bad.push('preview has no bytes');
    else if (!isImage(got.bytes)) bad.push('preview bytes are not a JPEG or PNG');
  }
  const files = previewFiles(S, won.id, won.lineId);
  const inside = files.filter((f) => !path.relative(dataDir, f).startsWith('..') && !path.isAbsolute(path.relative(dataDir, f)));
  if (!inside.length) bad.push(`no preview file under the throw-away data folder (found ${files.length} files)`);
  if (jobStatus(db, won.jobId) !== 'succeeded') bad.push(`the job row says ${jobStatus(db, won.jobId)}`);
  S.preview = got && got.status === 200 && IMAGE_TYPE.test(type) && got.bytes.length ? { url: shot.previewUrl, bytes: got.bytes.length, type } : null;
  const earlier = failed.length ? `candidate ${failed.length + 1} of ${cands.length} (${failed.length} before it failed: ${failed.map(said).join('; ')}); ` : '';
  check(id, bad.length === 0, `${earlier}${won.id} line ${won.lineId} (page host ${won.host}) ${secs} s, ${won.kind === 'capture' ? 'a real page capture' : 'a captured page of the video was reused (no network)'}; job result ${JSON.stringify(result)}; GET make -> ${shot?.state}, previewUrl ${shot?.previewUrl}; ` +
    `GET preview -> ${got?.status} ${type} ${got?.bytes?.length} bytes; ${inside.length} file(s) under the throw-away data folder (${inside.map((f) => path.relative(dataDir, f).replaceAll('\\', '/')).join(', ')}); ${Math.round(free)} MB free before${problems(bad)}`);
}

// ---- f. caps and the phone: 409 for a shot already being made, 403 for the phone, the picture still readable from the phone
async function capsCheck(S, id) {
  const { api, phone, db } = S;
  const item = S.queued ? { id: S.queued.id, lineId: S.queued.first.lineId } : { id: S.pool[0]?.id, lineId: S.pool[0]?.make.lines[0]?.lineId };
  if (!item.id) return skip(id, 'no scripted video to try');
  const bad = [];
  const active = S.queued ? [S.queued.first, S.queued.second].filter((q) => q && ['queued', 'running'].includes(jobStatus(db, q.jobId)))[0] : null;
  let again = 'skipped (no shot is still waiting)';
  if (active) {
    const jobs = jobsOf(db);
    const r = await api('POST', shotUrl(S.queued.id, active.lineId, 'remake'), { look: 'screen', versionId: await versionOf(api, S.queued.id) });
    again = errOf(r);
    if (r.status !== 409 || r.body?.error?.code !== 'shot_job_exists') bad.push(`remake of a shot being made -> ${errOf(r)}`);
    if (jobsOf(db) !== jobs) bad.push('the refused remake added a job row');
  } else skip(`${id} (409)`, 'no Real screen shot is still waiting (check c made none, or it was not queued)');
  const jobs = jobsOf(db);
  const p = await phone('POST', shotUrl(item.id, item.lineId, 'remake'), { look: 'text' });
  if (p.status !== 403 || !p.body?.error?.message) bad.push(`phone POST remake -> ${errOf(p)}`);
  if (jobsOf(db) !== jobs) bad.push('the refused phone remake added a job row');
  check(id, bad.length === 0, `remake of a shot already being made -> ${again}; phone POST remake -> ${errOf(p)}; jobs rows unchanged by both: ${jobsOf(db) === jobs}${problems(bad)}`);
  if (!S.preview) return skip('f. phone reads the preview', 'no picture was made by check d (see its line)');
  const g = await phone('GET', S.preview.url);
  const type = String(g.headers['content-type'] ?? '');
  const ok = g.status === 200 && IMAGE_TYPE.test(type) && g.bytes.length > 0 && isImage(g.bytes);
  check('f. phone reads the preview', ok, `phone GET preview -> ${g.status} ${type} ${g.bytes.length} bytes (laptop read ${S.preview.bytes} bytes)`);
}

// ---- g. every refused answer of this run reads plainly: no path, drive letter or stack
async function errorCheck(S, id) {
  const { api, errors } = S;
  const it = S.pool[0];
  const line = it?.make.lines[0]?.lineId ?? 'line_x';
  const tries = [
    ['unknown video', 'POST', shotUrl('cnt_does_not_exist', 'line_x', 'remake'), {}],
    ['bad video id', 'POST', '/api/content/a%5Cb/shots/line_x/remake', {}],
    ['bad line id', 'POST', `/api/content/${enc(it?.id ?? 'x')}/shots/a%5Cb/remake`, {}],
    ['unknown line', 'POST', it ? shotUrl(it.id, 'line_zzz_none', 'remake') : shotUrl('cnt_does_not_exist', 'line_x', 'remake'), {}],
    ['unknown look', 'POST', it ? shotUrl(it.id, line, 'remake') : shotUrl('cnt_does_not_exist', 'line_x', 'remake'), { look: 'nope' }],
    ['extra key', 'POST', it ? shotUrl(it.id, line, 'remake') : shotUrl('cnt_does_not_exist', 'line_x', 'remake'), { look: 'text', extra: 1 }],
    ['a look with no maker yet', 'POST', it ? shotUrl(it.id, line, 'remake') : shotUrl('cnt_does_not_exist', 'line_x', 'remake'), { look: '3d' }],
    ['preview without look', 'GET', it ? shotUrl(it.id, line, 'preview') : shotUrl('cnt_does_not_exist', 'line_x', 'preview')],
    ['preview not made', 'GET', it ? `${shotUrl(it.id, line, 'preview')}?look=riso` : `${shotUrl('cnt_does_not_exist', 'line_x', 'preview')}?look=riso`],
    ['preview of an unknown video', 'GET', `${shotUrl('cnt_does_not_exist', 'line_x', 'preview')}?look=screen`],
    ['preview with a path for a line', 'GET', '/api/content/a%5Cb/shots/..%2F..%2Fapp/preview?look=screen'],
  ];
  if (S.recording) tries.push(['remake on a recording video', 'POST', shotUrl(S.recording, 'line_x', 'remake'), {}]);
  if (S.noScript) tries.push(['remake on a video with no script', 'POST', shotUrl(S.noScript, 'line_x', 'remake'), {}]);
  const bad = [];
  for (const [label, method, p, body] of tries) {
    const r = await api(method, p, body);
    if (r.status < 400 || r.status > 499) bad.push(`${label}: ${method} -> ${r.status}`);
  }
  const leaks = errors.filter((e) => LEAKY.test(e.text));
  for (const e of leaks) bad.push(`${e.where} ${e.status}: ${e.text.slice(0, 80)}`);
  if (errors.some((e) => !e.text)) bad.push('a refused answer has no message');
  if (!S.recording) skip(`${id} (recording video)`, 'no recording video among the videos read');
  if (!S.noScript) skip(`${id} (video with no script)`, 'no video with no script among the videos read');
  const statuses = errors.reduce((o, e) => ({ ...o, [e.status]: (o[e.status] ?? 0) + 1 }), {});
  check(id, bad.length === 0 && errors.length > 0, `${tries.length} refusals provoked; ${errors.length} refused answers of this run read (by status ${JSON.stringify(statuses)}; the failed capture's message, if any, is among them), ${leaks.length} with a path, drive letter or stack${problems(bad)}`);
}

// ---- e. no version or approval changed on any video read; jobs grew only by the remakes that were queued
function approvalCheck(S, id) {
  const { db } = S;
  const bad = [];
  for (const [cid, was] of Object.entries(S.snaps)) {
    const now = snapOf(db, cid);
    for (const key of Object.keys(was)) if (was[key] !== now[key]) bad.push(`${cid}: ${key} ${was[key]} -> ${now[key]}`);
  }
  const now = totalsOf(db);
  if (now.versions !== S.totals.versions) bad.push(`content_versions ${S.totals.versions} -> ${now.versions}`);
  if (now.approvals !== S.totals.approvals) bad.push(`active approvals ${S.totals.approvals} -> ${now.approvals}`);
  if (now.jobs !== S.totals.jobs + S.enqueued) bad.push(`jobs ${S.totals.jobs} -> ${now.jobs} but ${S.enqueued} remakes were queued`);
  const touched = [S.queued?.id, S.setLook, ...S.extra].filter(Boolean);
  check(id, bad.length === 0, `${Object.keys(S.snaps).length} videos compared (versions, current and approved version ids, active approvals), ${touched.length ? `touched: ${[...new Set(touched)].join(', ')}` : 'none was touched by a queued shot'}; ` +
    `content_versions ${S.totals.versions} -> ${now.versions}; active approvals ${S.totals.approvals} -> ${now.approvals}; jobs ${S.totals.jobs} -> ${now.jobs} (${S.enqueued} queued by remake)${problems(bad)}`);
}

let crashed = null;
try { await main(); } catch (err) { crashed = err; } finally { cleanup(); }
if (crashed) { console.error(`SETUP/CRASH: ${crashed.stack ?? crashed}`); process.exit(2); }
const count = (s) => results.filter((r) => r.status === s).length;
console.log(`\nacceptance: ${count('PASS')} pass, ${count('FAIL')} fail, ${count('SKIP')} skip; copy removed: ${!fs.existsSync(work)}`);
process.exit(count('FAIL') ? 1 : 0);
