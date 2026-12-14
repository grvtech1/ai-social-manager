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

// ---- review fixes: a 190 without a dead-token subcode is asked twice; a later valid answer clears an expiry this check made ----

const noWait = async () => {};
const answers = (...list) => { let i = 0; return async () => list[Math.min(i++, list.length - 1)](); };

test('a 190 without a subcode once, then a valid answer: the account stays connected', async (t) => {
  const { db, settings } = igSetup();
  const calls = t.mock.method(globalThis, 'fetch', answers(() => refused(190, null), () => Response.json({ user_id: '42' })));
  const waits = [];
  const r = await instagramCheck({ db, secrets: liveSecrets, settings, wait: async (ms) => { waits.push(ms); } });
  assert.equal(r.valid, true);
  assert.equal(getAccount(db, 'instagram').status, 'connected');
  assert.equal(calls.mock.callCount(), 2);
  assert.deepEqual(waits, [60_000], 'asked again about a minute later');
});

test('a 190 without a subcode twice: expired', async (t) => {
  const { db, settings } = igSetup();
  t.mock.method(globalThis, 'fetch', async () => refused(190, null));
  const r = await instagramCheck({ db, secrets: liveSecrets, settings, wait: noWait });
  assert.equal(r.valid, false);
  assert.equal(getAccount(db, 'instagram').status, 'expired');
});

test('a 190 with a dead-token subcode (458, 460, 463, 467) is expired at once, with no second question', async (t) => {
  for (const sub of [458, 460, 463, 467]) {
    const { db, settings } = igSetup();
    const calls = t.mock.method(globalThis, 'fetch', async () => refused(190, sub));
    const waits = [];
    const r = await instagramCheck({ db, secrets: liveSecrets, settings, wait: async (ms) => { waits.push(ms); } });
    assert.equal(r.valid, false, String(sub));
    assert.equal(calls.mock.callCount(), 1);
    assert.deepEqual(waits, []);
    assert.equal(getAccount(db, 'instagram').status, 'expired');
    t.mock.restoreAll();
  }
});

test('a 190 once and then a rate limit proves nothing', async (t) => {
  const { db, settings } = igSetup();
  t.mock.method(globalThis, 'fetch', answers(() => refused(190, null), () => refused(4, null)));
  const r = await instagramCheck({ db, secrets: liveSecrets, settings, wait: noWait });
  assert.equal(r.valid, undefined);
  assert.equal(getAccount(db, 'instagram').status, 'connected');
});

test('expired by this check, then a valid answer: connected again', async (t) => {
  const { db, settings } = igSetup();
  t.mock.method(globalThis, 'fetch', async () => refused(190, 463));
  await instagramCheck({ db, secrets: liveSecrets, settings, wait: noWait });
  assert.equal(getAccount(db, 'instagram').status, 'expired');
  t.mock.restoreAll();
  t.mock.method(globalThis, 'fetch', async () => Response.json({ user_id: '42' }));
  const r = await instagramCheck({ db, secrets: liveSecrets, settings, wait: noWait });
  assert.equal(r.valid, true);
  const account = getAccount(db, 'instagram');
  assert.equal(account.status, 'connected');
  assert.equal(account.last_error, null);
});

test('expired for another reason: a valid answer does not change it', async (t) => {
  const { db, settings } = igSetup();
  saveAccount(db, 'instagram', { status: 'expired', last_error: 'Long-lived token expired' });
  t.mock.method(globalThis, 'fetch', async () => Response.json({ user_id: '42' }));
  await instagramCheck({ db, secrets: liveSecrets, settings, wait: noWait });
  assert.equal(getAccount(db, 'instagram').status, 'expired');
});

test('accounts.refresh asks again for an account this check expired, and reconnects it when Meta accepts the token', async (t) => {
  const { db, settings } = igSetup();
  saveAccount(db, 'instagram', { status: 'expired', last_error: 'Instagram refused the token (Meta code 190/463). Reconnect Instagram in Publishing → Accounts.' });
  const urls = [];
  t.mock.method(globalThis, 'fetch', async (url) => { urls.push(String(url)); return Response.json({ user_id: '42', access_token: 'x', expires_in: 5000000 }); });
  const handlers = createHandlers({ db, secrets: liveSecrets, getSettings: () => settings });
  const out = await handlers['accounts.refresh']({}, { log: () => {} });
  assert.equal(out.instagramCheck.valid, true);
  assert.equal(getAccount(db, 'instagram').status, 'connected');
  assert.ok(urls.some((u) => /\/me\?/.test(u)));
});

test('the check gives up after 10 seconds of silence and proves nothing', async (t) => {
  const { db, settings } = igSetup();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(globalThis, 'fetch', (url, init) => new Promise((resolve, reject) => {
    init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
  }));
  let settled = false;
  const pending = instagramCheck({ db, secrets: liveSecrets, settings, wait: noWait }).then((r) => { settled = true; return r; });
  await Promise.resolve();
  t.mock.timers.tick(9_999);
  await new Promise((r) => setImmediate(r));
  assert.equal(settled, false, 'still waiting at 9.999 s');
  t.mock.timers.tick(1);
  const r = await pending;
  assert.equal(r.checked, false);
  assert.equal(getAccount(db, 'instagram').status, 'connected');
});

// ---- review fix L3: a failing check after a failed reading must not hide the reading's own error ----

test('analytics.collect: if the follow-up check itself fails, the original error and its retry flag survive', async () => {
  const ctx = await reelPost('ig-collect-check', 'instagram');
  ctx.db.run("UPDATE posts SET state = 'published', published_at = ?, remote_id = 'p1' WHERE id = ?", new Date(Date.now() - 3 * 3_600_000).toISOString(), ctx.postId);
  saveAccount(ctx.db, 'instagram', { status: 'connected' });
  const storeDown = Object.assign(new Error('The Windows secret store could not process the value'), { code: 'secret_store_failed', status: 500 });
  const brokenSecrets = { has: () => true, get: async () => { throw storeDown; }, getJson: async () => { throw storeDown; }, setJson: async () => {}, remove() {} };
  let settingsReads = 0;
  const getSettings = () => {
    settingsReads += 1;
    if (settingsReads > 1) throw new Error('settings could not be read for the follow-up check');
    return ctx.settings;
  };
  const handlers = createHandlers({ db: ctx.db, secrets: brokenSecrets, getSettings });
  await assert.rejects(
    handlers['analytics.collect']({ postId: ctx.postId, label: 'early' }, { log: () => {} }),
    (err) => /secret store/.test(err.message) && err.retryable === true,
  );
});
