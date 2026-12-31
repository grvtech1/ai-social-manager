// Settings, secrets, jobs, operations controls, costs, logs, backups, overview, data flows.
import fs from 'node:fs';
import path from 'node:path';
import { paths, ROOT } from '../config.js';
import { HOLD_REASONS } from '../content/hold-reasons.js';
import { PLAN_WAIT } from '../content/plan-approval.js';
import { readJson, ok, mediaUrl } from './http.js';
import { getBrandMemory, getOps, loadSettings, saveBrandMemory, updateOps, updateSettings, defaultSettings } from '../core/settings.js';
import { LOCAL_ONLY_SETTINGS, checkBaseUrlChange } from '../core/local-tools.js';
import { workerHealth } from '../jobs/worker.js';
import { askAgainOf, cancelJob, jobEvents, getJob, listJobs, retryJob, enqueue, resumeAllowed } from '../jobs/queue.js';
import { withAbout } from '../jobs/about.js';
import { loadPricing, spendSummary } from '../core/costs.js';
import { deleteBackup, lastBackupOutcome, listBackups, stageRestore, verifyBackup, validateCopyToDir } from '../ops/backup.js';
import { connectionHealth, WARN_EXPIRY_DAYS } from '../ops/health.js';
import { reclaimableRenders } from '../ops/prune.js';
import { jobPulse } from '../ops/pulse.js';
import { runningCommit } from '../ops/running-commit.js';
import { stageVaultRestore, vaultStatus, verifyVaultSnapshot } from '../ops/vault.js';
import { KOKORO_VOICES, kokoroModelReady, listSapiVoices, previewKokoro } from '../media/tts.js';
import { ffmpegVersion } from '../media/ffmpeg.js';
import { getAccount } from '../publishing/oauth.js';
import { YOUTUBE_SCOPES } from '../publishing/youtube.js';
import { FACEBOOK_PUBLISH_SCOPE } from '../publishing/facebook.js';
import { SECRET_DEFS } from '../core/secrets.js';
import { aiPrimaryPause, clearAiPrimaryPause, describeProvider, forgetLegFailures } from '../ai/llm.js';
import { clearModelCache, listModels } from '../ai/models.js';
import { cleanLegSecret, secretWillChange } from '../ai/leg-endpoint.js'; // groq-cf leg
import { assertAiNotClosed } from '../ai/egress-guard.js';
import { AppError, invalid, conflict } from '../core/errors.js';
import { LAPTOP_ONLY_JOBS, createRefusalAudit, phoneOpsRefusal } from './phone.js';
import { localDate, parseJson } from '../core/util.js';
import { redact } from '../core/logger.js';
import { checkKaggle, cloudConfigured, listBatches } from '../cloud/batches.js';
import { accountsSummary, checkAccounts, forgetOwner, slotFor } from '../cloud/accounts.js';
import { listLocalModels } from '../ai/local.js';
import { fasterWhisperStatus } from '../media/asr-faster-whisper.js';
import { validateReelsPaths, reelsProjectsRoot } from './reels-paths.js';

// The permission to post, per platform (the overview warns when it is held while publishing is off).
const PUBLISH_SCOPE = Object.freeze({ youtube: YOUTUBE_SCOPES.upload, instagram: 'instagram_business_content_publish', facebook: FACEBOOK_PUBLISH_SCOPE });

// R4-W1 (W1-D): plain names and sentences for the overview alerts.
const PLATFORM_LABEL = Object.freeze({ youtube: 'YouTube', instagram: 'Instagram', facebook: 'Facebook' });
const PAUSED_TEXT = Object.freeze({
  worker: 'Background work is paused. Resume it on the System page.',
  scheduler: 'Daily automatic work (research, drafts, backups) is paused. Resume it on the System page.',
  paidGeneration: 'Paid AI features are paused. Turn them on in System when you want them.',
  publishing: 'Publishing is paused. Nothing goes live until you resume it on the System page.',
});
const POST_STATE_LABEL = Object.freeze({
  needs_reconciliation: 'Posts that need a check',
  missed: 'Posts that missed their time',
  held_for_review: 'Posts held for your review',
  failed: 'Posts that failed',
  uploaded_private: 'Posts uploaded as private',
  uploaded_unlisted: 'Posts uploaded as unlisted',
  processing_remote: 'Posts still processing on the platform',
});

// A sign-in needs the owner only when its credential has a real end date (same facts as ops/health.js EXPIRY_PLATFORMS):
// Instagram's 60-day token is renewed daily from 20 days before its end, so an end within WARN_EXPIRY_DAYS (7, the same
// window the Telegram connection doctor uses) means that renewal is not working. YouTube's token_expires_at is the 1-hour
// access token (renewed on use) and Facebook page tokens never end.
const SIGN_IN_END_PLATFORMS = new Set(['instagram']);

function dayLabel(ms, timeZone) {
  // en-US, not en-GB: the parts are put in "Sun 8 Nov" order by hand, and en-GB writes September as "Sept" (Node 24 ICU).
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short', day: 'numeric', month: 'short' }).formatToParts(ms).map((x) => [x.type, x.value]));
  return `${p.weekday} ${p.day} ${p.month}`;
}

/** An overview alert for a connected account whose sign-in ends soon or has ended, else null. Never carries a token or id. */
export function signInEndingAlert(platform, account, now, timeZone) {
  if (!SIGN_IN_END_PLATFORMS.has(platform) || account.status !== 'connected' || !account.token_expires_at) return null;
  const endsAt = new Date(account.token_expires_at).getTime();
  if (Number.isNaN(endsAt)) return null;
  const label = PLATFORM_LABEL[platform];
  if (endsAt <= now) return { level: 'danger', text: `${label} sign-in has ended. Reconnect now; it takes about 1 minute.`, action: 'publishing' };
  if (endsAt - now > WARN_EXPIRY_DAYS * 86_400_000) return null;
  return { level: 'warn', text: `${label} sign-in ends ${dayLabel(endsAt, timeZone)}. Reconnect now; it takes about 1 minute.`, action: 'publishing' };
}

/**
 * Videos waiting for the owner to record: scripted state, state_reason starts "Waiting for".
 * Returns { count, items } where items is at most 5 entries, each with id, title, state_reason.
 */
export function readyToRecord(db) {
  const all = db.all(
    "SELECT id, title, state_reason FROM content_items WHERE state = 'scripted' AND state_reason LIKE 'Waiting for%' ORDER BY updated_at ASC",
  ).filter((row) => !HOLD_REASONS.includes(row.state_reason) && row.state_reason !== `Waiting for ${PLAN_WAIT}`); // held for a new voice or his OK on the picture plan: not a video to record
  return { count: all.length, items: all.slice(0, 5) };
}

// ── /api/production/tools cache ───────────────────────────────────────────────
// The phone can call this endpoint on every screen load, and each call previously
// spawned a Python readiness check and a loopback Ollama fetch.  Cache the result
// for TOOLS_TTL_MS and allow only one in-flight check at a time.
const TOOLS_TTL_MS = 60_000;
let _toolsCache = null;  // { result, expiresAt } | null
let _toolsInFlight = null; // Promise<result> | null

/** Exposed for tests only — resets both the cached value and any in-flight check. */
export function resetToolsCache() { _toolsCache = null; _toolsInFlight = null; }

/**
 * Returns the tools readiness result, hitting the cache when fresh.
 * `getModels` and `getStatus` are injectable so tests can supply fast mocks
 * instead of waiting for a 3-second Ollama timeout.
 */
export async function fetchToolsResult(getSettings, { getModels = listLocalModels, getStatus = fasterWhisperStatus } = {}) {
  if (_toolsCache && Date.now() < _toolsCache.expiresAt) return _toolsCache.result;
  if (_toolsInFlight) return _toolsInFlight;
  _toolsInFlight = (async () => {
    const [localAi, speech] = await Promise.all([getModels(getSettings()), getStatus()]);
    const result = { localAi, speech, ffmpeg: { ready: Boolean(ffmpegVersion()), note: 'Existing local renderer: cuts, captions, source highlights, motion graphics and audio cleanup.' } };
    _toolsCache = { result, expiresAt: Date.now() + TOOLS_TTL_MS };
    return result;
  })().finally(() => { _toolsInFlight = null; });
  return _toolsInFlight;
}

export function registerCore(router, ctx) {
  const { db, secrets, getSettings } = ctx;

  const commit = runningCommit(ROOT); // what runs, not what the folder holds by now
  router.get('/api/health', (req, res) => ok(res, { status: 'ok', time: new Date().toISOString(), commit, worker: ctx.worker.status(), ffmpeg: ffmpegVersion() }));

  // Readiness only: never pulls a model, starts inference or launches a cloud run.
  // Cached for TOOLS_TTL_MS; at most one in-flight check at a time (phone can call this on every load).
  router.get('/api/production/tools', async (req, res) => {
    ok(res, await fetchToolsResult(getSettings));
  });

  // `problems`: stored values that no longer validated and were replaced by their defaults (shown in Setup).
  router.get('/api/settings', (req, res) => {
    const { settings, problems } = loadSettings(db);
    ok(res, { settings, problems, defaults: defaultSettings(), ops: getOps(db), brandMemory: getBrandMemory(db), pricing: loadPricing(), aiPause: aiPrimaryPause(db) });
  });
  router.put('/api/settings', async (req, res) => {
    const patch = await readJson(req);
    // Programs the app runs are named on this PC only: a new value here is refused.
    const now = getSettings();
    const at = (obj, keys) => keys.reduce((o, k) => (o === null || o === undefined ? undefined : o[k]), obj);
    for (const keys of LOCAL_ONLY_SETTINGS) {
      const wanted = at(patch, keys);
      if (wanted !== undefined && wanted !== at(now, keys)) throw new AppError('local_only', `${keys.at(-1)} can only be set on this PC, in data\\local-tools.json`, { status: 403 });
    }
    // Validate backup.copyToDir: reject UNC paths and network drives (Fix 2). Only a CHANGED value is checked here
    // (Setup re-sends every field on save); the copy itself checks again before writing.
    const newCopyToDir = at(patch, ['backup', 'copyToDir']);
    if (newCopyToDir !== undefined && newCopyToDir !== at(now, ['backup', 'copyToDir'])) await validateCopyToDir(newCopyToDir);
    // Validate ai.openaiCompatible.baseUrl: only known providers or this PC are accepted over HTTP (Fix 3); the AI
    // call checks the stored value again before it sends the key.
    const newBaseUrl = at(patch, ['ai', 'openaiCompatible', 'baseUrl']);
    if (newBaseUrl !== undefined && newBaseUrl !== at(now, ['ai', 'openaiCompatible', 'baseUrl'])) {
      assertAiNotClosed(newBaseUrl); // a closed AI is not saved anew; one saved before stays and is never asked
      checkBaseUrlChange(newBaseUrl);
    }
    const saved = updateSettings(db, patch);
    // The share listener re-checks the tunnel named on this PC (a save is a good moment to notice a change).
    ctx.shareListener?.sync();
    ok(res, saved);
  });
  router.put('/api/brand-memory', async (req, res) => ok(res, saveBrandMemory(db, await readJson(req))));

  const AI_KEYS = new Set(['openai_api_key', 'anthropic_api_key', 'gemini_api_key']);
  // Setup → AI: the models each provider offers your key (asked live; the key never leaves this PC except to that provider).
  router.get('/api/ai/models', async (req, res, params, url) => ok(res, await listModels({ provider: url.searchParams.get('provider'), secrets, settings: getSettings(), refresh: url.searchParams.get('refresh') === '1' })));
  router.get('/api/secrets', (req, res) => ok(res, secrets.list()));
  router.put('/api/secrets/:name', async (req, res, { name }) => {
    // Connected-account tokens are written only by connecting the account, never typed in (or replaced) here.
    if (SECRET_DEFS[name]?.internal) throw invalid('This one is stored by connecting the account in Publishing, not typed here');
    if (SECRET_DEFS[name]?.removeOnly) throw invalid('GitHub closed GitHub Models, so a new token is not saved. You can remove the old one.');
    const body = await readJson(req, 50_000);
    const value = cleanLegSecret(name, body.value); // groq-cf leg: the Cloudflare account ID is checked when saved
    const changed = await secretWillChange(secrets, name, value); // and a leg's daily budget restarts only for a DIFFERENT value
    await secrets.set(name, value);
    db.audit('owner', 'secret.set', name);
    forgetOwner(db, name); // a Kaggle token: its account is asked again
    forgetLegFailures(name, db, { changed }); // a free AI leg's key (Gemini, OpenRouter, Groq, Cloudflare): asked again at once; its budget restarts only if the value changed
    if (AI_KEYS.has(name)) {
      clearAiPrimaryPause(db); // a new key: ask the main AI again at once
      clearModelCache(); // and list what the new key can use
    }
    ok(res, secrets.list().find((s) => s.name === name));
  });
  router.del('/api/secrets/:name', (req, res, { name }) => {
    secrets.remove(name);
    db.audit('owner', 'secret.remove', name);
    forgetOwner(db, name);
    if (AI_KEYS.has(name)) clearModelCache(); // the pause stays: without a key the main AI cannot answer anyway
    ok(res, { removed: name });
  });

  // Cloud rendering: which Kaggle account the saved token belongs to, and recent batches.
  router.post('/api/cloud/check', async (req, res) => ok(res, await checkKaggle({ db, secrets, settings: getSettings() })));
  router.get('/api/cloud/batches', (req, res) => ok(res, { active: cloudConfigured(getSettings(), secrets), batches: listBatches(db, 20) }));
  // Operations → Costs → Kaggle accounts: each saved token's account (never the token), its job types, this week's GPU.
  router.get('/api/cloud/accounts', (req, res) => ok(res, accountsSummary({ db, secrets, settings: getSettings() })));
  router.post('/api/cloud/accounts/check', async (req, res) => {
    const checked = await checkAccounts({ db, secrets });
    ok(res, { checked, ...accountsSummary({ db, secrets, settings: getSettings() }) });
  });

  router.get('/api/voices', async (req, res) => ok(res, await listSapiVoices().catch(() => [])));
  router.get('/api/voices/kokoro', (req, res) => ok(res, { voices: KOKORO_VOICES, modelReady: kokoroModelReady() }));
  router.post('/api/voices/kokoro/preview', async (req, res) => {
    const b = await readJson(req);
    const file = await previewKokoro({ voice: String(b.voice ?? ''), speed: b.speed });
    ok(res, { url: mediaUrl(paths.data, file) });
  });

  router.get('/api/jobs', (req, res, p, url) => ok(res, withAbout(db, listJobs(db, { status: url.searchParams.get('status') || null, limit: 200 })).map((job) => ({ ...job, askAgain: askAgainOf(job) !== null })))); // askAgain: the list has no Retry for it
  router.get('/api/jobs/:id', (req, res, { id }) => ok(res, { job: getJob(db, id), events: jobEvents(db, id) }));
  // Backups and clean-ups are the laptop's (like starting them, /api/jobs/run/ops.*): a phone cannot re-run or stop one.
  const opsJobFromPhone = (req, id) => {
    if (req.viaPhone && String(getJob(db, id)?.type ?? '').startsWith('ops.')) throw new AppError('laptop_only', 'Backups and clean-ups are run and stopped on the laptop', { status: 403 });
  };
  router.post('/api/jobs/:id/retry', (req, res, { id }) => {
    opsJobFromPhone(req, id);
    if (req.viaPhone && LAPTOP_ONLY_JOBS.has(getJob(db, id)?.type)) throw new AppError('laptop_only', 'Start this again on the laptop: it opens web pages in a browser or sends your recordings to Kaggle', { status: 403 });
    ok(res, retryJob(db, id));
  });
  router.post('/api/jobs/:id/cancel', (req, res, { id }) => {
    opsJobFromPhone(req, id);
    ok(res, cancelJob(db, id));
  });
  router.post('/api/jobs/run/:type', (req, res, { type }) => {
    const allowed = ['research.run', 'report.weekly', 'ops.backup', 'ops.prune', 'accounts.refresh', 'community.fetch', 'experiments.analyze', 'planning.autodraft', 'export.weekly_bundle', 'research.youtube', 'research.revisit', 'research.recap', 'learning.update'];
    if (!allowed.includes(type)) throw invalid('This job cannot be started manually');
    ok(res, enqueue(db, { type, idempotencyKey: `manual:${type}:${Date.now()}` }));
  });

  // Queue a full-AI reel render job (P3/155 H3, 29 Oct 2026).
  // Body: { projectDir: string, voiceFile: string, specFile: string }.
  // The job runs locally (laptop-only, heavy); never publishes anything.
  // All three paths are validated with realpathSync before being stored in the job payload.
  router.post('/api/reels/render', async (req, res) => {
    if (req.viaPhone) throw invalid('Queue the reel render on the laptop — it uses local files and the laptop GPU/CPU');
    const body = await readJson(req, 10_000);
    const { projectDir, voiceFile, specFile, contentId } = body ?? {};
    if (!projectDir || typeof projectDir !== 'string') throw invalid('projectDir must be a non-empty string path');
    if (!voiceFile || typeof voiceFile !== 'string') throw invalid('voiceFile must be a non-empty string path');
    if (!specFile || typeof specFile !== 'string') throw invalid('specFile must be a non-empty string path');
    // contentId is optional: when supplied, the render is filed on that existing item.
    // M1: contentId comes only from the POST body; spec.contentId is never trusted.
    if (contentId !== undefined && typeof contentId !== 'string') throw invalid('contentId must be a string when provided');
    // validateReelsPaths resolves all paths, checks they are under the allowed root,
    // verifies extensions, and throws invalid() (422) for any violation without echoing
    // full system paths in the error message.
    const safe = validateReelsPaths(projectDir, voiceFile, specFile, reelsProjectsRoot());
    // F: Refuse duplicate — a reels.render job for the same resolved projectDir is already
    // queued or running.  Check before enqueue (job start also checks as belt-and-suspenders).
    const dupeJob = db.get(
      "SELECT id FROM jobs WHERE type = 'reels.render' AND status IN ('queued', 'running') AND json_extract(payload_json, '$.projectDir') = ?",
      safe.projectDir
    );
    if (dupeJob) {
      throw conflict(`A reels.render job for this project is already queued or running (job ${dupeJob.id}) — cancel it first or wait for it to finish`);
    }
    const job = enqueue(db, {
      type: 'reels.render',
      payload: {
        projectDir: safe.projectDir,
        voiceFile: safe.voiceFile,
        specFile: safe.specFile,
        ...(contentId ? { contentId } : {}),
      },
      // Not idempotent: each press is a new render run (the project may have been rebuilt).
      maxAttempts: 1,
      priority: 1,  // above background work, below interactive operations
    });
    ok(res, { job }, 202);
  });

  router.get('/api/ops', async (req, res) => {
    const hb = db.get('SELECT last_tick_at FROM heartbeats WHERE id = 1');
    const worker = ctx.worker.status();
    const dir = getSettings().backup.copyToDir;
    // The vault's last failure (the job's report) unless a snapshot came after it.
    const vault = await vaultStatus(dir);
    const failed = dir ? db.get("SELECT created_at, data_json FROM reports WHERE kind = 'backup_copy_failed' ORDER BY created_at DESC LIMIT 1") : null;
    const madeAt = (vault.newestKnown ?? vault.newest)?.createdAt;
    const lastError = failed && (!madeAt || failed.created_at > madeAt) ? { at: failed.created_at, error: parseJson(failed.data_json, {}).error ?? '' } : null;
    // lastBackup: outcome of the most recent completed laptop backup job ({ ok, at } or { ok:false, problem, at }).
    // Part E builds the banner; this field is the data source.
    const lastBackup = lastBackupOutcome(db);
    ok(res, { ops: getOps(db), worker: { ...worker, health: workerHealth({ ...worker, running: worker.running && !getOps(db).paused.worker }) }, lastSchedulerTick: hb?.last_tick_at ?? null, backups: listBackups(), vault: { ...vault, lastError }, lastBackup, sleepGaps: db.all("SELECT at, details_json FROM audit_log WHERE action = 'sleep_gap' ORDER BY id DESC LIMIT 10").map((r) => ({ at: r.at, ...parseJson(r.details_json, {}) })) });
  });
  // From the phone only a stop and a pause go through; releasing and resuming are laptop actions (phoneOpsRefusal reads the body strictly).
  // A refused attempt is written to the audit log (the route only, never the body), at most one row per route and reason per minute, repeats counted.
  const refusalAudit = createRefusalAudit(db, { now: ctx.now });
  const phoneOnlyStops = (req, pathname, body) => {
    const refusal = req.viaPhone ? phoneOpsRefusal(pathname, body) : null;
    if (!refusal) return;
    refusalAudit(pathname, refusal);
    throw new AppError('laptop_only', refusal, { status: 403 });
  };
  const actorOf = (req) => (req.viaPhone ? 'phone' : 'laptop'); // who changed it, for the audit log
  router.post('/api/ops/emergency-stop', async (req, res) => {
    const body = await readJson(req);
    phoneOnlyStops(req, '/api/ops/emergency-stop', body);
    const { on } = body;
    const ops = updateOps(db, { emergencyStop: Boolean(on) }, actorOf(req));
    ctx.log.warn(`emergency stop ${on ? 'ON' : 'off'}`);
    if (!on) resumeAllowed(db, ops, ['publishing']);
    ok(res, ops);
  });
  router.post('/api/ops/pause', async (req, res) => {
    const body = await readJson(req);
    phoneOnlyStops(req, '/api/ops/pause', body);
    const { component, paused } = body;
    if (!['worker', 'scheduler', 'paidGeneration', 'publishing'].includes(component)) throw invalid('Unknown component');
    const ops = updateOps(db, { paused: { [component]: Boolean(paused) } }, actorOf(req));
    if (!paused) resumeAllowed(db, ops, [component]);
    ok(res, ops);
  });
  // Back up now runs as the daily job does (one at a time with it, drilled, the vault included): the page follows the job.
  router.post('/api/ops/backup', (req, res) => ok(res, enqueue(db, { type: 'ops.backup', idempotencyKey: `manual:ops.backup:${Date.now()}`, maxAttempts: 1 }), 202));
  router.post('/api/ops/restore', async (req, res) => ok(res, await stageRestore((await readJson(req)).name)));
  // A restore drill on one backup (unpacked aside and checked; the live data is not touched).
  router.post('/api/ops/backup/verify', async (req, res) => {
    const drill = await verifyBackup((await readJson(req)).name);
    db.audit('owner', 'backup.verified', drill.backup, drill);
    ok(res, drill);
  });
  // Deleting a backup on this laptop is his click only (the app itself removes only beyond Setup's "keep").
  router.post('/api/ops/backup/delete', async (req, res) => {
    const done = deleteBackup((await readJson(req)).name);
    db.audit('owner', 'backup.deleted', done.deleted, done);
    ok(res, done);
  });
  // The vault in the backup folder: a check of one snapshot (its database and a few uploads hashed), and a restore
  // staged from one (applied when the app restarts, like any restore).
  router.post('/api/ops/backup/vault/verify', async (req, res) => {
    const { stamp, sample = 3 } = await readJson(req);
    const dir = getSettings().backup.copyToDir;
    if (!dir) throw invalid('No backup folder is set (Setup → Advanced → backup folder)');
    const check = await verifyVaultSnapshot(dir, stamp, { sample: Math.max(0, Math.min(20, Number(sample) || 0)) });
    db.audit('owner', 'backup.vault_verified', check.stamp, check);
    ok(res, check);
  });
  // A snapshot this app did not make needs his explicit trust (409 untrusted_snapshot until he says yes).
  router.post('/api/ops/backup/vault/restore', async (req, res) => {
    const dir = getSettings().backup.copyToDir;
    if (!dir) throw invalid('No backup folder is set (Setup → Advanced → backup folder)');
    const { stamp, trustUnknown = false } = await readJson(req);
    const staged = await stageVaultRestore(dir, stamp, { trustUnknown: trustUnknown === true });
    db.audit('owner', 'backup.vault_restore_staged', staged.staged, staged);
    ok(res, staged);
  });
  router.post('/api/ops/shutdown', (req, res) => {
    ok(res, { stopping: true });
    setTimeout(() => ctx.shutdown('api'), 100);
  });
  router.get('/api/ops/health', (req, res) => ok(res, { sources: connectionHealth(db, secrets, getSettings(), { workerStatus: () => ctx.worker.status() }), reclaimable: { renders: reclaimableRenders(db) } }));
  router.get('/api/ops/pulse', (req, res) => ok(res, jobPulse(db)));

  router.get('/api/logs', (req, res, p, url) => {
    const date = url.searchParams.get('date') ?? new Date().toISOString().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw invalid('Bad date');
    const file = path.join(paths.logs, `app-${date}.jsonl`);
    const lines = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n').slice(-300).reverse() : [];
    ok(res, lines.map((l) => parseJson(l, { msg: l })).map((e) => redact(e)));
  });

  router.get('/api/costs', (req, res) => {
    const s = getSettings();
    const spend = spendSummary(db, s.publishing.timezone);
    ok(res, { ...spend, limits: s.budget, recent: db.all('SELECT at, provider, operation, model, estimated_usd, actual_usd, cached, content_id FROM cost_ledger ORDER BY id DESC LIMIT 50'), pricing: loadPricing() });
  });

  router.get('/api/overview', (req, res) => {
    const s = getSettings();
    const ops = getOps(db);
    const counts = Object.fromEntries(db.all("SELECT state, COUNT(*) AS n FROM content_items WHERE state != 'cancelled' GROUP BY state").map((r) => [r.state, r.n]));
    const today = localDate(new Date(), s.publishing.timezone);
    const alerts = [];
    if (ops.emergencyStop) alerts.push({ level: 'danger', text: 'Emergency stop is ON — nothing will be published.', action: 'operations' });
    for (const [k, v] of Object.entries(ops.paused)) if (v) alerts.push({ level: 'warn', text: PAUSED_TEXT[k] ?? `${k} is paused.`, action: 'operations' });
    if (!ffmpegVersion()) alerts.push({ level: 'danger', text: 'The video tools (FFmpeg) are missing, so videos cannot be made. Run scripts\\setup.ps1 to fix it.', action: 'operations' });
    for (const p of ['youtube', 'instagram', 'facebook']) {
      const a = getAccount(db, p);
      if (a.status === 'expired') alerts.push({ level: 'danger', text: `${PLATFORM_LABEL[p]} sign-in has ended. Reconnect now; it takes about 1 minute.`, action: 'publishing' });
      if (a.status === 'error') alerts.push({ level: 'danger', text: `${PLATFORM_LABEL[p]} has a connection problem. Reconnect it on the Accounts page.`, action: 'publishing' });
      const ending = signInEndingAlert(p, a, Date.now(), s.publishing.timezone);
      if (ending) alerts.push(ending);
      // Least privilege: connected while publishing was on, the account still holds the permission to post.
      if (s.publishing.mode === 'export_only' && a.status === 'connected' && a.scopes.includes(PUBLISH_SCOPE[p])) {
        alerts.push({ level: 'warn', text: `${PLATFORM_LABEL[p]} still has permission to post, but Publishing is set to "Export only". Disconnect it and connect again to keep it read-only.`, action: 'publishing' });
      }
    }
    const stuck = db.all("SELECT state, COUNT(*) AS n FROM posts WHERE state IN ('needs_reconciliation', 'missed', 'held_for_review', 'failed', 'uploaded_private', 'uploaded_unlisted', 'processing_remote') GROUP BY state");
    for (const r of stuck) alerts.push({ level: r.state === 'failed' ? 'danger' : 'warn', text: `${POST_STATE_LABEL[r.state]}: ${r.n}.`, action: 'publishing' });
    const pausedJobs = db.get("SELECT COUNT(*) AS n FROM jobs WHERE status = 'paused'").n;
    if (pausedJobs) alerts.push({ level: 'warn', text: `Background jobs on hold: ${pausedJobs}. Work is paused or a spending limit was reached.`, action: 'operations' });
    const failed = db.get("SELECT COUNT(*) AS n FROM jobs WHERE status = 'failed' AND updated_at >= ?", new Date(Date.now() - 86400_000).toISOString()).n;
    if (failed) alerts.push({ level: 'warn', text: `Background jobs that failed in the last 24 hours: ${failed}.`, action: 'operations' });
    const spend = spendSummary(db, s.publishing.timezone);
    if (spend.today > s.budget.dailyUsd * 0.8) alerts.push({ level: 'warn', text: `You have used $${spend.today.toFixed(2)} of your $${s.budget.dailyUsd} daily AI limit.`, action: 'operations' });
    // news-radar: alert when a "badi khabar" (3+ outlets or 500+ HN pts) is no longer in Ideas.
    // Covers stories that expired or were auto-dismissed in the last 7 days.
    // Telegram: the phone already got one message when the story entered the Ideas lane (src/notify/big-story.js).
    try {
      const cutoff7d = new Date(Date.now() - 7 * 86_400_000).toISOString();
      const hiddenBig = db.all(
        `SELECT id, title, demand_json FROM topics
         WHERE kind = 'time_sensitive' AND status NOT IN ('candidate', 'selected', 'merged')
           AND updated_at >= ?`,
        cutoff7d
      ).filter((t) => {
        const cluster = parseJson(t.demand_json, {}).cluster ?? {};
        return (Array.isArray(cluster.publishers) ? cluster.publishers.length : 0) >= 3
          || Number(cluster.hnPoints ?? 0) >= 500;
      });
      for (const t of hiddenBig.slice(0, 3)) {
        alerts.push({ level: 'warn', text: `Big story not found in Ideas: "${t.title.slice(0, 60)}"`, action: 'research' });
      }
    } catch { /* best-effort — never crash the home endpoint */ }
    ok(res, {
      brand: s.brand.name,
      mode: s.publishing.mode,
      ai: describeProvider(s),
      voice: s.production.voice.provider,
      onboardingCompleted: s.onboarding.completed,
      assumptions: s.onboarding.assumptions,
      counts,
      readyToRecord: readyToRecord(db),
      reviewQueue: db.all("SELECT id, title, state, state_reason, updated_at, sample FROM content_items WHERE state IN ('review_required', 'rendered') ORDER BY updated_at DESC LIMIT 10"),
      inProgress: db.all("SELECT id, title, state, updated_at FROM content_items WHERE state IN ('idea', 'researched', 'scripted', 'uploading') ORDER BY updated_at DESC LIMIT 10"),
      todaySlots: db.all('SELECT * FROM calendar_slots WHERE date = ? ORDER BY slot_index', today),
      upcomingPosts: db.all("SELECT p.id, p.platform, p.state, p.scheduled_at, c.title FROM posts p JOIN content_items c ON c.id = p.content_id WHERE p.state IN ('scheduled', 'pending', 'uploading', 'scheduled_remote', 'processing_remote') ORDER BY p.scheduled_at LIMIT 10"),
      recentPosts: db.all("SELECT p.id, p.platform, p.state, p.remote_url, p.published_at, p.mode, c.title FROM posts p JOIN content_items c ON c.id = p.content_id WHERE p.state = 'published' ORDER BY p.published_at DESC LIMIT 6"),
      lastResearch: db.get('SELECT * FROM research_runs ORDER BY started_at DESC LIMIT 1'),
      spend,
      budget: s.budget,
      alerts,
      worker: ctx.worker.status(),
      today,
    });
  });

  router.get('/api/dataflows', (req, res) => {
    const s = getSettings();
    const ai = describeProvider(s);
    const enabledSources = db.all('SELECT DISTINCT url FROM sources WHERE enabled = 1').map((r) => new URL(r.url).hostname);
    const flows = [
      { name: 'Research feeds', direction: 'download', hosts: [...new Set(enabledSources)], sends: 'Plain GET requests only (no personal data).', cost: 'Free', active: enabledSources.length > 0 },
      { name: 'Hacker News demand signal', direction: 'download', hosts: ['hn.algolia.com'], sends: 'Topic keywords.', cost: 'Free', active: s.research.demandProviders.includes('hn_algolia') },
      { name: `AI drafting (${ai.provider})`, direction: ai.provider === 'local' ? 'local' : 'upload', hosts: ai.provider === 'anthropic' ? ['api.anthropic.com'] : ai.provider === 'openai_compatible' ? [new URL(s.ai.openaiCompatible.baseUrl).host] : ai.provider === 'gemini' ? ['generativelanguage.googleapis.com'] : [], sends: 'Brand settings, topic, source excerpts, and your editor notes. Never secrets or account tokens.', cost: ai.provider === 'template' ? 'Free (local templates)' : ai.provider === 'local' ? 'Free (this PC, no cloud fallback)' : `Pay per token; capped at $${s.budget.dailyUsd}/day`, active: ai.provider !== 'template' },
      { name: `Narration (${s.production.voice.provider})`, direction: s.production.voice.provider === 'openai' || s.production.voice.provider === 'elevenlabs' ? 'upload' : 'local', hosts: s.production.voice.provider === 'openai' ? ['api.openai.com'] : s.production.voice.provider === 'elevenlabs' ? ['api.elevenlabs.io'] : [], sends: 'Narration text only.', cost: ['sapi', 'piper', 'upload', 'kokoro', 'zonos'].includes(s.production.voice.provider) ? 'Free (runs on this PC)' : 'Pay per character', active: true },
      { name: 'Kokoro voice model (one-time download)', direction: 'download', hosts: ['huggingface.co'], sends: 'Plain download of the open model files (~325 MB) into data/models.', cost: 'Free', active: s.production.voice.provider === 'kokoro' },
      { name: 'Speech timing model (one-time download)', direction: 'download', hosts: ['huggingface.co'], sends: 'Plain download of the open Whisper model (~80 MB) into data/models. With it, your recordings are transcribed on this PC (caption timing with Deepgram and take transcription on Kaggle are listed below).', cost: 'Free', active: ['whisper', 'deepgram'].includes(s.production.timing?.method) },
      { name: 'Speech timing and takes (offline faster-whisper)', direction: 'local', hosts: [], sends: 'Audio stays on this PC; installed local model files only, CPU int8. No automatic downloads or cloud fallback.', cost: 'Free', active: s.production.timing?.method === 'faster-whisper' },
      { name: 'AI Edit: storyboard, take review, chat (local AI)', direction: 'local', hosts: [], sends: 'Script, saved source text and take transcripts stay on this PC. No cloud fallback.', cost: 'Free', active: s.aiEdit?.ai === 'local' || (s.aiEdit?.ai === 'main' && ai.provider === 'local') },
      { name: 'Caption timing (Deepgram)', direction: 'upload', hosts: ['api.deepgram.com'], sends: 'The sound of your narration or camera clip when a video renders (on this PC, or from this PC just before a cloud render, which gets no keys), to time its captions. Never your takes for AI Edit.', cost: 'Free credit ($200, no card)', active: s.production.timing?.method === 'deepgram' && secrets.has('deepgram_api_key') },
      { name: 'Stock clips (Pexels)', direction: 'download', hosts: ['api.pexels.com', 'videos.pexels.com', 'images.pexels.com'], sends: 'Search words for a scene, with your Pexels API key. Clips are downloaded once into data/uploads/stock.', cost: 'Free (200 requests/hour)', active: secrets.has('pexels_api_key') },
      { name: 'Phone review (Telegram bot)', direction: 'upload', hosts: ['api.telegram.org'], sends: 'Videos waiting for review, their title, hook and QC summary, alerts, and your button presses. Telegram stores chat history on its servers.', cost: 'Free', active: Boolean(s.notifications.telegram.chatId) },
      { name: 'Rendering (FFmpeg, resvg)', direction: 'local', hosts: [], sends: 'Nothing leaves this PC.', cost: 'Free', active: !cloudConfigured(s, secrets) || s.cloud.fallbackToLaptop },
      { name: 'Cloud rendering (Kaggle)', direction: 'upload', hosts: ['api.kaggle.com', 'storage.googleapis.com'], sends: 'For each video to render: your recordings and the files it uses, its script version, your render settings (not your phone pairing, folders or secrets) and the code of this app, as a private Kaggle dataset; a private notebook renders them on a free GPU and the finished videos are downloaded. Both are deleted from Kaggle when the batch is over (unless Setup says keep). The Kaggle terms apply to what is uploaded.', cost: 'Free (30 GPU hours a week)', active: cloudConfigured(s, secrets) },
      { name: 'AI Edit: take transcription (Kaggle)', direction: 'upload', hosts: ['api.kaggle.com', 'storage.googleapis.com'], sends: 'When you press Transcribe with the cloud on, or by itself for a recording made in Studio and for takes you add on this laptop, two minutes after the last file (Setup → AI Edit by itself; "Not now" on the Takes tab stops it; only that recording or those takes): the sound only (16 kHz mono, the parts you left out silenced) of a video\'s takes, and its script as Whisper\'s prompt, as a private dataset; the private notebook\'s transcripts are downloaded, then both are deleted and the deletion checked (a run cut short is deleted later). Never the picture.', cost: 'Free (part of the 30 GPU hours a week)', active: s.production.timing?.method !== 'faster-whisper' && cloudConfigured(s, secrets) },
      { name: 'AI clips (Kaggle)', direction: 'upload', hosts: ['api.kaggle.com', 'storage.googleapis.com'], sends: 'When you press Make clips (Studio → More tools → AI clips): only the shot you approved for each point, with the model and clip sizes, as a private dataset on the Kaggle account for AI clips. Its private notebook downloads WanGP (GitHub) and the open model (Hugging Face) on Kaggle, makes the clips, and they are downloaded here; then both are deleted and the deletion checked. Never your recordings, face, voice or script.', cost: 'Free (part of the 30 GPU hours a week)', active: Boolean(slotFor(s, secrets, 'clips')) },
      { name: 'AI Edit: storyboard, take review, chat (free Gemini)', direction: 'upload', hosts: ['generativelanguage.googleapis.com'], sends: 'The script, its sources\' saved text, the transcripts of your takes (words only, never your face or voice) and your chat requests. On the unpaid tier Google may use what it receives to improve its products and people may read it: nothing private belongs in a script or a request. Not called when the Gemini key has billing on.', cost: 'Free', active: s.aiEdit?.ai === 'free' && secrets.has('gemini_api_key') && s.ai.gemini?.freeTier !== false },
      { name: 'YouTube public data (search demand, competitor watch)', direction: 'upload', hosts: ['www.googleapis.com'], sends: 'Topic keywords and the competitor channel handles you list, with your API key. No account access.', cost: 'Free (the app caps itself at 60 of the 100 daily search calls and 3,000 of the 10,000 other daily units)', active: secrets.has('youtube_api_key') },
      { name: 'AI image generation (optional)', direction: 'upload', hosts: ['api.openai.com'], sends: 'Only the image prompt you type.', cost: 'Paid per image; blocked until a price is set and within your budget', active: secrets.has('openai_images_api_key') },
      { name: 'YouTube (Data + Analytics API)', direction: 'upload', hosts: ['oauth2.googleapis.com', 'www.googleapis.com', 'youtubeanalytics.googleapis.com'], sends: 'Approved video, title, description, tags; reads your channel analytics and comments.', cost: 'Free (API quota)', active: getAccount(db, 'youtube').status === 'connected' },
      { name: 'Instagram (Graph API)', direction: 'upload', hosts: ['graph.instagram.com', 'graph.facebook.com', 'rupload.facebook.com'], sends: 'Approved video and caption; reads insights and comments.', cost: 'Free (100 API posts / 24 h)', active: getAccount(db, 'instagram').status === 'connected' },
      { name: 'Facebook Page (Graph API)', direction: 'upload', hosts: ['graph.facebook.com', 'rupload.facebook.com'], sends: 'Approved Reels with the approved caption, and approved image posts (the pictures themselves); while an Instagram post goes out, its cover or pictures as unpublished photos, deleted afterwards; reads Reel numbers. Your pasted token goes to Facebook once to be turned into a Page token.', cost: 'Free (30 API Reels / 24 h)', active: getAccount(db, 'facebook').status === 'connected' },
    ];
    ok(res, { flows, note: 'Local AI and offline faster-whisper use installed models on this PC. Cloud choices still send the data listed above. This 8 GB laptop uses small CPU models; large video models need a separately authorized GPU workflow.' });
  });
}
