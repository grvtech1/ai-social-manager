// Tests for review finding #1: least-privilege OAuth scopes.
// Covers: instagramScopes(), requestedScopes(), youtubeAuthUrl (no include_granted_scopes),
// and the scope checks in publisher.js that stop a publish before a 403.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor, fakeRenderAndQc } from './helpers.js';
import { instagramScopes } from '../src/publishing/instagram.js';
import { requestedScopes, YOUTUBE_SCOPES, youtubeAuthUrl } from '../src/publishing/youtube.js';
import { saveAccount } from '../src/publishing/oauth.js';
import { addVersion, approve, createContentItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { schedulePublishing, publishPost } from '../src/publishing/publisher.js';

// --- Instagram scope function ---

test('instagramScopes: export_only returns only read-only scopes', () => {
  const db = freshDb();
  const s = settingsFor(db, { publishing: { mode: 'export_only' }, community: { fetchComments: false, draftReplies: false } });
  const scopes = instagramScopes(s);
  assert.ok(scopes.includes('instagram_business_basic'), 'always includes basic');
  assert.ok(scopes.includes('instagram_business_manage_insights'), 'always includes insights');
  assert.ok(!scopes.includes('instagram_business_content_publish'), 'export_only must not include content_publish');
  assert.ok(!scopes.includes('instagram_business_manage_comments'), 'no comment scope without community features');
  db.close();
});

test('instagramScopes: publish_approved includes content_publish', () => {
  const db = freshDb();
  const s = settingsFor(db, { publishing: { mode: 'publish_approved' }, community: { fetchComments: false, draftReplies: false } });
  const scopes = instagramScopes(s);
  assert.ok(scopes.includes('instagram_business_content_publish'));
  db.close();
});

test('instagramScopes: auto mode includes content_publish', () => {
  const db = freshDb();
  const s = settingsFor(db, { publishing: { mode: 'auto' }, community: { fetchComments: false, draftReplies: false } });
  const scopes = instagramScopes(s);
  assert.ok(scopes.includes('instagram_business_content_publish'));
  db.close();
});

test('instagramScopes: fetchComments=true adds manage_comments', () => {
  const db = freshDb();
  const s = settingsFor(db, { community: { fetchComments: true, draftReplies: false } });
  const scopes = instagramScopes(s);
  assert.ok(scopes.includes('instagram_business_manage_comments'), 'comment fetching needs manage_comments');
  db.close();
});

test('instagramScopes: draftReplies=true adds manage_comments', () => {
  const db = freshDb();
  const s = settingsFor(db, { community: { fetchComments: false, draftReplies: true } });
  const scopes = instagramScopes(s);
  assert.ok(scopes.includes('instagram_business_manage_comments'), 'replies need manage_comments');
  db.close();
});

test('instagramScopes: both community features off → no manage_comments', () => {
  const db = freshDb();
  const s = settingsFor(db, { community: { fetchComments: false, draftReplies: false } });
  const scopes = instagramScopes(s);
  assert.ok(!scopes.includes('instagram_business_manage_comments'));
  db.close();
});

// --- YouTube requestedScopes function ---

test('requestedScopes: export_only has only readonly + analytics', () => {
  const db = freshDb();
  const s = settingsFor(db, { publishing: { mode: 'export_only' }, community: { fetchComments: false, draftReplies: false } });
  const scopes = requestedScopes(s);
  assert.ok(scopes.includes(YOUTUBE_SCOPES.readonly), 'readonly always present');
  assert.ok(scopes.includes(YOUTUBE_SCOPES.analytics), 'analytics always present');
  assert.ok(!scopes.includes(YOUTUBE_SCOPES.upload), 'no upload in export_only');
  assert.ok(!scopes.includes(YOUTUBE_SCOPES.comments), 'no force-ssl without reply feature');
  db.close();
});

test('requestedScopes: publish_approved includes youtube.upload', () => {
  const db = freshDb();
  const s = settingsFor(db, { publishing: { mode: 'publish_approved' }, community: { fetchComments: false, draftReplies: false } });
  const scopes = requestedScopes(s);
  assert.ok(scopes.includes(YOUTUBE_SCOPES.upload));
  db.close();
});

test('requestedScopes: auto mode includes youtube.upload', () => {
  const db = freshDb();
  const s = settingsFor(db, { publishing: { mode: 'auto' }, community: { fetchComments: false, draftReplies: false } });
  const scopes = requestedScopes(s);
  assert.ok(scopes.includes(YOUTUBE_SCOPES.upload));
  db.close();
});

test('requestedScopes: fetchComments only (no replies) excludes force-ssl', () => {
  const db = freshDb();
  const s = settingsFor(db, { community: { fetchComments: true, draftReplies: false } });
  const scopes = requestedScopes(s);
  assert.ok(!scopes.includes(YOUTUBE_SCOPES.comments), 'reading comments works with youtube.readonly');
  db.close();
});

test('requestedScopes: draftReplies=true includes force-ssl', () => {
  const db = freshDb();
  const s = settingsFor(db, { community: { fetchComments: false, draftReplies: true } });
  const scopes = requestedScopes(s);
  assert.ok(scopes.includes(YOUTUBE_SCOPES.comments), 'posting replies needs force-ssl');
  db.close();
});

// --- YouTube auth URL: include_granted_scopes must be removed ---

test('youtubeAuthUrl does not include include_granted_scopes', async () => {
  const db = freshDb();
  const s = settingsFor(db, { publishing: { mode: 'publish_approved' } });
  const fakeSecrets = { get: async (k) => (k === 'google_client_id' ? 'client-id-test' : k === 'google_client_secret' ? 'test-secret' : null) };
  const url = await youtubeAuthUrl({ secrets: fakeSecrets, settings: s, redirectUri: 'http://127.0.0.1:9999/cb', state: 'state-abc', challenge: 'challenge-abc' });
  assert.ok(!url.includes('include_granted_scopes'), `URL must not contain include_granted_scopes, got: ${url}`);
  db.close();
});

// --- Publisher scope checks ---

async function readyItem(db, settings) {
  const item = createContentItem(db, { title: 'Scope gate test', series: 'ai-in-30', pillar: 'tutorial' });
  const v = addVersion(db, item.id, packageFromIdea(getIdea('agents-explained'), settings), { createdBy: 'template' });
  await fakeRenderAndQc(db, item.id, v.id);
  await approve(db, item.id, { reviewer: 'owner', versionId: v.id, acknowledged: ['disclosure.ai'] });
  return item;
}

test('YouTube publish with read-only account gives reconnect error before any API call', async () => {
  const db = freshDb();
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved' } });
  // Connected but only with read-only scopes (no upload)
  saveAccount(db, 'youtube', { status: 'connected', scopes: [YOUTUBE_SCOPES.readonly, YOUTUBE_SCOPES.analytics] });
  const item = await readyItem(db, settings);
  const [postId] = schedulePublishing(db, settings, item.id, { platforms: ['youtube'] });
  const err = await publishPost({ db, secrets: {}, settings, postId }).catch((e) => e);
  assert.ok(err instanceof Error, 'publish should have thrown');
  assert.match(err.message, /YouTube/i, 'error names YouTube');
  assert.match(err.hint ?? '', /Reconnect YouTube/i, 'hint tells user to reconnect');
  db.close();
});

test('Instagram publish with read-only account gives reconnect error before any API call', async () => {
  const db = freshDb();
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved' } });
  // Connected but no content_publish scope
  saveAccount(db, 'instagram', { status: 'connected', scopes: ['instagram_business_basic', 'instagram_business_manage_insights'] });
  const item = await readyItem(db, settings);
  const [postId] = schedulePublishing(db, settings, item.id, { platforms: ['instagram'] });
  const err = await publishPost({ db, secrets: {}, settings, postId }).catch((e) => e);
  assert.ok(err instanceof Error, 'publish should have thrown');
  assert.match(err.message, /Instagram/i, 'error names Instagram');
  assert.match(err.hint ?? '', /Reconnect Instagram/i, 'hint tells user to reconnect');
  db.close();
});
