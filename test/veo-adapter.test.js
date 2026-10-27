import './env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb } from './helpers.js';
import { paths } from '../src/config.js';
import { sha256, sha256File } from '../src/core/util.js';
import { ffmpeg, ffmpegVersion, probeMp4 } from '../src/media/ffmpeg.js';
import { assembleShotVideo } from '../src/cloud/veo/assembly.js';
import { defaultSettings } from './helpers.js';
import { createMemoryVeoStore, createVeoStore, VEO_SCHEMA_SQL } from '../src/cloud/veo/store.js';
import { validateVeoRequest } from '../src/cloud/veo/capabilities.js';
import { veoReadiness } from '../src/cloud/veo/costs.js';
import { createVeoClient } from '../src/cloud/veo/client.js';
import { createVeoImporter } from '../src/cloud/veo/import.js';
import { createVeoJobs } from '../src/cloud/veo/jobs.js';
import { compileShotPlan, replaceShotCandidate, requireCompleteShotPlan, retimeShotPlan, suggestNativeDurations } from '../src/content/shot-plan.js';

const WHEN = '2026-10-27T06:00:00.000Z';
const now = () => new Date(WHEN);
const H = 'a'.repeat(64);
const H2 = 'b'.repeat(64);
const INTENT = { contentId: 'cnt_1', shotId: 'shot_1', shotRevision: 1, narrationHash: H,
  project: 'creator-project', region: 'us-central1', model: 'veo-3.1-generate-001',
  prompt: 'A close-up of paper permission cards moved along a clean desk, no dialogue.',
  durationSeconds: 4, sampleCount: 1, resolution: '720p', aspectRatio: '16:9', generateAudio: false, references: [] };
const evidence = { verifiedAt: '2026-10-27T05:00:00.000Z', expiresAt: '2026-10-27T18:00:00.000Z', evidenceId: 'fixture-verified-account-evidence' };
function config(patch = {}) {
  return { enabled: true, project: INTENT.project, region: INTENT.region, models: [INTENT.model], budgetMicros: 1_000_000,
    accessEvidence: { ...evidence, project: INTENT.project, region: INTENT.region, models: [INTENT.model] },
    billingEvidence: { ...evidence, project: INTENT.project, zeroCashLiabilityVerified: true, availableMicros: 1_000_000 },
    price: { ...evidence, model: INTENT.model, resolution: '720p', generateAudio: false, currency: 'USD', unit: 'second', microsPerSecond: 10_000 },
    ...patch };
}
function consent(c = config(), intent = INTENT, id = 'human-bounded-run-1') {
  const r = veoReadiness(c, intent, null, { now: now() });
  return { digest: r.digest, approvedBy: 'creator', authorizationId: id, approvedAt: WHEN,
    expiresAt: '2026-10-27T18:00:00.000Z', maxCostMicros: r.estimate?.maxCostMicros ?? 0,
    mediaAssetIds: (intent.references ?? []).map((x) => x.assetId), provider: 'google-cloud', retentionAcknowledged: true };
}
const op = (n = 'one') => `projects/${INTENT.project}/locations/us-central1/publishers/google/models/${INTENT.model}/operations/${n}`;
const fakeCandidate = { id: 'vcan_1', status: 'needs-review', sha256: H, path: 'owned-derivative.mp4' };
function fakeClient({ submit, poll } = {}) {
  const calls = [];
  return { calls, checkOperation: (name) => { assert.equal(typeof name, 'string'); assert.ok(name.startsWith(op(''))); return name; },
    submit: async (intent) => { calls.push(['submit', intent]); return submit ? submit(intent) : { operationName: op() }; },
    poll: async (name) => { calls.push(['poll', name]); return poll ? poll(name) : { operationName: name, done: false }; } };
}
// Exact operation validation belongs to the real client; this mock only needs a bounded known prefix.
function mockedClient(options) {
  const client = fakeClient(options);
  client.checkOperation = (name) => { assert.equal(typeof name, 'string'); assert.ok(name.startsWith(op(''))); return name; };
  return client;
}
function manager(options = {}) {
  const store = options.store ?? createMemoryVeoStore();
  const client = options.client ?? mockedClient();
  return { store, client, jobs: createVeoJobs({ store, client, config: options.config ?? config(), now: options.now ?? now,
    importOutput: options.importOutput ?? (async () => fakeCandidate) }) };
}
const prepare = (jobs, intent = INTENT, authorization = consent()) => jobs.prepare({ intent, consent: authorization });

test('V-G1 readiness is offline and disabled/missing evidence, stale price and wrong consent all block submission', () => {
  const good = config(); const approved = consent();
  assert.equal(veoReadiness(good, INTENT, approved, { now: now() }).ready, true);
  const variants = [ {}, { ...good, enabled: false }, { ...good, accessEvidence: null }, { ...good, billingEvidence: null },
    { ...good, price: { ...good.price, unit: 'clip' } }, { ...good, price: { ...good.price, verifiedAt: '2026-10-25T00:00:00Z' } },
    { ...good, billingEvidence: { ...good.billingEvidence, zeroCashLiabilityVerified: false } } ];
  for (const c of variants) {
    const { jobs, client } = manager({ config: c });
    assert.throws(() => prepare(jobs));
    assert.equal(client.calls.length, 0);
  }
  for (const patch of [ { digest: H2 }, { approvedBy: 'agent' }, { expiresAt: WHEN }, { mediaAssetIds: ['someone-else'] },
    { maxCostMicros: 1 }, { retentionAcknowledged: false }, { mediaAssetIds: 'not-an-array' } ]) {
    const { jobs, client } = manager();
    assert.throws(() => prepare(jobs, INTENT, { ...approved, ...patch }));
    assert.equal(client.calls.length, 0);
  }
});

test('V-G2 true native durations, reference mode and pilot bounds reject retired/unsupported requests', () => {
  for (const d of [4, 6, 8]) assert.equal(validateVeoRequest({ ...INTENT, durationSeconds: d }, { now: now() }).durationSeconds, d);
  for (const patch of [ { durationSeconds: 10 }, { sampleCount: 2 }, { model: 'veo-3.1-generate-preview' }, { resolution: '4k' }, { region: 'europe-west1' } ]) {
    assert.throws(() => validateVeoRequest({ ...INTENT, ...patch }, { now: now() }));
  }
  const ref = { assetId: 'ast_ref', sha256: H, role: 'asset', mimeType: 'image/png', sizeBytes: 100 };
  assert.throws(() => validateVeoRequest({ ...INTENT, references: [ref] }, { now: now() }), /8-second/);
  assert.equal(validateVeoRequest({ ...INTENT, durationSeconds: 8, references: [ref] }, { now: now() }).references.length, 1);
  assert.throws(() => validateVeoRequest(INTENT, { now: new Date('2026-11-17T00:00:00Z') }), /revalidation/);
  assert.deepEqual(suggestNativeDurations(10).map((x) => x.nativeSeconds), [6, 4]);
  assert.deepEqual(suggestNativeDurations(10, { realTailSeconds: 2 }).map((x) => x.targetSeconds), [8, 2]);
});

test('V-G3 prepare/double-click/concurrent submit produce one POST and durable operation', async () => {
  let release;
  const client = mockedClient({ submit: () => new Promise((resolve) => { release = resolve; }) });
  const { jobs } = manager({ client });
  const a = prepare(jobs);
  assert.equal(prepare(jobs).id, a.id);
  assert.equal(prepare(jobs, INTENT, consent(config(), INTENT, 'second-click')).id, a.id);
  const first = jobs.submit(a.id);
  const duplicate = await jobs.submit(a.id);
  assert.equal(duplicate.status, 'submitting');
  assert.equal(client.calls.filter(([kind]) => kind === 'submit').length, 1);
  release({ operationName: op() });
  assert.equal((await first).status, 'running');
  assert.equal(jobs.get(a.id).operationName, op());
});

test('V-G3 lost operation ID is needs-reconciliation and never auto-submits on retry or restart', async () => {
  const client = mockedClient({ submit: async () => { throw new Error('transport token=secret-must-not-persist'); } });
  const { jobs, store } = manager({ client });
  const a = prepare(jobs);
  assert.equal((await jobs.submit(a.id)).status, 'needs-reconciliation');
  await jobs.submit(a.id);
  const recovered = manager({ store, client }).jobs;
  await recovered.recover();
  assert.equal(client.calls.length, 1);
  assert.equal(recovered.get(a.id).status, 'needs-reconciliation');
  assert.equal(recovered.budget().committedMicros, 40_000);
  assert.ok(!JSON.stringify(store.read()).includes('secret-must-not-persist'));
  recovered.reconcile(a.id, { operationName: op(), evidenceId: 'provider-operation-checked', approvedBy: 'creator' });
  await recovered.poll(a.id);
  assert.deepEqual(client.calls.map(([kind]) => kind), ['submit', 'poll']);
});

test('V-G3 interrupted submit lease becomes uncertain after expiry; known-ID restart only polls', async () => {
  let clock = new Date(WHEN);
  const { jobs, store, client } = manager({ now: () => clock });
  const a = prepare(jobs);
  store.transaction((s) => { s.attempts[a.id].status = 'submitting'; s.attempts[a.id].reservation.status = 'held';
    s.attempts[a.id].submitLease = { owner: 'dead-worker', until: '2026-10-27T06:02:00.000Z' }; });
  clock = new Date('2026-10-27T06:01:00Z');
  await jobs.recover(); assert.equal(jobs.get(a.id).status, 'submitting');
  clock = new Date('2026-10-27T06:03:00Z');
  await jobs.recover(); assert.equal(jobs.get(a.id).status, 'needs-reconciliation');
  assert.equal(client.calls.length, 0);
  jobs.reconcile(a.id, { operationName: op(), approvedBy: 'creator', evidenceId: 'found-in-cloud' });
  const next = manager({ store, client, now: () => clock }).jobs;
  await next.recover();
  assert.deepEqual(client.calls.map(([kind, name]) => [kind, name]), [['poll', op()]]);
});

test('V-G4 cancellation before submit releases its reservation; in-flight cancel does not claim remote termination/refund', async () => {
  const one = manager(); const queued = prepare(one.jobs);
  assert.equal(one.jobs.cancel(queued.id).status, 'cancelled');
  await one.jobs.submit(queued.id);
  assert.equal(one.client.calls.length, 0); assert.equal(one.jobs.budget().committedMicros, 0);
  const two = manager(); const running = prepare(two.jobs);
  await two.jobs.submit(running.id);
  const cancelled = two.jobs.cancel(running.id);
  assert.equal(cancelled.status, 'cancel-requested'); assert.equal(cancelled.remoteTerminationConfirmed, false);
  assert.equal(two.jobs.budget().committedMicros, 40_000);
  await two.jobs.poll(running.id);
  assert.equal(two.jobs.get(running.id).status, 'cancel-requested');
});

test('V-G4 empty/filtered/error output leaves the shot failed, never a successful imported candidate', async () => {
  for (const result of [ { done: true, videos: [] }, { done: true, error: { code: 'x', message: 'untrusted detail' } }, { done: true, videos: [{}, {}] } ]) {
    let imports = 0;
    const { jobs } = manager({ client: mockedClient({ poll: async () => result }), importOutput: async () => { imports += 1; return fakeCandidate; } });
    const a = prepare(jobs); await jobs.submit(a.id);
    const done = await jobs.poll(a.id);
    assert.equal(done.status, 'failed'); assert.equal(done.candidate, null); assert.equal(imports, 0);
    assert.equal(done.reservation.status, 'held');
  }
});

test('V-G5 concurrent intents cannot oversubscribe reservations; only one remote generation is active', async () => {
  const c = config({ budgetMicros: 60_000 });
  const { jobs, client } = manager({ config: c });
  const a = prepare(jobs, INTENT, consent(c));
  const second = { ...INTENT, shotId: 'shot_2' };
  assert.throws(() => prepare(jobs, second, consent(c, second, 'allow-two')), /reserve/);
  jobs.cancel(a.id);
  const b = prepare(jobs, second, consent(c, second, 'allow-three'));
  await jobs.submit(b.id);
  assert.equal(client.calls.length, 1);
  const generous = manager();
  const first = prepare(generous.jobs);
  const other = prepare(generous.jobs, second, consent(config(), second, 'other'));
  await generous.jobs.submit(first.id);
  await assert.rejects(generous.jobs.submit(other.id), /already active/);
});

test('V-G5 a changed prompt/price/reference cannot reuse old authorization; settlement retains billing evidence', async () => {
  const { jobs } = manager({ client: mockedClient({ poll: async () => ({ done: true, videos: [] }) }) });
  assert.throws(() => prepare(jobs, { ...INTENT, prompt: 'A changed prompt beyond the previous authorization.' }), /not ready/);
  const a = prepare(jobs); await jobs.submit(a.id); await jobs.poll(a.id);
  assert.throws(() => jobs.settle(a.id, { actualMicros: 1, approvedBy: 'agent', evidenceId: 'x' }));
  const billed = jobs.settle(a.id, { actualMicros: 30_000, approvedBy: 'creator', evidenceId: 'usage-receipt-1' });
  assert.equal(billed.reservation.status, 'settled'); assert.equal(jobs.budget().committedMicros, 30_000);
  jobs.settle(a.id, { actualMicros: 30_000, approvedBy: 'creator', evidenceId: 'usage-receipt-1' });
  assert.equal(jobs.budget().spentMicros, 30_000);
});

test('safe polling failures preserve operation ID, bound retry delay and pause after repeated failures', async () => {
  let clock = new Date(WHEN);
  const { jobs, client } = manager({ now: () => clock, client: mockedClient({ poll: async () => { throw Object.assign(new Error('secret URL'), { retryAfterMs: 9_000_000 }); } }) });
  const a = prepare(jobs); await jobs.submit(a.id);
  for (let n = 0; n < 8; n += 1) { await jobs.poll(a.id); clock = new Date(clock.getTime() + 601_000); }
  const before = client.calls.length;
  await jobs.recover();
  assert.equal(client.calls.length, before);
  assert.equal(jobs.get(a.id).operationName, op());
  assert.equal(jobs.get(a.id).pollFailures, 8);
  assert.equal(jobs.get(a.id).status, 'running');
});

test('completed import is needs-review and repeated polls do not duplicate candidates', async () => {
  let imports = 0;
  const { jobs } = manager({ client: mockedClient({ poll: async () => ({ done: true, videos: [{ mimeType: 'video/mp4' }] }) }),
    importOutput: async () => { imports += 1; return fakeCandidate; } });
  const a = prepare(jobs); await jobs.submit(a.id);
  assert.equal((await jobs.poll(a.id)).status, 'needs-review');
  await jobs.poll(a.id); await jobs.recover();
  assert.equal(imports, 1); assert.equal(jobs.get(a.id).candidate.id, fakeCandidate.id);
});

test('SQLite ledger persists attempts across separate store instances and refuses damaged spending evidence', async () => {
  const db = freshDb('veo-ledger');
  try {
    if (!db.get("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'veo_state'")) db.exec(VEO_SCHEMA_SQL);
    const store = createVeoStore(db);
    const client = mockedClient();
    const a = prepare(manager({ store, client }).jobs);
    const other = manager({ store: createVeoStore(db), client }).jobs;
    assert.equal(other.get(a.id).digest, a.digest);
    await other.submit(a.id);
    assert.equal(createVeoStore(db).read().attempts[a.id].operationName, op());
    db.run('UPDATE veo_state SET state_json = ? WHERE id = 1', '{damaged');
    assert.throws(() => createVeoStore(db).read(), /cannot be read/);
  } finally { db.close(); }
});

test('official client builds only the configured endpoint and never retries a generation POST', async () => {
  const calls = [];
  const client = createVeoClient({ project: INTENT.project, model: INTENT.model, now, getAccessToken: async () => 'fixture-token',
    fetchImpl: async (url, options) => { calls.push([url, options]); return new Response(JSON.stringify(options.body.includes('operationName') ? { name: op(), done: false } : { name: op() }), { headers: { 'content-type': 'application/json' } }); } });
  assert.deepEqual(await client.submit(INTENT), { operationName: op() });
  await client.poll(op());
  assert.equal(calls.length, 2); assert.match(calls[0][0], /^https:\/\/us-central1-aiplatform\.googleapis\.com\/v1\/projects\/creator-project\//);
  assert.match(calls[0][0], /:predictLongRunning$/); assert.match(calls[1][0], /:fetchPredictOperation$/);
  assert.equal(JSON.parse(calls[0][1].body).parameters.durationSeconds, 4);
  assert.equal(JSON.parse(calls[0][1].body).parameters.sampleCount, 1);
  assert.equal(JSON.parse(calls[0][1].body).parameters.storageUri, undefined);
  assert.equal(calls[0][1].redirect, 'error');
  await assert.rejects(client.poll('https://evil.example/operation'));
  assert.equal(calls.length, 2);
  const failed = createVeoClient({ project: INTENT.project, model: INTENT.model, now, getAccessToken: async () => 'fixture-token',
    fetchImpl: async () => { calls.push(['failed']); throw new Error('request secret'); } });
  await assert.rejects(failed.submit(INTENT), /could not be confirmed/);
  assert.equal(calls.filter(([u]) => u === 'failed').length, 1);
});

test('client refuses changed references before upload and rejects wrong MIME/oversized JSON response', async () => {
  let uploads = 0;
  const refBytes = Buffer.from('authorized image');
  const ref = { assetId: 'ref_1', sha256: sha256(refBytes), role: 'asset', mimeType: 'image/png', sizeBytes: refBytes.length };
  const client = createVeoClient({ project: INTENT.project, model: INTENT.model, now, getAccessToken: async () => 'fixture-token',
    loadReference: async () => Buffer.from('different image'), fetchImpl: async () => { uploads += 1; } });
  await assert.rejects(client.submit({ ...INTENT, durationSeconds: 8, references: [ref] }), /reference changed/);
  assert.equal(uploads, 0);
  for (const response of [ new Response('text', { headers: { 'content-type': 'text/html' } }),
    new Response('{}', { headers: { 'content-type': 'application/json', 'content-length': '999999999' } }) ]) {
    const bad = createVeoClient({ project: INTENT.project, model: INTENT.model, now, getAccessToken: async () => 'fixture-token', fetchImpl: async () => response });
    await assert.rejects(bad.submit(INTENT));
  }
});

function mp4Bytes() {
  const bytes = Buffer.alloc(128); bytes.writeUInt32BE(24, 0); bytes.write('ftyp', 4); bytes.write('isom', 8);
  bytes.writeUInt32BE(8, 24); bytes.write('moov', 28); bytes.writeUInt32BE(96, 32); bytes.write('mdat', 36); return bytes;
}
const meta = (patch = {}) => ({ format: { format_name: 'mov,mp4,m4a,3gp,3g2,mj2', duration: '4' },
  streams: [{ codec_type: 'video', width: 1280, height: 720, avg_frame_rate: '24/1' }], ...patch });
const importAttempt = { id: 'veo_fixture', operationName: op(), digest: H, intent: INTENT };

test('V-G6 import preserves bytes/watermark/provenance, probes before exposing and deduplicates by attempt/hash', async () => {
  const root = path.join(paths.data, 'veo-import-good');
  const bytes = mp4Bytes(); let probes = 0;
  const importer = createVeoImporter({ outputRoot: root, probeMedia: async (file) => { probes += 1; assert.ok(fs.existsSync(file)); return meta(); } });
  const video = { mimeType: 'video/mp4', bytesBase64Encoded: bytes.toString('base64') };
  const a = await importer({ attempt: importAttempt, video });
  const b = await importer({ attempt: importAttempt, video });
  assert.equal(a.id, b.id); assert.equal(a.sha256, sha256(bytes)); assert.equal(a.status, 'needs-review');
  assert.equal(a.generatedAudioMuted, true); assert.equal(a.provenance.watermarkPreserved, true);
  assert.deepEqual(fs.readFileSync(a.path), bytes); assert.equal(probes, 2);
  assert.deepEqual(fs.readdirSync(path.dirname(a.path)), ['candidate.mp4']);
  const changed = Buffer.from(bytes); changed[100] = 1;
  await assert.rejects(importer({ attempt: importAttempt, video: { ...video, bytesBase64Encoded: changed.toString('base64') } }), /different imported/);
});

test('V-G6 wrong MIME, overflow, truncated data, wrong duration/dimensions and model URLs never import', async () => {
  const root = path.join(paths.data, 'veo-import-bad');
  let reads = 0;
  const importer = createVeoImporter({ outputRoot: root, maxBytes: 1024, probeMedia: async () => meta(), readOwnedObject: async () => { reads += 1; return mp4Bytes(); } });
  const video = { mimeType: 'video/mp4', bytesBase64Encoded: mp4Bytes().toString('base64') };
  for (const patch of [ { mimeType: 'text/html' }, { bytesBase64Encoded: Buffer.alloc(2000).toString('base64') },
    { bytesBase64Encoded: '%%==' }, { bytesBase64Encoded: Buffer.from('short').toString('base64') },
    { bytesBase64Encoded: undefined, url: 'https://127.0.0.1/private' },
    { bytesBase64Encoded: undefined, gcsUri: 'gs://foreign-bucket/run/out.mp4' } ]) await assert.rejects(importer({ attempt: importAttempt, video: { ...video, ...patch } }));
  assert.equal(reads, 0);
  for (const badMeta of [meta({ format: { format_name: 'mp4', duration: '1' } }), meta({ streams: [{ codec_type: 'video', width: 1, height: 1, avg_frame_rate: '24/1' }] }),
    meta({ streams: [{ codec_type: 'video', width: 1280, height: 720, avg_frame_rate: '30/1' }] })]) {
    const bad = createVeoImporter({ outputRoot: root, probeMedia: async () => badMeta });
    await assert.rejects(bad({ attempt: importAttempt, video }));
    assert.equal(fs.existsSync(path.join(root, importAttempt.id, 'candidate.mp4')), false);
  }
});

function assemblyPlan() {
  const words = [ ['w0', 'hook', 0, 1], ['w1', 'scene', 1, 7], ['w2', 'scene', 7, 11], ['w3', 'demo', 11, 13] ]
    .map(([id, sceneId, start, end]) => ({ id, sceneId, text: `heard-${id}`, start, end }));
  const shot = (id, index, origin, duration, role, kind) => ({ id, sceneId: words[index].sceneId, sceneRole: role, purpose: `Show ${id}`, kind,
    anchor: { firstWordId: words[index].id, lastWordId: words[index].id, narrationHash: H },
    timeline: { start: words[index].start, end: words[index].end }, candidateId: `${id}_candidate`,
    candidates: [{ id: `${id}_candidate`, assetId: `${id}_asset`, sha256: H2, origin, durationSeconds: duration,
      fps: { num: origin === 'real' ? 30 : 24, den: 1 }, ...(origin === 'generated' ? { provider: 'google-cloud', nativeDurationSeconds: duration, label: 'AI-generated illustration' } : {}) }] });
  return { version: 1, fps: { num: 30000, den: 1001 }, narration: { assetId: 'continuous_voice', sha256: H, durationSeconds: 13, words },
    shots: [shot('opening', 0, 'real', 1, 'hook', 'presenter'), shot('six', 1, 'generated', 6, 'explanation', 'illustration'),
      shot('four', 2, 'generated', 4, 'explanation', 'illustration'), shot('proof', 3, 'real', 2, 'demo', 'demo')] };
}

test('E4 a 10s scene compiles from 6+4s clips, real opening/demo and one continuous narration with rational clocks', () => {
  const p = assemblyPlan(); const compiled = requireCompleteShotPlan(p);
  assert.equal(compiled.complete, true); assert.equal(compiled.clips.length, 4);
  assert.deepEqual(compiled.narration, { assetId: 'continuous_voice', sha256: H, sourceInSeconds: 0, sourceOutSeconds: 13,
    fromFrame: 0, toFrame: Math.round(13 * 30000 / 1001), playbackRate: 1 });
  assert.equal(compiled.clips[1].sourceMap.sourceOutSeconds, 6);
  assert.deepEqual(compiled.clips[0].sourceMap.sourceFps, { num: 30, den: 1 });
  assert.equal(compiled.clips[1].generatedAudioMuted, true); assert.equal(compiled.clips[0].fit, 'contain');
});

test('V-G4/7 missing coverage, generated proof/opening, short clips and unresolved anchors block complete assembly', () => {
  for (const mutate of [
    (p) => { p.shots[1].candidateId = null; },
    (p) => { p.shots[1].candidates[0].durationSeconds = 4; },
    (p) => { p.shots[3].candidates[0].origin = 'generated'; },
    (p) => { p.shots[0].candidates[0].origin = 'generated'; },
    (p) => { p.shots[1].anchor.firstWordId = 'missing'; },
    (p) => { p.shots[1].timeline.start = 2; },
  ]) {
    const p = assemblyPlan(); mutate(p);
    assert.equal(compileShotPlan(p).complete, false);
    assert.throws(() => requireCompleteShotPlan(p), /incomplete/);
  }
});

test('V-G7 replacing one shot leaves every other source and narration intact; retiming flags affected spans only', () => {
  const p = assemblyPlan();
  p.shots[1].candidates.push({ ...p.shots[1].candidates[0], id: 'alternate', assetId: 'alternate_asset' });
  const selected = replaceShotCandidate(p, 'six', 'alternate');
  assert.deepEqual(selected.narration, p.narration);
  assert.equal(selected.shots[1].candidateId, 'alternate'); assert.equal(selected.shots[2].candidateId, p.shots[2].candidateId);
  const changedVoice = { ...p.narration, sha256: H2, words: p.narration.words.map((w) => w.id === 'w1' ? { ...w, text: 'different speech' } : w) };
  const retimed = retimeShotPlan(p, changedVoice);
  assert.equal(retimed.shots[1].state, 'retime-needed'); assert.equal(retimed.shots[2].state, 'ready');
  assert.equal(retimed.shots[1].candidates[0].assetId, p.shots[1].candidates[0].assetId);
  assert.equal(p.narration.sha256, H, 'source project not mutated');
});

test('V-G6 truncated MP4 atoms and unowned object paths cannot reach the media probe', async () => {
  let probes = 0; let reads = 0;
  const importer = createVeoImporter({ outputRoot: path.join(paths.data, 'veo-container-controls'), probeMedia: async () => { probes += 1; return meta(); },
    allowedStoragePrefixes: ['gs://owned-bucket/approved-run/'], readOwnedObject: async () => { reads += 1; return mp4Bytes(); } });
  await assert.rejects(importer({ attempt: importAttempt, video: { mimeType: 'video/mp4', bytesBase64Encoded: mp4Bytes().subarray(0, 64).toString('base64') } }), /truncated/);
  for (const uri of ['gs://owned-bucket/approved-run/../private.mp4', 'gs://owned-bucket/other-run/out.mp4', 'https://storage.googleapis.com/owned-bucket/approved-run/out.mp4']) {
    await assert.rejects(importer({ attempt: importAttempt, video: { mimeType: 'video/mp4', gcsUri: uri } }));
  }
  assert.equal(probes, 0); assert.equal(reads, 0);
  const valid = await importer({ attempt: importAttempt, video: { mimeType: 'video/mp4', gcsUri: 'gs://owned-bucket/approved-run/out.mp4' } });
  assert.equal(valid.status, 'needs-review'); assert.equal(reads, 1); assert.equal(probes, 1);
});

test('a failed local import can be retried by polling the known operation without another generation', async () => {
  let imports = 0;
  const { jobs, client } = manager({ client: mockedClient({ poll: async () => ({ done: true, videos: [{ mimeType: 'video/mp4' }] }) }),
    importOutput: async () => { imports += 1; if (imports === 1) throw new Error('disk temporarily unavailable'); return fakeCandidate; } });
  const a = prepare(jobs); await jobs.submit(a.id);
  assert.equal((await jobs.poll(a.id)).status, 'failed');
  assert.equal((await jobs.retryImport(a.id)).status, 'needs-review');
  assert.deepEqual(client.calls.map(([kind]) => kind), ['submit', 'poll', 'poll']);
});

test('new words inserted between stable anchors flag that shot for retiming', () => {
  const p = assemblyPlan();
  p.shots[1].anchor.firstWordId = 'w1'; p.shots[1].anchor.lastWordId = 'w2';
  const next = { ...p.narration, sha256: H2, words: [...p.narration.words.slice(0, 2), { id: 'new-word', sceneId: 'scene', text: 'inserted', start: 6.5, end: 6.8 }, ...p.narration.words.slice(2)] };
  assert.equal(retimeShotPlan(p, next).shots[1].state, 'retime-needed');
});

test('E4 actual local MP4 assembly joins native6+4 shots, real proof and uninterrupted voice with captions/music', { skip: !ffmpegVersion() && 'FFmpeg is unavailable' }, async () => {
  const root = path.join(paths.data, 'veo-assembly-fixtures'); fs.mkdirSync(root);
  const p = assemblyPlan();
  const assets = new Map();
  for (const [index, s] of p.shots.entries()) {
    const c = s.candidates[0];
    const file = path.join(root, `${s.id}.mp4`);
    const rate = c.fps.num / c.fps.den;
    await ffmpeg(['-v', 'error', '-f', 'lavfi', '-i', `color=c=${['white', 'blue', 'green', 'yellow'][index]}:s=160x90:r=${rate}:d=${c.durationSeconds}`,
      '-an', '-c:v', 'libx264', '-threads', '2', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', file]);
    c.sha256 = await sha256File(file); assets.set(c.assetId, { path: file });
  }
  const voice = path.join(root, 'narration.wav'); const musicFile = path.join(root, 'music.wav');
  await ffmpeg(['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=13', '-c:a', 'pcm_s16le', voice]);
  await ffmpeg(['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=110:sample_rate=48000:duration=13', '-c:a', 'pcm_s16le', musicFile]);
  p.narration.sha256 = await sha256File(voice); assets.set(p.narration.assetId, { path: voice });
  for (const s of p.shots) s.anchor.narrationHash = p.narration.sha256;
  const musicHash = await sha256File(musicFile); assets.set('music', { path: musicFile });
  const before = await Promise.all([...assets].map(async ([id, a]) => [id, await sha256File(a.path)]));
  const outputDir = path.join(root, 'assembled');
  const result = await assembleShotVideo({ plan: p, resolveAsset: async (id) => assets.get(id), outputDir, settings: defaultSettings(), width: 108, height: 192,
    music: { assetId: 'music', sha256: musicHash, gain: 0.08, loop: false, duck: true } });
  assert.equal(result.status, 'needs-review');
  const final = await probeMp4(result.videoPath);
  assert.equal(final.streams.filter((s) => s.codec_type === 'video').length, 1);
  assert.equal(final.streams.filter((s) => s.codec_type === 'audio').length, 1);
  assert.ok(Math.abs(Number(final.format.duration) - 13) <= 0.1);
  assert.equal(fs.existsSync(result.srtPath), true); assert.equal(fs.existsSync(result.vttPath), true);
  assert.equal(fs.existsSync(path.join(outputDir,'fonts','InstrumentSerif_400Italic.ttf')),true);
  const manifest = JSON.parse(fs.readFileSync(result.manifestPath, 'utf8'));
  assert.equal(manifest.clips.length, 4); assert.equal(manifest.narration.playbackRate, 1); assert.equal(manifest.creatorReviewRequired, true);
  assert.match(fs.readFileSync(path.join(outputDir, 'captions.ass'), 'utf8'), /AI-generated illustration/);
  assert.deepEqual(await Promise.all([...assets].map(async ([id, a]) => [id, await sha256File(a.path)])), before);
});

test('V-G6 real synthetic native MP4 passes the default protocol-restricted importer', { skip: !ffmpegVersion() && 'FFmpeg is unavailable' }, async () => {
  const file = path.join(paths.data, 'veo-real-synthetic.mp4');
  await ffmpeg(['-v', 'error', '-f', 'lavfi', '-i', 'color=c=white:s=1280x720:r=24:d=4', '-an', '-c:v', 'libx264', '-threads', '2', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', file]);
  const sourceHash = await sha256File(file);
  const importer = createVeoImporter({ outputRoot: path.join(paths.data, 'veo-real-import') });
  const imported = await importer({ attempt: { ...importAttempt, id: 'veo_realfixture' },
    video: { mimeType: 'video/mp4', bytesBase64Encoded: fs.readFileSync(file).toString('base64') } });
  assert.equal(imported.sha256, sourceHash); assert.equal(imported.duration, 4); assert.equal(imported.width, 1280);
  assert.equal(imported.status, 'needs-review'); assert.equal(await sha256File(file), sourceHash);
});
