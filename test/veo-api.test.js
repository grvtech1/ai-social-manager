import './env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { addVersion, createContentItem, currentVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { createRouter, fail } from '../src/web/http.js';
import { registerVeo } from '../src/web/api-veo.js';
import { createVeoRuntime } from '../src/cloud/veo/runtime.js';
import { createVeoStore } from '../src/cloud/veo/store.js';
import { recoverExpiredLeases, NON_IDEMPOTENT } from '../src/jobs/queue.js';
import { sha256, sha256File } from '../src/core/util.js';
import { ffmpeg, ffmpegVersion } from '../src/media/ffmpeg.js';
import { withJobContext } from '../src/core/job-context.js';

const WHEN = '2026-10-27T06:00:00.000Z';
const now = () => new Date(WHEN);
const evidence = { verifiedAt: '2026-10-27T05:00:00Z', expiresAt: '2026-10-27T18:00:00Z', evidenceId: 'fixture-account-evidence' };
function setup() {
  return { enabled: true, project: 'creator-project', region: 'us-central1', models: ['veo-3.1-generate-001'], budgetMicros: 1_000_000,
    accessEvidence: { ...evidence, project: 'creator-project', region: 'us-central1', models: ['veo-3.1-generate-001'] },
    billingEvidence: { ...evidence, project: 'creator-project', zeroCashLiabilityVerified: true, availableMicros: 1_000_000 },
    price: { ...evidence, model: 'veo-3.1-generate-001', resolution: '720p', generateAudio: false, currency: 'USD', unit: 'second', microsPerSecond: 10_000 } };
}
function addAsset(db, contentId, id, { kind = 'audio_narration', bytes = Buffer.from('fixture-own-voice'), privacy = 1 } = {}) {
  fs.mkdirSync(paths.uploads, { recursive: true });
  const file = path.join(paths.uploads, `${contentId}-${id}.bin`);
  fs.writeFileSync(file, bytes);
  db.run(`INSERT INTO assets (id,kind,path,sha256,origin,usage_rights,privacy_checked,content_id,created_at)
    VALUES (?,?,?,?, 'user_upload','owned',?,?,?)`, id, kind, file, sha256(bytes), privacy, contentId, WHEN);
  return { id, path: file, sha256: sha256(bytes) };
}
function fixture({ disabled = false, fetchImpl, assemble, resolveToken } = {}) {
  const db = freshDb('veo-api'); const settings = settingsFor(db);
  const item = createContentItem(db, { title: 'Workflow vs agent', series: 'ai-in-30', pillar: 'tutorial' });
  const version = addVersion(db, item.id, packageFromIdea(getIdea('agents-explained'), settings), { createdBy: 'test' });
  const scene = version.package.scenes.find((s, i) => i > 0 && !['hook', 'demo'].includes(s.role));
  const voice = addAsset(db, item.id, 'ast_voice');
  const calls = []; let authCalls = 0;
  const configuration = setup();
  const operationName = `projects/creator-project/locations/us-central1/publishers/google/models/veo-3.1-generate-001/operations/fixture-one`;
  const runtime = createVeoRuntime({ db, getSettings: () => settings, now, ...(disabled ? {} : {
    getConfiguration: () => configuration, getAccessToken: async () => { authCalls += 1; return resolveToken ? resolveToken() : 'fixture-token'; },
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      if (fetchImpl) return fetchImpl(url, options);
      return new Response(JSON.stringify(url.endsWith(':predictLongRunning') ? { name: operationName } : { name: operationName, done: false }), { headers: { 'content-type': 'application/json' } });
    },
  }), ...(assemble ? { assemble } : {}) });
  const router = createRouter(); registerVeo(router, { db, getSettings: () => settings, veoRuntime: runtime });
  const intent = { contentId: item.id, contentVersionId: version.id, shotId: 'mechanism-shot-1', shotRevision: 1, narrationHash: voice.sha256,
    project: 'creator-project', region: 'us-central1', model: 'veo-3.1-generate-001', prompt: 'Paper permission cards move along a clean wooden desk, no dialogue.',
    durationSeconds: 4, sampleCount: 1, aspectRatio: '16:9', resolution: '720p', generateAudio: false, references: [] };
  const body = { intent, sceneId: scene.id, narrationAssetId: voice.id };
  const readiness = runtime.readiness(item.id, body);
  const consent = { digest: readiness.digest, approvedBy: 'creator', authorizationId: 'bounded-fixture-1', approvedAt: WHEN,
    expiresAt: '2026-10-27T18:00:00Z', maxCostMicros: readiness.estimate?.maxCostMicros ?? 0,
    mediaAssetIds: [], provider: 'google-cloud', retentionAcknowledged: true };
  return { db, settings, item, version, scene, voice, intent, body: { ...body, consent }, runtime, router, configuration, calls, operationName, authCalls: () => authCalls };
}
async function request(router, method, url, body = {}, viaPhone = false) {
  const req = Readable.from(method === 'GET' ? [] : [Buffer.from(JSON.stringify(body))]);
  Object.assign(req, { method, url, viaPhone, headers: { 'content-type': 'application/json' } });
  const match = router.match(method, url);
  assert.ok(match, `registered route ${method} ${url}`);
  let status; let result;
  const res = { writeHead: (s) => { status = s; }, end: (b) => { result = JSON.parse(String(b)); } };
  try { await match.handler(req, res, match.params, new URL(url, 'http://127.0.0.1')); } catch (err) { fail(res, err); }
  return { status, ...result };
}
const root = (f) => `/api/content/${f.item.id}/veo`;

test('default status is disabled, exposes capabilities/Flow fallback and reads no secrets or accounts', async () => {
  const f = fixture({ disabled: true });
  try {
    const r = await request(f.router, 'GET', root(f));
    assert.equal(r.status, 200); assert.equal(r.data.enabled, false); assert.equal(r.data.configured, false); assert.equal(r.data.setupRequired, true);
    assert.match(r.data.reasons[0].message, /Flow import/);
    assert.deepEqual(r.data.capabilities.durations, [4, 6, 8]);
    const post = await request(f.router, 'POST', `${root(f)}/prepare`, f.body);
    assert.equal(post.status, 412); assert.equal(f.calls.length, 0); assert.equal(f.authCalls(), 0);
    assert.equal(f.db.all('SELECT * FROM jobs').length, 0);
  } finally { f.db.close(); }
});

test('all Veo mutations explicitly reject phone requests before parsing/queueing', async () => {
  const f = fixture();
  try {
    for (const suffix of ['readiness', 'prepare', 'assemble', 'attempts/veo_fake/submit', 'attempts/veo_fake/poll', 'attempts/veo_fake/retry-import', 'attempts/veo_fake/cancel']) {
      const r = await request(f.router, 'POST', `${root(f)}/${suffix}`, {}, true);
      assert.equal(r.status, 403, suffix); assert.equal(r.error.code, 'laptop_only');
    }
    assert.equal(f.calls.length, 0); assert.equal(f.db.all('SELECT * FROM jobs').length, 0);
  } finally { f.db.close(); }
});

test('HTTP inputs cannot enable provider, inject account evidence, redirect endpoints or create unbounded output counts', async () => {
  const f = fixture({ disabled: true });
  try {
    for (const injected of [{ enabled: true }, { config: setup() }, { price: setup().price }, { accessEvidence: setup().accessEvidence }]) {
      const r = await request(f.router, 'POST', `${root(f)}/prepare`, { ...f.body, ...injected });
      assert.equal(r.status, 422);
    }
    const invalid = await request(f.router, 'POST', `${root(f)}/readiness`, { ...f.body, intent: { ...f.intent, url: 'https://evil.example', sampleCount: 10 } });
    assert.equal(invalid.data.ready, false); assert.equal(f.calls.length, 0);
  } finally { f.db.close(); }
});

test('preflight is offline; prepare reserves and enqueues exactly one nonrepeating one-attempt submission', async () => {
  const f = fixture();
  try {
    const ready = await request(f.router, 'POST', `${root(f)}/readiness`, f.body);
    assert.equal(ready.data.ready, true); assert.equal(ready.data.estimate.maxCostMicros, 40_000); assert.equal(f.calls.length, 0); assert.equal(f.authCalls(), 0);
    const one = await request(f.router, 'POST', `${root(f)}/prepare`, f.body);
    const two = await request(f.router, 'POST', `${root(f)}/prepare`, f.body);
    assert.equal(one.status, 202); assert.equal(two.status, 202);
    assert.equal(one.data.attempt.id, two.data.attempt.id); assert.equal(one.data.job.id, two.data.job.id);
    assert.equal(one.data.job.type, 'veo.submit'); assert.equal(one.data.job.max_attempts, 1);
    assert.equal(f.db.all('SELECT * FROM jobs').length, 1); assert.equal(f.calls.length, 0);
    const again = await request(f.router, 'POST', `${root(f)}/attempts/${one.data.attempt.id}/submit`);
    assert.equal(again.data.job.id, one.data.job.id);
    assert.equal(createVeoStore(f.db).read().attempts[one.data.attempt.id].reservation.status, 'reserved');
  } finally { f.db.close(); }
});

test('current version, own narration, hook/demo protection and owned input hashes gate prepare', async () => {
  const f = fixture();
  try {
    const other = createContentItem(f.db, { title: 'Other', series: 'ai-in-30', pillar: 'tutorial' });
    addAsset(f.db, other.id, 'foreign_voice');
    for (const body of [ { ...f.body, sceneId: f.version.package.scenes[0].id }, { ...f.body, narrationAssetId: 'foreign_voice' },
      { ...f.body, intent: { ...f.intent, contentId: other.id } }, { ...f.body, intent: { ...f.intent, contentVersionId: 'ver_old' } } ]) {
      const r = await request(f.router, 'POST', `${root(f)}/readiness`, body); assert.equal(r.data.ready, false);
    }
    fs.appendFileSync(f.voice.path, 'changed');
    const changed = await request(f.router, 'POST', `${root(f)}/prepare`, f.body);
    assert.equal(changed.status, 409); assert.equal(f.db.all('SELECT * FROM jobs').length, 0); assert.equal(f.calls.length, 0);
  } finally { f.db.close(); }
});

test('reference privacy and rights are checked locally before any media upload', async () => {
  const f = fixture();
  try {
    const bytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]);
    const a = addAsset(f.db, f.item.id, 'reference_image', { kind: 'image', bytes, privacy: 0 });
    const body = { ...f.body, intent: { ...f.intent, durationSeconds: 8, references: [{ assetId: a.id, sha256: a.sha256, role: 'asset', mimeType: 'image/png', sizeBytes: bytes.length }] } };
    assert.equal(f.runtime.readiness(f.item.id, body).ready, false);
    assert.equal(f.calls.length, 0); assert.equal(f.authCalls(), 0);
  } finally { f.db.close(); }
});

test('worker submission persists operation then schedules safe poll; duplicate handler never POSTs twice', async () => {
  const f = fixture();
  try {
    const p = await f.runtime.prepare(f.item.id, f.body);
    const result = await f.runtime.handlers['veo.submit'](p.job.payload);
    assert.equal(result.status, 'running'); assert.equal(result.remoteOperationKnown, true);
    assert.equal(f.calls.length, 1); assert.equal(f.authCalls(), 1);
    await f.runtime.handlers['veo.submit'](p.job.payload);
    assert.equal(f.calls.length, 1);
    const poll = f.db.get("SELECT * FROM jobs WHERE type = 'veo.poll'");
    assert.ok(poll); assert.equal(JSON.parse(poll.payload_json).attemptId, p.attempt.id);
    assert.equal(createVeoStore(f.db).read().attempts[p.attempt.id].operationName, f.operationName);
    assert.ok(!JSON.stringify(result).includes('fixture-token'));
  } finally { f.db.close(); }
});

test('cross-content attempt submit/poll/retry/cancel cannot act on another video', async () => {
  const f = fixture();
  try {
    const p = await f.runtime.prepare(f.item.id, f.body);
    const other = createContentItem(f.db, { title: 'Other', series: 'ai-in-30', pillar: 'tutorial' });
    for (const action of ['submit', 'poll', 'retry-import', 'cancel']) {
      const r = await request(f.router, 'POST', `/api/content/${other.id}/veo/attempts/${p.attempt.id}/${action}`);
      assert.equal(r.status, 404, action);
    }
    assert.equal(f.calls.length, 0);
  } finally { f.db.close(); }
});

test('queued cancellation releases the reservation and cancels the durable submit job', async () => {
  const f = fixture();
  try {
    const p = await f.runtime.prepare(f.item.id, f.body);
    const cancelled = f.runtime.cancel(f.item.id, p.attempt.id);
    assert.equal(cancelled.status, 'cancelled'); assert.equal(cancelled.reservation.status, 'released');
    assert.equal(f.db.get('SELECT status FROM jobs WHERE id = ?', p.job.id).status, 'cancelled');
    await f.runtime.handlers['veo.submit'](p.job.payload);
    assert.equal(f.calls.length, 0);
  } finally { f.db.close(); }
});

test('outer queue interruption before inner submit transition conservatively reconciles a still-queued ledger', async () => {
  const f = fixture();
  const previouslyProtected = NON_IDEMPOTENT.has('veo.submit'); NON_IDEMPOTENT.add('veo.submit');
  try {
    const p = await f.runtime.prepare(f.item.id, f.body);
    f.db.run("UPDATE jobs SET status='running', attempts=1, lease_expires_at=? WHERE id=?", '2026-10-27T05:00:00Z', p.job.id);
    const recovered = recoverExpiredLeases(f.db, now());
    assert.equal(recovered.needsReconciliation.length, 1);
    await f.runtime.recover({ queueJobs: recovered.needsReconciliation, poll: false });
    const attempt = createVeoStore(f.db).read().attempts[p.attempt.id];
    assert.equal(attempt.status, 'needs-reconciliation'); assert.equal(attempt.reservation.status, 'held');
    await f.runtime.handlers['veo.submit'](p.job.payload);
    await f.runtime.recover({ poll: false });
    assert.equal(f.calls.length, 0); assert.equal(f.authCalls(), 0);
  } finally { if (!previouslyProtected) NON_IDEMPOTENT.delete('veo.submit'); f.db.close(); }
});

test('known-operation recovery schedules reads without network and never recreates generation', async () => {
  const f = fixture();
  try {
    const p = await f.runtime.prepare(f.item.id, f.body);
    await f.runtime.handlers['veo.submit'](p.job.payload);
    const count = f.calls.length;
    f.db.run("UPDATE jobs SET status='failed', attempts=1 WHERE id=?", p.job.id);
    await f.runtime.recover({ queueJobs: [p.job], poll: true });
    assert.equal(f.calls.length, count);
    assert.equal(createVeoStore(f.db).read().attempts[p.attempt.id].status, 'running');
    assert.equal(f.db.all("SELECT * FROM jobs WHERE type='veo.submit'").length, 1);
    assert.equal(f.db.all("SELECT * FROM jobs WHERE type='veo.poll'").length, 1);
  } finally { f.db.close(); }
});

function assemblyBody(f) {
  const video = addAsset(f.db, f.item.id, 'real_video', { kind: 'screen_recording', bytes: Buffer.from('real clip fixture') });
  return { versionId: f.version.id, plan: { version: 1, fps: { num: 30, den: 1 }, narration: { assetId: f.voice.id, sha256: f.voice.sha256, durationSeconds: 4,
    words: [{ id: 'word_1', sceneId: f.version.package.scenes[0].id, text: 'Useful', start: 0, end: 4 }] },
    shots: [{ id: 'opening', sceneId: f.version.package.scenes[0].id, sceneRole: 'hook', purpose: 'Real opening', kind: 'presenter',
      anchor: { firstWordId: 'word_1', lastWordId: 'word_1', narrationHash: f.voice.sha256 }, candidateId: 'candidate_real',
      candidates: [{ id: 'candidate_real', assetId: video.id, sha256: video.sha256, origin: 'real', durationSeconds: 4, fps: { num: 30, den: 1 } }] }] } };
}

test('direct assembly cannot disguise avatars or generated derivatives as real proof',()=>{
  const f=fixture({disabled:true});
  try{for(const kind of ['avatar_video','edited_video']){
    const body=assemblyBody(f);const candidate=body.plan.shots[0].candidates[0];
    f.db.run('UPDATE assets SET kind=?,illustrative=1 WHERE id=?',kind,candidate.assetId);
    assert.throws(()=>f.runtime.queueAssembly(f.item.id,body),/cannot be relabelled/);
    f.db.run('DELETE FROM assets WHERE id=?',candidate.assetId);
  }}finally{f.db.close();}
});

test('direct assembly cannot hide an AI clip label behind the motion origin',()=>{
  const f=fixture({disabled:true});
  try{const body=assemblyBody(f);const candidate=body.plan.shots[0].candidates[0];f.db.run("UPDATE assets SET kind='ai_video' WHERE id=?",candidate.assetId);candidate.origin='motion';assert.throws(()=>f.runtime.queueAssembly(f.item.id,body),/cannot be relabelled/);}finally{f.db.close();}
});

test('shot assembly snapshots applied per-video captions rather than silently using Setup',()=>{
  const f=fixture({disabled:true});
  try{const body=assemblyBody(f);const edited=addVersion(f.db,f.item.id,{...f.version.package,cardStyle:'pink',editSettings:{captions:{style:'kinetic',fontSize:64,position:{x:0.4,y:0.7,scale:1},cues:[{start:0,end:4,text:'Applied caption'}]}}},{createdBy:'test'});body.versionId=edited.id;
    const queued=f.runtime.queueAssembly(f.item.id,body);
    assert.equal(queued.job.payload.snapshot.settings.production.captions.style,'kinetic');assert.equal(queued.job.payload.snapshot.settings.production.captions.fontSize,64);
    assert.equal(queued.job.payload.snapshot.captions[0].text,'Applied caption');
    assert.equal(queued.job.payload.snapshot.settings.brand.cardStyleResolved,'pink');
  }finally{f.db.close();}
});

test('shared music is allowed only for the music track in an applied shot assembly',async()=>{
  let resolved=false;
  const f=fixture({disabled:true,assemble:async({resolveAsset,music,outputDir})=>{
    const source=await resolveAsset(music.assetId);resolved=source.kind==='music'&&source.content_id===null;
    fs.mkdirSync(outputDir,{recursive:true});const videoPath=path.join(outputDir,'master.mp4');fs.writeFileSync(videoPath,'assembled fixture');return {status:'needs-review',videoPath,sha256:await sha256File(videoPath),srtPath:null,vttPath:null,manifestPath:null,fingerprint:'e'.repeat(64)};
  }});
  try{const music=addAsset(f.db,f.item.id,'shared_music',{kind:'music'});f.db.run('UPDATE assets SET content_id=NULL WHERE id=?',music.id);
    const edited=addVersion(f.db,f.item.id,{...f.version.package,editSettings:{music:{enabled:true,assetId:music.id,volumeDb:-24}}},{createdBy:'test'});
    const body=assemblyBody(f);body.versionId=edited.id;const queued=f.runtime.queueAssembly(f.item.id,body);
    assert.equal(queued.job.payload.snapshot.music.assetId,music.id);await f.runtime.handlers['veo.assemble'](queued.job.payload);assert.equal(resolved,true);
    body.plan.narration.assetId=music.id;body.plan.narration.sha256=music.sha256;assert.throws(()=>f.runtime.queueAssembly(f.item.id,body),/Media asset of this video/);
  }finally{f.db.close();}
});

test('local assembly is queued as an explicit derivative; it neither generates nor borrows version approval', async () => {
  let assemblies = 0;
  const f = fixture({ disabled: true, assemble: async ({ outputDir }) => {
    assemblies += 1; fs.mkdirSync(outputDir, { recursive: true });
    const videoPath = path.join(outputDir, 'master.mp4'); fs.writeFileSync(videoPath, 'fixture encoded MP4');
    const srtPath = path.join(outputDir, 'captions.srt'); fs.writeFileSync(srtPath, 'fixture subtitles');
    return { status: 'needs-review', videoPath, sha256: await sha256File(videoPath), srtPath, vttPath: null, manifestPath: path.join(outputDir, 'assembly.json'), fingerprint: 'f'.repeat(64) };
  } });
  try {
    const body = assemblyBody(f);
    const queued = await request(f.router, 'POST', `${root(f)}/assemble`, body);
    assert.equal(queued.status, 202); assert.equal(queued.data.masterFiled, false); assert.equal(f.calls.length, 0);
    const job = queued.data.job;
    const result = await f.runtime.handlers['veo.assemble'](job.payload);
    assert.equal(result.masterFiled, false); assert.equal(result.kind, 'needs-review-derivative'); assert.equal(result.status, 'needs-review');
    assert.equal(assemblies, 1);
    const again = await f.runtime.handlers['veo.assemble'](job.payload);
    assert.equal(again.assetId, result.assetId); assert.equal(assemblies, 1);
    assert.equal(f.db.all('SELECT * FROM renders').length, 0); assert.equal(f.db.all('SELECT * FROM approvals').length, 0);
    assert.equal(currentVersion(f.db, f.item.id).id, f.version.id);
    const asset = f.db.get('SELECT * FROM assets WHERE id=?', result.assetId);
    assert.equal(asset.usage_rights, 'unknown'); assert.equal(asset.privacy_checked, 0);
    assert.ok(!JSON.stringify(job.payload).includes('apiKey'));
  } finally { f.db.close(); }
});

test('assembly rejects foreign media, stale versions, incomplete coverage and generated-as-real labels before queue', async () => {
  const f = fixture({ disabled: true });
  try {
    const body = assemblyBody(f);
    for (const alter of [
      (b) => { b.versionId = 'ver_old'; },
      (b) => { b.plan.shots[0].candidates[0].assetId = 'unknown_asset'; },
      (b) => { b.plan.shots[0].candidateId = null; },
      (b) => { b.narrationGain = 10; },
    ]) {
      const b = structuredClone(body); alter(b);
      assert.notEqual((await request(f.router, 'POST', `${root(f)}/assemble`, b)).status, 202);
    }
    f.db.run("UPDATE assets SET kind='ai_video' WHERE id='real_video'");
    const generated = await request(f.router, 'POST', `${root(f)}/assemble`, body);
    assert.equal(generated.status, 422); assert.equal(f.db.all('SELECT * FROM jobs').length, 0);
  } finally { f.db.close(); }
});

test('assembly source version changed while encoding is retained as unfiled output, never approved/current', async () => {
  let f;
  f = fixture({ disabled: true, assemble: async ({ outputDir }) => {
    fs.mkdirSync(outputDir, { recursive: true }); const videoPath = path.join(outputDir, 'master.mp4'); fs.writeFileSync(videoPath, 'encoded');
    addVersion(f.db, f.item.id, f.version.package, { createdBy: 'test', note: 'changed meanwhile' });
    return { status: 'needs-review', videoPath, sha256: await sha256File(videoPath), fingerprint: 'f'.repeat(64) };
  } });
  try {
    const queued = f.runtime.queueAssembly(f.item.id, assemblyBody(f));
    await assert.rejects(f.runtime.handlers['veo.assemble'](queued.job.payload), /version changed/);
    assert.equal(f.db.all("SELECT * FROM assets WHERE kind='edited_video'").length, 0);
    assert.equal(f.db.all('SELECT * FROM renders').length, 0); assert.equal(f.db.all('SELECT * FROM approvals').length, 0);
  } finally { f.db.close(); }
});

test('known-operation polling imports a verified synthetic clip once and returns a labelled review candidate', { skip: !ffmpegVersion() && 'FFmpeg unavailable' }, async () => {
  let videoBytes; let operationName;
  const f = fixture({ fetchImpl: async (url) => new Response(JSON.stringify(url.endsWith(':predictLongRunning') ? { name: operationName } : {
    name: operationName, done: true, response: { videos: [{ mimeType: 'video/mp4', bytesBase64Encoded: videoBytes.toString('base64') }] },
  }), { headers: { 'content-type': 'application/json' } }) });
  try {
    operationName = f.operationName;
    const file = path.join(paths.data, 'runtime-synthetic.mp4');
    await ffmpeg(['-v','error','-f','lavfi','-i','color=c=white:s=1280x720:r=24:d=4','-an','-c:v','libx264','-threads','2','-preset','ultrafast','-pix_fmt','yuv420p',file]);
    videoBytes = fs.readFileSync(file);
    const p = await f.runtime.prepare(f.item.id, f.body);
    await f.runtime.handlers['veo.submit'](p.job.payload);
    // A safe explicit poll honors the persisted schedule. Move only this test attempt's due time.
    createVeoStore(f.db).transaction((s) => { s.attempts[p.attempt.id].nextPollAt = WHEN; });
    const imported = await f.runtime.handlers['veo.poll']({ contentId: f.item.id, attemptId: p.attempt.id });
    assert.equal(imported.status, 'needs-review'); assert.match(imported.candidate.label, /AI-generated/); assert.ok(imported.candidate.url.startsWith('/files/media/'));
    await f.runtime.handlers['veo.poll']({ contentId: f.item.id, attemptId: p.attempt.id });
    assert.equal(f.calls.filter((x) => x.url.endsWith(':predictLongRunning')).length, 1);
    assert.equal(f.db.all("SELECT * FROM assets WHERE origin='google-cloud'").length, 1);
    assert.equal(f.db.all('SELECT * FROM renders').length, 0);
    assert.equal(f.db.get("SELECT privacy_checked FROM assets WHERE origin='google-cloud'").privacy_checked, 0);
  } finally { f.db.close(); }
});

test('a second authorized shot yields the worker until the first remote operation completes', async () => {
  const f = fixture();
  try {
    const first = await f.runtime.prepare(f.item.id, f.body);
    await f.runtime.handlers['veo.submit'](first.job.payload);
    const secondBody = structuredClone(f.body); secondBody.intent.shotId = 'mechanism-shot-2';
    const ready = f.runtime.readiness(f.item.id, secondBody);
    secondBody.consent.digest = ready.digest; secondBody.consent.authorizationId = 'bounded-fixture-2';
    const second = await f.runtime.prepare(f.item.id, secondBody);
    const wait = await f.runtime.handlers['veo.submit'](second.job.payload, { job: { id: second.job.id } });
    assert.equal(wait.waitingForAttemptId, first.attempt.id); assert.equal(wait.job.type, 'veo.submit'); assert.equal(wait.job.max_attempts, 1);
    assert.equal(wait.attempt.status, 'queued'); assert.equal(f.calls.length, 1);
    f.runtime.cancel(f.item.id, second.attempt.id);
    assert.equal(f.db.get('SELECT status FROM jobs WHERE id=?', wait.job.id).status, 'cancelled');
  } finally { f.db.close(); }
});

test('a normal local preflight rejection releases an unsubmitted reservation instead of fabricating remote uncertainty', async () => {
  const f = fixture();
  try {
    const p = await f.runtime.prepare(f.item.id, f.body);
    fs.appendFileSync(f.voice.path, 'changed after authorization');
    await assert.rejects(f.runtime.handlers['veo.submit'](p.job.payload), /source changed/);
    const a = createVeoStore(f.db).read().attempts[p.attempt.id];
    assert.equal(a.status, 'failed'); assert.equal(a.reservation.status, 'released'); assert.equal(a.lastError.code, 'local_preflight_failed');
    f.db.run("UPDATE jobs SET status='failed', attempts=1 WHERE id=?", p.job.id);
    await f.runtime.recover({ poll: false });
    assert.equal(createVeoStore(f.db).read().attempts[p.attempt.id].status, 'failed'); assert.equal(f.calls.length, 0);
  } finally { f.db.close(); }
});

test('lost worker authority fences the provider POST even if backend token resolution completes later', async () => {
  const scope = { signal: new AbortController().signal, active: true, ownsLease: () => true };
  const f = fixture({ resolveToken: async () => { await Promise.resolve(); scope.active = false; return 'fixture-token'; } });
  try {
    const p = await f.runtime.prepare(f.item.id, f.body);
    await assert.rejects(withJobContext(scope, () => f.runtime.handlers['veo.submit'](p.job.payload)));
    assert.equal(f.calls.length, 0); assert.equal(f.authCalls(), 1);
    assert.equal(createVeoStore(f.db).read().attempts[p.attempt.id].status, 'submitting');
  } finally { f.db.close(); }
});
