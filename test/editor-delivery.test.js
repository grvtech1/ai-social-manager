import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { createContentItem, addVersion, currentVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { commandEditorDraft, getEditorDraft, undoEditorDraft } from '../src/content/edit-drafts.js';
import { applyEditorFormat, deliveryGeometry, editorDeliveryStatus, editorFormats, queueEditorDelivery, renderEditorDelivery } from '../src/content/editor-delivery.js';
import { paths } from '../src/config.js';
import { newId, nowIso, sha256File } from '../src/core/util.js';
import { registerEditorDelivery } from '../src/web/api-editor-delivery.js';
import { createRouter } from '../src/web/http.js';
import { Readable } from 'node:stream';
import { ffmpeg, ffmpegVersion, probe } from '../src/media/ffmpeg.js';
import { withX264Threads } from '../src/media/memory.js';

function fixture({ presenter = false, screen = false } = {}) {
  const db = freshDb('editor-delivery');
  const settings = settingsFor(db, { production: { voice: { provider: 'sapi' }, captions: { style: 'kinetic', maxLines: 2 }, sfx: { enabled: true } } });
  const item = createContentItem(db, { title: 'Delivery fixture', series: 'ai-in-30', pillar: 'tutorial' });
  const source = packageFromIdea(getIdea('token-basics'), settings);
  const scenes = ['hook', 'context', 'explanation', 'takeaway', 'cta'].map((role, i) => ({ ...source.scenes[0], id: `p${i + 1}`, role, narration: `Point ${i + 1} shows the example clearly.`, claimIds: [], delivery: undefined }));
  if (screen) {
    db.run("INSERT INTO assets (id,kind,path,original_name,sha256,origin,usage_rights,content_id,created_at,meta_json) VALUES ('screen','screen_recording','screen.mp4','Screen','hash','user_upload','owned',?,?,'{}')", item.id, nowIso());
    scenes[1].visual = { type: 'media', assetId: 'screen', label: 'Real screen recording' };
  }
  const pkg = { ...source, scenes, claims: [], presenter: { mode: presenter ? 'camera' : 'none', assetId: presenter ? 'face' : null, focusY: 0.4 } };
  const version = addVersion(db, item.id, pkg, { createdBy: 'test' });
  return { db, settings, item, version };
}
const count = (db, table) => db.get(`SELECT COUNT(*) AS n FROM ${table}`).n;
async function master(f, { real = false } = {}) {
  const dir = path.join(paths.media, f.item.id, newId('rnd'));
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'final.mp4');
  if (real) await withX264Threads(1, () => ffmpeg(['-f', 'lavfi', '-i', 'color=c=blue:s=128x224:r=10:d=0.4', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=0.4', '-vf', 'drawbox=x=0:y=0:w=8:h=ih:color=red:t=fill,drawbox=x=iw-8:y=0:w=8:h=ih:color=green:t=fill', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', file], { timeoutMs: 60000 }));
  else fs.writeFileSync(file, 'fixture video');
  const srt = path.join(dir, 'captions.srt'), vtt = path.join(dir, 'captions.vtt');
  fs.writeFileSync(srt, '1\n00:00:00,000 --> 00:00:00,400\nExample\n');
  fs.writeFileSync(vtt, 'WEBVTT\n\n00:00.000 --> 00:00.400\nExample\n');
  const hash = await sha256File(file), id = newId('rnd');
  const duration = real ? Number((await probe(file)).format.duration) : 2;
  f.db.run("INSERT INTO renders (id,content_id,version_id,status,video_path,video_sha256,duration_s,srt_path,vtt_path,created_at) VALUES (?,?,?,'succeeded',?,?,?,?,?,?)", id, f.item.id, f.version.id, file, hash, duration, srt, vtt, nowIso());
  return { id, file, hash, duration, dir };
}
const sourceProbe = (duration = 2) => ({ streams: [{ codec_type: 'video', width: 1080, height: 1920, sample_aspect_ratio: '1:1' }, { codec_type: 'audio' }], format: { duration: String(duration) } });
function mockCodec(aspectRatio, duration = 2) {
  let calls = 0;
  const [width, height] = aspectRatio === '1:1' ? [1080, 1080] : aspectRatio === '16:9' ? [1920, 1080] : [1080, 1920];
  return { run: async (args) => { calls += 1; assert.ok(!args.join(' ').includes('crop=')); assert.ok(args.join(' ').includes('pad=')); fs.writeFileSync(args.at(-1), 'encoded derivative'); }, inspect: async (file) => path.basename(file) === 'final.mp4' ? sourceProbe(duration) : { streams: [{ codec_type: 'video', width, height }, { codec_type: 'audio' }], format: { duration: String(duration) } }, calls: () => calls };
}

test('three recipes expose requirements and before/after proposals without jobs or versions', () => {
  const f = fixture({ screen: true });
  const offered = editorFormats(f.db, f.item.id, f.settings);
  assert.deepEqual(offered.formats.map((p) => p.id), ['face-story', 'screen-walkthrough', 'illustrated-explainer']);
  assert.equal(offered.formats[0].requirements[0].met, false);
  assert.ok(offered.formats[1].requirements.every((r) => r.met));
  const change = offered.formats[1].changes.find((c) => c.id === 'layout:p2');
  assert.equal(change.before, 'face'); assert.equal(change.after, 'cutaway');
  assert.match(change.reason, /source already attached/);
  assert.equal(count(f.db, 'jobs'), 0); assert.equal(count(f.db, 'content_versions'), 1);
});
test('selected format changes are reversible draft commands and preserve narration/facts/identity', () => {
  const f = fixture({ screen: true });
  const offered = editorFormats(f.db, f.item.id, f.settings);
  const result = applyEditorFormat(f.db, f.item.id, f.settings, { rev: offered.rev, formatId: 'screen-walkthrough', selectedChangeIds: ['layout:p2', 'captions:readable'] });
  assert.equal(result.draft.project.package.scenes[1].shot, 'cutaway');
  assert.deepEqual(result.draft.project.package.scenes.map((s) => s.narration), f.version.package.scenes.map((s) => s.narration));
  assert.deepEqual(result.draft.project.package.presenter, f.version.package.presenter);
  assert.deepEqual(result.draft.project.package.sources, f.version.package.sources);
  assert.equal(count(f.db, 'jobs'), 0); assert.equal(count(f.db, 'content_versions'), 1);
  const undone = undoEditorDraft(f.db, f.item.id, result.draft.rev);
  assert.equal(undone.project.package.editSettings?.captions?.style, undefined);
  assert.equal(undone.project.package.scenes[1].shot, 'cutaway');
});
test('stale, unmet, duplicate and unknown proposal changes cannot be applied', () => {
  const f = fixture(); const offered = editorFormats(f.db, f.item.id, f.settings);
  const ask = { rev: offered.rev, formatId: 'face-story', selectedChangeIds: ['style:card'] };
  assert.throws(() => applyEditorFormat(f.db, f.item.id, f.settings, ask), /required source/);
  assert.throws(() => applyEditorFormat(f.db, f.item.id, f.settings, { ...ask, selectedChangeIds: ['style:card', 'style:card'] }), /distinct/);
  assert.throws(() => applyEditorFormat(f.db, f.item.id, f.settings, { ...ask, rev: offered.rev + 1 }), /draft changed/);
  const g = fixture({ screen: true });
  commandEditorDraft(g.db, g.item.id, getEditorDraft(g.db, g.item.id).rev, { type: 'music.set', volumeDb: -12 });
  const o = editorFormats(g.db, g.item.id, g.settings);
  assert.throws(() => applyEditorFormat(g.db, g.item.id, g.settings, { rev: o.rev, formatId: 'screen-walkthrough', selectedChangeIds: ['posted-command'] }), /no longer/);
  addVersion(g.db, g.item.id, { ...g.version.package, editSettings: { music: { volumeDb: -30 } } }, { createdBy: 'test' }); // the same thing as his
  assert.throws(() => applyEditorFormat(g.db, g.item.id, g.settings, { rev: o.rev, formatId: 'screen-walkthrough', selectedChangeIds: ['style:card'] }), /draft changed/);
});
test('format application rolls every draft command back if a later command cannot persist', () => {
  const f = fixture({ screen: true }); const offered = editorFormats(f.db, f.item.id, f.settings);
  const before = getEditorDraft(f.db, f.item.id); const run = f.db.run; let updates = 0;
  f.db.run = (sql, ...args) => { if (sql.startsWith('UPDATE edit_drafts') && ++updates === 2) throw new Error('fixture persistence failure'); return run(sql, ...args); };
  assert.throws(() => applyEditorFormat(f.db, f.item.id, f.settings, { rev: offered.rev, formatId: 'screen-walkthrough', selectedChangeIds: ['layout:p2', 'style:card'] }), /persistence failure/);
  f.db.run = run;
  assert.deepEqual(getEditorDraft(f.db, f.item.id), before);
  assert.equal(count(f.db, 'jobs'), 0); assert.equal(count(f.db, 'content_versions'), 1);
});
test('whole-master contain geometry accounts for portrait, rotation and even chroma-safe margins', () => {
  const square = deliveryGeometry(sourceProbe().streams[0], '1:1');
  assert.equal(square.width, 1080); assert.equal(square.height, 1080);
  assert.equal(square.content.height, 1080); assert.equal(square.content.width, 606);
  assert.equal(square.content.x % 2, 0); assert.equal(square.cropping, false);
  const land = deliveryGeometry({ width: 1920, height: 1080, side_data_list: [{ rotation: 90 }] }, '16:9');
  assert.equal(land.content.height, 1080); assert.ok(land.content.width < land.content.height);
  const anamorphic = deliveryGeometry({ width: 720, height: 576, sample_aspect_ratio: '16:15' }, '16:9');
  assert.equal(anamorphic.content.width, 1440); assert.equal(anamorphic.content.height, 1080);
  assert.throws(() => deliveryGeometry({ width: 0, height: 1 }, '1:1'), /invalid dimensions/);
});
test('delivery queue deduplication binds full-render hash, and a new render or version invalidates old requests', async () => {
  const f = fixture(); const m = await master(f);
  const request = { versionId: f.version.id, renderId: m.id, aspectRatio: '1:1' };
  const a = queueEditorDelivery(f.db, f.item.id, request), b = queueEditorDelivery(f.db, f.item.id, request);
  assert.equal(a.job.id, b.job.id); assert.equal(a.inheritedApproval, false); assert.equal(a.needsReview, true);
  const n = await master(f); assert.throws(() => queueEditorDelivery(f.db, f.item.id, request), /full render changed/);
  assert.notEqual(queueEditorDelivery(f.db, f.item.id, { ...request, renderId: n.id }).job.id, a.job.id);
  addVersion(f.db, f.item.id, f.version.package, { createdBy: 'test' });
  assert.throws(() => queueEditorDelivery(f.db, f.item.id, { ...request, renderId: n.id }), /applied version changed/);
});
test('export validates original bytes, copies captions, files needs-review manifest, and changes no approval/version', async () => {
  const f = fixture(); const m = await master(f); const codec = mockCodec('1:1');
  const result = await renderEditorDelivery({ db: f.db, contentId: f.item.id, versionId: f.version.id, renderId: m.id, videoSha256: m.hash, aspectRatio: '1:1', ...codec });
  assert.equal(codec.calls(), 1); assert.equal(result.inheritedApproval, false); assert.equal(result.needsReview, true); assert.equal(result.framing, 'contain-whole-master');
  const out = path.join(paths.exports, f.item.id, result.deliveryId);
  const manifest = JSON.parse(fs.readFileSync(path.join(out, 'manifest.json'), 'utf8'));
  assert.equal(manifest.sourceVideoSha256, m.hash); assert.equal(manifest.cropping, false); assert.equal(manifest.watermarkPreservedByWholeFrame, true);
  assert.equal(await sha256File(m.file), m.hash); assert.equal(fs.readFileSync(path.join(out, 'captions.srt'), 'utf8'), fs.readFileSync(path.join(m.dir, 'captions.srt'), 'utf8'));
  assert.equal(count(f.db, 'content_versions'), 1); assert.equal(count(f.db, 'approvals'), 0);
  f.db.run("INSERT INTO jobs (id,type,payload_json,status,max_attempts,attempts,run_after,created_at,updated_at,result_json) VALUES ('delivery-job','editor.delivery',?,'succeeded',1,1,?,?,?,?)", JSON.stringify({ contentId: f.item.id, versionId:f.version.id, renderId:m.id, videoSha256:m.hash, aspectRatio: '1:1' }), nowIso(), nowIso(), nowIso(), JSON.stringify(result));
  assert.equal(editorDeliveryStatus(f.db, f.item.id).outputs.length, 1);
  assert.equal(editorDeliveryStatus(f.db, f.item.id).outputs[0].current, true);
  fs.appendFileSync(path.join(out, 'delivery.mp4'), 'truncated-cache-control');
  assert.equal(editorDeliveryStatus(f.db, f.item.id).outputs.length, 0);
  assert.ok(!JSON.stringify(result).includes(paths.media));
});
test('finished delivery is reused only while its derivative and manifest are intact; active jobs stay single-flight', async () => {
  const f=fixture();const m=await master(f);const codec=mockCodec('1:1');
  const request={versionId:f.version.id,renderId:m.id,aspectRatio:'1:1'};
  const ask={db:f.db,contentId:f.item.id,versionId:f.version.id,renderId:m.id,videoSha256:m.hash,aspectRatio:'1:1',...codec};
  let job=queueEditorDelivery(f.db,f.item.id,request).job;
  const mutations=[
    (dir)=>fs.appendFileSync(path.join(dir,'delivery.mp4'),'truncated'),
    (dir)=>fs.rmSync(path.join(dir,'manifest.json')),
    (dir)=>fs.writeFileSync(path.join(dir,'manifest.json'),'{broken'),
    (dir)=>{const file=path.join(dir,'manifest.json');const json=JSON.parse(fs.readFileSync(file,'utf8'));json.sourceVideoSha256='a'.repeat(64);fs.writeFileSync(file,JSON.stringify(json));},
    (dir)=>fs.rmSync(path.join(dir,'captions.srt')),
  ];
  for(const damage of mutations){
    const output=await renderEditorDelivery(ask);
    f.db.run("UPDATE jobs SET status='succeeded',result_json=? WHERE id=?",JSON.stringify(output),job.id);
    assert.equal(queueEditorDelivery(f.db,f.item.id,request).job.id,job.id,'valid result reuses its job');
    damage(path.join(paths.exports,f.item.id,output.deliveryId));
    assert.equal(editorDeliveryStatus(f.db,f.item.id).outputs.some(o=>o.deliveryId===output.deliveryId),false);
    const next=queueEditorDelivery(f.db,f.item.id,request).job;
    assert.notEqual(next.id,job.id,'damaged result queues a fresh local attempt');
    assert.equal(queueEditorDelivery(f.db,f.item.id,request).job.id,next.id,'queued attempt is not duplicated');
    for(const status of ['running','paused']){
      f.db.run('UPDATE jobs SET status=? WHERE id=?',status,next.id);
      assert.equal(queueEditorDelivery(f.db,f.item.id,request).job.id,next.id,`${status} attempt is not duplicated`);
    }
    job=next;
  }
  for(const state of ['failed','cancelled']){
    f.db.run('UPDATE jobs SET status=? WHERE id=?',state,job.id);
    const next=queueEditorDelivery(f.db,f.item.id,request).job;
    assert.notEqual(next.id,job.id,`${state} result permits a fresh attempt`);job=next;
  }
});
test('tampered master or stale job is rejected before encoding; invalid output and changed source cannot be filed', async () => {
  const f = fixture(); const m = await master(f); const codec = mockCodec('1:1'); const ask = { db: f.db, contentId: f.item.id, versionId: f.version.id, renderId: m.id, videoSha256: m.hash, aspectRatio: '1:1', ...codec };
  fs.appendFileSync(m.file, 'tamper');
  await assert.rejects(renderEditorDelivery(ask), /changed on disk/); assert.equal(codec.calls(), 0);
  fs.writeFileSync(m.file, 'fixture video');
  await assert.rejects(renderEditorDelivery({ ...ask, inspect: async (file) => path.basename(file) === 'final.mp4' ? sourceProbe() : { streams: [], format: { duration: '2' } } }), /incomplete/);
  const badRun = async (args) => { fs.writeFileSync(args.at(-1), 'candidate'); fs.appendFileSync(m.file, 'race'); };
  await assert.rejects(renderEditorDelivery({ ...ask, run: badRun }), /source render changed/);
  const folders = fs.readdirSync(path.join(paths.exports, f.item.id));
  assert.ok(folders.every((name) => !fs.existsSync(path.join(paths.exports, f.item.id, name, 'manifest.json'))));
});
test('routes reject phone mutation, unknown fields and unsupported ratios without side effects', async () => {
  const f = fixture({ screen: true }); const router = createRouter(); registerEditorDelivery(router, { db: f.db, getSettings: () => f.settings });
  const route = router.match('POST', `/api/content/${f.item.id}/editor/formats/apply`);
  const req = (body, viaPhone = false) => Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), { viaPhone });
  const res = { writeHead() {}, end() {} };
  await assert.rejects(route.handler(req({}, true), res, { id: f.item.id }), /laptop/);
  await assert.rejects(route.handler(req({ rev: 0, formatId: 'screen-walkthrough', selectedChangeIds: ['style:card'], settings: {} }), res, { id: f.item.id }), /unsupported fields/);
  assert.throws(() => queueEditorDelivery(f.db, f.item.id, { aspectRatio: '4:3' }), /Choose 9:16/);
  assert.equal(count(f.db, 'jobs'), 0);
});
test('actual square and landscape files preserve full portrait frame and source bytes', { skip: !ffmpegVersion(), timeout: 120000 }, async () => {
  const f = fixture(); const m = await master(f, { real: true });
  for (const aspectRatio of ['1:1', '16:9']) {
    const result = await renderEditorDelivery({ db: f.db, contentId: f.item.id, versionId: f.version.id, renderId: m.id, videoSha256: m.hash, aspectRatio });
    const dir = path.join(paths.exports, f.item.id, result.deliveryId);
    const video = await probe(path.join(dir, 'delivery.mp4'));
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
    assert.deepEqual([video.streams[0].width, video.streams[0].height], aspectRatio === '1:1' ? [1080, 1080] : [1920, 1080]);
    assert.equal(manifest.cropping, false); assert.ok(manifest.contentFrame.width < manifest.contentFrame.height);
    assert.equal(await sha256File(m.file), m.hash); assert.equal(result.inheritedApproval, false);
  }
});
