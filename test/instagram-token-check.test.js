// W0.4 F4: Instagram's token is asked about live (daily and before each publish), not judged from a date saved when it was pasted.
// 20 Nov: Meta refused the token while the saved date said "more than 20 days left", the 7-day warning never fired, and he pressed
// Retry four times blind. No test here touches the network: fetch is replaced.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { saveAccount, getAccount } from '../src/publishing/oauth.js';
import { instagramCheck, afterInstagramRefusal } from '../src/publishing/instagram-check.js';
import { createHandlers } from '../src/jobs/handlers.js';
import { connectionHealth, sendHealthAlerts } from '../src/ops/health.js';
import { publishPost } from '../src/publishing/publisher.js';
import { fakePlatforms, reelPost, secrets as okSecrets, postRow } from './reel-publish-world.js';

const farFuture = () => Date.now() + 40 * 86_400_000;
const secretsWith = (tokens) => ({ has: () => false, get: async () => null, getJson: async (k) => (k === 'instagram_tokens' ? tokens : null), setJson: async () => {}, remove() {} });
const liveSecrets = secretsWith({ access_token: 'ig-token', user_id: '42', expires_at: farFuture(), obtained_at: Date.now() - 5 * 86_400_000 });
const refused = (code = 190, sub = 463) => Response.json({ error: { code, error_subcode: sub, type: 'OAuthException', message: 'Error validating access token' } }, { status: 400 });
const igSetup = () => {
  const db = freshDb();
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved' } });
  saveAccount(db, 'instagram', { status: 'connected', token_expires_at: new Date(farFuture()).toISOString(), scopes: ['instagram_business_content_publish'] });
  return { db, settings };
};

test('a 190 on /me marks the account expired and stores the subcode', async (t) => {
  const { db, settings } = igSetup();
  t.mock.method(globalThis, 'fetch', async () => refused(190, 463));
  const r = await instagramCheck({ db, secrets: liveSecrets, settings });
  assert.equal(r.valid, false);
  assert.equal(r.graphSubcode, 463);
  const account = getAccount(db, 'instagram');
  assert.equal(account.status, 'expired');
  assert.match(account.last_error, /190\/463/);
});

test('a 200 on /me leaves the status connected', async (t) => {
  const { db, settings } = igSetup();
  t.mock.method(globalThis, 'fetch', async () => Response.json({ user_id: '42' }));
  const r = await instagramCheck({ db, secrets: liveSecrets, settings });
  assert.equal(r.valid, true);
  assert.equal(getAccount(db, 'instagram').status, 'connected');
});

test('a rate limit, a server error or no network is not proof of a dead token', async (t) => {
  const { db, settings } = igSetup();
  for (const answer of [() => refused(4, null), () => Response.json({ error: { code: 1 } }, { status: 500 }), () => { throw new TypeError('fetch failed'); }]) {
    t.mock.method(globalThis, 'fetch', async () => answer());
    const r = await instagramCheck({ db, secrets: liveSecrets, settings });
    assert.equal(r.valid, undefined);
    assert.equal(getAccount(db, 'instagram').status, 'connected');
    t.mock.restoreAll();
  }
});

test('no saved token: nothing is asked', async (t) => {
  const { db, settings } = igSetup();
  const calls = t.mock.method(globalThis, 'fetch', async () => Response.json({}));
  const r = await instagramCheck({ db, secrets: secretsWith(null), settings });
  assert.equal(r.checked, false);
  assert.equal(calls.mock.callCount(), 0);
});

test('a 190 from one collect call alone does not flip the status when the check passes', async (t) => {
  const { db, settings } = igSetup();
  t.mock.method(globalThis, 'fetch', async () => Response.json({ user_id: '42' }));
  const err = Object.assign(new Error('Instagram access token is invalid or expired'), { details: { graphCode: 190, graphSubcode: null } });
  await afterInstagramRefusal({ db, secrets: liveSecrets, settings, err });
  assert.equal(getAccount(db, 'instagram').status, 'connected');
});

test('a 190 from a collect call asks Meta, and a dead token is then marked expired', async (t) => {
  const { db, settings } = igSetup();
  t.mock.method(globalThis, 'fetch', async () => refused(190, 467));
  const err = Object.assign(new Error('Instagram access token is invalid or expired'), { details: { graphCode: 190, graphSubcode: null } });
  await afterInstagramRefusal({ db, secrets: liveSecrets, settings, err });
  assert.equal(getAccount(db, 'instagram').status, 'expired');
  // Any other error does not start a check.
  const calls = t.mock.method(globalThis, 'fetch', async () => refused(190, 467));
  saveAccount(db, 'instagram', { status: 'connected' });
  await afterInstagramRefusal({ db, secrets: liveSecrets, settings, err: new Error('boom') });
  assert.equal(calls.mock.callCount(), 0);
});

test('accounts.refresh runs the check even with more than 20 days left', async (t) => {
  const { db, settings } = igSetup();
  const urls = [];
  t.mock.method(globalThis, 'fetch', async (url) => { urls.push(String(url)); return refused(190, 463); });
  const handlers = createHandlers({ db, secrets: liveSecrets, getSettings: () => settings });
  const out = await handlers['accounts.refresh']({}, { log: () => {} });
  assert.ok(urls.some((u) => /\/me\?/.test(u)), 'one call to /me');
  assert.ok(!urls.some((u) => /refresh_access_token/.test(u)), 'a dead token is not refreshed');
  assert.equal(getAccount(db, 'instagram').status, 'expired');
  assert.equal(out.instagramCheck.valid, false);
});

test('health is red after the check fails and sendHealthAlerts sends one message', async (t) => {
  const { db, settings } = igSetup();
  t.mock.method(globalThis, 'fetch', async () => refused(190, 463));
  const quiet = { statfs: () => ({ bavail: 1e9, bsize: 1e3 }), lastBackupFn: () => ({ at: new Date().toISOString(), ok: true }) };
  const before = connectionHealth(db, liveSecrets, settings, quiet).find((s) => s.source === 'instagram');
  assert.equal(before.status, 'green', 'the saved date alone says healthy: that was the bug');
  await instagramCheck({ db, secrets: liveSecrets, settings });
  const sources = connectionHealth(db, liveSecrets, settings, quiet);
  const ig = sources.find((s) => s.source === 'instagram');
  assert.equal(ig.status, 'red');
  assert.match(ig.detail, /190/);
  const sent = [];
  await sendHealthAlerts(db, sources.filter((s) => s.source === 'instagram'), async (m) => { sent.push(m); });
  await sendHealthAlerts(db, sources.filter((s) => s.source === 'instagram'), async (m) => { sent.push(m); });
  assert.equal(sent.length, 1, 'one message, not one per tick');
  assert.match(sent[0], /Instagram/);
});

test('publish for Instagram stops before upload when the check fails', async (t) => {
  const ctx = await reelPost('ig-token-check', 'instagram');
  const world = fakePlatforms(t);
  // The live check asks /me; the platform answers that the token is dead.
  const fetchMock = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (/graph\.instagram\.com\/[^/]+\/me\?/.test(String(url))) return refused(190, 463);
    return fetchMock(url, init);
  });
  await assert.rejects(
    publishPost({ db: ctx.db, secrets: okSecrets, settings: ctx.settings, postId: ctx.postId }),
    (err) => /invalid or expired/.test(err.message) && err.details.graphSubcode === 463,
  );
  assert.deepEqual(world.sent(), [], 'nothing was sent to Instagram');
  assert.equal(world.count('ig.create'), 0);
  assert.equal(postRow(ctx.db, ctx.postId).state, 'failed');
  assert.equal(getAccount(ctx.db, 'instagram').status, 'expired');
  const attempt = ctx.db.get('SELECT details_json FROM publish_attempts WHERE post_id = ?', ctx.postId);
  assert.equal(JSON.parse(attempt.details_json).meta.subcode, 463);
});
