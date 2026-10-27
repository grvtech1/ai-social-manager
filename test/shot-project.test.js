import './env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { createContentItem, addVersion, currentVersion } from '../src/content/store.js';
import { getShotProject, startShotProject, commandShotProject, assembleShotProject } from '../src/content/shot-project.js';
import { compileShotPlan } from '../src/content/shot-plan.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { speechText } from '../src/media/tts.js';
import { sha256, sha256File } from '../src/core/util.js';
import { ffmpeg, ffmpegVersion } from '../src/media/ffmpeg.js';
import { createRouter, fail } from '../src/web/http.js';
import { registerShotProject } from '../src/web/api-shot-project.js';
import { createVeoRuntime } from '../src/cloud/veo/runtime.js';
import { openDatabase } from '../src/db/database.js';

const voiceInspect = async () => ({ format: { duration: '15' }, streams: [{ codec_type: 'audio' }] });
const clipInspect = (duration) => async () => ({ format: { duration: String(duration), format_name: 'mp4' }, streams: [{ codec_type: 'video', width: 1280, height: 720, avg_frame_rate: '24/1' }] });
function fixture() {
  const db = freshDb('shot-project'); const settings = settingsFor(db);
  const item = createContentItem(db, { title: 'Story', series: 'ai-in-30', pillar: 'tutorial' });
  const base = packageFromIdea(getIdea('agents-explained'), settings);
  const pkg = { ...base, scenes: base.scenes.slice(0, 3).map((s, i) => ({ ...s, role: ['hook', 'explanation', 'demo'][i], narration: ['A real opening tells you the useful outcome.', 'Permission cards show exactly how the action changes.', 'This real screen demonstrates the promised result.'][i] })) };
  const version = addVersion(db, item.id, pkg, { createdBy: 'test' });
  const sceneIds = version.package.scenes.map((s) => s.id);
  const scenes = sceneIds.map((id, i) => ({ id, start: [0, 2, 12][i], end: [1.8, 11.8, 14.8][i] }));
  const words = Object.fromEntries(sceneIds.map((id, i) => [id, (i === 1 ? [2.1,3.2,4.3,5.4,6.5,7.6,8.7,9.8,10.9,11.5] : i === 0 ? [0.1,0.8,1.4] : [12.1,13,14.2]).map((start, wi) => ({ text: `word${wi}`, start, end: start + 0.2 }))]));
  const meta = { scenes, words, versionId: version.id, narrationFingerprint: sha256(version.package.scenes.map((s) => speechText(s.narration)).join('\n')) };
  const voice = addAsset(db, item.id, 'voice_1', { kind: 'voice_narration', meta });
  return { db, settings, item, version, sceneIds, meta, voice };
}
function addAsset(db, contentId, id, { kind = 'screen_recording', meta = {}, origin = 'user_upload', bytes = Buffer.from(`owned fixture ${id}`), illustrative = 0 } = {}) {
  fs.mkdirSync(paths.uploads, { recursive: true });
  const file = path.join(paths.uploads, `${contentId}-${id}.bin`); fs.writeFileSync(file, bytes);
  const digest = sha256(bytes);
  db.run(`INSERT INTO assets(id,kind,path,original_name,sha256,origin,usage_rights,privacy_checked,illustrative,content_id,created_at,meta_json)
    VALUES(?,?,?,?,?,?,'owned',1,?,?,?,?)`, id, kind, file, id, digest, origin, illustrative, contentId, new Date().toISOString(), JSON.stringify(meta));
  return { id, path: file, sha256: digest };
}
const start = (f, rev = 0) => startShotProject(f.db, f.item.id, { versionId: f.version.id, narrationAssetId: f.voice.id, rev }, { inspect: voiceInspect });
const command = (f, project, value, duration = 30) => commandShotProject(f.db, f.item.id, { rev: project.rev, command: value }, { inspect: clipInspect(duration) });
const choose = (f, project, shot, asset, duration, sourceIn = 0) => command(f, project, { type: 'shot.select', shotId: shot.id, assetId: asset.id, sourceIn }, duration);

test('voice-first start persists measured scene/word clocks, room gaps and final decay without editing media or queuing renders', async () => {
  const f = fixture();
  try {
    const empty = getShotProject(f.db, f.item.id);
    assert.equal(empty.plan, null); assert.equal(empty.narrations[0].blocked, null);
    const project = await start(f);
    assert.equal(project.rev, 1); assert.equal(project.plan.shots.length, 3);
    assert.deepEqual(project.plan.shots.map((s) => s.timeline), [{ start: 0, end: 2 }, { start: 2, end: 12 }, { start: 12, end: 15 }]);
    assert.equal(project.plan.narration.durationSeconds, 15); assert.ok(Math.abs(project.plan.narration.words.at(-1).end - 14.4) < 1e-9);
    assert.equal(project.complete, false); assert.ok(project.issues.some((i) => i.code === 'missing_visual'));
    assert.equal(f.db.all('SELECT * FROM jobs').length, 0); assert.equal(f.db.all('SELECT * FROM content_versions').length, 1);
    assert.equal(await sha256File(f.voice.path), f.voice.sha256);
    const file = f.db.get('PRAGMA database_list').file;
    f.db.close(); f.db = openDatabase(file);
    assert.deepEqual(getShotProject(f.db, f.item.id).plan, project.plan);
    assert.ok(!JSON.stringify(getShotProject(f.db, f.item.id)).includes(paths.uploads));
  } finally { f.db.close(); }
});

test('10-second scene splits into stable 6+4 shots while the continuous narration stays byte-for-byte unchanged', async () => {
  const f = fixture();
  try {
    const one = await start(f); const originalVoice = structuredClone(one.plan.narration);
    const shot = one.plan.shots[1];
    const two = await command(f, one, { type: 'shot.split', shotId: shot.id, at: 8 });
    assert.equal(two.plan.shots.length, 4);
    assert.deepEqual(two.plan.shots.slice(1, 3).map((s) => s.timeline.end - s.timeline.start), [6, 4]);
    assert.equal(two.plan.shots[1].id, shot.id); assert.notEqual(two.plan.shots[2].id, shot.id);
    assert.deepEqual(two.plan.narration, originalVoice);
    const reopen = getShotProject(f.db, f.item.id);
    assert.equal(reopen.rev, 2); assert.deepEqual(reopen.plan, two.plan);
    assert.equal(await sha256File(f.voice.path), f.voice.sha256); assert.equal(f.db.all('SELECT * FROM jobs').length, 0);
  } finally { f.db.close(); }
});

test('real opening/proof plus native six/four candidates form a complete plan; selection never claims creator approval', async () => {
  const f = fixture();
  try {
    let p = await start(f); p = await command(f, p, { type: 'shot.split', shotId: p.plan.shots[1].id, at: 8 });
    const real = addAsset(f.db, f.item.id, 'proof');
    const six = addAsset(f.db, f.item.id, 'six', { kind: 'ai_video', origin: 'google-cloud', meta: { veo: { provenance: { operationName: 'official-operation' } } } });
    const four = addAsset(f.db, f.item.id, 'four', { kind: 'ai_video', origin: 'google-cloud' });
    p = await choose(f, p, p.plan.shots[0], real, 3);
    p = await choose(f, p, p.plan.shots[1], six, 6);
    p = await choose(f, p, p.plan.shots[2], four, 4);
    p = await choose(f, p, p.plan.shots[3], real, 3);
    assert.equal(p.complete, true);
    assert.deepEqual(p.plan.shots.slice(1, 3).map((s) => s.candidates[0].nativeDurationSeconds), [6, 4]);
    assert.ok(p.plan.shots.every((s) => s.candidates.find((c) => c.id === s.candidateId).status === 'needs-review'));
    const c = compileShotPlan(p.plan);
    assert.equal(c.narration.playbackRate, 1); assert.equal(c.clips[1].generatedAudioMuted, true); assert.match(c.clips[1].label, /AI-generated/);
    assert.equal(f.db.all('SELECT * FROM approvals').length, 0);
  } finally { f.db.close(); }
});

test('short clips cannot silently loop, speed up narration or erase required missing shots', async () => {
  const f = fixture();
  try {
    const p = await start(f); const clip = addAsset(f.db, f.item.id, 'short');
    await assert.rejects(choose(f, p, p.plan.shots[1], clip, 4), /shorter than the shot/);
    assert.equal(getShotProject(f.db, f.item.id).rev, p.rev);
    assert.throws(() => assembleShotProject(f.db, { queueAssembly: () => assert.fail('not called') }, f.item.id, { rev: p.rev }), /incomplete/);
    assert.equal(f.db.all('SELECT * FROM jobs').length, 0);
  } finally { f.db.close(); }
});

test('generated images, avatar mouths and illustrated derivatives cannot masquerade as real opening/proof footage', async () => {
  const f = fixture();
  try {
    const p = await start(f);
    for (const [id, options] of [['ai', { kind: 'ai_video', origin: 'generated' }], ['avatar', { kind: 'avatar_video' }], ['derivative', { kind: 'edited_video', illustrative: 1 }]]) {
      const a = addAsset(f.db, f.item.id, id, options);
      await assert.rejects(choose(f, p, p.plan.shots[0], a, 20), /real proof\/demo/);
      await assert.rejects(choose(f, p, p.plan.shots[2], a, 20), /real proof\/demo/);
    }
    assert.equal(getShotProject(f.db, f.item.id).rev, p.rev);
  } finally { f.db.close(); }
});

test('CAS rejects stale edits/start and script version changes retain the old project visibly stale', async () => {
  const f = fixture();
  try {
    const p = await start(f);
    await command(f, p, { type: 'shot.split', shotId: p.plan.shots[1].id, at: 8 });
    await assert.rejects(command(f, p, { type: 'shot.clear', shotId: p.plan.shots[1].id }), /changed in another window/);
    await assert.rejects(start(f, p.rev), /changed; refresh/);
    addVersion(f.db, f.item.id, f.version.package, { createdBy: 'test', note: 'new version' });
    const stale = getShotProject(f.db, f.item.id);
    assert.equal(stale.stale, true); assert.equal(stale.complete, false); assert.equal(stale.versionId, f.version.id);
    await assert.rejects(commandShotProject(f.db, f.item.id, { rev: stale.rev, command: { type: 'shot.clear', shotId: stale.plan.shots[0].id } }), /script changed/);
  } finally { f.db.close(); }
});

test('fingerprint or exact selected narration binding is required; stale/estimated/relative timestamps are refused', async () => {
  const f = fixture();
  try {
    for (const meta of [ { ...f.meta, narrationFingerprint: 'c'.repeat(64) }, { ...f.meta, words: {} },
      { ...f.meta, words: { ...f.meta.words, [f.sceneIds[1]]: [{ text: 'relative', start: 0.1, end: 0.3 }] } },
      { ...f.meta, words: { ...f.meta.words, [f.sceneIds[1]]: [{ text: 'estimated', start: 2.1, end: 2.3, est: true }] } } ]) {
      f.db.run('UPDATE assets SET meta_json=? WHERE id=?', JSON.stringify(meta), f.voice.id);
      await assert.rejects(start(f));
      assert.equal(getShotProject(f.db, f.item.id).plan, null);
    }
  } finally { f.db.close(); }
});

test('a selected narration asset is preferred over another matching fingerprint', async () => {
  const f = fixture();
  try {
    const selected = addAsset(f.db, f.item.id, 'selected_voice', { kind: 'voice_narration', meta: { ...f.meta, narrationFingerprint: undefined } });
    const v = addVersion(f.db, f.item.id, { ...f.version.package, voice: { engine: 'indicf5', narrationAssetId: selected.id } }, { createdBy: 'test' });
    await assert.rejects(startShotProject(f.db, f.item.id, { versionId: v.id, narrationAssetId: f.voice.id, rev: 0 }, { inspect: voiceInspect }), /different narration/);
    const p = await startShotProject(f.db, f.item.id, { versionId: v.id, narrationAssetId: selected.id, rev: 0 }, { inspect: voiceInspect });
    assert.equal(p.plan.narration.assetId, selected.id);
  } finally { f.db.close(); }
});

test('audio-narration requires measured file-clock words and explicit complete scene mapping', async () => {
  const f = fixture();
  try {
    const words = Object.values(f.meta.words).flat();
    const meta = { ...f.meta, transcript: { source: 'Manual checked fixture', method: 'manual', clock: 'file', words } };
    const recording = addAsset(f.db, f.item.id, 'own_recording', { kind: 'audio_narration', meta });
    const p = await startShotProject(f.db, f.item.id, { versionId: f.version.id, narrationAssetId: recording.id }, { inspect: voiceInspect });
    assert.equal(p.plan.narration.words.length, words.length);
    f.db.run('UPDATE assets SET meta_json=? WHERE id=?', JSON.stringify({ ...meta, transcript: { ...meta.transcript, method: 'estimated' } }), recording.id);
    await assert.rejects(startShotProject(f.db, f.item.id, { versionId: f.version.id, narrationAssetId: recording.id, rev: p.rev }, { inspect: voiceInspect }), /estimated timings/);
  } finally { f.db.close(); }
});

test('select verifies actual hashes and media ownership; unsupported command payloads cannot smuggle candidate evidence', async () => {
  const f = fixture();
  try {
    const p = await start(f); const a = addAsset(f.db, f.item.id, 'media');
    const other = createContentItem(f.db, { title: 'Other', series: 'ai-in-30', pillar: 'tutorial' });
    const foreign = addAsset(f.db, other.id, 'foreign');
    await assert.rejects(choose(f, p, p.plan.shots[0], foreign, 10), /Media of this video not found/);
    fs.appendFileSync(a.path, 'edited');
    await assert.rejects(choose(f, p, p.plan.shots[0], a, 10), /changed on disk/);
    await assert.rejects(command(f, p, { type: 'shot.select', shotId: p.plan.shots[0].id, assetId: a.id, status: 'accepted', provider: 'real' }), /unsupported fields/);
    assert.equal(getShotProject(f.db, f.item.id).rev, p.rev);
  } finally { f.db.close(); }
});

test('splitting selected footage preserves exact source mapping and clear leaves a required visual unresolved', async () => {
  const f = fixture();
  try {
    let p = await start(f); const a = addAsset(f.db, f.item.id, 'long');
    p = await choose(f, p, p.plan.shots[1], a, 30, 3);
    p = await command(f, p, { type: 'shot.split', shotId: p.plan.shots[1].id, at: 8 });
    assert.deepEqual(p.plan.shots.slice(1, 3).map((s) => [s.sourceIn, s.sourceOut]), [[3, 9], [9, 13]]);
    const rightId = p.plan.shots[2].id;
    p = await command(f, p, { type: 'shot.clear', shotId: rightId });
    assert.equal(p.plan.shots[2].candidateId, null); assert.ok(p.issues.some((i) => i.shotId === rightId && i.code === 'missing_visual'));
  } finally { f.db.close(); }
});

async function request(router, method, url, body = {}, viaPhone = false) {
  const req = Readable.from(method === 'GET' ? [] : [Buffer.from(JSON.stringify(body))]);
  Object.assign(req, { method, url, viaPhone, headers: { 'content-type': 'application/json' } });
  const route = router.match(method, url); assert.ok(route);
  let status; let response;
  const res = { writeHead: (s) => { status = s; }, end: (b) => { response = JSON.parse(String(b)); } };
  try { await route.handler(req, res, route.params); } catch (err) { fail(res, err); }
  return { status, ...response };
}

test('shot HTTP routes reject phone mutations and arbitrary posted plan/provider fields', async () => {
  const f = fixture();
  try {
    const router = createRouter(); registerShotProject(router, { db: f.db });
    const url = `/api/content/${f.item.id}/shots`;
    assert.equal((await request(router, 'GET', url)).status, 200);
    for (const route of ['start', 'command', 'assemble']) assert.equal((await request(router, 'POST', `${url}/${route}`, {}, true)).status, 403);
    assert.equal((await request(router, 'POST', `${url}/assemble`, { rev: 0, plan: { approved: true } })).status, 422);
    assert.equal((await request(router, 'POST', `${url}/start`, { versionId: f.version.id, narrationAssetId: f.voice.id, rev: 0, getAccessToken: 'secret' })).status, 422);
  } finally { f.db.close(); }
});

test('complete saved project assembles the current CAS snapshot through the runtime as a needs-review derivative', async () => {
  const f = fixture();
  try {
    let p = await start(f); const a = addAsset(f.db, f.item.id, 'real');
    for (const shot of [...p.plan.shots]) p = await choose(f, p, shot, a, 30);
    const calls = [];
    const runtime = { queueAssembly: (id, body) => { calls.push({ id, body }); return { status: 'queued', kind: 'needs-review-derivative', masterFiled: false, job: { id: 'job_fixture' } }; } };
    const result = assembleShotProject(f.db, runtime, f.item.id, { rev: p.rev });
    assert.equal(result.masterFiled, false); assert.equal(calls.length, 1); assert.deepEqual(calls[0].body.plan, p.plan);
    assert.throws(() => assembleShotProject(f.db, runtime, f.item.id, { rev: p.rev - 1 }), /another window/);
    assert.equal(currentVersion(f.db, f.item.id).id, f.version.id); assert.equal(f.db.all('SELECT * FROM approvals').length, 0);
  } finally { f.db.close(); }
});

test('real local voice and clips are probed on start/select and queue a derivative with no remote calls', { skip: !ffmpegVersion() && 'FFmpeg unavailable' }, async () => {
  const f = fixture();
  try {
    const voice = path.join(paths.uploads, 'real-voice.wav');
    await ffmpeg(['-v','error','-f','lavfi','-i','sine=frequency=440:sample_rate=48000:duration=15','-c:a','pcm_s16le',voice]);
    const voiceHash = await sha256File(voice);
    f.db.run('UPDATE assets SET path=?,sha256=? WHERE id=?', voice, voiceHash, f.voice.id);
    const clip = path.join(paths.uploads, 'real-clip.mp4');
    await ffmpeg(['-v','error','-f','lavfi','-i','color=c=white:s=160x90:r=24:d=16','-an','-c:v','libx264','-threads','2','-preset','ultrafast','-pix_fmt','yuv420p',clip]);
    const a = addAsset(f.db, f.item.id, 'native_real'); const clipHash = await sha256File(clip);
    f.db.run('UPDATE assets SET path=?,sha256=? WHERE id=?', clip, clipHash, a.id);
    let p = await startShotProject(f.db, f.item.id, { versionId: f.version.id, narrationAssetId: f.voice.id });
    for (const shot of [...p.plan.shots]) p = await commandShotProject(f.db, f.item.id, { rev: p.rev, command: { type: 'shot.select', shotId: shot.id, assetId: a.id, sourceIn: 0 } });
    const runtime = createVeoRuntime({ db: f.db, getSettings: () => f.settings });
    const result = assembleShotProject(f.db, runtime, f.item.id, { rev: p.rev });
    assert.equal(result.kind, 'needs-review-derivative'); assert.equal(result.job.type, 'veo.assemble');
    assert.equal(await sha256File(voice), voiceHash); assert.equal(await sha256File(clip), clipHash);
    assert.equal(f.db.all("SELECT * FROM jobs WHERE type='veo.submit'").length, 0);
  } finally { f.db.close(); }
});

test('a concurrent selection cannot overwrite a newer shot command after its probe finishes', async () => {
  const f = fixture();
  try {
    const p = await start(f); const a = addAsset(f.db, f.item.id, 'concurrent');
    let release; let entered;
    const ready = new Promise((resolve) => { entered = resolve; });
    const delayed = commandShotProject(f.db, f.item.id, { rev: p.rev, command: { type: 'shot.select', shotId: p.plan.shots[0].id, assetId: a.id } }, {
      inspect: () => { entered(); return new Promise((resolve) => { release = resolve; }); },
    });
    await ready;
    const newer = await command(f, p, { type: 'shot.split', shotId: p.plan.shots[1].id, at: 8 });
    release(await clipInspect(20)());
    await assert.rejects(delayed, /another window/);
    assert.deepEqual(getShotProject(f.db, f.item.id).plan, newer.plan);
  } finally { f.db.close(); }
});

test('changing measured transcript metadata marks the saved project stale without changing media or resynthesizing voice', async () => {
  const f = fixture();
  try {
    const p = await start(f);
    const changed = structuredClone(f.meta); changed.words[f.sceneIds[1]][0].end += 0.05;
    f.db.run('UPDATE assets SET meta_json=? WHERE id=?', JSON.stringify(changed), f.voice.id);
    const stale = getShotProject(f.db, f.item.id);
    assert.equal(stale.stale, true); assert.equal(stale.complete, false); assert.ok(stale.issues.some((i) => i.code === 'narration_changed'));
    await assert.rejects(command(f, p, { type: 'shot.clear', shotId: p.plan.shots[0].id }), /transcript\/timing changed/);
    assert.equal(await sha256File(f.voice.path), f.voice.sha256); assert.equal(f.db.all('SELECT * FROM jobs').length, 0);
  } finally { f.db.close(); }
});
