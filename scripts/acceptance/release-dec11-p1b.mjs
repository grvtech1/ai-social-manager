// Real-data acceptance for the 11 Dec P1B release (looks for each script line, AI picks with Undo, the hook record), gate step 4.
//
// Runs the release code on a COPY of the live database (VACUUM INTO: the live file is opened read-only, never written). The copy
// is writable (looks are planned and changed, a hook is chosen and undone on it), lives in its own folder and is removed however
// the run ends (also on Ctrl-C). No network, no worker, no publishing; the data folder of this run is throw-away too. The app's
// real route handlers answer on 127.0.0.1 behind the app's own guard (createGuard: session cookie, CSRF token, phone refusal);
// like src/server.js the handler sets req.viaPhone from what the guard answers (the routes read it for canWrite and Undo).
//   node scripts/acceptance/release-dec11-p1b.mjs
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
const CAP_PLAN = 20; // videos with a script that are planned
const CAP_SCAN = 150; // videos looked at to find them
const CAP_VIEW = 5;
const LINE_ID = /^[a-z0-9-]{1,12}$/; // what PUT /looks/:lineId accepts
const FRAME_URL = /^\/(files|api\/takes|v5\/looks)\//;
const NEW_TABLES = ['ai_picks', 'line_looks'];

const results = [];
const report = (id, status, text) => { results.push({ id, status }); console.log(`${status} ${id}: ${text}`); };
const check =(id, ok, text) => report(id, ok ? 'PASS' : 'FAIL', text);
const skip = (id, text) => report(id, 'SKIP', text);
const note = (text) => console.log(`  ${text}`);
const setupFail = (msg) => { console.error(`SETUP: ${msg}`); process.exit(2); };
const mod = (p) => import(pathToFileURL(path.join(APP, p)).href);
/** Runs one check; a throw is that check's FAIL (the others still run). */
const guarded = async (id, fn) => { try { await fn(); } catch (err) { check(id, false, `crashed: ${err?.stack ?? err}`); } };
const problems = (bad) => (bad.length ? `; PROBLEMS: ${bad.join('; ')}` : '');
const enc = encodeURIComponent;

if (!fs.existsSync(LIVE_DB)) setupFail(`no live database at ${LIVE_DB} (set ASM_LIVE_DATA_DIR to the folder that holds app.db)`);
const tmpBase = process.env.ASM_ACCEPT_TMP ?? path.join(MAIN_APP, '.worktrees', 'suite-tmp-r');
fs.mkdirSync(tmpBase, { recursive: true });
const work = fs.mkdtempSync(path.join(tmpBase, 'accept-dec11-p1b-'));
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
  (await mod('src/web/api-content.js')).registerContent(router, ctx); // content, regenerate
  (await mod('src/web/api-hooks.js')).registerHooks(router, ctx); // hooks, hooks/choose
  (await mod('src/web/api-looks.js')).registerLooks(router, ctx);
  (await mod('src/web/api-ai-picks.js')).registerAiPicks(router, ctx);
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
        let j = null;
        try { j = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { /* a non-JSON answer: body stays null */ }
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
  const objs = raw.prepare("SELECT type, name, tbl_name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name").all();
  const columns = {};
  for (const o of objs.filter((x) => x.type === 'table')) columns[o.name] = raw.prepare(`PRAGMA table_info("${o.name}")`).all().map((c) => `${c.name} ${c.type}`);
  return {
    versions: raw.prepare('SELECT version FROM schema_migrations ORDER BY version').all().map((r) => r.version),
    userVersion: raw.prepare('PRAGMA user_version').get().user_version,
    objs: objs.map((o) => `${o.type}:${o.name}`),
    tableOf: Object.fromEntries(objs.map((o) => [`${o.type}:${o.name}`, o.tbl_name])),
    columns,
  };
}
const migrationsText = (s) => `${s.versions.length}/${Math.max(...s.versions)}`;

// ---- a. migrations 34 and 35 apply to the live copy and change nothing else
function schemaCheck(before, after, migrations) {
  const applied = after.versions.filter((v) => !before.versions.includes(v));
  const newTables = Object.keys(after.columns).filter((t) => !(t in before.columns)).sort();
  const removed = before.objs.filter((o) => !after.objs.includes(o));
  const changed = Object.keys(before.columns).filter((t) => JSON.stringify(before.columns[t]) !== JSON.stringify(after.columns[t]));
  const stray = after.objs.filter((o) => !before.objs.includes(o) && !newTables.includes(after.tableOf[o]));
  const inCode = `${migrations.length}/${Math.max(...migrations.map((m) => m.version))}`;
  const bad = [];
  if (JSON.stringify(applied) !== '[34,35]') bad.push(`applied migrations ${JSON.stringify(applied)}, expected [34,35]`);
  if (JSON.stringify(newTables) !== JSON.stringify(NEW_TABLES)) bad.push(`new tables ${JSON.stringify(newTables)}`);
  if (!after.columns.line_looks?.some((c) => c.startsWith('words '))) bad.push('line_looks has no words column');
  if (removed.length || changed.length || stray.length) bad.push(`other changes: removed ${removed}, columns changed in ${changed}, other new objects ${stray}`);
  if (migrationsText(after) !== inCode) bad.push(`after ${migrationsText(after)} but the code has ${inCode}`);
  check('a. schema', bad.length === 0,
    `live copy before: migrations (count/latest) ${migrationsText(before)}, user_version ${before.userVersion}, ${Object.keys(before.columns).length} tables, ${before.objs.length} objects; ` +
    `after opening with this code: ${migrationsText(after)}, user_version ${after.userVersion}, ${Object.keys(after.columns).length} tables, ${after.objs.length} objects; in the code ${inCode}; ` +
    `applied ${JSON.stringify(applied)}, new tables ${newTables.join('+')}, line_looks columns ${after.columns.line_looks?.map((c) => c.split(' ')[0]).join(',')}${problems(bad)}`);
}

async function main() {
  const live = new DatabaseSync(LIVE_DB, { readOnly: true });
  try { live.exec(`VACUUM INTO '${copyFile.replace(/'/g, "''")}'`); } catch (err) { setupFail(`could not copy the live database: ${err.message}`); } finally { live.close(); }
  const raw = new DatabaseSync(copyFile);
  const before = schemaOf(raw);
  raw.close();
  // opening with this code applies what is missing (34 and 35)
  const { openDatabase } = await mod('src/db/database.js');
  const { migrations } = await mod('src/db/migrations.js');
  const db = openDatabase(copyFile);
  schemaCheck(before, schemaOf(db.raw), migrations);
  const { loadSettings } = await mod('src/core/settings.js');
  const { settings } = loadSettings(db);
  const srv = await serve(db, settings);
  const S = { db, settings, ...srv, cat: await mod('src/looks/catalog.js'), planned: [], dItem: null };
  const run = (id, fn) => guarded(id, () => fn(S, id));
  try {
    await run('b. plan over real versions', planCheck);
    await run('c. GET looks', viewCheck);
    await run('d. a look change keeps approval', lookChangeCheck);
    await run('g. phone', phoneCheck); // before e: the phone refusals are tried on a pick that is still open
    await run('e. AI pick undo', undoCheck);
    await run('f. hook record + undo', hookCheck);
    await run('h. regenerate guard', regenCheck);
    await run('i. plain errors', errorCheck);
  } finally { await srv.close(); }
  db.close();
}

const tally = (lines) => lines.reduce((o, l) => ({ ...o, [l.look ?? 'none']: (o[l.look ?? 'none'] ?? 0) + 1 }), {});
const tallyText = (o) => Object.entries(o).map(([k, n]) => `${k} ${n}`).join(', ') || 'none';
const looksUrl = (cid) => `/api/content/${enc(cid)}/looks`;

/** GET looks, then plan, then GET again for one video: { id, pickId, planned, before, lines, unplanned } | { skip } | { refused }. */
async function planOne(api, cid) {
  const pre = await api('GET', looksUrl(cid));
  const d = pre.body?.data;
  if (pre.status !== 200 || d?.script?.state !== 'ready' || !d.lines.length) return { skip: true };
  const plan = await api('POST', `${looksUrl(cid)}/plan`, {});
  if (plan.status !== 200) return { refused: `${cid}: ${plan.status} ${plan.body?.error?.message}` };
  const post = (await api('GET', looksUrl(cid))).body.data;
  return { id: cid, madeAs: post.madeAs, pickId: plan.body.data.pickId, planned: plan.body.data.planned, before: d.unplanned, lines: post.lines, unplanned: post.unplanned };
}

// ---- b. the plan over real scripts: what the planner chose per line
async function planCheck(S, id) {
  const { api, db, cat } = S;
  let skipped = 0;
  const refused = [];
  for (const { id: cid } of db.all('SELECT id FROM content_items ORDER BY created_at DESC LIMIT ?', CAP_SCAN)) {
    if (S.planned.length >= CAP_PLAN) break;
    const r = await planOne(api, cid);
    if (r.skip) skipped += 1; else if (r.refused) refused.push(r.refused); else S.planned.push(r);
  }
  if (!S.planned.length) return skip(id, `no video with a readable script among the newest ${CAP_SCAN} (${skipped} without one)`);
  const lines = S.planned.flatMap((p) => p.lines);
  const ai = lines.filter((l) => l.source === 'ai');
  const again = await api('POST', `${looksUrl(S.planned[0].id)}/plan`, {});
  const bad = [];
  const unknown = lines.filter((l) => l.look !== null && !cat.LOOK_KEYS.includes(l.look));
  const outside = ai.filter((l) => !cat.AI_LOOKS.includes(l.look));
  if (unknown.length) bad.push(`${unknown.length} lines with a look outside the catalog (${[...new Set(unknown.map((l) => l.look))]})`);
  if (outside.length) bad.push(`${outside.length} AI lines outside AI_LOOKS ${JSON.stringify(cat.AI_LOOKS)} (${tallyText(tally(outside))})`);
  // A full AI video (presenter mode none or missing) has no face to film, so an AI-planned "face" line there is a FAIL.
  const noFace = S.planned.filter((p) => p.madeAs === 'ai').flatMap((p) => p.lines.filter((l) => l.source === 'ai' && l.look === 'face').map((l) => `${p.id}/${l.lineId}`));
  if (noFace.length) bad.push(`${noFace.length} AI lines planned as face on a full AI video (${noFace.slice(0, 3).join(', ')})`);
  for (const p of S.planned) {
    if (!['face', 'ai'].includes(p.madeAs)) bad.push(`${p.id}: madeAs ${p.madeAs}`);
    if (p.planned !== p.before || p.unplanned !== 0) bad.push(`${p.id}: planned ${p.planned} of ${p.before} unplanned, ${p.unplanned} still without a look`);
    if (p.planned > 0 && !/^pck_/.test(p.pickId ?? '')) bad.push(`${p.id}: pick id ${p.pickId}`);
    note(`${p.id} (${p.madeAs}): ${p.lines.length} lines (${tallyText(tally(p.lines))}), planned ${p.planned}, pick ${p.pickId}`);
  }
  if (again.status !== 200 || again.body?.data?.planned !== 0 || again.body.data.pickId !== null) bad.push(`planning twice -> ${again.status} ${JSON.stringify(again.body?.data)}`);
  // Decision: src/looks/catalog.js AI_LOOKS and from-storyboard.js say the planner never answers 'riso' (his rule) or '3d' (no engine path yet), so 3d from a plan is a FAIL too.
  check(id, bad.length === 0, `${S.planned.length} videos planned (cap ${CAP_PLAN}; ${skipped} without a readable script, ${refused.length} refused${refused.length ? `: ${refused.slice(0, 2).join(' | ')}` : ''}), ${lines.length} lines: ${tallyText(tally(lines))}; ` +
    `AI lines ${ai.length}, riso ${lines.filter((l) => l.look === 'riso').length}, 3d ${lines.filter((l) => l.look === '3d').length} (3d is a FAIL: the planner must not choose it); planning again wrote ${again.body?.data?.planned}${problems(bad)}`);
}

function lineProblems(l, cat) {
  const bad = [];
  if (typeof l.lineId !== 'string' || !l.lineId) bad.push('no lineId');
  if (l.look !== null && !cat.LOOK_KEYS.includes(l.look)) bad.push(`look ${l.look}`);
  if (![null, 'ai', 'owner'].includes(l.source) || !Number.isInteger(l.rev)) bad.push(`source ${l.source} rev ${l.rev}`);
  const f = l.frame;
  if (!f || typeof f.kind !== 'string' || !('url' in f) || !('text' in f) || typeof f.real !== 'boolean') bad.push(`frame shape ${JSON.stringify(f)?.slice(0, 60)}`);
  else if (f.url !== null && (typeof f.url !== 'string' || !FRAME_URL.test(f.url) || /\\|\b[A-Za-z]:[\\/]/.test(f.url))) bad.push(`frame url ${String(f.url).slice(0, 50)}`);
  return bad.map((b) => `${l.lineId}: ${b}`);
}

// ---- c. the Script screen's whole answer for real videos
async function viewCheck(S, id) {
  const items = S.planned.slice(0, CAP_VIEW);
  if (!items.length) return skip(id, 'no planned video to read');
  const bad = [];
  for (const p of items) {
    const r = await S.api('GET', looksUrl(p.id));
    const d = r.body?.data;
    const shape = r.status === 200 && r.body?.ok === true && r.body.error === null && Array.isArray(d?.lines) && typeof d.canWrite === 'boolean' && Array.isArray(d.looks);
    if (!shape) { bad.push(`${p.id}: HTTP ${r.status}, envelope ${JSON.stringify(Object.keys(r.body ?? {}))}`); continue; }
    const lineBad = d.lines.flatMap((l) => lineProblems(l, S.cat));
    bad.push(...lineBad.map((b) => `${p.id} ${b}`));
    const frames = d.lines.reduce((o, l) => ({ ...o, [l.frame.kind]: (o[l.frame.kind] ?? 0) + 1 }), {});
    note(`${p.id}: HTTP ${r.status}, ${d.lines.length} lines, looks (${tallyText(tally(d.lines))}), frames (${tallyText(frames)}), ${d.lines.filter((l) => l.frame.real).length} real, hooks ${d.hooks.length}, canWrite ${d.canWrite}`);
  }
  check(id, bad.length === 0, `${items.length} real videos: 200, { ok, data, error } envelope, every line has lineId, look, source, rev and frame { kind, url, text, real }; frame urls only under /files/, /api/takes/, /v5/looks/${problems(bad.slice(0, 4))}`);
}

const snapOf = (db, cid) => ({
  versions: db.get('SELECT COUNT(*) AS n FROM content_versions WHERE content_id = ?', cid).n,
  current: db.get('SELECT current_version_id AS v FROM content_items WHERE id = ?', cid).v,
  approved: db.get('SELECT approved_version_id AS v FROM content_items WHERE id = ?', cid).v,
  active: db.get("SELECT COUNT(*) AS n FROM approvals WHERE content_id = ? AND decision = 'approved' AND revoked_at IS NULL", cid).n,
});

// ---- d. his look change on an approved video: no new version, the OK stays, the line is his; then put back
async function lookChangeCheck(S, id) {
  const { api, db, cat } = S;
  const p = S.planned.find((x) => db.get('SELECT approved_version_id AS v FROM content_items WHERE id = ?', x.id).v !== null && x.lines.some((l) => LINE_ID.test(l.lineId) && l.look));
  if (!p) return skip(id, `none of the ${S.planned.length} planned videos has an approval and a line to change`);
  S.dItem = p.id;
  const line = p.lines.find((l) => LINE_ID.test(l.lineId) && l.look);
  const look = cat.AI_LOOKS.find((k) => k !== line.look);
  const url = `${looksUrl(p.id)}/${line.lineId}`;
  const s0 = snapOf(db, p.id);
  const put = await api('PUT', url, { look, rev: line.rev });
  const s1 = snapOf(db, p.id);
  const shown = (await api('GET', looksUrl(p.id))).body.data.lines.find((l) => l.lineId === line.lineId);
  const back = await api('PUT', url, { look: line.look, rev: put.body?.data?.line?.rev });
  const s2 = snapOf(db, p.id);
  const bad = [];
  if (put.status !== 200 || put.body.data.line.look !== look || put.body.data.line.source !== 'owner') bad.push(`PUT ${look} -> ${put.status} ${JSON.stringify(put.body?.data?.line?.look)} ${put.body?.data?.line?.source}`);
  if (JSON.stringify(s1) !== JSON.stringify(s0)) bad.push(`version or approval changed: ${JSON.stringify(s0)} -> ${JSON.stringify(s1)}`);
  if (shown?.look !== look || shown?.source !== 'owner') bad.push(`the screen shows ${shown?.look} from ${shown?.source}`);
  if (back.status !== 200 || back.body.data.line.look !== line.look || JSON.stringify(s2) !== JSON.stringify(s0)) bad.push(`put back -> ${back.status} ${back.body?.data?.line?.look}, state ${JSON.stringify(s2)}`);
  check(id, bad.length === 0, `${p.id} line ${line.lineId}: ${line.look} (${line.source}, rev ${line.rev}) -> PUT ${look} -> ${put.status}, now ${shown?.look} from ${shown?.source}; versions ${s0.versions} -> ${s1.versions}, approved version ${s0.approved} -> ${s1.approved}, active OKs ${s0.active} -> ${s1.active}; ` +
    `put back ${line.look} -> ${back.status} (the line stays his: source ${back.body?.data?.line?.source}; his picks have no AI Undo), versions ${s2.versions}, approved ${s2.approved}${problems(bad)}`);
}

// ---- g. the phone may read, never write (checked before Undo is used)
async function phoneCheck(S, id) {
  const p = S.planned.find((x) => x.pickId && x.lines.some((l) => LINE_ID.test(l.lineId)));
  if (!p) return skip(id, 'no planned video with an open pick to try from the phone');
  const line = p.lines.find((l) => LINE_ID.test(l.lineId));
  const refused = async (label, method, url, body) => {
    const r = await S.phone(method, url, body);
    const e = r.body?.error;
    return { label, ok: r.status === 403 && e?.code === 'laptop_only' && typeof e.message === 'string' && e.message.length > 0, text: `${label} -> ${r.status} ${e?.code} "${e?.message}"` };
  };
  const tries = [
    await refused('phone PUT look', 'PUT', `${looksUrl(p.id)}/${line.lineId}`, { look: 'text', rev: line.rev }),
    await refused('phone POST plan', 'POST', `${looksUrl(p.id)}/plan`, {}),
    await refused('phone POST undo', 'POST', `/api/ai-picks/${p.pickId}/undo?content=${enc(p.id)}`, {}),
  ];
  const pickUrl = `/api/content/${enc(p.id)}/ai-picks`;
  const [fromPhone, fromLaptop, looksPhone] = [await S.phone('GET', pickUrl), await S.api('GET', pickUrl), await S.phone('GET', looksUrl(p.id))];
  const after = (await S.api('GET', looksUrl(p.id))).body.data.lines.find((l) => l.lineId === line.lineId);
  const open = fromLaptop.body?.data?.picks?.find((k) => k.id === p.pickId);
  const bad = tries.filter((t) => !t.ok).map((t) => t.text);
  if (fromPhone.status !== 200 || fromPhone.body?.data?.canWrite !== false) bad.push(`phone GET ai-picks -> ${fromPhone.status} canWrite ${fromPhone.body?.data?.canWrite}`);
  if (fromLaptop.status !== 200 || fromLaptop.body?.data?.canWrite !== true) bad.push(`laptop GET ai-picks -> ${fromLaptop.status} canWrite ${fromLaptop.body?.data?.canWrite}`);
  if (looksPhone.status !== 200 || looksPhone.body?.data?.canWrite !== false) bad.push(`phone GET looks -> ${looksPhone.status} canWrite ${looksPhone.body?.data?.canWrite}`);
  if (after?.rev !== line.rev || after?.look !== line.look || open?.undone !== false) bad.push(`something changed: line rev ${after?.rev} (was ${line.rev}), pick undone ${open?.undone}`);
  check(id, bad.length === 0, `${tries.map((t) => t.text).join('; ')}; GET ai-picks: phone canWrite ${fromPhone.body?.data?.canWrite}, laptop canWrite ${fromLaptop.body?.data?.canWrite}; phone GET looks canWrite ${looksPhone.body?.data?.canWrite}; line and pick unchanged: ${after?.rev === line.rev && open?.undone === false}${problems(bad)}`);
}

/** The newest planned video (his own change last) whose look pick can be undone now: { it, pick } | null. */
async function findUndoable(S) {
  const order = [...S.planned.filter((p) => p.id !== S.dItem), ...S.planned.filter((p) => p.id === S.dItem)];
  for (const it of order.filter((p) => p.pickId)) {
    const r = await S.api('GET', `/api/content/${enc(it.id)}/ai-picks?kind=look&open=true`);
    const pick = r.body?.data?.picks?.find((p) => p.id === it.pickId);
    if (pick?.undoable) return { it, pick };
  }
  return null;
}

// ---- e. Undo of the plan's pick: the lines go back to no look, a second Undo and an Undo without the video are refused
async function undoCheck(S, id) {
  const { api, db } = S;
  const found = await findUndoable(S);
  if (!found) return skip(id, `none of the ${S.planned.length} planned videos has an open look pick that can be undone`);
  const { it, pick } = found;
  const url = `/api/ai-picks/${pick.id}/undo`;
  const view = async () => (await api('GET', looksUrl(it.id))).body.data;
  const picks = async () => (await api('GET', `/api/content/${enc(it.id)}/ai-picks?kind=look`)).body.data.picks;
  const before = await view();
  const bare = await api('POST', url, {});
  const otherId = db.get('SELECT id FROM content_items WHERE id != ? LIMIT 1', it.id)?.id;
  const wrong = otherId ? await api('POST', `${url}?content=${enc(otherId)}`, {}) : null;
  const openStill = (await picks()).find((k) => k.id === pick.id)?.undone === false;
  const done = await api('POST', `${url}?content=${enc(it.id)}`, {});
  const after = await view();
  const again = await api('POST', `${url}?content=${enc(it.id)}`, {});
  const now = (await picks()).find((k) => k.id === pick.id);
  const out = done.body?.data ?? {};
  const kept = out.kept ?? [];
  const bad = [];
  if (bare.status !== 422) bad.push(`undo without content -> ${bare.status}`);
  if (wrong && wrong.status !== 404) bad.push(`undo with another video -> ${wrong.status}`);
  if (!openStill) bad.push('the pick was undone by a refused request');
  if (done.status !== 200 || out.kind !== 'look' || out.restored + kept.length !== pick.after.lines.length || out.restored < 1) bad.push(`undo -> ${done.status} ${JSON.stringify(out)}`);
  for (const l of before.lines) {
    const a = after.lines.find((x) => x.lineId === l.lineId);
    const wasPlanned = pick.after.lines.includes(l.lineId) && !kept.includes(l.lineId);
    if (wasPlanned ? a.look !== null : a.look !== l.look || a.source !== l.source) bad.push(`line ${l.lineId}: ${l.look} -> ${a.look}`);
  }
  if (again.status !== 409) bad.push(`second undo -> ${again.status}`);
  if (now?.undone !== true || now.undoable !== false) bad.push(`pick after undo: undone ${now?.undone} undoable ${now?.undoable}`);
  check(id, bad.length === 0, `${pick.id} on ${it.id} (${pick.after.lines.length} lines planned): undo without content -> ${bare.status} "${bare.body?.error?.message}"; with another video -> ${wrong?.status ?? 'n/a'}; ` +
    `undo -> ${done.status} restored ${out.restored}, kept ${kept.length} "${out.message}"; lines without a look ${before.unplanned} -> ${after.unplanned}; second undo -> ${again.status} "${again.body?.error?.message}"${problems(bad)}`);
}

/** A video that has 2+ hooks it can still switch (an approved one first): { id, hooks } | null. */
async function findHookItem(S) {
  const found = [];
  for (const p of S.planned) {
    const hooks = (await S.api('GET', `/api/content/${enc(p.id)}/hooks`)).body?.data;
    if (!Array.isArray(hooks) || hooks.length < 2 || !hooks[0].rewritable) continue;
    found.push({ id: p.id, hooks, approved: snapOf(S.db, p.id).approved !== null });
  }
  return found.find((c) => c.approved) ?? found[0] ?? null;
}

/** Choose another hook, record it as the AI's pick (as the script job does on a swap), undo it: the numbers of each step. */
async function hookSteps(S, found) {
  const { db, api } = S;
  const { currentVersion } = await mod('src/content/store.js');
  const { recordHookPick } = await mod('src/ai-picks/record-hook.js');
  const { newId, nowIso } = await mod('src/core/util.js');
  const cid = found.id;
  const from = found.hooks.findIndex((h) => h.chosen);
  const to = (from + 1) % found.hooks.length;
  const unplanned = async () => (await api('GET', looksUrl(cid))).body.data.unplanned;
  const [s0, u0] = [snapOf(db, cid), await unplanned()];
  const chose = await api('POST', `/api/content/${enc(cid)}/hooks/choose`, { index: to, versionId: found.hooks[to].versionId, text: found.hooks[to].text });
  const [s1, u1] = [snapOf(db, cid), await unplanned()];
  const version = currentVersion(db, cid);
  const pick = recordHookPick(db, { contentId: cid, versionId: version.id, pkg: version.package, swap: { from, to } });
  const reapproved = s0.approved !== null; // the fixture OK on the copy lets the Undo show that it revokes one
  if (reapproved) {
    db.run("INSERT INTO approvals (id, content_id, version_id, content_hash, decision, reviewer, note, created_at) VALUES (?, ?, ?, (SELECT content_hash FROM content_versions WHERE id = ?), 'approved', 'owner', 'acceptance fixture', ?)", newId('apr'), cid, version.id, version.id, nowIso());
    db.run("UPDATE content_items SET approved_version_id = ?, state = 'approved' WHERE id = ?", version.id, cid);
  }
  const listed = (await api('GET', `/api/content/${enc(cid)}/ai-picks?kind=hook`)).body.data.picks.find((k) => k.id === pick.id);
  const shown = (await api('GET', looksUrl(cid))).body.data.hookPick;
  const undo = await api('POST', `/api/ai-picks/${pick.id}/undo?content=${enc(cid)}`, {});
  const [s2, u2, v2] = [snapOf(db, cid), await unplanned(), currentVersion(db, cid)];
  return { cid, from, to, pick, chose, undo, listed, shown, s0, s1, s2, u0, u1, u2, v2, reapproved };
}

// ---- f. another hook: a new version and the OK revoked; the hook record's Undo: another new version, the hook text back
async function hookCheck(S, id) {
  const found = await findHookItem(S);
  if (!found) return skip(id, `none of the ${S.planned.length} planned videos has 2+ hooks it can still switch`);
  const h = await hookSteps(S, found);
  const text = found.hooks[h.from].text;
  const bad = [];
  if (h.chose.status !== 200 || h.chose.body.data.unchanged || h.s1.versions !== h.s0.versions + 1) bad.push(`choose -> ${h.chose.status}, versions ${h.s0.versions} -> ${h.s1.versions}`);
  if (h.s0.approved !== null && (!h.chose.body?.data?.approvalRevoked || h.s1.approved !== null || h.s1.active !== 0)) bad.push(`approval not revoked by the choice: ${JSON.stringify(h.s1)}`);
  if (!h.listed?.undoable || h.listed.revokesApproval !== h.reapproved || h.shown?.undoId !== h.pick.id) bad.push(`pick view: undoable ${h.listed?.undoable}, revokesApproval ${h.listed?.revokesApproval}, screen undoId ${h.shown?.undoId}`);
  if (h.undo.status !== 200 || h.undo.body.data.kind !== 'hook' || h.s2.versions !== h.s1.versions + 1) bad.push(`undo -> ${h.undo.status}, versions ${h.s1.versions} -> ${h.s2.versions}`);
  if (h.v2.package.recommendedHook !== h.from || h.v2.package.hooks[h.from].text !== text) bad.push(`hook after undo: ${h.v2.package.recommendedHook} "${String(h.v2.package.hooks[h.v2.package.recommendedHook]?.text).slice(0, 40)}"`);
  if (h.reapproved && (!h.undo.body?.data?.approvalRevoked || h.s2.approved !== null)) bad.push('the Undo did not revoke the approval it made a new version over');
  check(id, bad.length === 0, `${h.cid} (${found.approved ? 'approved' : 'not approved: revoke only shown on a fixture OK'}): choose hook ${h.to + 1} -> ${h.chose.status}, versions ${h.s0.versions} -> ${h.s1.versions}, approved version ${h.s0.approved ? 'yes' : 'no'} -> ${h.s1.approved ? 'yes' : 'no'}, active OKs ${h.s0.active} -> ${h.s1.active}; ` +
    `pick ${h.pick.id} listed undoable ${h.listed?.undoable} (revokes approval ${h.listed?.revokesApproval}); undo -> ${h.undo.status}, versions -> ${h.s2.versions}, hook ${h.from + 1} back: ${h.v2.package.hooks[h.from].text === text}, approvalRevoked ${h.undo.body?.data?.approvalRevoked}; ` +
    `lines without a look (hook line is new words) ${h.u0} -> ${h.u1} -> ${h.u2}${problems(bad)}`);
}

// ---- h. a second script request while one is queued, running or paused is refused
async function regenCheck(S, id) {
  const { db, api } = S;
  const row = db.get("SELECT id FROM content_items WHERE state != 'cancelled' ORDER BY created_at DESC LIMIT 1");
  if (!row) return skip(id, 'no video in the copy');
  const cid = row.id;
  const jobs = () => db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'content.script' AND json_extract(payload_json, '$.contentId') = ?", cid).n;
  const busy = db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'content.script' AND json_extract(payload_json, '$.contentId') = ? AND status IN ('queued','running','paused')", cid).n > 0;
  const url = `/api/content/${enc(cid)}/regenerate`;
  const first = busy ? null : await api('POST', url, { stage: 'script' });
  if (first && first.status !== 200) return skip(id, `${cid}: the first script request was refused (${first.status} ${first.body?.error?.message}), so no job could be made on the copy`);
  const n1 = jobs();
  const second = await api('POST', url, { stage: 'script' });
  const bad = [];
  if (second.status !== 409 || !/already being written/.test(second.body?.error?.message ?? '')) bad.push(`second request -> ${second.status} ${second.body?.error?.message}`);
  if (jobs() !== n1) bad.push(`script jobs ${n1} -> ${jobs()}`);
  check(id, bad.length === 0, `${cid}: ${busy ? 'a script job was already active in the copy' : `first script request -> ${first.status} (job made)`}; second -> ${second.status} "${second.body?.error?.message}"; script jobs ${n1} -> ${jobs()}${problems(bad)}`);
}

// ---- i. every refused answer of this run reads plainly: no path, drive letter or stack
async function errorCheck(S, id) {
  const p = S.planned[0];
  const line = p?.lines.find((l) => LINE_ID.test(l.lineId));
  const stale = p && line ? await S.api('PUT', `${looksUrl(p.id)}/${line.lineId}`, { look: 'text', rev: line.rev + 99 }) : null;
  await S.api('GET', looksUrl('cnt_does_not_exist'));
  if (p) await S.api('POST', `${looksUrl(p.id)}/plan`, { extra: true });
  const leaks = S.errors.filter((e) => /\b[A-Za-z]:[\\/]|\\|\n\s+at\s|node_modules|\.m?js:\d+|\/(?:Users|home)\//i.test(e.text));
  const bad = leaks.map((e) => `${e.where} ${e.status}: ${e.text.slice(0, 80)}`);
  if (stale && (stale.status !== 409 || !/changed in another window/.test(stale.body?.error?.message ?? ''))) bad.push(`bad rev -> ${stale.status} ${stale.body?.error?.message}`);
  if (!stale) skip(`${id} (bad rev)`, 'no planned line to try a bad rev on');
  const statuses = S.errors.reduce((o, e) => ({ ...o, [e.status]: (o[e.status] ?? 0) + 1 }), {});
  check(id, bad.length === 0 && S.errors.length > 0, `${S.errors.length} refused answers of this run read (by status ${JSON.stringify(statuses)}), ${leaks.length} with a path, drive letter or stack; bad rev -> ${stale?.status} "${stale?.body?.error?.message}"${problems(bad.slice(0, 3))}`);
}

let crashed = null;
try { await main(); } catch (err) { crashed = err; } finally { cleanup(); }
if (crashed) { console.error(`SETUP/CRASH: ${crashed.stack ?? crashed}`); process.exit(2); }
const count = (s) => results.filter((r) => r.status === s).length;
console.log(`\nacceptance: ${count('PASS')} pass, ${count('FAIL')} fail, ${count('SKIP')} skip; copy removed: ${!fs.existsSync(work)}`);
process.exit(count('FAIL') ? 1 : 0);
