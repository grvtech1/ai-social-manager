// Application bridge for the optional official Veo adapter. Construction and recovery never contact Google.
// Trusted setup is injected by the server only. HTTP bodies cannot enable the provider or certify its billing.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { currentVersion, getItem } from '../../content/store.js';
import { validateShotPlan, requireCompleteShotPlan } from '../../content/shot-plan.js';
import { paths } from '../../config.js';
import { conflict, invalid, MissingRequirementError, notFound } from '../../core/errors.js';
import { insideDir, isNetworkPath } from '../../core/safe-paths.js';
import { assertJobActive } from '../../core/job-context.js';
import { canonicalJson, nowIso, parseJson, sha256, sha256File } from '../../core/util.js';
import { enqueue } from '../../jobs/queue.js';
import { mediaUrl } from '../../web/http.js';
import { VEO_CAPABILITIES, validateVeoRequest } from './capabilities.js';
import { createVeoClient } from './client.js';
import { createVeoStore } from './store.js';
import { createVeoJobs } from './jobs.js';
import { createVeoImporter } from './import.js';
import { assembleShotVideo } from './assembly.js';
import {withEditSettings} from '../../media/edit-settings.js';
import {withCardStyle} from '../../media/card-style.js';

const POLLABLE = new Set(['running', 'importing', 'cancel-requested']);
const VOICE_KINDS = new Set(['audio_narration', 'voice_narration', 'presenter_video', 'avatar_video', 'take_video']);
const INPUT_KINDS = new Set(['image', 'generated_image', 'screenshot']);
const identifier = (v) => typeof v === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(v);

function ownedFile(file) {
  // a network path is refused before any disk call (6 Dec security review)
  if (typeof file !== 'string' || !path.isAbsolute(file) || isNetworkPath(file) || !fs.existsSync(file)) return false;
  const actual = fs.realpathSync(file);
  return fs.statSync(actual).isFile() && [paths.media, paths.uploads].some((root) => fs.existsSync(root) && insideDir(fs.realpathSync(root), actual));
}

function assetFor(db, contentId, assetId, hash = null,allowSharedMusic=false) {
  if (!identifier(assetId)) throw invalid('Choose a media asset of this video');
  const row = allowSharedMusic ? db.get("SELECT * FROM assets WHERE id=? AND (content_id=? OR (content_id IS NULL AND kind='music'))",assetId,contentId) : db.get('SELECT * FROM assets WHERE id = ? AND content_id = ?', assetId, contentId);
  if (!row) throw notFound('Media asset of this video');
  if (!ownedFile(row.path)) throw invalid('The selected media is missing or outside this app; relink it first');
  if (!/^[a-f0-9]{64}$/.test(row.sha256 ?? '') || (hash && row.sha256 !== hash)) throw conflict('The selected media no longer matches this shot');
  return row;
}

function publicCandidate(candidate) {
  if (!candidate) return null;
  return { id: candidate.assetId ?? candidate.id, status: candidate.status, sha256: candidate.sha256,
    url: ownedFile(candidate.path) ? mediaUrl(paths.data, candidate.path) : null,
    durationSeconds: candidate.duration, width: candidate.width, height: candidate.height,
    label: candidate.label, generatedAudioMuted: true, needsReview: true };
}

function publicAttempt(a) {
  return { id: a.id, status: a.status, contentId: a.intent.contentId, shotId: a.intent.shotId,
    sceneId: a.application?.sceneId ?? null, versionId: a.application?.versionId ?? null,
    model: a.intent.model, durationSeconds: a.intent.durationSeconds, resolution: a.intent.resolution,
    aspectRatio: a.intent.aspectRatio, quote: a.quote, reservation: a.reservation,
    createdAt: a.createdAt, updatedAt: a.updatedAt, pollCount: a.pollCount, pollFailures: a.pollFailures,
    nextPollAt: a.nextPollAt ?? null, lastError: a.lastError,
    remoteOperationKnown: Boolean(a.operationName), remoteTerminationConfirmed: false,
    candidate: publicCandidate(a.candidate), needsCreatorReview: a.status === 'needs-review',
    cleanup: a.cleanup };
}

export function createVeoRuntime({ db, getSettings, getConfiguration, getAccessToken,
  fetchImpl, now = () => new Date(), assemble = assembleShotVideo } = {}) {
  if (!db || typeof getSettings !== 'function') throw new TypeError('The Veo runtime needs the app database and settings reader');
  const store = createVeoStore(db);
  const configured = typeof getConfiguration === 'function' && typeof getAccessToken === 'function';
  const configuration = () => {
    if (!configured) return { enabled: false };
    const value = getConfiguration();
    if (!value || typeof value !== 'object' || value.then) throw new MissingRequirementError('Trusted Veo account setup is unavailable');
    return structuredClone(value);
  };
  const ensureRemote = () => {
    if (!configured || configuration().enabled !== true) throw new MissingRequirementError('Direct Veo generation is off; official backend account setup is required', 'Use Make in Flow / import. Billing, access and bounded generation authorization remain separate checks.');
  };
  const versionFor = (contentId, versionId = null) => {
    const item = getItem(db, contentId);
    const version = currentVersion(db, contentId);
    if (!version || (versionId && version.id !== versionId)) throw conflict('The current version changed; review the current shot plan');
    if (['uploading', 'published', 'cancelled'].includes(item.state)) throw conflict('This video cannot start new production work in its current state');
    return version;
  };
  const attemptFor = (contentId, attemptId) => {
    getItem(db, contentId);
    const a = jobs.get(attemptId);
    if (a.intent.contentId !== contentId) throw notFound('Veo attempt of this video');
    return a;
  };
  function inputsFor(contentId, rawIntent, sceneId, narrationAssetId) {
    const intent = validateVeoRequest(rawIntent, { now: now() });
    if (intent.contentId !== contentId || !intent.contentVersionId) throw invalid('The generation request must name this video and its current version');
    const version = versionFor(contentId, intent.contentVersionId);
    const scene = version.package.scenes.find((s) => s.id === sceneId);
    if (!scene) throw notFound('Scene of this video');
    if (scene.role === 'hook' || version.package.scenes[0].id === sceneId || scene.role === 'demo') throw invalid('The opening and real demonstrations do not use generated B-roll');
    const voice = assetFor(db, contentId, narrationAssetId, intent.narrationHash);
    if (!VOICE_KINDS.has(voice.kind)) throw invalid('Choose the existing continuous narration or presenter recording before generating shots');
    const references = intent.references.map((ref) => {
      const a = assetFor(db, contentId, ref.assetId, ref.sha256);
      if (!INPUT_KINDS.has(a.kind) || !a.privacy_checked || !['owned', 'licensed', 'cc', 'ofl', 'public_domain', 'creative_commons', 'permission', 'generated'].includes(a.usage_rights)) throw invalid('A Veo reference needs owned/authorized image rights and its privacy review');
      if (fs.statSync(a.path).size !== ref.sizeBytes) throw conflict('A selected reference changed after authorization');
      return a;
    });
    return { intent, version, scene, voice, references };
  }

  function clientFor(intent) {
    ensureRemote();
    const c = configuration();
    if (c.project !== intent.project || c.region !== intent.region || !c.models?.includes(intent.model)) throw conflict('This operation belongs to a different approved Veo account configuration');
    return createVeoClient({ project: intent.project, region: intent.region, model: intent.model,
      now, fetchImpl: (...args) => {
        assertJobActive(); ensureRemote();
        const latest = configuration();
        if (latest.project !== intent.project || latest.region !== intent.region || !latest.models?.includes(intent.model)) throw conflict('The approved Cloud account changed before the request was sent');
        if (args[0].endsWith(':predictLongRunning')) {
          const pending = jobs.list({ contentId: intent.contentId }).find((a) => a.status === 'submitting' && canonicalJson(a.intent) === canonicalJson(intent));
          if (!pending || !jobs.readiness(intent, pending.consent).ready) throw conflict('The shot authorization changed or expired before submission');
          inputsFor(intent.contentId, intent, pending.application?.sceneId, pending.application?.narrationAssetId);
        }
        return (fetchImpl ?? globalThis.fetch)(...args);
      },
      getAccessToken: () => { assertJobActive(); return getAccessToken({ project: intent.project, region: intent.region, model: intent.model }); },
      loadReference: async (assetId) => {
        const ref = intent.references.find((x) => x.assetId === assetId);
        if (!ref) throw invalid('This media input was not authorized');
        return fs.readFileSync(assetFor(db, intent.contentId, assetId, ref.sha256).path);
      } });
  }
  const proxyClient = {
    checkOperation(name) {
      if (typeof name !== 'string') throw invalid('A known official Veo operation is required');
      const m = /^projects\/([a-z][a-z0-9-]{4,28}[a-z0-9])\/locations\/(us-central1)\/publishers\/google\/models\/(veo-3\.1-(?:fast-)?generate-001)\/operations\/[a-zA-Z0-9_-]{1,160}$/.exec(name);
      if (!m) throw invalid('This is not a supported official Veo operation');
      const c = configuration();
      if (c.project !== m[1] || c.region !== m[2] || !c.models?.includes(m[3])) throw conflict('The operation does not match the configured Cloud project');
      return name;
    },
    submit: (intent) => clientFor(intent).submit(intent),
    poll(operationName) {
      proxyClient.checkOperation(operationName);
      const a = Object.values(store.read().attempts).find((x) => x.operationName === operationName);
      if (!a) throw notFound('Saved Veo operation');
      return clientFor(a.intent).poll(operationName);
    },
  };
  const importFile = createVeoImporter({ outputRoot: path.join(paths.media, 'veo-candidates') });
  async function importOutput({ attempt, video }) {
    const candidate = await importFile({ attempt, video });
    const assetId = `ast_${candidate.id}`;
    db.tx(() => {
      const existing = db.get('SELECT * FROM assets WHERE id = ?', assetId);
      if (existing && (existing.content_id !== attempt.intent.contentId || existing.sha256 !== candidate.sha256)) throw conflict('This candidate already has different imported evidence');
      if (!existing) db.run(`INSERT INTO assets (id, kind, path, original_name, sha256, origin, license, attribution, usage_rights, rights_note,
        platforms_allowed_json, voice_consent, illustrative, privacy_checked, content_id, created_at, meta_json)
        VALUES (?, 'ai_video', ?, ?, ?, 'google-cloud', 'Provider terms; creator review required', ?, 'unknown', ?, ?, 0, 1, 0, ?, ?, ?)`,
      assetId, candidate.path, `${attempt.intent.shotId}-veo.mp4`, candidate.sha256, `Google Cloud ${attempt.intent.model}`, 'AI-generated illustration; preserve watermark and add platform disclosure',
      JSON.stringify(getItem(db, attempt.intent.contentId).targetPlatforms), attempt.intent.contentId, nowIso(),
      JSON.stringify({ veo: { attemptId: attempt.id, operationName: attempt.operationName, provenance: candidate.provenance }, needsReview: true, generatedAudioMuted: true }));
    });
    return { ...candidate, assetId };
  }
  const jobs = createVeoJobs({ store, client: proxyClient, config: configuration, importOutput, now });

  function queueSubmit(contentId, attemptId) {
    ensureRemote();
    const a = attemptFor(contentId, attemptId);
    versionFor(contentId, a.application?.versionId);
    if (a.status !== 'queued') return { attempt: publicAttempt(a), job: null };
    const job = enqueue(db, { type: 'veo.submit', payload: { contentId, attemptId }, maxAttempts: 1,
      idempotencyKey: `veo-submit:${attemptId}` });
    return { attempt: publicAttempt(a), job };
  }
  function queuePoll(contentId, attemptId) {
    ensureRemote();
    const a = attemptFor(contentId, attemptId);
    if (!POLLABLE.has(a.status) || !a.operationName || a.pollFailures >= 8) return { attempt: publicAttempt(a), job: null };
    const runAfter = a.nextPollAt && Date.parse(a.nextPollAt) > new Date(now()).getTime() ? a.nextPollAt : new Date(new Date(now()).getTime() + 1000).toISOString();
    return { attempt: publicAttempt(a), job: enqueue(db, { type: 'veo.poll', payload: { contentId, attemptId }, maxAttempts: 3,
      runAfter, idempotencyKey: `veo-poll:${attemptId}:${a.pollCount}` }) };
  }
  function recoverQueueRows(queueJobs = []) {
    const supplied = new Set(queueJobs.map((j) => j?.id).filter(identifier));
    // Include failed submissions whose recovery callback was itself interrupted; this makes boot recovery repeatable.
    const rows = db.all("SELECT id, type, status, attempts, payload_json FROM jobs WHERE type = 'veo.submit' AND status = 'failed'");
    const relevant = rows.filter((j) => supplied.has(j.id) || j.attempts > 0);
    store.transaction((state) => {
      for (const row of relevant) {
        const payload = parseJson(row.payload_json, {});
        const a = state.attempts[payload.attemptId];
        if (!a || a.intent.contentId !== payload.contentId || a.operationName || !['queued', 'submitting', 'cancel-requested'].includes(a.status)) continue;
        a.status = 'needs-reconciliation'; a.reservation.status = 'held';
        a.updatedAt = new Date(now()).toISOString();
        delete a.submitLease;
        a.outerQueueRecovery = { jobId: row.id, at: a.updatedAt };
        a.lastError = { code: 'submission_interrupted', message: 'The generation job was interrupted before its remote outcome could be recorded. Do not resubmit; reconcile this attempt.' };
      }
    });
  }

  const runtime = {
    status(contentId) {
      const item = getItem(db, contentId); const version = currentVersion(db, contentId);
      const c = configuration();
      return { provider: 'google-cloud', configured, enabled: configured && c.enabled === true,
        ready: false, setupRequired: !configured,
        reasons: !configured ? [{ code: 'setup_required', message: 'Official backend account, access and billing evidence have not been configured. Flow import is available.' }]
          : c.enabled !== true ? [{ code: 'disabled', message: 'Direct Veo generation is off. Flow import is available.' }] : [],
        capabilities: structuredClone(VEO_CAPABILITIES), versionId: version?.id ?? null,
        sceneChoices: (version?.package.scenes ?? []).map((s, i) => ({ id: s.id, role: s.role, narration: s.narration, generatedAllowed: i > 0 && !['hook', 'demo'].includes(s.role) })),
        attempts: jobs.list({ contentId }).map(publicAttempt), budget: jobs.budget(),
        platforms: item.targetPlatforms, generationRequiresExactConsent: true, localAssemblyAvailable: true };
    },
    readiness(contentId, { intent, consent = null, sceneId, narrationAssetId } = {}) {
      getItem(db, contentId);
      let checked;
      try { checked = inputsFor(contentId, intent, sceneId, narrationAssetId); }
      catch (err) { return { ready: false, reasons: [{ code: 'input_unready', message: err.message }], estimate: null, digest: null }; }
      const r = jobs.readiness(checked.intent, consent);
      if (!configured) r.reasons.unshift({ code: 'setup_required', message: 'Official backend authentication, access and billing setup are required' });
      return { ...r, ready: r.ready && configured, inputSummary: { contentId, sceneId, narrationAssetId, referenceAssetIds: checked.references.map((x) => x.id) } };
    },
    async prepare(contentId, { intent, consent, sceneId, narrationAssetId } = {}) {
      ensureRemote();
      const checked = inputsFor(contentId, intent, sceneId, narrationAssetId);
      for (const a of [checked.voice, ...checked.references]) if (await sha256File(a.path) !== a.sha256) throw conflict('A selected input changed on disk; review it before authorizing generation');
      return db.tx(() => {
        versionFor(contentId, checked.version.id);
        const attempt = jobs.prepare({ intent: checked.intent, consent });
        store.transaction((s) => {
          const a = s.attempts[attempt.id];
          if (a.application && (a.application.versionId !== checked.version.id || a.application.sceneId !== sceneId || a.application.narrationAssetId !== narrationAssetId)) throw conflict('This generation intent is already attached to a different scene or narration');
          a.application ??= { sceneId, versionId: checked.version.id, narrationAssetId, versionHash: checked.version.content_hash };
        });
        return queueSubmit(contentId, attempt.id);
      });
    },
    submit: queueSubmit,
    poll(contentId, attemptId) {
      ensureRemote();
      const a = attemptFor(contentId, attemptId);
      if (a.pollFailures >= 8 && POLLABLE.has(a.status) && a.operationName) store.transaction((s) => {
        const current = s.attempts[attemptId];
        current.pollFailures = 0; current.nextPollAt = new Date(now()).toISOString();
        current.updatedAt = current.nextPollAt;
      });
      return queuePoll(contentId, attemptId);
    },
    retryImport(contentId, attemptId) {
      ensureRemote(); const a = attemptFor(contentId, attemptId);
      if (a.status !== 'failed' || !a.operationName || !a.remoteDoneAt || a.cancelRequestedAt || ['provider_failed', 'missing_output'].includes(a.lastError?.code)) throw conflict('Only a failed local import can be retried without new generation');
      return { attempt: publicAttempt(a), job: enqueue(db, { type: 'veo.import', payload: { contentId, attemptId }, maxAttempts: 1,
        idempotencyKey: `veo-import:${attemptId}:${a.updatedAt}` }) };
    },
    cancel(contentId, attemptId) {
      attemptFor(contentId, attemptId);
      return db.tx(() => {
        const a = jobs.cancel(attemptId);
        // A queued outer submission cannot later wake and send a request after local cancellation.
        for (const queued of db.all("SELECT id,payload_json FROM jobs WHERE type = 'veo.submit' AND status IN ('queued','paused')")) {
          if (parseJson(queued.payload_json, {}).attemptId === attemptId) db.run("UPDATE jobs SET status = 'cancelled', finished_at = ?, updated_at = ? WHERE id = ?", nowIso(), nowIso(), queued.id);
        }
        return publicAttempt(a);
      });
    },
    async recover({ queueJobs = [], poll = false } = {}) {
      recoverQueueRows(queueJobs);
      await jobs.recover({ poll: false });
      if (poll && configured && configuration().enabled === true) {
        for (const a of jobs.list()) if (POLLABLE.has(a.status) && a.operationName) queuePoll(a.intent.contentId, a.id);
      }
      return jobs.list().map(publicAttempt);
    },
  };

  function checkedAssembly(contentId, value) {
    const version = versionFor(contentId, value?.versionId);
    if (!value?.versionId) throw invalid('Choose the current version before assembling shots');
    const plan = validateShotPlan(value.plan);
    const compiled = requireCompleteShotPlan(plan);
    if (compiled.clips.some((c) => c.layout === 'split')) throw invalid('Split composition uses the presenter renderer; choose whole-frame shots for this assembly');
    for (const shot of plan.shots) {
      const s = version.package.scenes.find((scene) => scene.id === shot.sceneId);
      if (!s || s.role !== shot.sceneRole) throw invalid('Every assembled shot must belong to its current script scene');
    }
    const voice = assetFor(db, contentId, plan.narration.assetId, plan.narration.sha256);
    if (!VOICE_KINDS.has(voice.kind)) throw invalid('The assembled narration must use this video\'s existing voice or presenter recording');
    for (const c of compiled.clips) {
      const asset = assetFor(db, contentId, c.assetId, c.sha256);
      const selected = plan.shots.find((s) => s.id === c.shotId).candidates.find((candidate) => candidate.id === c.candidateId);
      const generated=['ai_video','generated_image','avatar_video'].includes(asset.kind)||['generated','google-cloud'].includes(asset.origin)||(asset.kind==='edited_video'&&Boolean(asset.illustrative));
      if (selected.origin === 'generated' && asset.kind!=='ai_video') throw invalid('This whole-frame pilot uses AI B-roll; synthetic presenters and generated derivatives keep their existing production route');
      if (generated && selected.origin!=='generated') throw invalid('Generated media cannot be relabelled as a real screen, motion card or proof');
    }
    if (value.music && assetFor(db, contentId, value.music.assetId, value.music.sha256,true).kind !== 'music') throw invalid('Choose a music asset for the music track');
    return { version, plan, compiled };
  }
  runtime.queueAssembly = (contentId, body) => {
    const { version, plan } = checkedAssembly(contentId, body);
    if (body.narrationGain !== undefined && (!Number.isFinite(body.narrationGain) || body.narrationGain < 0 || body.narrationGain > 2)) throw invalid('Choose a narration level from 0 to 2');
    if (body.captions !== undefined && body.captions !== null && (!Array.isArray(body.captions) || body.captions.length > 2000 || body.captions.some((c) => typeof c.text !== 'string' || !c.text.trim() || c.text.length > 400 || !Number.isFinite(c.start) || !Number.isFinite(c.end) || c.start < 0 || c.end <= c.start || c.end > plan.narration.durationSeconds + 0.001))) throw invalid('Caption cues must fit the continuous narration clock');
    if (body.music && (!Number.isFinite(body.music.gain) || body.music.gain < 0 || body.music.gain > 1 || typeof body.music.loop !== 'boolean')) throw invalid('Choose a music level and an explicit loop setting');
    const settings = withEditSettings(withCardStyle(getSettings(),version.package),version.package);
    let music=body.music??null;
    if(body.music===undefined&&settings.production.music.enabled&&settings.production.music.assetId){
      const row=assetFor(db,contentId,settings.production.music.assetId,null,true);
      if(row.kind!=='music')throw invalid('The applied music asset is unavailable');
      music={assetId:row.id,sha256:row.sha256,gain:10**(settings.production.music.volumeDb/20),loop:true,duck:true,fadeIn:settings.production.music.fadeIn??0.5,fadeOut:settings.production.music.fadeOut??0.8};
    }
    const snapshot = { plan, versionId: version.id, versionHash: version.content_hash, captions: body.captions ?? version.package.editSettings?.captions?.cues ?? null,music,
      narrationGain: body.narrationGain ?? 1, settings: { brand:{cardStyleResolved:settings.brand.cardStyleResolved},production: { captions: structuredClone(settings.production.captions), safeArea: structuredClone(settings.production.safeArea) } } };
    // A derivative is explicit: an arbitrary shot plan cannot acquire the existing version's approval.
    const key = sha256(canonicalJson(snapshot));
    return { status: 'queued', kind: 'needs-review-derivative', masterFiled: false,
      // A finished job cannot attest that its local file still exists. A new local attempt
      // verifies the cache before encoding; queued/running/paused attempts remain single-flight.
      job: enqueue(db, { type: 'veo.assemble', payload: { contentId, snapshot }, maxAttempts: 1, idempotencyKey: `veo-assembly:${contentId}:${key}`, allowRepeat: true }) };
  };
  runtime.handlers = {
    'veo.submit': async ({ contentId, attemptId, waits = 0 }, ctx = {}) => {
      try {
        ensureRemote();
        const a = attemptFor(contentId, attemptId);
        if (a.status !== 'queued') return { attempt: publicAttempt(a), job: null };
        const other = jobs.list().find((x) => x.id !== attemptId && ['submitting','running','importing','cancel-requested','needs-reconciliation'].includes(x.status));
        if (other) {
        // Yield the worker instead of failing an authorized queued shot simply because another one is still remote.
        if (!Number.isInteger(waits) || waits < 0 || waits >= 240 || other.status === 'needs-reconciliation') throw conflict('Another Veo operation needs to finish or be reconciled first', 'No generation was submitted for this waiting shot.');
        const ready = jobs.readiness(a.intent, a.consent);
        if (!ready.ready) throw invalid('The waiting shot authorization expired or its account evidence changed', ready.reasons);
        const continuation = enqueue(db, { type: 'veo.submit', payload: { contentId, attemptId, waits: waits + 1 }, maxAttempts: 1,
          runAfter: new Date(new Date(now()).getTime() + 30_000).toISOString(),
          idempotencyKey: `veo-submit-wait:${attemptId}:${ctx.job?.id ?? waits}` });
          return { attempt: publicAttempt(a), waitingForAttemptId: other.id, job: continuation };
        }
        const checked = inputsFor(contentId, a.intent, a.application?.sceneId, a.application?.narrationAssetId);
        for (const asset of [checked.voice, ...checked.references]) if (await sha256File(asset.path) !== asset.sha256) throw conflict('An authorized source changed before submission');
        const result = await jobs.submit(attemptId);
        if (POLLABLE.has(result.status) && result.operationName) queuePoll(contentId, attemptId);
        return publicAttempt(result);
      } catch (err) {
        // A normal preflight rejection is known unsubmitted. A process crash has no such receipt and is reconciled.
        store.transaction((s) => {
          const a = s.attempts[attemptId];
          if (a?.intent.contentId === contentId && a.status === 'queued' && !a.operationName) {
            a.status = 'failed'; a.reservation.status = 'released'; a.updatedAt = new Date(now()).toISOString();
            a.lastError = { code: 'local_preflight_failed', message: 'This request was rejected locally before submission. Review its inputs and create a new bounded authorization.' };
          }
        });
        throw err;
      }
    },
    'veo.poll': async ({ contentId, attemptId }) => {
      ensureRemote(); attemptFor(contentId, attemptId);
      const result = await jobs.poll(attemptId);
      if (POLLABLE.has(result.status) && result.operationName && result.pollFailures < 8) queuePoll(contentId, attemptId);
      return publicAttempt(result);
    },
    'veo.import': async ({ contentId, attemptId }) => {
      ensureRemote(); attemptFor(contentId, attemptId);
      const result = await jobs.retryImport(attemptId);
      if (POLLABLE.has(result.status) && result.operationName && result.pollFailures < 8) queuePoll(contentId, attemptId);
      return publicAttempt(result);
    },
    'veo.assemble': async ({ contentId, snapshot }, ctx = {}) => {
      const { version, plan } = checkedAssembly(contentId, snapshot);
      if (version.content_hash !== snapshot.versionHash) throw conflict('The script changed before assembly started');
      const digest = sha256(canonicalJson(snapshot));
      const legacyAssetId = `ast_veoassembly_${digest.slice(0, 32)}`;
      const cached = db.all(`SELECT * FROM assets WHERE content_id = ? AND kind = 'edited_video'
        AND (id = ? OR CASE WHEN json_valid(meta_json) THEN json_extract(meta_json, '$.assembly.snapshotDigest') END = ?)
        ORDER BY created_at DESC, rowid DESC LIMIT 30`, contentId, legacyAssetId, digest);
      for (const existing of cached) {
        const meta = parseJson(existing.meta_json, {});
        let reusable = false;
        try {
          reusable = meta.needsReview === true && meta.masterFiled === false && meta.assembly?.versionId === version.id
            && ownedFile(existing.path) && await sha256File(existing.path) === existing.sha256;
        } catch {
          // A removed or unreadable derivative is unavailable. Retain its row and files as
          // evidence; a recovery creates a separate asset and never overwrites that attempt.
        }
        if (!reusable) continue;
        versionFor(contentId, version.id);
        return { assetId: existing.id, status: 'needs-review', kind: 'needs-review-derivative', masterFiled: false, url: mediaUrl(paths.data, existing.path),
          srtUrl: ownedFile(meta.assembly.srtPath) ? mediaUrl(paths.data, meta.assembly.srtPath) : null,
          vttUrl: ownedFile(meta.assembly.vttPath) ? mediaUrl(paths.data, meta.assembly.vttPath) : null };
      }
      const attemptId = cryptoSuffix();
      const assetId = `${legacyAssetId}_${attemptId}`;
      const outputDir = path.join(paths.media, contentId, `veo-assembly-${digest.slice(0, 24)}-${attemptId}`);
      const result = await assemble({ plan, resolveAsset: async (id) => assetFor(db, contentId, id,null,id===snapshot.music?.assetId), outputDir,
        settings: snapshot.settings, captions: snapshot.captions, music: snapshot.music, narrationGain: snapshot.narrationGain, log: ctx.log ?? (() => {}) });
      if (result.status !== 'needs-review' || !ownedFile(result.videoPath) || !insideDir(outputDir, result.videoPath)
        || await sha256File(result.videoPath) !== result.sha256) throw invalid('Assembly did not produce a verified local needs-review derivative');
      versionFor(contentId, version.id);
      db.tx(() => {
        versionFor(contentId, version.id);
        db.run(`INSERT INTO assets (id,kind,path,original_name,sha256,origin,license,usage_rights,rights_note,platforms_allowed_json,voice_consent,illustrative,privacy_checked,content_id,created_at,meta_json)
          VALUES (?,'edited_video',?,?,?,'local-assembly','Source rights preserved; review required','unknown',?,?,0,?,0,?,?,?)`,
        assetId, result.videoPath, 'shot-assembly-needs-review.mp4', result.sha256, 'Diagnostic derivative; not the approved master', JSON.stringify(getItem(db, contentId).targetPlatforms),
        plan.shots.some((s) => s.candidates.find((c) => c.id === s.candidateId)?.origin === 'generated') ? 1 : 0,
        contentId, nowIso(), JSON.stringify({ assembly: { versionId: version.id, snapshotDigest: digest, fingerprint: result.fingerprint, manifestPath: result.manifestPath, srtPath: result.srtPath, vttPath: result.vttPath }, needsReview: true, masterFiled: false }));
      });
      return { assetId, status: 'needs-review', kind: 'needs-review-derivative', masterFiled: false, url: mediaUrl(paths.data, result.videoPath),
        srtUrl: ownedFile(result.srtPath) ? mediaUrl(paths.data, result.srtPath) : null, vttUrl: ownedFile(result.vttPath) ? mediaUrl(paths.data, result.vttPath) : null };
    },
  };
  return runtime;
}

function cryptoSuffix() { return crypto.randomBytes(6).toString('hex'); }
