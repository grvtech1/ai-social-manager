import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor, fakeRenderAndQc } from './helpers.js';
import { createContentItem, addVersion, approve, latestQc } from '../src/content/store.js';
import { applyPresenter } from '../src/content/presenter.js';
import { creatorReviewChecks, withCreatorReview } from '../src/qc/creator-review.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { updateSettings } from '../src/core/settings.js';
import { exportPackage } from '../src/publishing/export.js';
import { schedulePublishing, publishPost } from '../src/publishing/publisher.js';
import { saveAccount } from '../src/publishing/oauth.js';

test('camera review is explicit, render-bound and does not certify expressions from numbers', () => {
  const pkg = { presenter: { mode: 'camera' } };
  const checks = creatorReviewChecks(pkg, { id: 'r1', tts_provider: 'camera' });
  assert.equal(checks.length, 3);
  assert.ok(checks.every(c => c.status === 'manual'));
  assert.match(checks[0].detail, /complete final video with sound/);
  assert.match(checks[1].detail, /hair and skin colour/);
  const qc = { render_id: 'r1', result: 'pass', checks: [] };
  assert.equal(withCreatorReview(qc, pkg, { id: 'r2', tts_provider: 'camera' }), qc);
  assert.equal(withCreatorReview(qc, pkg, { id: 'r1', tts_provider: 'camera' }).result, 'warn');
  assert.equal(withCreatorReview({ ...qc, result: 'fail' }, pkg, { id: 'r1', tts_provider: 'camera' }).result, 'fail', 'an unexplained blocking result stays blocked');
  assert.deepEqual(creatorReviewChecks({ presenter: { mode: 'none' } }, { tts_provider: 'upload' }).map(c => c.id), ['creator.delivery', 'creator.visuals', 'creator.payoff']);
});
test('legacy or forged passing camera QC cannot bypass the current creator review', async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const item = createContentItem(db, { title: 'Tokens', series: 'ai-in-30', pillar: 'tutorial' });
  const pkg = applyPresenter(packageFromIdea(getIdea('token-basics'), settings), { mode: 'camera', assetId: 'ast_test' });
  const v = addVersion(db, item.id, pkg, { createdBy: 'test' });
  await fakeRenderAndQc(db, item.id, v.id, { qcResult: 'pass', checks: [{ id: 'creator.delivery', status: 'pass' }] });
  const report = latestQc(db, v.id);
  const required = report.checks.filter(c => c.status === 'manual').map(c => c.id);
  assert.equal(required.length, 3);
  await assert.rejects(approve(db, item.id, { reviewer: 'owner', versionId: v.id, acknowledged: [] }), /acknowledged/);
  await assert.rejects(approve(db, item.id, { reviewer: 'owner', versionId: v.id, acknowledged: required.slice(1) }), /acknowledged/);
  const approval = await approve(db, item.id, { reviewer: 'owner', versionId: v.id, acknowledged: required });
  assert.ok(approval.video_sha256);
  db.close();
});

test('an AI twin render needs its own identity, voice and delivery judgments; camera stays at three', () => {
  const twin = creatorReviewChecks({ presenter: { mode: 'avatar' }, disclosures: { syntheticVoice: true, aiTwin: true } }, { id: 'r1', tts_provider: 'avatar' });
  assert.deepEqual(twin.map(c => c.id), ['creator.avatar_identity', 'creator.voice', 'creator.delivery', 'creator.visuals', 'creator.payoff']);
  assert.ok(twin.every(c => c.status === 'manual'), 'only the creator can decide these');
  assert.match(twin[0].detail, /teeth keep their real shade, shape and gaps/);
  assert.match(twin[0].detail, /sharpness or detail ratio does not decide this/);
  assert.match(twin[1].detail, /Speech recognition matching the script or a pitch number does not decide this/);
  // An avatar clip speaking your own recording has no cloned voice to judge.
  const ownVoice = creatorReviewChecks({ presenter: { mode: 'avatar' }, disclosures: { syntheticVoice: false } }, { id: 'r1', tts_provider: 'avatar' });
  assert.ok(!ownVoice.some(c => c.id === 'creator.voice'));
  assert.ok(ownVoice.some(c => c.id === 'creator.avatar_identity'));
  assert.deepEqual(creatorReviewChecks({ presenter: { mode: 'camera' } }, { id: 'r1', tts_provider: 'camera' }).map(c => c.id), ['creator.delivery', 'creator.visuals', 'creator.payoff']);
});

test('an AI twin cannot be approved on a privacy tick alone, and a replaced render needs fresh judgments', async () => {
  const db = freshDb();
  const settings = settingsFor(db, { review: { humanOnly: false } });
  const item = createContentItem(db, { title: 'Agents', series: 'ai-in-30', pillar: 'tutorial' });
  const pkg = applyPresenter(packageFromIdea(getIdea('token-basics'), settings), { mode: 'avatar', assetId: 'ast_twin0001', focusY: 0.38, clonedVoice: true });
  const v = addVersion(db, item.id, pkg, { createdBy: 'test' });
  // A legacy report that claims everything passed, with only a generic presenter/privacy check.
  const { renderId } = await fakeRenderAndQc(db, item.id, v.id, { qcResult: 'pass', checks: [{ id: 'presenter.review', status: 'manual', label: 'x', group: 'g', detail: '' }, { id: 'creator.avatar_identity', status: 'pass', label: 'x', group: 'g', detail: '' }] });
  db.run("UPDATE renders SET tts_provider = 'avatar' WHERE id = ?", renderId);
  const report = latestQc(db, v.id);
  const manual = report.checks.filter(c => c.status === 'manual').map(c => c.id);
  for (const id of ['creator.avatar_identity', 'creator.voice', 'creator.delivery', 'creator.visuals', 'creator.payoff']) assert.ok(manual.includes(id), `${id} required`);
  assert.equal(report.checks.find(c => c.id === 'creator.avatar_identity').status, 'manual', 'a stored "pass" cannot stand in for the creator');
  await assert.rejects(approve(db, item.id, { reviewer: 'owner', versionId: v.id, acknowledged: ['presenter.review'] }), /acknowledged/);
  await assert.rejects(approve(db, item.id, { reviewer: 'owner', versionId: v.id, acknowledged: manual.filter(id => id !== 'creator.voice') }), /acknowledged/, 'voice not listened to = not approved');
  const first = await approve(db, item.id, { reviewer: 'owner', versionId: v.id, acknowledged: manual });
  assert.ok(first.video_sha256);
  // The twin is re-rendered (new video): the earlier approval no longer covers it.
  const again = await fakeRenderAndQc(db, item.id, v.id, { qcResult: 'pass', checks: [] });
  db.run("UPDATE renders SET tts_provider = 'avatar' WHERE id = ?", again.renderId);
  await assert.rejects(exportPackage({ db, settings, contentId: item.id }), /Only approved content can be exported/, 'a new render sends the item back to review');
  // Even if the state were left at "approved", the approval is bound to the old render.
  db.run("UPDATE content_items SET state = 'approved' WHERE id = ?", item.id);
  await assert.rejects(exportPackage({ db, settings, contentId: item.id }), /changed on disk|no longer matches what was reviewed|Current quality requirements/);
  db.run("UPDATE content_items SET state = 'review_required' WHERE id = ?", item.id);
  await assert.rejects(approve(db, item.id, { reviewer: 'owner', versionId: v.id, acknowledged: [] }), /acknowledged/, 'the new render needs the judgments again');
  assert.ok(await approve(db, item.id, { reviewer: 'owner', versionId: v.id, acknowledged: latestQc(db, v.id).checks.filter(c => c.status === 'manual').map(c => c.id) }));
  db.close();
});

test('Human-only still blocks an AI twin even with every creator judgment acknowledged', async () => {
  const db = freshDb();
  const settings = settingsFor(db, { review: { humanOnly: true } });
  const item = createContentItem(db, { title: 'Agents', series: 'ai-in-30', pillar: 'tutorial' });
  const pkg = applyPresenter(packageFromIdea(getIdea('token-basics'), settings), { mode: 'avatar', assetId: 'ast_twin0001', focusY: 0.38, clonedVoice: true });
  const v = addVersion(db, item.id, pkg, { createdBy: 'test' });
  const { renderId } = await fakeRenderAndQc(db, item.id, v.id, { qcResult: 'pass', checks: [] });
  db.run("UPDATE renders SET tts_provider = 'avatar' WHERE id = ?", renderId);
  const report = latestQc(db, v.id);
  assert.equal(report.checks.find(c => c.id === 'human.only')?.status, 'fail');
  await assert.rejects(approve(db, item.id, { reviewer: 'owner', versionId: v.id, acknowledged: report.checks.filter(c => c.status === 'manual').map(c => c.id) }), /blocking failures/);
  db.close();
});

test('current Human-only preference blocks legacy synthetic approval, export and publication', async () => {
  const db = freshDb();
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved' }, review: { humanOnly: false } });
  const item = createContentItem(db, { title: 'Tokens', series: 'ai-in-30', pillar: 'tutorial' });
  const v = addVersion(db, item.id, packageFromIdea(getIdea('token-basics'), settings), { createdBy: 'test' });
  const { renderId } = await fakeRenderAndQc(db, item.id, v.id, { qcResult: 'pass', checks: [] });
  db.run("UPDATE renders SET tts_provider = 'kokoro' WHERE id = ?", renderId);
  assert.equal(latestQc(db, v.id).result, 'warn', 'synthetic narration still needs creator judgments with Human-only off');
  await approve(db, item.id, { reviewer: 'owner', versionId: v.id, acknowledged: latestQc(db, v.id).checks.filter(c => c.status === 'manual').map(c => c.id) });
  updateSettings(db, { review: { humanOnly: true } }, 'test');
  assert.equal(latestQc(db, v.id).checks.find(c => c.id === 'human.only').status, 'fail');
  await assert.rejects(exportPackage({ db, settings, contentId: item.id }), /Current quality requirements/);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM exports').n, 0);
  saveAccount(db, 'youtube', { status: 'connected' });
  const [postId] = schedulePublishing(db, settings, item.id, { platforms: ['youtube'] });
  const result = await publishPost({ db, settings, secrets: null, postId });
  assert.equal(result.held, true, 'held before any platform/token call');
  assert.equal(db.get('SELECT state FROM posts WHERE id = ?', postId).state, 'held_for_review');
  await assert.rejects(approve(db, item.id, { reviewer: 'owner', versionId: v.id }), /blocking failures/);
  updateSettings(db, { review: { humanOnly: false } }, 'test');
  assert.equal(latestQc(db, v.id).result, 'warn', 'changing the preference back removes only the policy block, not creator review');
  db.close();
});
