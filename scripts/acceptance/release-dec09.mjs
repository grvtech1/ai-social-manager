// Real-data acceptance for the 9 Dec release (v3 scorecard + quick fixes + v5 shell + H3 Flash engine), gate step 4.
//
// Runs the release code on a COPY of the live database (VACUUM INTO: the live file is opened read-only and never written).
// The copy is WRITABLE (migration 33 must run on it) and lives in its own folder under the app's .worktrees/suite-tmp-a, which is
// removed however the run ends (also on Ctrl-C). No network, no worker, no publishing; the app's data folder for this run is a
// throw-away folder too, so no log or settings file of the live app is touched.
//
//   node scripts/acceptance/release-dec09.mjs
// Env: ASM_LIVE_DATA_DIR = the folder holding the live app.db (default <app>/data; from a worktree set it to the main app's data folder),
//      ASM_ACCEPT_TMP = where the copy goes (default <main app>/.worktrees/suite-tmp-a).
// Exit: 0 all checks pass (SKIP is not a failure), 1 a check failed, 2 setup problem (no live database, copy failed).
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { makeCopyCleanup } from './db-copy.mjs';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const LIVE_DATA = path.resolve(process.env.ASM_LIVE_DATA_DIR ?? path.join(APP, 'data'));
const LIVE_DB = path.join(LIVE_DATA, 'app.db');
const MIN_MIGRATION = 33;
const DEVANAGARI = /[ऀ-ॿ]/;
const TOKEN_LIKE = /\b(EAA|ya29\.|sk-|AIza|KGAT_)/;

const results = [];
const report = (id, status, text) => {
  results.push({ id, status });
  console.log(`${status} ${id}: ${text}`);
};
const check = (id, ok, text) => report(id, ok ? 'PASS' : 'FAIL', text);
const skip = (id, text) => report(id, 'SKIP', text);
const setupFail = (msg) => { console.error(`SETUP: ${msg}`); process.exit(2); };

if (!fs.existsSync(LIVE_DB)) setupFail(`no live database at ${LIVE_DB} (set ASM_LIVE_DATA_DIR to the folder that holds app.db)`);

const tmpBase = process.env.ASM_ACCEPT_TMP ?? path.resolve(APP, '..', '..', '.worktrees', 'suite-tmp-a');
fs.mkdirSync(tmpBase, { recursive: true });
const work = fs.mkdtempSync(path.join(tmpBase, 'accept-dec09-'));
const cleanup = makeCopyCleanup(work);
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { cleanup(); process.exit(130); });
// the app's own data folder for this process (config.js reads it at import): never the live one
const dataDir = path.join(work, 'data');
fs.mkdirSync(dataDir);
process.env.ASM_DATA_DIR = dataDir;
process.env.ASM_NO_WORKER = '1';
const copyFile = path.join(work, 'copy.db');

const counts = (db) => Object.fromEntries(['content_items', 'topics', 'renders'].map((t) => [t, db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n]));
const mod = (p) => import(pathToFileURL(path.join(APP, p)).href);

async function main() {
  const live = new DatabaseSync(LIVE_DB, { readOnly: true });
  try { live.exec(`VACUUM INTO '${copyFile.replace(/'/g, "''")}'`); } catch (err) { setupFail(`could not copy the live database: ${err.message}`); } finally { live.close(); }

  // ---- scorecard on the copy BEFORE migrating (the script never migrates: it must cope with a database without tool_calls)
  const runScorecard = (flags) => spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', path.join(APP, 'scripts', 'scorecard.mjs'), '--db', copyFile, ...flags], { encoding: 'utf8', env: process.env, cwd: APP });
  const pre = runScorecard([]);

  // ---- a. migrations
  const raw = new DatabaseSync(copyFile);
  const before = counts(raw);
  const versionBefore = raw.prepare('SELECT MAX(version) AS v FROM schema_migrations').get().v;
  raw.close();
  const { openDatabase } = await mod('src/db/database.js');
  const db = openDatabase(copyFile);
  const after = counts(db.raw);
  const versionAfter = db.get('SELECT MAX(version) AS v FROM schema_migrations').v;
  const hasToolCalls = Boolean(db.get("SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = 'tool_calls'"));
  const same = Object.keys(before).every((k) => before[k] === after[k]);
  check('a. migrations', versionAfter >= MIN_MIGRATION && hasToolCalls && same,
    `schema ${versionBefore} -> ${versionAfter}, tool_calls ${hasToolCalls ? 'exists' : 'MISSING'}, rows before/after ${JSON.stringify(before)} / ${JSON.stringify(after)}`);

  const { loadSettings } = await mod('src/core/settings.js');
  const { settings, problems } = loadSettings(db);

  // ---- b. preflight
  const { runPreflight } = await mod('src/ops/preflight.js');
  const quiet = { warn() {}, info() {}, error() {}, debug() {} };
  const checks = runPreflight({ db, settings, log: quiet });
  const text = JSON.stringify(checks);
  const shapeOk = Array.isArray(checks) && checks.length > 0 && checks.every((c) => c.id && ['ok', 'warn', 'block'].includes(c.level) && typeof c.message === 'string' && c.message);
  const leak = text.match(TOKEN_LIKE);
  check('b. preflight', shapeOk && !leak, `${checks.length} checks (${checks.map((c) => `${c.id}:${c.level}`).join(', ')}); token-like text: ${leak ? `FOUND "${leak[0]}"` : 'none'}`);

  // ---- c. scorecard
  const post = runScorecard([]);
  const json = runScorecard(['--json']);
  let metrics = [];
  try { metrics = JSON.parse(json.stdout).rows.flatMap((r) => r.metrics); } catch { /* reported below */ }
  const badText = (s) => /\bNaN\b|\bundefined\b|\bInfinity\b/.test(s);
  const nullValues = metrics.filter((m) => m.value === null || m.value === undefined).length;
  check('c. scorecard', pre.status === 0 && post.status === 0 && json.status === 0 && metrics.length > 0 && !badText(pre.stdout) && !badText(post.stdout) && !badText(json.stdout) && nullValues === 0,
    `exit before/after migrating ${pre.status}/${post.status}, ${metrics.length} metrics, NaN/undefined/Infinity in output: ${[pre, post, json].some((r) => badText(r.stdout)) ? 'YES' : 'none'}, empty values ${nullValues}${post.status ? ` stderr: ${post.stderr.slice(0, 200)}` : ''}`);

  // ---- d. v5 board
  const { buildVideos, stage } = await import(pathToFileURL(path.join(APP, 'public', 'v2', 'shared', 'status-model.js')).href);
  const { buildBoard, COLUMNS } = await import(pathToFileURL(path.join(APP, 'public', 'v5', 'features', 'home', 'board.model.js')).href);
  const videos = buildVideos({
    items: db.all('SELECT * FROM content_items ORDER BY updated_at DESC'),
    posts: db.all('SELECT * FROM posts'),
    jobs: db.all("SELECT * FROM jobs WHERE status IN ('queued', 'running', 'paused')"),
  });
  const board = buildBoard(videos, { limit: Number.MAX_SAFE_INTEGER });
  const seen = new Map();
  for (const c of board.columns) for (const r of c.rows) seen.set(r.id, (seen.get(r.id) ?? 0) + 1);
  const onBoard = videos.filter((v) => stage(v) !== null);
  const eachOnce = onBoard.every((v) => seen.get(v.id) === 1) && seen.size === onBoard.length;
  const sum = board.columns.reduce((n, c) => n + c.count, 0);
  const cancelled = db.get("SELECT COUNT(*) AS n FROM content_items WHERE state = 'cancelled'").n;
  check('d. board', COLUMNS.length === 4 && eachOnce && sum === onBoard.length && sum === board.total && sum + cancelled === after.content_items,
    `${after.content_items} items = ${onBoard.length} on the board + ${cancelled} cancelled; columns ${board.columns.map((c) => `${c.key} ${c.count}`).join(', ')} (sum ${sum}); each item in exactly one column: ${eachOnce}`);

  // ---- e. produceFromTopic idempotent on a selected topic that already has a video
  const { produceFromTopic } = await mod('src/content/produce.js');
  const topic = db.get(`SELECT t.id FROM topics t WHERE t.status = 'selected' AND EXISTS (SELECT 1 FROM content_items c WHERE c.topic_id = t.id) ORDER BY t.updated_at DESC LIMIT 1`);
  if (!topic) skip('e. produceFromTopic', 'no selected topic with a video in the copy');
  else {
    const n = () => ({ items: db.get('SELECT COUNT(*) AS n FROM content_items').n, jobs: db.get('SELECT COUNT(*) AS n FROM jobs').n });
    const b = n();
    const res = produceFromTopic(db, settings, topic.id);
    const a = n();
    check('e. produceFromTopic', res.existing === true && !res.jobId && a.items === b.items && a.jobs === b.jobs,
      `topic ${topic.id}: existing=${res.existing}, content_items ${b.items} -> ${a.items}, jobs ${b.jobs} -> ${a.jobs}`);
  }

  // ---- f. Facebook not ready for renders over 90 s
  const { facebookNotReady } = await mod('src/publishing/publisher.js');
  const { REEL_MAX_SECONDS } = await mod('src/publishing/facebook.js');
  const { parseJson } = await mod('src/core/util.js');
  const { FB_FILE } = await mod('src/media/fb-version.js');
  const longRenders = db.get('SELECT COUNT(*) AS n FROM renders WHERE duration_s > ?', REEL_MAX_SECONDS).n;
  const approved = db.all(`SELECT a.content_id AS cid, r.id AS rid, r.duration_s AS dur, r.timings_json AS tj, r.dir AS dir FROM approvals a JOIN renders r ON r.id = a.render_id WHERE a.revoked_at IS NULL`);
  const fbMade = (r) => { const fb = parseJson(r.tj, {}).fbVersion ?? null; return Boolean(fb && r.dir && fs.existsSync(path.join(r.dir, FB_FILE))); };
  let wrong = 0;
  let flagged = 0;
  let longApproved = 0;
  for (const r of approved) {
    const got = facebookNotReady(db, r.cid);
    if (!(Number(r.dur) > REEL_MAX_SECONDS)) { if (got) wrong += 1; continue; }
    longApproved += 1;
    if (got) { flagged += 1; if (got.startForRender !== null && got.startForRender !== r.rid) wrong += 1; } else if (!fbMade(r)) wrong += 1;
  }
  // the copy may hold no approved long render: make one in the COPY (never the live data) and see the rule flag it
  let synthetic = '';
  if (longApproved === 0 && approved.length) {
    const r = approved[0];
    db.run('UPDATE renders SET duration_s = 120, timings_json = ? WHERE id = ?', '{}', r.rid);
    const got = facebookNotReady(db, r.cid);
    synthetic = `; none approved over 90 s, so one approved render was set to 120 s in the copy: ${got?.startForRender === r.rid ? 'flagged' : 'NOT flagged'}`;
    if (got?.startForRender !== r.rid) wrong += 1;
  }
  check('f. facebook over 90 s', wrong === 0 && (longApproved > 0 || synthetic !== ''),
    `${longRenders} renders over ${REEL_MAX_SECONDS} s, ${approved.length} approved renders (${longApproved} over; ${flagged} flagged, ${longApproved - flagged} already have a confirmed Facebook version)${synthetic}; inconsistent answers: ${wrong}`);

  // ---- g. Meta errors in plain English
  const { metaInEnglish } = await mod('src/publishing/meta-errors.js');
  const tables = db.all("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").map((t) => t.name);
  const hindi = [];
  for (const t of tables) {
    for (const col of db.all(`PRAGMA table_info(${t})`).map((c) => c.name).filter((c) => /error/i.test(c))) {
      for (const row of db.all(`SELECT "${col}" AS v FROM ${t} WHERE "${col}" IS NOT NULL`)) if (DEVANAGARI.test(String(row.v))) hindi.push({ t, col, v: String(row.v) });
    }
  }
  if (!hindi.length) skip('g. metaInEnglish', 'no Devanagari text in any error column of the copy');
  else {
    const out = hindi.map((h) => metaInEnglish({ message: h.v }));
    const stillHindi = out.filter((o) => DEVANAGARI.test(o.text) || DEVANAGARI.test(o.hint ?? '')).length;
    const known = out.filter((o) => !/does not know yet/.test(o.text)).length;
    check('g. metaInEnglish', stillHindi === 0, `${hindi.length} stored Hindi error texts (${[...new Set(hindi.map((h) => `${h.t}.${h.col}`))].join(', ')}); Devanagari left in the output: ${stillHindi}; ${known} mapped to a known reason, ${out.length - known} to the generic "does not know yet" line`);
  }

  // ---- h. settings and the h3fast engine
  const { settingsSchema, validateSettings } = await mod('src/core/settings.js');
  let valid = true;
  try { validateSettings(settings); } catch { valid = false; }
  const accepted = settingsSchema.shape.aiClips.shape.engine.options.includes('h3fast');
  const rules = await mod('src/cloud/ai-clips-rules.js');
  const hasRule = Object.hasOwn(rules.ENGINES, 'h3fast');
  check('h. settings', problems.length === 0 && valid && accepted && settingsSchema.safeParse({ ...settings, aiClips: { ...settings.aiClips, engine: 'h3fast' } }).success,
    `stored settings repaired: ${problems.length}${problems.length ? ` (${problems.map((p) => p.path).join(', ')})` : ''}, validateSettings ${valid ? 'ok' : 'FAILED'}, aiClips.engine now "${settings.aiClips.engine}", h3fast in the enum ${accepted}, engine rule table ${hasRule ? 'has' : 'not found by name'} h3fast, ui.version ${settings.ui?.version}`);
  db.close();
}

let crashed = null;
try { await main(); } catch (err) { crashed = err; } finally { cleanup(); }
if (crashed) { console.error(`SETUP/CRASH: ${crashed.stack ?? crashed}`); process.exit(2); }
const failed = results.filter((r) => r.status === 'FAIL').length;
console.log(`\n${results.filter((r) => r.status === 'PASS').length} pass, ${failed} fail, ${results.filter((r) => r.status === 'SKIP').length} skip; copy removed: ${!fs.existsSync(work)}`);
process.exit(failed ? 1 : 0);
