// A5: Trial Reel eligibility memory — after a refusal, the IG account stores trialReelIneligible
// and the flag is not set for unrelated errors (rate-limit, token, network).
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { getAccount, saveAccount } from '../src/publishing/oauth.js';
import { recordTrialReelIneligible } from '../src/publishing/publisher.js';

test('recordTrialReelIneligible: sets trialReelIneligible and trialReelIneligibleAt on the IG account', () => {
  const db = freshDb();
  // Start with an existing account that has some details already
  saveAccount(db, 'instagram', { status: 'connected', account_id: 'u123', account_name: 'test', details: { accountType: 'CREATOR', source: 'web' } });
  recordTrialReelIneligible(db);
  const account = getAccount(db, 'instagram');
  assert.equal(account.details.trialReelIneligible, true, 'trialReelIneligible must be true');
  assert.ok(account.details.trialReelIneligibleAt, 'trialReelIneligibleAt must be set');
  // Existing details must be preserved (immutable merge)
  assert.equal(account.details.accountType, 'CREATOR', 'existing detail accountType must be preserved');
  assert.equal(account.details.source, 'web', 'existing detail source must be preserved');
});

test('recordTrialReelIneligible: works on an account with no prior details', () => {
  const db = freshDb();
  saveAccount(db, 'instagram', { status: 'connected' });
  recordTrialReelIneligible(db);
  const account = getAccount(db, 'instagram');
  assert.equal(account.details.trialReelIneligible, true);
  assert.ok(account.details.trialReelIneligibleAt);
});

test('recordTrialReelIneligible: calling twice keeps trialReelIneligible true and updates the timestamp', () => {
  const db = freshDb();
  saveAccount(db, 'instagram', { status: 'connected' });
  recordTrialReelIneligible(db);
  const first = getAccount(db, 'instagram').details.trialReelIneligibleAt;
  recordTrialReelIneligible(db);
  const second = getAccount(db, 'instagram').details.trialReelIneligibleAt;
  assert.equal(getAccount(db, 'instagram').details.trialReelIneligible, true);
  assert.ok(second >= first, 'second call should not go back in time');
});

test('publishPost: saves trialReelIneligible on trialRefused error, does not on rate-limit', async () => {
  const db = freshDb();
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved', platforms: ['instagram'] } });
  saveAccount(db, 'instagram', { status: 'connected', account_id: 'u1', scopes: ['instagram_business_content_publish'] });

  // Helpers: a fake post row in 'scheduled' state
  const { newId, nowIso } = await import('../src/core/util.js');
  const { addVersion, createContentItem } = await import('../src/content/store.js');
  const { packageFromIdea } = await import('../src/scripting/template.js');
  const { getIdea } = await import('../src/research/ideas.js');
  const { fakeRenderAndQc } = await import('./helpers.js');
  const { approve } = await import('../src/content/store.js');
  const { schedulePublishing } = await import('../src/publishing/publisher.js');

  const idea = getIdea('token-basics');
  const item = createContentItem(db, { title: idea.title, series: idea.series, pillar: idea.pillar, platforms: ['instagram'] });
  const v = addVersion(db, item.id, packageFromIdea(idea, settings), { createdBy: 'template' });
  const { renderId } = await fakeRenderAndQc(db, item.id, v.id);
  await approve(db, item.id, { reviewer: 'owner', versionId: v.id, acknowledged: ['disclosure.ai'] });
  schedulePublishing(db, settings, item.id, { platforms: ['instagram'], at: null, mode: 'now', actor: 'owner' });
  const post = db.get("SELECT * FROM posts WHERE content_id = ?", item.id);

  const { publishPost } = await import('../src/publishing/publisher.js');
  const { IntegrationError } = await import('../src/core/errors.js');

  // Adapter that throws a trialRefused IntegrationError
  const trialRefusedError = new IntegrationError('Trial Reel nahi mili', {
    retryable: false, status: 400, details: { trialRefused: true },
  });
  const trialAdapter = { instagram: async () => { throw trialRefusedError; } };

  const job = { id: 'job1', attempts: 1, max_attempts: 4 };
  await assert.rejects(
    () => publishPost({ db, secrets: null, settings, postId: post.id, job, log: () => {}, adapters: trialAdapter }),
    (err) => { assert.equal(err.details?.trialRefused, true); return true; },
  );
  const igAccount = getAccount(db, 'instagram');
  assert.equal(igAccount.details.trialReelIneligible, true, 'trialReelIneligible must be saved');
  assert.ok(igAccount.details.trialReelIneligibleAt, 'timestamp must be saved');
});

test('publishPost: does NOT set trialReelIneligible on a rate-limit error', async () => {
  const db = freshDb();
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved', platforms: ['instagram'] } });
  saveAccount(db, 'instagram', { status: 'connected', account_id: 'u1', scopes: ['instagram_business_content_publish'] });

  const { addVersion, createContentItem, approve } = await import('../src/content/store.js');
  const { packageFromIdea } = await import('../src/scripting/template.js');
  const { getIdea } = await import('../src/research/ideas.js');
  const { fakeRenderAndQc } = await import('./helpers.js');
  const { schedulePublishing } = await import('../src/publishing/publisher.js');

  const idea = getIdea('token-basics');
  const item = createContentItem(db, { title: idea.title, series: idea.series, pillar: idea.pillar, platforms: ['instagram'] });
  const v = addVersion(db, item.id, packageFromIdea(idea, settings), { createdBy: 'template' });
  await fakeRenderAndQc(db, item.id, v.id);
  await approve(db, item.id, { reviewer: 'owner', versionId: v.id, acknowledged: ['disclosure.ai'] });
  schedulePublishing(db, settings, item.id, { platforms: ['instagram'], at: null, mode: 'now', actor: 'owner' });
  const post = db.get("SELECT * FROM posts WHERE content_id = ?", item.id);

  const { publishPost } = await import('../src/publishing/publisher.js');
  const { IntegrationError } = await import('../src/core/errors.js');

  // Rate limit error — retryable: true, no trialRefused
  const rateLimitError = new IntegrationError('Rate limited', { retryable: true, status: 429 });
  const rlAdapter = { instagram: async () => { throw rateLimitError; } };
  const job = { id: 'job1', attempts: 1, max_attempts: 4 };

  await assert.rejects(() => publishPost({ db, secrets: null, settings, postId: post.id, job, log: () => {}, adapters: rlAdapter }));
  const igAccount = getAccount(db, 'instagram');
  assert.equal(igAccount.details.trialReelIneligible, undefined, 'must NOT set flag for rate-limit errors');
});
