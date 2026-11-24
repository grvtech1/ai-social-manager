// R5 phase P7: real-data acceptance of "AI Edit: suggestions, draft, diff, undo" (plan R5-AI-EDIT-PLAN.md, section 0 (a)-(h)).
//
// Runs the app's own P1-P6 code on a VACUUM copy of the live database with one real video of the owner. The live database is
// opened read-only (VACUUM INTO); the copy lives in the scratch folder, its media and asset paths point inside the scratch
// folder, and every fs write outside it, every access to the live app folder, every child process but PowerShell (the DPAPI
// secret store) and every request but the free Gemini host is refused and counted (r5-ai-edit-guard.mjs). Nothing is rendered:
// the jobs Apply queues are cancelled in the copy. The scratch folder is deleted at the end, whatever happens.
//
// The ask uses the REAL propose job and at most 3 real free-Gemini requests (his script text and the request, per decision D1;
// feedback, notes, paths and secrets never). Without a free key or quota the ask is "AI call not available: <reason>" and the
// rest runs on a MOCK model answer built from his real take words and captions, labelled MOCK. The report holds counts and
// short summaries, never his script text, and no secret.
//
// Run by hand (NOT part of the test suite), with TEMP/TMP on a drive that has room:
//   node --disable-warning=ExperimentalWarning scripts/acceptance/r5-ai-edit.mjs [--video <contentId>] [--mock]
//        [--real-used <n>] [--live <live data dir>] [--scratch <folder>] [--out <results.json>]
// --real-used n: real Gemini requests an earlier run already made (the cap of 3 is for the whole acceptance, not per run).
// Exit: 0 when every criterion measured here passed, 1 when one failed, 2 when the run could not be made.
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { fileFacts, fingerprintTree, guardLog, installGuards, netLog, rawFs, sha256Of } from './r5-ai-edit-guard.mjs';
import { badOutputs, tamperCases } from './r5-ai-edit-bad-outputs.mjs';
import { unsafeFolders, withKeyRecordRemoved } from './r5-ai-edit-paths.mjs';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const flag = (name) => process.argv.includes(`--${name}`);
const opt = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback; };
const LIVE_DATA = path.resolve(opt('live', 'C:/Users/Gaurav/Documents/ai-social-manager/data'));
const LIVE_APP = path.dirname(LIVE_DATA);
const SCRATCH = path.resolve(opt('scratch', 'D:/reel-engine-scratch/app-b2-scratch/p7'));
const DATA = path.join(SCRATCH, 'data');
const OUT = path.resolve(opt('out', path.join(SCRATCH, 'r5-ai-edit-results.json')));
// The copy step empties DATA: with the live app folder as the scratch folder that would be the LIVE data. Refuse before anything else is touched.
const unsafe = unsafeFolders({ liveData: LIVE_DATA, scratch: SCRATCH });
if (unsafe) {
  console.error(`r5-ai-edit refused: ${unsafe}`);
  process.exit(2);
}
const VIDEO = opt('video', 'cnt_0mvg9bzwt88ac2cfd77');
const REQUEST = 'cut the slips in point 2 and fix caption spelling';
const MAX_REAL_CALLS = 3;
const CAN = Object.freeze({ feedback: 'CANARY-FEEDBACK-TEXT-7f3a', decision: 'CANARY-DECISION-DETAIL-7f3a', note: 'CANARY-APPROVAL-NOTE-7f3a', reason: 'CANARY-STATE-REASON-7f3a', change: 'CANARY-CHANGE-NOTE-7f3a', path: 'CANARY-PATH-7f3a', file: 'CANARY-FILENAME-7f3a', setting: 'CANARY-SETTING-SECRET-7f3a' });
const BAKED_JOBS = ['content.render', 'content.preview', 'content.regenerate', 'takes.join', 'voice.candidates.join', 'reels.render', 'engine.reels', 'takes.plan'];

const R = { video: VIDEO, request: REQUEST, steps: {}, notes: [], startedAt: new Date().toISOString() };
const ms = (t0) => Math.round(performance.now() - t0);
const words = (text, n = 8) => String(text ?? '').split(/\s+/).filter(Boolean).slice(0, n).join(' ');
const note = (text) => R.notes.push(text);
netLog.generationPosts = Number(opt('real-used', 0)); // real requests already made by an earlier run: the cap of 3 counts them
const bodies = []; // every outgoing generation body of the real calls, in memory only

// ---------------------------------------------------------------- before: the live side, read only

async function liveFacts() {
  const files = {};
  for (const name of ['app.db', 'app.db-wal', 'app.db-shm']) files[name] = await fileFacts(path.join(LIVE_DATA, name));
  const tree = fingerprintTree(LIVE_DATA);
  return { files, tree: { files: tree.files, bytes: tree.bytes, newestMtimeMs: tree.newestMtimeMs, digest: tree.digest }, lines: tree.lines };
}

/** Copy of the live database (VACUUM INTO from a read-only connection) plus the three small things the code under test reads. */
async function makeCopy() {
  if (!path.resolve(DATA).toLowerCase().startsWith(SCRATCH.toLowerCase() + path.sep)) throw new Error('data folder is not inside the scratch folder');
  rawFs.rmSync(DATA, { recursive: true, force: true });
  rawFs.mkdirSync(path.join(DATA, 'secrets'), { recursive: true });
  const file = path.join(DATA, 'app.db');
  const live = new DatabaseSync(path.join(LIVE_DATA, 'app.db'), { readOnly: true });
  try { live.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`); } finally { live.close(); }
  const copy = new DatabaseSync(file);
  const q = (sql, ...a) => copy.prepare(sql).all(...a);
  const item = q('SELECT current_version_id AS v FROM content_items WHERE id = ?', VIDEO)[0];
  if (!item) throw new Error('the video is not in the database');
  const pkg = JSON.parse(q('SELECT package_json AS p FROM content_versions WHERE id = ?', item.v)[0].p);
  const render = q("SELECT * FROM renders WHERE version_id = ? AND status = 'succeeded' ORDER BY created_at DESC, rowid DESC LIMIT 1", item.v)[0] ?? null;
  const originals = [
    ...q("SELECT path FROM assets WHERE content_id = ? AND kind = 'take_video'", VIDEO).map((r) => ['take video', r.path]),
    ...(pkg.presenter?.assetId ? q('SELECT path FROM assets WHERE id = ?', pkg.presenter.assetId).map((r) => ['presenter video', r.path]) : []),
    ...(render?.video_path ? [['current render', render.video_path]] : []),
  ].filter(([, p]) => rawFs.existsSync(p));
  const hashed = [];
  for (const [role, p] of originals) hashed.push({ role, file: p, name: path.basename(p), size: rawFs.statSync(p).size, sha256: await sha256Of(p) });
  const srtLive = render?.srt_path && rawFs.existsSync(render.srt_path) ? render.srt_path : null;
  if (srtLive) {
    const dir = path.join(DATA, 'media', VIDEO, render.id);
    rawFs.mkdirSync(dir, { recursive: true });
    rawFs.copyFileSync(srtLive, path.join(dir, 'captions.srt'));
  }
  const keyFile = path.join(LIVE_DATA, 'secrets', 'gemini_api_key.secret.json');
  const hasKey = rawFs.existsSync(keyFile);
  if (hasKey) rawFs.copyFileSync(keyFile, path.join(DATA, 'secrets', 'gemini_api_key.secret.json')); // the DPAPI-encrypted record, nothing else
  // Paths inside the copy point inside the scratch folder: the live media is never even stat'ed by the code under test.
  const from = path.resolve(LIVE_DATA);
  const like = `${from.replace(/[!%_]/g, '!$&')}%`;
  const looseLike = '%ai-social-manager%';
  for (const [table, cols] of [['assets', ['path']], ['renders', ['dir', 'video_path', 'srt_path', 'cover_path', 'ass_path', 'vtt_path']]]) {
    for (const c of cols) copy.prepare(`UPDATE ${table} SET ${c} = ? || substr(${c}, ?) WHERE ${c} LIKE ? ESCAPE '!'`).run(DATA, from.length + 1, like);
  }
  const leftovers = [];
  for (const { name: table } of q("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")) {
    for (const col of q(`PRAGMA table_info(${table})`).filter((c) => /TEXT|CHAR|CLOB|^$/i.test(c.type) || c.type === '').map((c) => c.name)) {
      const n = q(`SELECT COUNT(*) AS n FROM "${table}" WHERE CAST("${col}" AS TEXT) LIKE ?`, looseLike)[0].n;
      if (n > 0) leftovers.push(`${table}.${col}: ${n}`);
    }
  }
  copy.close();
  return { hashed, srtCopied: Boolean(srtLive), hasKey, leftovers, copyBytes: rawFs.statSync(file).size };
}

// ---------------------------------------------------------------- the app, loaded after the guards

async function loadApp() {
  const imp = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href);
  const [config, dbm, mig, settingsM, secretsM, store, drafts, project, propose, accept, job, ctxM, inputsM, validate, queue, handlers, carry, moves, finding, binding] = await Promise.all([
    imp('src/config.js'), imp('src/db/database.js'), imp('src/db/migrations.js'), imp('src/core/settings.js'), imp('src/core/secrets.js'), imp('src/content/store.js'),
    imp('src/content/edit-drafts.js'), imp('src/content/edit-project.js'), imp('src/content/edit-propose/propose.js'), imp('src/content/edit-propose/accept.js'),
    imp('src/content/edit-propose/job.js'), imp('src/content/edit-propose/context.js'), imp('src/content/edit-propose/inputs.js'), imp('src/content/edit-propose/validate.js'),
    imp('src/jobs/queue.js'), imp('src/jobs/handlers.js'), imp('src/moves/carry-store.js'), imp('src/moves/index.js'), imp('src/content/edit-finding.js'),
    imp('public/v2/features/videos/review-binding.js'),
  ]);
  return { config, dbm, mig, settingsM, secretsM, store, drafts, project, propose, accept, job, ctxM, inputsM, validate, queue, handlers, carry, moves, finding, binding };
}

const underScratch = (p) => path.resolve(p).toLowerCase().startsWith(SCRATCH.toLowerCase() + path.sep);

// ---------------------------------------------------------------- measuring helpers

function makeSnap(db) {
  const n = (sql, ...a) => db.get(sql, ...a).n;
  return (job) => ({
    versions: n('SELECT COUNT(*) AS n FROM content_versions WHERE content_id = ?', VIDEO),
    renders: n('SELECT COUNT(*) AS n FROM renders WHERE content_id = ?', VIDEO),
    jobsOtherThanAsk: n('SELECT COUNT(*) AS n FROM jobs WHERE type != ?', job),
    renderLikeJobs: n(`SELECT COUNT(*) AS n FROM jobs WHERE type IN (${BAKED_JOBS.map(() => '?').join(',')})`, ...BAKED_JOBS),
    applyAudit: n("SELECT COUNT(*) AS n FROM audit_log WHERE action IN ('editor.apply', 'editor.restore')"),
    approvedNow: n("SELECT COUNT(*) AS n FROM approvals WHERE content_id = ? AND decision = 'approved' AND revoked_at IS NULL", VIDEO),
    draft: db.get('SELECT rev, cursor, length(commands_json) AS bytes FROM edit_drafts WHERE content_id = ?', VIDEO),
    item: db.get('SELECT state, current_version_id AS current, approved_version_id AS approved FROM content_items WHERE id = ?', VIDEO),
  });
}

/** Render, preview and join jobs that ran or finished (the copy holds the owner's old ones: only the change during this run counts). */
const renderRuns = (db) => db.get("SELECT COUNT(*) AS n FROM jobs WHERE type IN ('content.render','content.preview','takes.join','voice.candidates.join') AND status IN ('running','succeeded')").n;
const appliedOf = (draft) => draft.history.filter((h) => h.applied).length;
const diffSnap = (a, b) => Object.fromEntries(Object.keys(a).filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k])).map((k) => [k, { before: a[k], after: b[k] }]));

const kindsOf = (items) => items.map((i) => ({ kind: i.command?.type ?? i.kind, why: words(i.why), flags: i.flags ?? [] }));

// ---------------------------------------------------------------- the run

async function runAcceptance() {
  const t0 = performance.now();
  const before = await liveFacts();
  R.live = { beforeFiles: before.files, beforeTree: before.tree };
  const copyInfo = await makeCopy();
  const afterCopy = await liveFacts();
  R.live.afterCopyFiles = afterCopy.files;
  R.setup = { copyMs: ms(t0), copyBytes: copyInfo.copyBytes, originalsHashed: copyInfo.hashed.map(({ role, name, size, sha256 }) => ({ role, name, size, sha256 })), srtCopiedForCaptions: copyInfo.srtCopied, geminiKeyRecordPresent: copyInfo.hasKey, leftoverLiveRefsInCopy: copyInfo.leftovers };
  process.env.ASM_DATA_DIR = DATA;
  process.env.ASM_DISABLE_WHISPER = '1';
  process.env.ASM_NO_MODEL_DOWNLOADS = '1';
  process.env.ASM_STAGE_CACHE = 'off';
  installGuards({ scratch: SCRATCH, liveApp: LIVE_APP, onBody: (b) => bodies.push(b) });
  const A = await loadApp();
  try {
    await acceptance(A, copyInfo);
  } finally {
    R.setup.guard = { blockedWrites: guardLog.blockedWrites.length, liveAccesses: guardLog.liveAccesses.length, blockedSpawns: guardLog.blockedSpawns.length, spawnsAllowed: [...new Set(guardLog.spawnsAllowed)], writesInsideScratch: guardLog.writesAllowed, sample: [...guardLog.blockedWrites, ...guardLog.liveAccesses, ...guardLog.blockedSpawns].slice(0, 5) };
    R.setup.network = { generationPosts: netLog.generationPosts, httpStatuses: netLog.statuses, modelListGets: netLog.gets, blocked: netLog.blocked, cap: netLog.cap };
    const after = await liveFacts();
    const names = (lines) => new Map(lines.map((l) => [l.split('|')[0], l]));
    const was = names(before.lines);
    const now = names(after.lines);
    const changed = [...new Set([...was.keys(), ...now.keys()])].filter((k) => was.get(k) !== now.get(k));
    R.live.afterFiles = after.files;
    R.live.afterTree = { files: after.tree.files, bytes: after.tree.bytes, newestMtimeMs: after.tree.newestMtimeMs, digest: after.tree.digest };
    R.live.appDb = { identical: JSON.stringify(before.files['app.db']) === JSON.stringify(after.files['app.db']), unchangedByVacuum: JSON.stringify(before.files['app.db']) === JSON.stringify(afterCopy.files['app.db']) };
    R.live.treeChangedFiles = changed.map((k) => k.replace(/[0-9a-f]{20,}/g, '<id>')).slice(0, 20);
    const hashAfter = [];
    for (const o of copyInfo.hashed) hashAfter.push({ name: o.name, unchanged: (await sha256Of(o.file)) === o.sha256 });
    R.steps.integrity = { ...(R.steps.integrity ?? {}), originalMedia: hashAfter };
    R.totalMs = ms(t0);
    rawFs.rmSync(DATA, { recursive: true, force: true });
    R.steps.integrity.copyDeleted = !rawFs.existsSync(DATA);
    const { writeFileSync } = await import('node:fs');
    writeFileSync(OUT, JSON.stringify(R, null, 1));
  }
}

async function acceptance(A, copyInfo) {
  const { db, settings, secrets, handlers, J, S } = await setup(A, copyInfo);
  const snap = makeSnap(db);
  const renderRunsAtStart = renderRuns(db);
  const real = { allowed: !flag('mock') && copyInfo.hasKey, reason: null };
  if (netLog.generationPosts >= MAX_REAL_CALLS) { real.allowed = false; real.reason = `the ${MAX_REAL_CALLS} real requests of this acceptance were already used by earlier runs of this script (--real-used)`; }
  else if (flag('mock')) real.reason = 'run with --mock';
  else if (!copyInfo.hasKey) real.reason = 'no free Gemini key is configured in Setup';

  // ---- 1. ask (REAL job code; REAL free Gemini call when possible)
  const asks = [];
  const ask = (opts) => runAsk(A, { db, settings, secrets, handlers, J, snap }, opts);
  let proposal = null;
  for (let attempt = 1; real.allowed && attempt <= 2 && netLog.generationPosts < MAX_REAL_CALLS && !proposal; attempt += 1) {
    const r = await ask({ real: true, attempt });
    asks.push(r.report);
    if (r.error && ['suggest_no_ai', 'suggest_refused', 'suggest_rate_limited'].includes(r.error.code)) { real.reason = `${r.error.message}`; break; }
    if (r.error && /limit/i.test(r.error.message)) { real.reason = r.error.message; break; }
    if (r.error) real.reason = r.error.message;
    if (r.stored?.items.length > 0) proposal = { ...r, source: 'REAL' };
    else if (!r.error) real.reason = 'the real model answered, but no change passed the checks';
  }
  R.steps.ask = { realAllowed: real.allowed, realAttempts: asks, realPosts: netLog.generationPosts, aiNote: proposal ? null : `AI call not available: ${real.reason ?? 'unknown'}` };
  if (!proposal) {
    const r = await ask({ real: false, attempt: 1, mockOf: 'ask' });
    asks.push(r.report);
    proposal = { ...r, source: 'MOCK' };
  }
  R.steps.ask.proposalSource = proposal.source;
  R.steps.ask.stored = summaryOf(proposal.stored);
  R.steps.ask.askMs = proposal.report.ms;

  // ---- 2. criterion (a): asking changed nothing
  R.steps.a = { source: proposal.source, deltas: proposal.askDeltas, pass: proposal.askPass };

  // ---- 3. criterion (b) and (c): accept k of n, undo, accept again
  const pick = pickItems(proposal.stored);
  const first = await acceptStep(A, { db, settings, J, snap }, proposal, pick, 'first accept');
  R.steps.b = first.report;
  R.steps.c = await undoStep(A, { db }, proposal, first.beforeProject);
  const postsBeforeReask = netLog.generationPosts;
  let again = await ask({ real: proposal.source === 'REAL' && netLog.generationPosts < MAX_REAL_CALLS, attempt: 1, mockOf: 'again' });
  if (!(again.report.real && again.stored?.items.length > 0)) again = again.report.real || !again.stored ? await ask({ real: false, attempt: 1, mockOf: 'again' }) : again;
  const againSource = again.report.real ? 'REAL' : 'MOCK';
  R.steps.c.askAgain = { source: againSource, realPostsDuringReask: netLog.generationPosts - postsBeforeReask, items: again.stored?.items.length ?? 0 };
  R.steps.b2 = (await acceptStep(A, { db, settings, J, snap }, { ...again, source: againSource }, pickItems(again.stored), 'accept again after Undo')).report;

  // ---- 4. criterion (d): Apply
  R.steps.d = await applyStep(A, { db, settings, J, snap });

  // ---- 5. criteria (e) and (f)
  R.steps.e = await badStep(A, { db, settings, secrets, J, snap });
  R.steps.f = await canaryStep(A, { db, secrets, S });
  R.steps.integrity = integrityStep(db, J, snap, renderRunsAtStart);
  db.close();
}

// ---------------------------------------------------------------- setup in the copy

async function setup(A, copyInfo) {
  const { config, dbm, mig, settingsM, secretsM, job, queue } = A;
  const file = path.join(DATA, 'app.db');
  const proof = { dbUnderScratch: underScratch(config.paths.db), mediaUnderScratch: underScratch(config.paths.media), dbIsTheCopy: path.resolve(config.paths.db) === path.resolve(file), latestCodeMigration: Math.max(...mig.migrations.map((m) => m.version)) };
  const check = new DatabaseSync(file, { readOnly: true });
  proof.copySchemaVersion = check.prepare('SELECT MAX(version) AS v FROM schema_migrations').get().v;
  check.close();
  if (!proof.dbUnderScratch || !proof.mediaUnderScratch || !proof.dbIsTheCopy || proof.copySchemaVersion !== proof.latestCodeMigration) throw new Error(`redirect not proven: ${JSON.stringify(proof)}`);
  R.setup.redirectProof = proof;
  const db = dbm.openDatabase(file);
  settingsM.updateSettings(db, { aiEdit: { proposals: true, ai: 'free' } }, 'acceptance');
  const settings = settingsM.getSettings(db);
  const secrets = secretsM.createSecretStore({ dir: config.paths.secrets, log: null });
  const parked = db.all("SELECT type, status FROM jobs WHERE status IN ('queued', 'running', 'paused')");
  db.run("UPDATE jobs SET status = 'cancelled' WHERE status IN ('queued', 'running', 'paused')"); // the copy's own backlog must never be claimed by this run
  const draft0 = A.drafts.getEditorDraft(db, VIDEO);
  const row = db.get('SELECT rev, cursor, length(commands_json) AS bytes FROM edit_drafts WHERE content_id = ?', VIDEO);
  R.setup.draftBefore = { stale: draft0.stale, dirty: draft0.dirty, historySteps: draft0.history.length, bytes: row.bytes, rev: row.rev };
  const clean = draft0.stale || draft0.dirty || draft0.history.length ? A.drafts.resetEditorDraft(db, VIDEO, draft0.rev) : draft0;
  R.setup.draftResetInCopy = clean !== draft0;
  const item = db.get('SELECT * FROM content_items WHERE id = ?', VIDEO);
  const version = A.store.currentVersion(db, VIDEO);
  R.setup.video = { state: item.state, versionNo: version.version_no, createdBy: version.created_by, scenes: version.package.scenes.length, approvedBefore: Boolean(item.approved_version_id), effectsRows: db.all('SELECT status FROM move_timelines WHERE content_id = ? AND version_id = ?', VIDEO, version.id).map((r) => r.status), parkedJobs: parked.length };
  const now = new Date().toISOString();
  if (!item.approved_version_id) {
    db.run("INSERT INTO approvals (id, content_id, version_id, render_id, content_hash, decision, reviewer, note, acknowledged_json, created_at) VALUES ('apr_p7_seed', ?, ?, NULL, ?, 'approved', 'owner', NULL, '[]', ?)", VIDEO, version.id, version.content_hash, now);
    db.run("UPDATE content_items SET approved_version_id = ?, state = 'approved' WHERE id = ?", version.id, VIDEO);
    R.setup.approvalSeededInCopy = true;
  }
  plantCanaries(A, db, version, now);
  const S = { canaries: Object.values(CAN), realIds: [VIDEO, version.id, ...db.all('SELECT id FROM assets WHERE content_id = ?', VIDEO).map((r) => r.id)] };
  const handlers = A.handlers.createHandlers({ db, secrets, getSettings: () => settingsM.getSettings(db) });
  return { db, settings, secrets, handlers, J: job.JOB_TYPE, S, queue };
}

function plantCanaries(A, db, version, now) {
  db.run("INSERT INTO feedback (id, content_id, version_id, source, text, created_at) VALUES ('fb_p7', ?, ?, 'manual', ?, ?)", VIDEO, version.id, CAN.feedback, now);
  db.run("INSERT INTO edit_decisions (id, content_id, kind, detail_json, created_at) VALUES ('dec_p7', ?, 'chat', ?, ?)", VIDEO, JSON.stringify({ text: CAN.decision }), now);
  db.run("INSERT INTO approvals (id, content_id, version_id, content_hash, decision, reviewer, note, created_at) VALUES ('apr_p7_note', ?, ?, 'h', 'rejected', 'owner', ?, ?)", VIDEO, version.id, CAN.note, now);
  db.run('UPDATE content_items SET state_reason = ? WHERE id = ?', CAN.reason, VIDEO);
  db.run('UPDATE content_versions SET change_note = ? WHERE id = ?', CAN.change, version.id);
  db.run('UPDATE assets SET path = ?, original_name = ? WHERE content_id = ?', path.join(DATA, CAN.path, 'take.mp4'), `${CAN.file}.mp4`, VIDEO);
  const patch = { ai: { openaiCompatible: { model: CAN.setting } } };
  A.settingsM.updateSettings(db, patch, 'acceptance');
}

// ---------------------------------------------------------------- the ask

/** Run one propose job the way the worker does: requestProposal (the route's core), claim, the job body, complete or fail. */
async function runAsk(A, { db, settings, secrets, handlers, J, snap }, { real, attempt, mockOf = null }) {
  const t0 = performance.now();
  const before = snap(J);
  const live = A.settingsM.getSettings(db);
  const queued = A.job.requestProposal(db, live, VIDEO, { request: REQUEST, attempt });
  const claimed = A.queue.claimNext(db, 'p7', 60_000);
  if (claimed?.id !== queued.jobId) throw new Error('claimed a job that is not this ask');
  const posts0 = netLog.generationPosts;
  let error = null;
  let stored = null;
  const notes = [];
  const log = (message) => { notes.push(String(message).replace(/[A-Za-z0-9_-]{24,}/g, '<redacted>').slice(0, 300)); };
  try {
    if (real) stored = await handlers['content.edit_propose']({ contentId: VIDEO, request: REQUEST, attempt }, { job: claimed, log });
    else stored = await mockPropose(A, { db, secrets, settings: live, claimed, attempt, log, tag: mockOf });
    A.queue.complete(db, claimed.id, stored);
  } catch (e) {
    A.queue.fail(db, claimed.id, e, { retryable: false });
    error = { code: e?.code ?? null, message: String(e?.message ?? e).slice(0, 200) };
  }
  const after = snap(J);
  const deltas = diffSnap(before, after);
  const clean = ['versions', 'renders', 'renderLikeJobs', 'applyAudit', 'approvedNow', 'draft', 'item'].every((k) => !(k in deltas));
  return { stored, error, jobId: queued.jobId, askDeltas: deltas, askPass: clean && deltas.jobsOtherThanAsk === undefined, report: { real, attempt, ms: ms(t0), realPosts: netLog.generationPosts - posts0, error, ...(error && real ? { providerNote: notes.join(' | ') } : {}), items: stored?.items.length ?? null, skipped: stored?.skipped.length ?? null, model: stored?.model ?? null, by: stored?.by ?? null } };
}

/** The MOCK model: a real-shaped answer built from his real take words and captions, handed to the real job body through aiCall. */
async function mockPropose(A, { db, secrets, settings, claimed, attempt, log, tag }) {
  const draft = A.drafts.getEditorDraft(db, VIDEO);
  const answer = mockAnswer(A, db, settings, draft);
  const mockSecrets = { has: (name) => name === 'gemini_api_key', get: async () => 'mock-not-a-key' };
  const aiCall = async (args) => { sentPrompts.push({ tag, text: `${args.system}\n${args.user}` }); return { data: answer, provider: 'gemini', model: 'mock-recorded-answer', cached: false, usd: 0 }; };
  const noModels = async () => ({ source: 'static', models: [] });
  return A.propose.proposeEdits({ db, secrets: mockSecrets, settings, contentId: VIDEO, request: REQUEST, attempt, jobId: claimed.id, log, aiCall, listModels: noModels });
}
const sentPrompts = []; // what each MOCK aiCall received (memory only)

const FILLERS = /^(um+|uh+|hmm+|er+|like|matlab|basically|actually|so|toh|aur|yaani|haan|means)$/i;

/** Items a plausible model would answer for REQUEST on this project: slips in point 2, a caption spelling fix, a pace. */
function mockAnswer(A, db, settings, draft) {
  const ctx = A.ctxM.proposalContext(db, settings, VIDEO, draft.project);
  const inputs = A.inputsM.buildInputs(draft.project, ctx, REQUEST);
  const allOk = (items) => A.validate.validateProposal({ items, reply: '' }, draft.project, ctx).accepted.length === items.length;
  const ok = (item) => allOk([item]);
  const point = inputs.points[1];
  const take = inputs.takes.find((t) => t.alias === point?.take);
  const inside = take ? take.words.filter((w) => w.start >= point.from - 0.001 && w.end <= point.to + 0.001) : [];
  const cut = (i) => ({ cmd: { type: 'take.exclude', takeId: take.alias, firstWord: i, lastWord: i }, why: 'This word is a slip in point 2' });
  const repeats = inside.filter((w, k) => inside[k + 1] && inside[k + 1].text.toLowerCase() === w.text.toLowerCase()).map((w) => w.i);
  const fillers = inside.filter((w) => FILLERS.test(w.text.replace(/[^\p{L}]/gu, ''))).map((w) => w.i);
  const spread = [2, 7].map((k) => inside[k]?.i).filter((i) => i !== undefined);
  const cuts = [...new Set([...repeats, ...fillers, ...spread])].map(cut).reduce((kept, item) => (kept.length < 2 && allOk([...kept, item]) ? [...kept, item] : kept), []);
  const fixes = [(t) => t.charAt(0).toUpperCase() + t.slice(1), (t) => t.replace(/\bi\b/g, 'I'), (t) => t.replace(/\s{2,}/g, ' '), (t) => t.replace(/\bthe the\b/gi, 'the'), (t) => t.replace(/([a-z])\1\1+/gi, '$1$1')];
  const caption = inputs.cues.flatMap((c) => fixes.map((f) => ({ cmd: { type: 'caption.override', cueIndex: c.i, text: f(c.text) }, why: 'Fix the spelling of this caption' }))).find((it) => ok(it));
  const pace = { cmd: { type: 'pace.set', speed: inputs.state.pace === 1.03 ? 1.04 : 1.03 }, why: 'A little faster keeps people watching' };
  const items = [...cuts, ...(caption && allOk([...cuts, caption]) ? [caption] : []), ...(allOk([...cuts, ...(caption ? [caption] : []), pace]) ? [pace] : [])];
  return { items, reply: 'Here are a few small changes.' };
}

function summaryOf(stored) {
  if (!stored) return null;
  return { items: stored.items.length, skipped: stored.skipped.length, kinds: kindsOf(stored.items), skippedReasons: stored.skipped.map((s) => ({ kind: s.kind ?? null, reason: s.reason })), reply: words(stored.reply), model: stored.model, by: stored.by, truncated: stored.truncated };
}

/** k = 2 of n when n >= 2: the first item and the last one (not next to each other when n > 2). */
function pickItems(stored) {
  const idx = stored.items.map((i) => i.index);
  return idx.length >= 2 ? [idx[0], idx[idx.length - 1]] : idx;
}

// ---------------------------------------------------------------- accept, undo

/** The same commands one by one with the editor's pure function and the contexts the editor gives them: the oracle for "equals the dry run". */
function oracle(A, db, settings, project, commands) {
  const ctx = A.ctxM.proposalContext(db, settings, VIDEO, project);
  const contextFor = (command, current) => {
    if (command.type === 'take.exclude') return { takeWords: ctx.takes[command.takeId].words, takeLimit: ctx.takes[command.takeId].limitS };
    if (command.type === 'caption.override') return { cues: ctx.cues, duration: ctx.durationS, captionSource: ctx.captionSource };
    if (command.type === 'trim.atWord') {
      const scene = current.package.scenes[command.sceneIndex];
      const win = current.package.takePlan.points.find((p) => p.sceneId === scene.id);
      return { trimTakeId: win.takeId, trimWords: ctx.takes[win.takeId].trimWords, trimPointStart: win.start, trimPointEnd: win.end };
    }
    return {};
  };
  return commands.reduce((current, command) => A.project.applyEditorCommand(current, command, contextFor(command, current)).project, project);
}

async function acceptStep(A, { db, settings, J, snap }, proposal, pick, label) {
  const live = A.settingsM.getSettings(db);
  const before = snap(J);
  const draft0 = A.drafts.getEditorDraft(db, VIDEO);
  const stored = A.queue.getJob(db, proposal.jobId).result;
  const commands = stored.items.filter((i) => pick.includes(i.index)).sort((a, b) => a.index - b.index).map((i) => i.command);
  const t0 = performance.now();
  const res = A.accept.acceptProposal({ db, settings: live, contentId: VIDEO, proposalId: proposal.jobId, pick });
  const timeMs = ms(t0);
  const after = snap(J);
  const draft1 = A.drafts.getEditorDraft(db, VIDEO);
  const dry = oracle(A, db, live, draft0.project, commands);
  const last = JSON.parse(db.get('SELECT commands_json AS c FROM edit_drafts WHERE content_id = ?', VIDEO).c).at(-1);
  const out = {
    label, proposalSource: proposal.source, nItems: stored.items.length, kPicked: pick.length, pickedKinds: commands.map((c) => c.type), ms: timeMs,
    appliedStepsBefore: appliedOf(draft0), appliedStepsAfter: appliedOf(draft1), newHistoryEntries: appliedOf(draft1) - appliedOf(draft0), listLengthAfter: draft1.history.length,
    lastEntry: { by: last?.by, kinds: last?.batch?.kinds, commands: last?.batch?.commands?.length, hasWhy: Boolean(last?.why) },
    equalsDryRun: A.project.sameProject(dry, draft1.project),
    versionsDelta: after.versions - before.versions, renderLikeJobsDelta: after.renderLikeJobs - before.renderLikeJobs, jobsOtherDelta: after.jobsOtherThanAsk - before.jobsOtherThanAsk,
    approvalStillSet: after.approvedNow === before.approvedNow && Boolean(after.item.approved), draftDirty: draft1.dirty, resultPicked: res.proposal.picked,
  };
  out.pass = out.newHistoryEntries === 1 && out.equalsDryRun && out.versionsDelta === 0 && out.renderLikeJobsDelta === 0 && out.jobsOtherDelta === 0 && out.approvalStillSet && out.lastEntry.by === 'ai' && out.lastEntry.commands === pick.length;
  return { report: out, beforeProject: draft0.project };
}

async function undoStep(A, { db }, proposal, beforeProject) {
  const draft = A.drafts.getEditorDraft(db, VIDEO);
  const t0 = performance.now();
  const undone = A.drafts.undoEditorDraft(db, VIDEO, draft.rev);
  const timeMs = ms(t0);
  const sameProject = A.project.sameProject(beforeProject, undone.project);
  let reuse = null;
  try { A.accept.acceptProposal({ db, settings: A.settingsM.getSettings(db), contentId: VIDEO, proposalId: proposal.jobId, pick: pickItems(proposal.stored) }); reuse = { refused: false }; }
  catch (e) { reuse = { refused: true, code: e.code ?? null, message: e.message }; }
  const out = { proposalSource: proposal.source, ms: timeMs, sameProject, undoSteps: 1, canRedo: undone.canRedo, canUndoAfter: undone.canUndo, dirtyAfter: undone.dirty, oldProposalReuse: reuse, pass: sameProject === true && undone.dirty === false };
  return out;
}

// ---------------------------------------------------------------- Apply

async function applyStep(A, { db, settings, J, snap }) {
  const live = A.settingsM.getSettings(db);
  const draft = A.drafts.getEditorDraft(db, VIDEO);
  const before = snap(J);
  const jobIdsBefore = new Set(db.all('SELECT id FROM jobs').map((j) => j.id));
  const runOrDone = () => renderRuns(db);
  const ranBefore = runOrDone();
  const prev = A.store.currentVersion(db, VIDEO);
  const oldRender = db.get("SELECT id FROM renders WHERE version_id = ? AND status = 'succeeded' ORDER BY created_at DESC, rowid DESC LIMIT 1", prev.id);
  const oldQc = A.store.latestQc(db, prev.id);
  const effectsPreview = A.carry.previewEffectsCarry(db, VIDEO, draft.project.package);
  const t0 = performance.now();
  const applied = A.drafts.applyEditorDraft(db, live, VIDEO, draft.rev);
  const timeMs = ms(t0);
  const after = snap(J);
  const next = applied.version;
  const jobs = db.all("SELECT id, type, status FROM jobs WHERE json_extract(payload_json, '$.contentId') = ? AND type != ?", VIDEO, J).filter((j) => !jobIdsBefore.has(j.id)).map((j) => ({ ...j }));
  const approval = db.get("SELECT revoked_at AS at, revoked_reason AS reason FROM approvals WHERE content_id = ? AND decision = 'approved' ORDER BY rowid DESC LIMIT 1", VIDEO);
  const timeline = db.get('SELECT status, moves_json AS m FROM move_timelines WHERE content_id = ? AND version_id = ?', VIDEO, next.id);
  const oldTimeline = db.get('SELECT status FROM move_timelines WHERE content_id = ? AND version_id = ?', VIDEO, prev.id);
  const carryAudit = db.get("SELECT details_json AS d FROM audit_log WHERE action = 'moves.carry' AND target = ? ORDER BY id DESC LIMIT 1", VIDEO);
  const applyAudit = db.get("SELECT details_json AS d FROM audit_log WHERE action = 'editor.apply' AND target = ? ORDER BY id DESC LIMIT 1", VIDEO);
  const moves = timeline ? JSON.parse(timeline.m).length : null;
  const newQc = A.store.latestQc(db, next.id);
  const newRender = A.store.latestRender(db, next.id);
  const draftNow = A.drafts.getEditorDraft(db, VIDEO);
  const findings = findingsCheck(A, { prev, next, oldRender, oldQc, newQc, newRender, draftNow });
  for (const j of jobs) db.run("UPDATE jobs SET status = 'cancelled' WHERE id = ? AND status IN ('queued', 'paused')", j.id); // never run: cancelled in the copy
  const out = {
    ms: timeMs, versionsDelta: after.versions - before.versions, newVersionNo: next.version_no, createdBy: next.created_by, noteWords: words(next.change_note, 8),
    approvalBefore: before.item.approved === prev.id, approvedAfter: after.item.approved ?? null, activeApprovalsAfter: after.approvedNow, approvalRevoked: Boolean(approval?.at), revokedReason: words(approval?.reason, 6), stateBefore: before.item.state, stateAfter: after.item.state,
    jobsQueuedByApply: jobs.map((j) => ({ type: j.type, statusAtMeasure: j.status })), rendersDelta: after.renders - before.renders, renderLikeJobsRunDuringApply: runOrDone() - ranBefore,
    effects: { oldTimelineStatus: oldTimeline?.status ?? null, newTimelineStatus: timeline?.status ?? null, newMoves: moves, previewBeforeApply: effectsPreview ? { recheck: effectsPreview.recheck, changes: countKinds(effectsPreview.changes) } : null, carryAudit: carryAudit ? safeCounts(carryAudit.d) : null },
    applyAuditKeys: applyAudit ? Object.keys(JSON.parse(applyAudit.d)) : null, draftAfter: { dirty: draftNow.dirty, stale: draftNow.stale, historySteps: draftNow.history.length }, findings,
  };
  out.pass = out.versionsDelta === 1 && out.approvalRevoked && out.approvedAfter === null && jobs.length >= 1 && jobs.every((j) => ['takes.join', 'content.preview', 'voice.candidates.join'].includes(j.type)) && out.rendersDelta === 0 && out.renderLikeJobsRunDuringApply === 0 && findings.pass;
  return out;
}

const countKinds = (changes) => (Array.isArray(changes) ? changes : []).reduce((acc, c) => ({ ...acc, [c.kind]: (acc[c.kind] ?? 0) + 1 }), {});
const safeCounts = (json) => { const d = JSON.parse(json); return { status: d.status, kept: d.kept ?? 0, moved: d.moved ?? 0, dropped: d.dropped ?? 0, failure: Boolean(d.failure) }; };

/** Old findings do not show for the new version or any new render (the B2 render binding and the P6 deep-link guard). */
function findingsCheck(A, { prev, next, oldRender, oldQc, newQc, newRender, draftNow }) {
  const warns = [{ id: 'check', label: 'Check', chips: [{ t: 3 }] }];
  const detail = (over) => ({ item: { id: VIDEO }, version: next, render: null, qc: null, ...over });
  const shownOld = A.binding.boundFindings({ ...detail({ version: prev, render: { id: oldRender?.id, version_id: prev.id }, qc: { render_id: oldRender?.id } }) }, [], warns, 'open').length;
  const shownNewServer = A.binding.boundFindings(detail({ render: newRender ? { id: newRender.id, version_id: next.id } : null, qc: newQc }), [], warns, 'open').length;
  const shownOldQcOnNewRender = A.binding.boundFindings(detail({ render: { id: 'rnd_new_render_stand_in', version_id: next.id }, qc: { render_id: oldRender?.id } }), [], warns, 'open').length;
  const oldFindingLinks = A.finding.findingTargetsCurrentVersion({ versionId: prev.id }, draftNow);
  const newFindingLinks = A.finding.findingTargetsCurrentVersion({ versionId: next.id }, draftNow);
  return {
    oldQcExistsOnOldVersion: Boolean(oldQc), qcOfNewVersion: newQc ? 'present' : 'none', renderOfNewVersion: newRender ? 'present' : 'none',
    shownForOldRenderControl: shownOld, shownForNewVersionAsServerSendsIt: shownNewServer, shownWhenOldCheckMeetsNewRender: shownOldQcOnNewRender, oldFindingDeepLinkAccepted: oldFindingLinks, newFindingDeepLinkAccepted: newFindingLinks,
    pass: shownOld === 1 && shownNewServer === 0 && shownOldQcOnNewRender === 0 && oldFindingLinks === false && newFindingLinks === true,
  };
}

// ---------------------------------------------------------------- (e) bad outputs, (f) canaries

async function badStep(A, { db, settings, secrets, J, snap }) {
  const live = A.settingsM.getSettings(db);
  const draft = A.drafts.getEditorDraft(db, VIDEO);
  const facts = factsOf(A, db, live, draft);
  const mockSecrets = { has: (n) => n === 'gemini_api_key', get: async () => 'mock-not-a-key' };
  const noModels = async () => ({ source: 'static', models: [] });
  const before = snap(J);
  const rows = [];
  for (const fixture of badOutputs(facts)) {
    const job = A.queue.enqueue(db, { type: J, payload: { contentId: VIDEO, request: REQUEST, attempt: 1 }, maxAttempts: 1, allowRepeat: true });
    const claimed = A.queue.claimNext(db, 'p7', 60_000);
    if (claimed?.id !== job.id) throw new Error('claimed a job that is not this fixture');
    const aiCall = async (args) => { sentPrompts.push({ tag: 'bad', text: `${args.system}\n${args.user}` }); return { data: fixture.answer, provider: 'gemini', model: 'mock-bad-answer', cached: false, usd: 0 }; };
    let stored = null;
    let error = null;
    try {
      stored = await A.propose.proposeEdits({ db, secrets: mockSecrets, settings: live, contentId: VIDEO, request: REQUEST, attempt: 1, jobId: job.id, aiCall, listModels: noModels });
      A.queue.complete(db, job.id, stored);
    } catch (e) { A.queue.fail(db, job.id, e, { retryable: false }); error = e?.code ?? 'error'; }
    const view = A.accept.proposalView(db, VIDEO, live);
    const reasons = (view.proposal?.skipped ?? []).map((s) => s.reason);
    const plain = reasons.length > 0 && reasons.every((r) => typeof r === 'string' && r.trim() !== '' && r.length <= 300 && !/[<>]|https?:|[A-Za-z]:\\/.test(r));
    const rejectedOk = error === null && stored.items.length === fixture.accepted && reasons.length >= 1;
    const failedPlain = error === 'suggest_ai_failed' && typeof view.error === 'string' && view.error.length > 0 && !/[<>]/.test(view.error);
    rows.push({ name: fixture.name, accepted: stored?.items.length ?? null, expectedAccepted: fixture.accepted, skipped: reasons.length, visibleReason: reasons[0] ?? (failedPlain ? words(view.error, 12) : null), answeredAs: error ? 'job failed with a plain message' : 'proposal with skipped reasons', plainReasons: plain || failedPlain, pass: (rejectedOk && plain) || failedPlain });
  }
  const after = snap(J);
  const tamper = await tamperStep(A, { db, J, snap, facts, live });
  const limit = rateLimitCheck(A, db, live);
  const out = { fixtures: rows.length, passed: rows.filter((r) => r.pass).length, rows, tamper, rateLimit: limit, deltasDuringFixtures: diffSnap(before, after) };
  out.pass = rows.length >= 12 && rows.every((r) => r.pass) && tamper.every((t) => t.pass) && limit.pass && ['versions', 'renders', 'renderLikeJobs', 'applyAudit', 'draft', 'item'].every((k) => !(k in out.deltasDuringFixtures));
  return out;
}

function factsOf(A, db, live, draft) {
  const ctx = A.ctxM.proposalContext(db, live, VIDEO, draft.project);
  const inputs = A.inputsM.buildInputs(draft.project, ctx, REQUEST);
  const take = inputs.takes[0];
  const range = (point) => {
    const inside = take && point?.take ? take.words.filter((w) => w.start >= point.from - 0.001 && w.end <= point.to + 0.001).map((w) => w.i) : [];
    return inside.length ? { first: inside[0], last: inside.at(-1) } : null;
  };
  const point2 = range(inputs.points[1]);
  const mid = point2 && point2.last - point2.first >= 3 ? { first: point2.first + 1, last: point2.first + 2 } : null;
  const ranges = inputs.points.map(range);
  const bigMiddle = inputs.points.length >= 4 && ranges[1] && ranges.at(-2) ? { first: ranges[1].first, last: ranges.at(-2).last } : null;
  return { sceneCount: inputs.points.length, cueCount: inputs.cues.length, wordCount: take?.total ?? 0, hook: ranges[0], bigMiddle, goodCut: mid, cueText: inputs.cues[0]?.text ?? 'caption' };
}

async function tamperStep(A, { db, J, snap, facts, live }) {
  const rows = [];
  for (const c of tamperCases(facts)) {
    const made = await runMockStored(A, { db, J, live });
    if (made.items.length === 0) { rows.push({ name: c.name, pass: false, note: 'no valid item to tamper with' }); continue; }
    const before = snap(J);
    const draft = A.drafts.getEditorDraft(db, VIDEO);
    db.run('UPDATE jobs SET result_json = ? WHERE id = ?', JSON.stringify(c.change(made.stored)), made.jobId);
    let code = null;
    let message = null;
    try { A.accept.acceptProposal({ db, settings: live, contentId: VIDEO, proposalId: made.jobId, pick: [made.stored.items[0].index] }); } catch (e) { code = e.code ?? null; message = e.message; }
    const after = snap(J);
    const nothing = JSON.stringify(before) === JSON.stringify(after) && A.drafts.getEditorDraft(db, VIDEO).rev === draft.rev;
    rows.push({ name: c.name, code, expectedCode: c.code, message: words(message, 12), nothingChanged: nothing, pass: code === c.code && nothing });
  }
  return rows;
}

async function runMockStored(A, { db, J, live }) {
  const job = A.queue.enqueue(db, { type: J, payload: { contentId: VIDEO, request: REQUEST, attempt: 1 }, maxAttempts: 1, allowRepeat: true });
  A.queue.claimNext(db, 'p7', 60_000);
  const stored = await mockPropose(A, { db, settings: live, claimed: job, attempt: 1, log: () => {}, tag: 'tamper' });
  A.queue.complete(db, job.id, stored);
  return { jobId: job.id, stored, items: stored.items };
}

function rateLimitCheck(A, db, live) {
  try { A.job.requestProposal(db, live, VIDEO, { request: REQUEST, attempt: 1 }); return { refused: false, pass: false }; }
  catch (e) { return { refused: true, code: e.code ?? null, status: e.status ?? null, message: e.message, pass: e.code === 'suggest_rate_limited' }; }
}

/** Planted strings, the key, the live paths, real ids and any picture must be absent from everything the models received. */
function canaryStep(A, { db, secrets, S }) {
  const received = [...sentPrompts.map((p) => ({ from: `mock:${p.tag}`, text: p.text })), ...bodies.map((b, i) => ({ from: `real-request-${i + 1}`, text: b }))];
  const leaks = [];
  const forbidden = [...S.canaries.map((c) => ['planted sentinel', c]), ...S.realIds.map((c) => ['real id', c])];
  const generic = [['live app folder', /ai-social-manager/i], ['drive path', /(?<![A-Za-z0-9])[A-Za-z]:[\\/]/], ['picture data', /data:image|image_url|inline_data|;base64,/i], ['scratch folder', /app-b2-scratch|reel-engine-scratch/i], ['asset or version id', /\b(ast|ver|cnt|rnd)_[0-9a-z]{12,}\b/]];
  for (const r of received) {
    for (const [kind, needle] of forbidden) if (r.text.includes(needle)) leaks.push(`${r.from}: ${kind}`);
    for (const [kind, re] of generic) { const hit = re.exec(r.text); if (hit) leaks.push(`${r.from}: ${kind} (${hit[0].slice(0, 12)})`); }
  }
  const keyPresent = secrets.has('gemini_api_key');
  return secrets.get('gemini_api_key').catch(() => null).then((key) => ({ received: received.length, realBodiesChecked: bodies.length, mockPromptsChecked: sentPrompts.length, realKeyChecked: Boolean(key) && keyPresent, keyInBodies: key ? bodies.filter((b) => b.includes(key)).length : 0, plantedSentinels: S.canaries.length, leaks, pass: leaks.length === 0 && (!key || bodies.every((b) => !b.includes(key))) }));
}

function integrityStep(db, J, snap, renderRunsAtStart) {
  const now = snap(J);
  const byStatus = db.all(`SELECT type, status, COUNT(*) AS n FROM jobs WHERE type IN (${BAKED_JOBS.map(() => '?').join(',')}) GROUP BY type, status`, ...BAKED_JOBS).map((r) => ({ ...r }));
  return { renderLikeJobsInCopyByTypeStatus: byStatus, renderLikeJobsRunByThisRun: renderRuns(db) - renderRunsAtStart, rendersForVideo: now.renders, videoFilesWrittenToCopy: mediaFilesIn(DATA) };
}

/** Count of video/audio files under a folder (a render would leave one). */
function mediaFilesIn(dir) {
  return rawFs.readdirSync(dir, { withFileTypes: true }).reduce((n, e) => n + (e.isDirectory() ? mediaFilesIn(path.join(dir, e.name)) : /\.(mp4|webm|mov|mkv|wav|mp3|m4a)$/i.test(e.name) ? 1 : 0), 0);
}

// ---------------------------------------------------------------- run

// The copied encrypted key record never outlives the run, whatever happened (a normal run deletes the whole copy at its end).
const main = () => withKeyRecordRemoved(path.join(DATA, 'secrets', 'gemini_api_key.secret.json'), runAcceptance, rawFs.rmSync);

main().then(() => {
  const s = R.steps;
  const verdict = { a: s.a?.pass, b: s.b?.pass && s.b2?.pass, c: s.c?.pass, d: s.d?.pass, e: s.e?.pass, f: s.f?.pass };
  const guardOk = R.setup.guard.blockedWrites === 0 && R.setup.guard.liveAccesses === 0 && R.setup.guard.blockedSpawns === 0;
  const media = (s.integrity?.originalMedia ?? []).every((m) => m.unchanged) && s.integrity?.renderLikeJobsRunByThisRun === 0 && s.integrity?.videoFilesWrittenToCopy === 0;
  console.log(JSON.stringify({ verdict, guardOk, originalMediaUnchanged: media, liveAppDbIdentical: R.live.appDb.identical, copyDeleted: s.integrity?.copyDeleted, realPosts: R.setup.network.generationPosts, results: OUT }));
  process.exit(Object.values(verdict).every(Boolean) && guardOk && media ? 0 : 1);
}).catch((e) => {
  console.error(`r5-ai-edit failed: ${String(e?.stack ?? e).split('\n').slice(0, 4).join(' | ')}`);
  try { rawFs.rmSync(DATA, { recursive: true, force: true }); } catch { /* nothing more to do */ }
  process.exit(2);
});
