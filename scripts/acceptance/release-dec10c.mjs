// Real-data acceptance for the 10 Dec P1C release (v5 Edit screen: recordings, word cuts and inserts, AI first pass), gate step 4.
//
// Runs the release code on a COPY of the live database (VACUUM INTO: the live file is opened read-only, never written). The copy
// is writable (recordings are made and edits applied on it), lives in its own folder and is removed however the run ends (also
// on Ctrl-C). No network, no worker, no publishing; the data folder of this run is throw-away too (the waveform check writes its
// temp file there: asset paths in the database are absolute, so the live folder is not needed). The app's real route handlers
// answer on 127.0.0.1 behind the app's own guard (createGuard: session cookie, CSRF token, phone refusal).
//   node scripts/acceptance/release-dec10c.mjs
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
const CAP = 40;

const results = [];
const report = (id, status, text) => {
  results.push({ id, status });
  console.log(`${status} ${id}: ${text}`);
};
const check = (id, ok, text) => report(id, ok ? 'PASS' : 'FAIL', text);
const skip = (id, text) => report(id, 'SKIP', text);
const setupFail = (msg) => { console.error(`SETUP: ${msg}`); process.exit(2); };
const mod = (p) => import(pathToFileURL(path.join(APP, p)).href);
/** Runs one check; a throw is that check's FAIL (the others still run). */
const guarded = async (id, fn) => { try { await fn(); } catch (err) { check(id, false, `crashed: ${err?.stack ?? err}`); } };

if (!fs.existsSync(LIVE_DB)) setupFail(`no live database at ${LIVE_DB} (set ASM_LIVE_DATA_DIR to the folder that holds app.db)`);
const tmpBase = process.env.ASM_ACCEPT_TMP ?? path.join(MAIN_APP, '.worktrees', 'suite-tmp-r');
fs.mkdirSync(tmpBase, { recursive: true });
const work = fs.mkdtempSync(path.join(tmpBase, 'accept-dec10c-'));
const cleanup = makeCopyCleanup(work);
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { cleanup(); process.exit(130); });
const dataDir = path.join(work, 'data');
fs.mkdirSync(dataDir);
process.env.ASM_DATA_DIR = dataDir; // before any app module is imported (src/config.js reads it once)
process.env.ASM_NO_WORKER = '1';
const copyFile = path.join(work, 'copy.db');

/** The app's secrets store shape with nothing saved: the copy never reaches Kaggle or any account. */
const NO_SECRETS = Object.freeze({ has: () => false, get: async () => null });

/** The app's own handlers behind the app's own guard on 127.0.0.1:<free port>; call() sends laptop credentials unless told not to. */
async function serve(db, settings) {
  const { createRouter, createGuard, fail, send } = await mod('src/web/http.js');
  const { SESSION_COOKIE } = await mod('src/web/session.js');
  (await mod('src/config.js')).ensureDataDirs(); // as the app does at start (the waveform decode writes into data/tmp)
  const router = createRouter();
  const ctx = { db, getSettings: () => settings, secrets: NO_SECRETS, port: 0 };
  (await mod('src/web/api-content.js')).registerContent(router, ctx);
  (await mod('src/web/api-takes.js')).registerTakes(router, ctx);
  (await mod('src/web/api-editor.js')).registerEditor(router, ctx);
  (await mod('src/web/api-recordings.js')).registerRecordings(router, ctx);
  (await mod('src/web/api-editor-ai-pass.js')).registerEditorAiPass(router, ctx);
  (await mod('src/web/api-waveform.js')).registerWaveform(router, ctx);
  const csrfToken = 'acceptance-csrf';
  const sessionKey = 'acceptance-session';
  let guard = null;
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      guard(req, url.pathname);
      const match = router.match(req.method, url.pathname);
      if (match) return await match.handler(req, res, match.params, url);
      return send(res, 404, 'not found');
    } catch (err) {
      if (!err?.status) console.error(`  500 on ${req.method} ${req.url}: ${err?.stack?.split('\n').slice(0, 3).join(' | ')}`); // an unexpected error says where it came from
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
        resolve({ status: res.statusCode, body: j });
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
  const api = (method, p, body) => call(method, p, { body });
  const close = () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); });
  return { api, call, close };
}

const schemaOf = (raw) => ({
  migrations: (({ n, v }) => `${n}/${v}`)(raw.prepare('SELECT COUNT(*) AS n, MAX(version) AS v FROM schema_migrations').get()),
  userVersion: raw.prepare('PRAGMA user_version').get().user_version,
  tables: raw.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all().map((r) => r.name),
});

async function main() {
  const live = new DatabaseSync(LIVE_DB, { readOnly: true });
  try { live.exec(`VACUUM INTO '${copyFile.replace(/'/g, "''")}'`); } catch (err) { setupFail(`could not copy the live database: ${err.message}`); } finally { live.close(); }

  // ---- a. no migration in this release: opening the copy with this code changes neither the version nor the tables
  const raw = new DatabaseSync(copyFile);
  const before = schemaOf(raw);
  raw.close();
  const { openDatabase } = await mod('src/db/database.js');
  const { migrations } = await mod('src/db/migrations.js');
  const db = openDatabase(copyFile);
  const after = schemaOf(db.raw);
  const inCode = `${migrations.length}/${Math.max(...migrations.map((m) => m.version))}`;
  const same = JSON.stringify(before) === JSON.stringify(after);
  check('a. schema', same && before.migrations === inCode,
    `live copy: migrations (count/latest) ${before.migrations}, user_version ${before.userVersion}, ${before.tables.length} tables; after opening with this code: ${after.migrations}, ${after.userVersion}, ${after.tables.length} tables; in the code ${inCode}; same: ${same}`);

  const { loadSettings } = await mod('src/core/settings.js');
  const { settings } = loadSettings(db);
  const { api, call, close } = await serve(db, settings);
  try {
    const list = await listChecks(db, api);
    const lib = await loadLib();
    await editableChecks(settings, api, list, lib);
    await passChecks(db, api, lib);
    await approvalChecks(db, settings, api, lib, list);
    await securityChecks(db, api, call, lib);
    await waveformCheck(db, api);
  } finally { await close(); }
  db.close();
}

async function loadLib() {
  const util = await mod('src/core/util.js');
  const { startRecordingEdit } = await mod('src/content/recording-start.js');
  const v5 = (p) => import(pathToFileURL(path.join(APP, 'public', 'v5', ...p.split('/'))).href);
  const fixture = await mod('test/recording-60s-fixture.js');
  // The fixtures of test/editor-ai-pass-helpers.js (that file imports the test database helpers, so they are written out here).
  const r3 = (x) => Math.round(x * 1000) / 1000;
  const wordsOf = (said) => {
    let t = 0.5;
    return said.flatMap(([sentence, pause]) => sentence.split(' ').map((text, k, all) => {
      const w = { text, start: r3(t), end: r3(t + fixture.WORD_SECONDS) };
      t += fixture.WORD_SECONDS + (k === all.length - 1 ? pause : fixture.WORD_GAP);
      return w;
    }));
  };
  const withWord = (words, after, text) => {
    const step = fixture.WORD_SECONDS + fixture.WORD_GAP;
    const start = words[after].end + fixture.WORD_GAP;
    return [...words.slice(0, after + 1), { text, start: r3(start), end: r3(start + fixture.WORD_SECONDS) }, ...words.slice(after + 1).map((w) => ({ ...w, start: r3(w.start + step), end: r3(w.end + step) }))];
  };
  const at = (words, text) => words.findIndex((w) => w.text === text);
  const AS_RECORDED = fixture.FIXTURE_WORDS.map((w) => ({ ...w }));
  const one = withWord(AS_RECORDED, at(AS_RECORDED, 'aaj'), 'umm');
  const FILLED = withWord(one, at(one, 'bilkul'), 'aaa');
  const STEP_SENTENCES = ['Aaj main aapko umm do steps mein video banana sikhata hoon.', 'Step 1 document upload karo.', 'Step 2 ye settings kholo aur Hindi chuno.', 'Pehla notes, doosra script, teesra video.', 'Bas itna hi, follow karna mat bhoolna.'];
  const STEPS = wordsOf(STEP_SENTENCES.map((s, k) => [s, k === STEP_SENTENCES.length - 1 ? 0.4 : 0.6]));
  return { ...util, startRecordingEdit, v5, AS_RECORDED, FILLED, STEPS };
}

// ---- b. the list: every video says whether the Edit screen can open it, and the extras still cost 4 queries
async function listChecks(db, api) {
  const res = await api('GET', '/api/content');
  const list = res.body?.data ?? [];
  const editable = list.filter((i) => i.editable === true);
  const notBool = list.filter((i) => typeof i.editable !== 'boolean').length;
  const { listExtras } = await mod('src/web/content-list.js');
  const { listContent } = await mod('src/content/store.js');
  let queries = 0;
  const counting = { all: (...a) => { queries += 1; return db.all(...a); }, get: (...a) => { queries += 1; return db.get(...a); } };
  listExtras(counting, listContent(db), dataDir);
  check('b. list', res.status === 200 && Array.isArray(res.body?.data) && notBool === 0 && queries <= 4,
    `GET /api/content -> ${res.status}; ${list.length} videos, ${editable.length} editable, ${notBool} without a boolean editable; listExtras used ${queries} queries (limit 4)`);
  return list;
}

// ---- c. every editable real video through the routes the Edit screen loads, then the pure v5 models
async function editableChecks(settings, api, list, lib) {
  const id = 'c. edit screen data';
  const { screenState } = await lib.v5('features/edit/edit.data.js');
  const { buildDoc } = await lib.v5('features/edit/doc.model.js');
  const { outputClock, lineTime, insertSpan } = await lib.v5('features/edit/clock.model.js');
  const ids = list.filter((i) => i.editable === true).slice(0, CAP).map((i) => i.id);
  if (!ids.length) return skip(id, 'no editable video in the copy');
  const t = { http: 0, badTime: 0, badEst: 0, threw: 0, stale: 0, lines: 0, words: 0, est: 0, noTake: 0 };
  const modes = {}; const problems = [];
  for (const vid of ids) {
    const e = encodeURIComponent(vid);
    const [d, ed, tk] = await Promise.all([api('GET', `/api/content/${e}`), api('GET', `/api/content/${e}/editor`), api('GET', `/api/content/${e}/takes`)]);
    if ([d, ed, tk].some((r) => r.status !== 200 || !r.body?.ok)) { t.http += 1; problems.push(`${vid}: HTTP ${d.status}/${ed.status}/${tk.status} ${[d, ed, tk].map((r) => r.body?.error?.message ?? r.body?.error ?? '').filter(Boolean).join('; ')}`); continue; }
    const words = (ed.body.data.takes ?? []).flatMap((x) => x.words ?? []);
    t.badTime += words.filter((w) => !Number.isFinite(w.start) || !Number.isFinite(w.end)).length;
    t.badEst += words.filter((w) => 'est' in w && typeof w.est !== 'boolean').length;
    try {
      const state = screenState({ detail: d.body.data, accounts: null, settings, posts: [], editor: ed.body.data, takes: tk.body.data, preflight: null });
      modes[state.mode] = (modes[state.mode] ?? 0) + 1;
      const doc = buildDoc({ pkg: state.pkg, take: state.take, rules: state.rules });
      const clock = outputClock(doc, { rules: state.rules, speed: state.speed });
      const clockOk = Number.isFinite(clock.end) && clock.starts.every((s) => s === null || Number.isFinite(s));
      doc.lines.forEach((l) => lineTime(doc, clock, l));
      doc.inserts.forEach((ins) => insertSpan(doc, clock, ins));
      if (!clockOk || doc.words.some((w) => !Number.isFinite(w.start) || !Number.isFinite(w.end))) { t.threw += 1; problems.push(`${vid}: non-finite times in the model`); }
      t.noTake += state.take ? 0 : 1;
      t.stale += doc.stale ? 1 : 0;
      t.lines += doc.lines.length; t.words += doc.words.length; t.est += doc.words.filter((w) => w.est).length;
    } catch (err) { t.threw += 1; problems.push(`${vid}: ${err.message}`); }
  }
  check(id, t.http === 0 && t.badTime === 0 && t.badEst === 0 && t.threw === 0,
    `${ids.length} editable videos (cap ${CAP}): HTTP errors ${t.http}, words without numeric start/end ${t.badTime}, non-boolean est ${t.badEst}, models that threw ${t.threw}; ` +
    `totals: ${t.lines} lines, ${t.words} words, ${t.est} est words; modes ${JSON.stringify(modes)}; ${t.noTake} without a take; ${t.stale} with edits that no longer fit their words (info)` +
    `${problems.length ? `; first problems: ${problems.slice(0, 3).join(' | ')}` : ''}`);
}

/** A new recording-first video on the copy with this transcript (as the tests do, without Kaggle): { id, takeId, draft }. */
async function recordingOf(api, db, lib, words, title) {
  const made = await api('POST', '/api/recordings', { title, language: 'hinglish' });
  if (made.status !== 201) throw new Error(`POST /api/recordings -> ${made.status} ${JSON.stringify(made.body?.error)}`);
  const id = made.body.data.contentId;
  const takeId = lib.newId('ast');
  const meta = { takeLook: { seconds: 70 }, transcript: { source: 'Whisper large-v3 on Kaggle', method: 'asr', clock: 'file', words: words.map((w) => ({ ...w })) } };
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at, meta_json) VALUES (?, 'take_video', ?, 'recording.mp4', 'x', 'user_upload', 'owned', '[]', 1, ?, ?, ?)",
    takeId, path.join(work, `${takeId}.mp4`), id, lib.nowIso(), JSON.stringify(meta));
  lib.startRecordingEdit(db, id);
  const draft = await api('GET', `/api/content/${id}/editor`);
  if (draft.status !== 200) throw new Error(`GET editor -> ${draft.status}`);
  return { id, takeId, draft: draft.body.data };
}

// ---- d. the AI first pass and its undo on three recordings
async function passChecks(db, api, lib) {
  const EXPECT = '3 pauses and fillers (2.2 s), 0 inserts';
  const STEP_TEXTS = ['Step 1: Document upload karo', 'Step 2: Settings kholo', 'notes, script, video'];
  for (const [name, words] of [['as recorded', lib.AS_RECORDED], ['two fillers said', lib.FILLED], ['how-to steps', lib.STEPS]]) {
    const id = `d. ai pass (${name})`;
    await guarded(id, async () => {
      const f = await recordingOf(api, db, lib, words, `Acceptance ${name}`);
      const before = lib.canonicalJson(f.draft.project);
      const pass = await api('POST', `/api/content/${f.id}/editor/ai-pass`, { rev: f.draft.rev });
      if (pass.status !== 200) return check(id, false, `ai-pass -> ${pass.status} ${JSON.stringify(pass.body?.error)}`);
      const { draft, summary } = pass.body.data;
      const inserts = draft.project.package.editSettings?.inserts ?? [];
      const changed = lib.canonicalJson(draft.project) !== before;
      const last = draft.history.at(-1);
      const bad = [];
      if (summary.inserts !== inserts.length || inserts.length > 3) bad.push(`inserts ${summary.inserts} vs ${inserts.length} in the draft (max 3)`);
      if (changed !== (summary.cuts + summary.inserts > 0)) bad.push(`draft changed ${changed} but cuts+inserts = ${summary.cuts + summary.inserts}`);
      if (changed && !(last?.by === 'ai' && last?.kind === 'ai-pass')) bad.push(`last history entry by ${last?.by} kind ${last?.kind}`);
      if (name !== 'how-to steps' && summary.pauses !== 3) bad.push(`pauses ${summary.pauses}, the fixture has 3`);
      if (name === 'as recorded' && summary.cuts !== 0) bad.push(`cuts ${summary.cuts}, expected 0`);
      if (name === 'two fillers said' && summary.cuts !== 2) bad.push(`cuts ${summary.cuts}, expected 2`);
      if (name === 'how-to steps' && JSON.stringify(inserts.map((i) => i.text)) !== JSON.stringify(STEP_TEXTS)) bad.push(`insert texts ${JSON.stringify(inserts.map((i) => i.text))}`);
      if (inserts.some((i) => i.look !== 'text' || i.by !== 'ai')) bad.push('an insert is not an AI text card');
      let undoText;
      if (changed) {
        const undo = await api('POST', `/api/content/${f.id}/editor/ai-pass/undo`, { rev: draft.rev });
        const exact = undo.status === 200 && lib.canonicalJson(undo.body.data.draft.project) === before;
        if (!exact || undo.body.data.mode !== 'undo') bad.push(`undo -> ${undo.status} mode ${undo.body?.data?.mode}, project equal to before: ${exact}`);
        undoText = `undo exact: ${exact}`;
      } else {
        const undo = await api('POST', `/api/content/${f.id}/editor/ai-pass/undo`, { rev: draft.rev });
        if (undo.status !== 409) bad.push(`undo with nothing to undo -> ${undo.status}, expected 409`);
        undoText = `nothing changed, undo -> ${undo.status}`;
      }
      check(id, bad.length === 0, `summary "${summary.text}" (cuts ${summary.cuts}, pauses ${summary.pauses}, ${summary.seconds} s, inserts ${summary.inserts}); ${undoText}` +
        `${name === 'as recorded' ? (summary.text === EXPECT ? '; text as expected' : `; NOTE text differs from "${EXPECT}"`) : ''}` +
        `${name === 'how-to steps' ? `; cards ${JSON.stringify(inserts.map((i) => i.text))}` : ''}${bad.length ? `; PROBLEMS: ${bad.join('; ')}` : ''}`);
    });
  }
}

/** One word to cut and a run of kept words after it for an insert, in the first sentence with room: { cut, from, to } | null. */
function pickEdits(doc) {
  for (const line of doc.lines) {
    if (line.kind !== 'kept') continue;
    const ks = line.words.filter((i) => doc.words[i].kept && !doc.words[i].insert);
    if (ks.length < 6 || !(doc.words[ks[1]].end - doc.words[ks[1]].start > 0.02)) continue;
    for (let a = 2; a < ks.length; a += 1) {
      let b = a;
      while (b + 1 < ks.length && ks[b + 1] === ks[b] + 1 && doc.words[ks[b]].end - doc.words[ks[a]].start < 0.9) b += 1;
      const span = doc.words[ks[b]].end - doc.words[ks[a]].start;
      if (ks[b] - ks[a] === b - a && span >= 0.9 && span <= 19) return { cut: ks[1], from: ks[a], to: ks[b] };
    }
  }
  return null;
}

// ---- e. a word cut and an insert on an approved video, applied: a new version, the OK taken back, both edits in it
async function approvalChecks(db, settings, api, lib, list) {
  const id = 'e. words + insert + apply';
  const { screenState } = await lib.v5('features/edit/edit.data.js');
  const { buildDoc } = await lib.v5('features/edit/doc.model.js');
  const load = async (vid) => {
    const e = encodeURIComponent(vid);
    const [d, ed, tk] = await Promise.all([api('GET', `/api/content/${e}`), api('GET', `/api/content/${e}/editor`), api('GET', `/api/content/${e}/takes`)]);
    if ([d, ed, tk].some((r) => r.status !== 200)) return null;
    return screenState({ detail: d.body.data, accounts: null, settings, posts: [], editor: ed.body.data, takes: tk.body.data, preflight: null });
  };
  const versionOf = (vid) => db.get('SELECT current_version_id AS v FROM content_items WHERE id = ?', vid).v;
  const run = async (vid, label) => {
    const s0 = await load(vid);
    if (!s0) return { skip: 'could not load the video' };
    if (!s0.approved) return { skip: 'its OK is not on the current version' };
    if (s0.mode !== 'ready' || s0.draft.dirty) return { skip: `mode ${s0.mode}${s0.draft.dirty ? ', draft not clean' : ''}` };
    const doc = buildDoc({ pkg: s0.pkg, take: s0.take, rules: s0.rules });
    const pick = pickEdits(doc);
    if (!pick) return { skip: 'no sentence with room for a cut and an insert' };
    const v0 = versionOf(vid);
    const n0 = db.get('SELECT COUNT(*) AS n FROM content_versions WHERE content_id = ?', vid).n;
    const cmd = (rev, command) => api('POST', `/api/content/${vid}/editor/command`, { rev, command });
    // a 5xx is a failure; another refusal (a video that cannot take this edit right now) skips to the next video
    const refused = (r, name) => (r.status >= 500 ? { fail: `${name} -> ${r.status}` } : r.status !== 200 ? { skip: `${name} refused: ${r.status} ${r.body?.error?.message}` } : null);
    const cut = await cmd(s0.draft.rev, { type: 'words.cut', takeId: doc.takeId, ranges: [{ firstWord: pick.cut, lastWord: pick.cut }], cut: true });
    if (refused(cut, 'words.cut')) return refused(cut, 'words.cut');
    const ins = await cmd(cut.body.data.rev, { type: 'insert.set', takeId: doc.takeId, fromWord: pick.from, toWord: pick.to, look: 'text', text: 'Acceptance card' });
    if (refused(ins, 'insert.set')) return refused(ins, 'insert.set');
    const applied = await api('POST', `/api/content/${vid}/editor/apply`, { rev: ins.body.data.rev });
    if (refused(applied, 'apply')) return refused(applied, 'apply');
    const v1 = versionOf(vid);
    const n1 = db.get('SELECT COUNT(*) AS n FROM content_versions WHERE content_id = ?', vid).n;
    const pkg = JSON.parse(db.get('SELECT package_json FROM content_versions WHERE id = ?', v1).package_json);
    const active = db.get("SELECT COUNT(*) AS n FROM approvals WHERE content_id = ? AND decision = 'approved' AND revoked_at IS NULL", vid).n;
    const item = db.get('SELECT approved_version_id AS a FROM content_items WHERE id = ?', vid);
    const s1 = await load(vid);
    const ranges = (pkg.takePlan?.wordCuts ?? []).find((x) => x.takeId === doc.takeId)?.ranges ?? [];
    const insert = (pkg.editSettings?.inserts ?? []).find((x) => x.takeId === doc.takeId && x.fromWord === pick.from && x.toWord === pick.to);
    const bad = [];
    if (v1 === v0 || n1 !== n0 + 1) bad.push(`versions ${n0} -> ${n1}`);
    if (active !== 0 || item.a !== null || s1?.approved !== false) bad.push(`approval not revoked (active ${active}, approved_version_id ${item.a}, screen says approved ${s1?.approved})`);
    if (!ranges.some((r) => r.firstWord <= pick.cut && pick.cut <= r.lastWord)) bad.push(`word ${pick.cut} not in the new takePlan.wordCuts`);
    if (!insert || insert.text !== 'Acceptance card' || insert.by !== 'owner') bad.push(`insert ${pick.from}-${pick.to} not in the new editSettings.inserts`);
    return { bad, text: `${label} ${vid}: cut word ${pick.cut}, insert ${pick.from}-${pick.to}; versions ${n0} -> ${n1}; active OKs ${active}; screen approved after: ${s1?.approved}; ${ranges.length} cut range(s), ${(pkg.editSettings?.inserts ?? []).length} insert(s) in the new package` };
  };
  const notes = [];
  let outcome = null;
  for (const c of list.filter((i) => i.approvalId && i.editable === true).slice(0, 5)) {
    const r = await guardedRun(() => run(c.id, 'real approved video'));
    if (r.bad || r.fail) { outcome = r; break; }
    notes.push(`${c.id}: ${r.skip}`);
  }
  if (!outcome) {
    const f = await recordingOf(api, db, lib, lib.FILLED, 'Acceptance approved');
    const ver = versionOf(f.id);
    db.run("INSERT INTO approvals (id, content_id, version_id, content_hash, decision, reviewer, note, created_at) VALUES (?, ?, ?, (SELECT content_hash FROM content_versions WHERE id = ?), 'approved', 'owner', 'acceptance fixture', ?)", lib.newId('apr'), f.id, ver, ver, lib.nowIso());
    db.run("UPDATE content_items SET approved_version_id = ?, state = 'approved' WHERE id = ?", ver, f.id);
    outcome = await guardedRun(() => run(f.id, 'fixture marked approved on the copy'));
    if (outcome.skip) return check(id, false, `fixture video not usable: ${outcome.skip}; real videos skipped: ${notes.join(' | ') || 'none approved and editable'}`);
  }
  if (outcome.fail) return check(id, false, outcome.fail);
  check(id, outcome.bad.length === 0, `${outcome.text}${notes.length ? `; real videos skipped: ${notes.join(' | ')}` : ''}${outcome.bad.length ? `; PROBLEMS: ${outcome.bad.join('; ')}` : ''}`);
}
const guardedRun = async (fn) => { try { return await fn(); } catch (err) { return { fail: `crashed: ${err.message}` }; } };

// ---- f. security spot checks through the guarded server
async function securityChecks(db, api, call, lib) {
  const id = 'f. security';
  await guarded(id, async () => {
    const f = await recordingOf(api, db, lib, lib.FILLED, 'Acceptance security');
    const url = `/api/content/${f.id}/editor/ai-pass`;
    const revNow = async () => (await api('GET', `/api/content/${f.id}/editor`)).body.data.rev;
    const rev = f.draft.rev;
    const extra = await api('POST', url, { rev, by: 'owner' });
    const noCsrf = await call('POST', url, { body: { rev }, laptop: false, headers: { cookie: `asm_session=acceptance-session` } });
    const phone = (p) => call('POST', p, { body: { rev }, laptop: false, headers: { host: PHONE_HOST, origin: `https://${PHONE_HOST}`, 'x-csrf-token': 'acceptance-csrf' } });
    const phonePass = await phone(url);
    const phoneUndo = await phone(`${url}/undo`);
    const unchanged = (await revNow()) === rev;
    const bad = [];
    if (![400, 422].includes(extra.status) || extra.body?.ok !== false) bad.push(`extra body field -> ${extra.status}`);
    if (noCsrf.status !== 403 || noCsrf.body?.error?.code !== 'csrf') bad.push(`no CSRF token -> ${noCsrf.status} ${noCsrf.body?.error?.code}`);
    for (const [name, r] of [['phone ai-pass', phonePass], ['phone ai-pass/undo', phoneUndo]]) if (r.status !== 403 || r.body?.error?.code !== 'laptop_only') bad.push(`${name} -> ${r.status} ${r.body?.error?.code}`);
    if (!unchanged) bad.push('the draft changed after the refused calls');
    check(id, bad.length === 0, `extra field "by" -> ${extra.status} ${extra.body?.error?.code} (the route's strict body answers 422); no CSRF token -> ${noCsrf.status} ${noCsrf.body?.error?.code}; ` +
      `phone ai-pass -> ${phonePass.status} ${phonePass.body?.error?.code}, phone undo -> ${phoneUndo.status} ${phoneUndo.body?.error?.code}; draft unchanged: ${unchanged}${bad.length ? `; PROBLEMS: ${bad.join('; ')}` : ''}`);
  });
}

// ---- g. waveform of a real take (GET only; the take file is read, nothing is written next to it)
async function waveformCheck(db, api) {
  const id = 'g. waveform take_video';
  const rows = db.all("SELECT a.id, a.path FROM assets a JOIN content_items c ON c.id = a.content_id WHERE a.kind = 'take_video' AND c.state != 'cancelled' ORDER BY a.created_at DESC LIMIT 50");
  const real = rows.find((r) => r.path && !r.path.startsWith(work) && fs.existsSync(r.path));
  if (!real) return skip(id, `no take_video asset with its file on disk in the copy (${rows.length} take assets, none with a file)`);
  const r = await api('GET', `/api/assets/${encodeURIComponent(real.id)}/waveform`);
  const d = r.body?.data;
  const peaks = Array.isArray(d?.peaks) ? d.peaks : [];
  check(id, r.status === 200 && peaks.length > 0 && peaks.every((p) => Number.isFinite(p) && p >= 0 && p <= 1) && Number.isFinite(d.duration) && d.duration > 0 && Math.max(...peaks) > 0,
    `take ${real.id}: HTTP ${r.status}, ${peaks.length} peaks (max ${peaks.length ? Math.max(...peaks).toFixed(2) : 'n/a'}), duration ${d?.duration}${r.status !== 200 ? ` (${JSON.stringify(r.body?.error)})` : ''}`);
}

let crashed = null;
try { await main(); } catch (err) { crashed = err; } finally { cleanup(); }
if (crashed) { console.error(`SETUP/CRASH: ${crashed.stack ?? crashed}`); process.exit(2); }
const count = (s) => results.filter((r) => r.status === s).length;
console.log(`\nacceptance: ${count('PASS')} pass, ${count('FAIL')} fail, ${count('SKIP')} skip; copy removed: ${!fs.existsSync(work)}`);
process.exit(count('FAIL') ? 1 : 0);
