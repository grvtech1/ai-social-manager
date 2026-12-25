import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor, fakeRenderAndQc } from './helpers.js';
import { createContentItem, addVersion, currentVersion, getItem, latestQc, approve } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { fullAiStatus, onStoryboardApproved } from '../src/content/full-ai.js';
import { enqueue, claimNext, complete, recoverExpiredLeases, retryJob, fail } from '../src/jobs/queue.js';
import { captionPlacement, buildAss, CAPTION_OUTLINE, CAPTION_SHADOW } from '../src/media/captions.js';
import { buildKineticAss } from '../src/moves/captions-kinetic.js';
import { nowIso, newId } from '../src/core/util.js';

function fullAiItem(db, { clips = null, engine = 'kokoro', storyboard = false } = {}) {
  const settings = settingsFor(db, { review: { humanOnly: false } });
  const item = createContentItem(db, { title: 'Safety fixture', series: 'ai-in-30', pillar: 'tutorial' });
  const source = packageFromIdea(getIdea('agents-explained'), settings);
  const pkg = { ...source, presenter: { mode: 'none' }, voice: { engine }, fullAi: { voiceEngine: engine, aiClipsEngine: clips, startedAt: nowIso() }, disclosures: { ...source.disclosures, syntheticVoice: true }, ...(storyboard ? { storyboard: { madeAt: nowIso(), approvedAt: nowIso(), by: 'rules', scenes: source.scenes.map(s => ({ sceneId: s.id, kind: 'face', by: 'rules', why: 'fixture', notes: [] })) } } : {}) };
  const version = addVersion(db, item.id, pkg, { createdBy: 'test' });
  return { settings, item, version };
}

test('faceless generated delivery cannot inherit a passing technical QC or privacy tick', async () => {
  const db = freshDb();
  try {
    const { item, version } = fullAiItem(db, { engine: 'indicf5' });
    const { renderId } = await fakeRenderAndQc(db, item.id, version.id, { qcResult: 'pass', checks: [{ id: 'creator.delivery', status: 'pass' }] });
    db.run("UPDATE renders SET tts_provider = 'indicf5' WHERE id = ?", renderId);
    const report = latestQc(db, version.id);
    const required = report.checks.filter(c => c.status === 'manual').map(c => c.id);
    assert.deepEqual(required, ['creator.voice', 'creator.delivery', 'creator.visuals', 'creator.payoff']);
    await assert.rejects(approve(db, item.id, { reviewer: 'owner', versionId: version.id, acknowledged: ['creator.visuals'] }), /acknowledged/);
    assert.ok(await approve(db, item.id, { reviewer: 'owner', versionId: version.id, acknowledged: required }));
  } finally { db.close(); }
});

test('render-time TTS stays pending until the current version really has a successful render', async () => {
  const db = freshDb();
  try {
    const { item, version, settings } = fullAiItem(db);
    const step = id => fullAiStatus(db, settings, item.id).steps.find(s => s.id === id);
    assert.equal(step('voice').status, 'pending');
    const job = enqueue(db, { type: 'content.render', payload: { contentId: item.id } });
    assert.equal(step('voice').status, 'queued');
    assert.equal(claimNext(db, 'test', 60000).id, job.id);
    assert.equal(step('voice').status, 'running');
    complete(db, job.id);
    assert.equal(step('voice').status, 'pending', 'a finished job with no output file row is not voice output');
    const { renderId } = await fakeRenderAndQc(db, item.id, version.id, { qcResult: 'pass', checks: [] });
    db.run("UPDATE renders SET tts_provider = 'kokoro' WHERE id = ?", renderId);
    assert.equal(step('voice').status, 'done');
    assert.equal(step('review').status, 'needs-review', 'technical output is not creator approval');
    assert.equal(step('ai_clips').status, 'skipped', 'unused optional step is explicit');
    await approve(db, item.id, { reviewer: 'owner', versionId: version.id, acknowledged: latestQc(db, version.id).checks.filter(c => c.status === 'manual').map(c => c.id) });
    assert.equal(step('review').status, 'done');
    addVersion(db, item.id, currentVersion(db, item.id).package, { createdBy: 'test', note: 'New version' });
    assert.equal(step('voice').status, 'pending', 'old render never completes the edited version');
    assert.equal(step('review').status, 'pending');
  } finally { db.close(); }
});

test('clips that cannot be asked for (no Kaggle token): no plain render is queued, the approval is taken back and the reason is kept', async () => {
  const db = freshDb();
  try {
    const { item, settings } = fullAiItem(db, { clips: 'ltx', storyboard: true });
    const result = await onStoryboardApproved(db, settings, { has: () => false }, item.id);
    assert.equal(result.waitingFor, 'visuals');
    assert.equal(result.tookBack, true);
    assert.equal(db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'content.render'").n, 0);
    const status = Object.fromEntries(fullAiStatus(db, settings, item.id).steps.map(s => [s.id, s.status]));
    assert.equal(status.storyboard, 'needs-review', 'he looks at the plan again and approves once more');
    assert.equal(status.ai_clips, 'pending');
    assert.match(getItem(db, item.id).state_reason, /^AI clips need attention: .+ Approve the picture plan again/);
  } finally { db.close(); }
});

test('AI clip progress follows runId-backed runs and incomplete imports need review', () => {
  const db = freshDb();
  try {
    const { item, version, settings } = fullAiItem(db, { clips: 'ltx', storyboard: true });
    const id = newId('acr');
    db.run("INSERT INTO ai_clip_runs (id, content_id, version_id, engine, model, status, tasks_json, created_at, updated_at) VALUES (?, ?, ?, 'ltx', 'fixture', 'running', '[]', ?, ?)", id, item.id, version.id, nowIso(), nowIso());
    const step = () => fullAiStatus(db, settings, item.id).steps.find(s => s.id === 'ai_clips');
    assert.equal(step().status, 'running');
    db.run("UPDATE ai_clip_runs SET status = 'done', result_json = ? WHERE id = ?", JSON.stringify({ attached: [], failed: ['p2'] }), id);
    assert.equal(step().status, 'needs-review');
    db.run("UPDATE ai_clip_runs SET result_json = ? WHERE id = ?", JSON.stringify({ attached: ['p2'], failed: [], skipped: [] }), id);
    assert.equal(step().status, 'done');
  } finally { db.close(); }
});

test('interrupted Facebook image publishing is never automatically or manually replayed from Jobs', () => {
  const db = freshDb();
  try {
    const job = enqueue(db, { type: 'imagepost.publish_facebook', payload: { postId: 'fixture' }, maxAttempts: 1 });
    claimNext(db, 'crashed', 1);
    const recovered = recoverExpiredLeases(db, new Date(Date.now() + 5000));
    assert.equal(recovered.requeued, 0);
    assert.equal(recovered.needsReconciliation[0].id, job.id);
    assert.equal(db.get('SELECT status FROM jobs WHERE id = ?', job.id).status, 'failed');
    assert.throws(() => retryJob(db, job.id), /retried from the post/);
    assert.equal(claimNext(db, 'new-worker', 1000), null);
  } finally { db.close(); }
});

test('a retryable network error cannot replay an externally consequential job', () => {
  const db = freshDb();
  try {
    const job = enqueue(db, { type: 'imagepost.publish_facebook', maxAttempts: 3 });
    claimNext(db, 'worker', 1000);
    assert.equal(fail(db, job.id, new Error('Connection lost after request'), { retryable: true }).status, 'failed');
    assert.equal(claimNext(db, 'worker', 1000, new Date(Date.now() + 3600000)), null);
  } finally { db.close(); }
});

test('caption blocks fit below measured face bounds and reserve a header when the lower band is unavailable', () => {
  const db = freshDb();
  try {
    const settings = settingsFor(db);
    const frame = { w: 900, captionBottom: 1450, faceBottom: 1250 };
    const placement = captionPlacement({}, { settings, frame, fontSize: 76, lineCount: 2 });
    const top = 1920 - placement.marginV - Math.ceil(placement.fontSize * 2 * 1.3 + CAPTION_OUTLINE * 2 + CAPTION_SHADOW);
    assert.ok(top >= frame.faceBottom + 28);
    assert.ok(1920 - placement.marginV <= 1920 - settings.production.safeArea.bottom);
    const fallback = captionPlacement({}, { settings, frame: { ...frame, faceBottom: 1600 }, fontSize: 76 });
    assert.equal(fallback.fallback, 'header');
    assert.ok(fallback.fontSize >= 48);
    assert.ok(fallback.headerHeight > 0 && fallback.headerHeight < 1920);
    assert.ok(fallback.bottom < fallback.headerHeight);
    const chunk = buildAss([{ text: 'Clear words', start: 0, end: 2, faceBottom: 1250 }], { settings, frame });
    assert.ok(chunk.ass.includes('Dialogue:'));
  } finally { db.close(); }
});

test('kinetic captions preserve scene-specific bands, honour preview-off and use a larger readable base', () => {
  const db = freshDb();
  try {
    const settings = settingsFor(db);
    settings.production.captions.kinetic = { variant: 'phrase', previewNext: false };
    const { ass } = buildKineticAss([
      { text: 'Aaj', start: 0, end: 0.08, marginV: 700 },
      { text: 'phir', start: 2, end: 3, marginV: 480 },
    ], { settings, frame: { w: 900, captionBottom: 1450 } });
    const events = ass.split('\n').filter(l => l.startsWith('Dialogue:'));
    assert.equal(events.length, 2, 'a short word cannot merge across a scene boundary or silence');
    assert.equal(events[0].split(',')[7], '700');
    assert.equal(events[1].split(',')[7], '480');
    assert.ok(!ass.includes('\\1a&H99&'));
    const style = ass.split('\n').find(l => l.startsWith('Style: Caption,'));
    assert.ok(Number(style.split(',')[2]) > settings.production.captions.fontSize);
  } finally { db.close(); }
});

test('creator line breaks remain visible in chunk and kinetic files; malformed blocks cannot pass caption QC', () => {
  const db = freshDb();
  try {
    const settings = settingsFor(db);
    const frame = { w: 900, captionBottom: 1450, faceBottom: 1100 };
    const cues = [{ start: 0, end: 3, text: 'Pehla kadam\nPhir natija' }];
    for (const build of [buildAss, buildKineticAss]) {
      const { ass, issues } = build(cues, { settings, frame });
      assert.equal(issues.length, 0);
      const events = ass.split('\n').filter(line => line.startsWith('Dialogue:'));
      assert.ok(events.every(line => line.includes('\\N')), 'the explicit break exists in every highlighted event');
      assert.ok(ass.includes('Pehla') && ass.includes('natija'), 'no caption words are dropped');
      assert.ok(build([{ ...cues[0], text: 'Pehla\n\nNatija' }], { settings, frame }).issues.some(issue => /empty/.test(issue.reason)));
      assert.ok(build([{ ...cues[0], text: 'Ek\nDo\nTeen' }], { settings, frame }).issues.some(issue => /fit/.test(issue.reason)));
    }
    const small = captionPlacement({}, { settings, frame, fontSize: 24, lineCount: 1 });
    assert.equal(small.fontSize, 24, 'a deliberate small font is not enlarged by the safety minimum');
  } finally { db.close(); }
});
