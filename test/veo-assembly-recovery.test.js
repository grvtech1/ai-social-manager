import './env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { createContentItem, addVersion, currentVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { createVeoRuntime } from '../src/cloud/veo/runtime.js';
import { canonicalJson, sha256, sha256File } from '../src/core/util.js';

function fixture() {
  const db = freshDb('assembly-recovery');
  const settings = settingsFor(db);
  const item = createContentItem(db, { title: 'A useful explanation', series: 'ai-in-30', pillar: 'tutorial' });
  const version = addVersion(db, item.id, packageFromIdea(getIdea('agents-explained'), settings), { createdBy: 'test' });
  function asset(id, kind) {
    const file = path.join(paths.uploads, `${item.id}-${id}.bin`);
    fs.mkdirSync(paths.uploads, { recursive: true }); fs.writeFileSync(file, id);
    const hash = sha256(Buffer.from(id));
    db.run(`INSERT INTO assets (id,kind,path,sha256,origin,usage_rights,privacy_checked,content_id,created_at)
      VALUES (?,?,?,?,'user_upload','owned',1,?,?)`, id, kind, file, hash, item.id, '2026-10-27T06:00:00Z');
    return { id, sha256: hash };
  }
  const voice = asset('recovery_voice', 'voice_narration');
  const video = asset('recovery_video', 'screen_recording');
  const scene = version.package.scenes[0];
  const body = { versionId: version.id, plan: { version: 1, fps: { num: 30, den: 1 },
    narration: { assetId: voice.id, sha256: voice.sha256, durationSeconds: 4,
      words: [{ id: 'word_1', sceneId: scene.id, text: 'Useful', start: 0, end: 4 }] },
    shots: [{ id: 'opening', sceneId: scene.id, sceneRole: scene.role, purpose: 'Real opening', kind: 'presenter',
      anchor: { firstWordId: 'word_1', lastWordId: 'word_1', narrationHash: voice.sha256 }, candidateId: 'real',
      candidates: [{ id: 'real', assetId: video.id, sha256: video.sha256, origin: 'real', durationSeconds: 4, fps: { num: 30, den: 1 } }] }] } };
  const f = { db, settings, item, version, body, encodes: 0, failNext: false };
  f.runtime = createVeoRuntime({ db, getSettings: () => settings, assemble: async ({ outputDir }) => {
    f.encodes += 1;
    fs.mkdirSync(outputDir, { recursive: true });
    if (f.failNext) { f.failNext = false; fs.writeFileSync(path.join(outputDir, 'failed-attempt.txt'), 'retained'); throw new Error('Transient local encoder failure'); }
    const videoPath = path.join(outputDir, 'master.mp4'); fs.writeFileSync(videoPath, `encoded fixture ${f.encodes}`);
    const srtPath = path.join(outputDir, 'captions.srt'); fs.writeFileSync(srtPath, 'fixture subtitle');
    return { status: 'needs-review', videoPath, sha256: await sha256File(videoPath), srtPath, vttPath: null,
      manifestPath: null, fingerprint: 'f'.repeat(64) };
  } });
  return f;
}

async function complete(f, queued) {
  f.db.run("UPDATE jobs SET status='running',attempts=1 WHERE id=?", queued.job.id);
  const result = await f.runtime.handlers['veo.assemble'](queued.job.payload, { job: queued.job });
  f.db.run("UPDATE jobs SET status='succeeded',result_json=? WHERE id=?", JSON.stringify(result), queued.job.id);
  return result;
}

function assertReviewOnly(f) {
  assert.equal(currentVersion(f.db, f.item.id).id, f.version.id);
  assert.equal(f.db.all('SELECT * FROM approvals').length, 0);
  assert.equal(f.db.all('SELECT * FROM renders').length, 0);
  for (const row of f.db.all("SELECT * FROM assets WHERE kind='edited_video'")) {
    const meta = JSON.parse(row.meta_json);
    assert.equal(meta.needsReview, true); assert.equal(meta.masterFiled, false);
    assert.equal(meta.assembly.versionId, f.version.id);
    assert.equal(row.privacy_checked, 0);
  }
}

test('queued, running and paused assembly requests remain single-flight', () => {
  const f = fixture();
  try {
    const first = f.runtime.queueAssembly(f.item.id, f.body);
    for (const status of ['queued', 'running', 'paused']) {
      f.db.run('UPDATE jobs SET status=? WHERE id=?', status, first.job.id);
      const again = f.runtime.queueAssembly(f.item.id, f.body);
      assert.equal(again.job.id, first.job.id);
    }
    assert.equal(f.db.all("SELECT * FROM jobs WHERE type='veo.assemble'").length, 1);
    assert.equal(f.encodes, 0);
  } finally { f.db.close(); }
});

test('a failed local assembly gets a new attempt while its failed job and files stay intact', async () => {
  const f = fixture();
  try {
    const first = f.runtime.queueAssembly(f.item.id, f.body); f.failNext = true;
    await assert.rejects(complete(f, first), /Transient local encoder failure/);
    f.db.run("UPDATE jobs SET status='failed',last_error='Transient local encoder failure' WHERE id=?", first.job.id);
    const failedDirectory = fs.readdirSync(path.join(paths.media, f.item.id)).find(n => n.startsWith('veo-assembly-'));
    const retry = f.runtime.queueAssembly(f.item.id, f.body);
    assert.notEqual(retry.job.id, first.job.id);
    assert.equal(f.runtime.queueAssembly(f.item.id, f.body).job.id, retry.job.id);
    const result = await complete(f, retry);
    assert.equal(result.status, 'needs-review'); assert.equal(f.encodes, 2);
    assert.equal(f.db.get('SELECT status,last_error FROM jobs WHERE id=?', first.job.id).status, 'failed');
    assert.equal(fs.readFileSync(path.join(paths.media, f.item.id, failedDirectory, 'failed-attempt.txt'), 'utf8'), 'retained');
    assertReviewOnly(f);
  } finally { f.db.close(); }
});

for (const damage of ['missing', 'corrupt']) {
  test(`a ${damage} finished derivative is rebuilt in a new owned file without overwriting old evidence`, async () => {
    const f = fixture();
    try {
      const first = f.runtime.queueAssembly(f.item.id, f.body);
      const old = await complete(f, first);
      const oldAsset = f.db.get('SELECT * FROM assets WHERE id=?', old.assetId);
      if (damage === 'missing') fs.unlinkSync(oldAsset.path);
      else fs.writeFileSync(oldAsset.path, 'corrupt output');
      const retry = f.runtime.queueAssembly(f.item.id, f.body);
      assert.notEqual(retry.job.id, first.job.id);
      const recovered = await complete(f, retry);
      const newAsset = f.db.get('SELECT * FROM assets WHERE id=?', recovered.assetId);
      assert.notEqual(newAsset.id, oldAsset.id); assert.notEqual(newAsset.path, oldAsset.path);
      assert.equal(await sha256File(newAsset.path), newAsset.sha256); assert.equal(f.encodes, 2);
      assert.deepEqual(f.db.get('SELECT * FROM assets WHERE id=?', old.assetId), oldAsset);
      assert.equal(f.db.get('SELECT status FROM jobs WHERE id=?', first.job.id).status, 'succeeded');
      if (damage === 'corrupt') assert.equal(fs.readFileSync(oldAsset.path, 'utf8'), 'corrupt output');
      else assert.equal(fs.existsSync(oldAsset.path), false);
      const checked = await complete(f, f.runtime.queueAssembly(f.item.id, f.body));
      assert.equal(checked.assetId, newAsset.id); assert.equal(f.encodes, 2, 'the recovered intact derivative is reused');
      assertReviewOnly(f);
    } finally { f.db.close(); }
  });
}

test('an intact cached derivative is hash-checked and reused with its subtitles without a second encode', async () => {
  const f = fixture();
  try {
    const first = await complete(f, f.runtime.queueAssembly(f.item.id, f.body));
    const again = await complete(f, f.runtime.queueAssembly(f.item.id, f.body));
    assert.equal(again.assetId, first.assetId); assert.equal(again.url, first.url);
    assert.equal(again.srtUrl, first.srtUrl); assert.equal(f.encodes, 1);
    assert.equal(f.db.all("SELECT * FROM assets WHERE kind='edited_video'").length, 1);
    assertReviewOnly(f);
  } finally { f.db.close(); }
});

test('an intact legacy deterministic derivative remains reusable after recovery is introduced', async () => {
  const f = fixture();
  try {
    const queued = f.runtime.queueAssembly(f.item.id, f.body);
    const result = await complete(f, queued);
    const legacyId = `ast_veoassembly_${sha256(canonicalJson(queued.job.payload.snapshot)).slice(0, 32)}`;
    const asset = f.db.get('SELECT * FROM assets WHERE id=?', result.assetId); const meta = JSON.parse(asset.meta_json);
    delete meta.assembly.snapshotDigest;
    f.db.run('UPDATE assets SET id=?,meta_json=? WHERE id=?', legacyId, JSON.stringify(meta), asset.id);
    const reused = await complete(f, f.runtime.queueAssembly(f.item.id, f.body));
    assert.equal(reused.assetId, legacyId); assert.equal(f.encodes, 1);
    assertReviewOnly(f);
  } finally { f.db.close(); }
});
