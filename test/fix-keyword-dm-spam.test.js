// Fix D-C-4: Keyword-DM re-check spam on instagram_comments_unavailable.
// Bug: when a Reel returns 0 readable comments but reports N > 0 comments (Development mode
//      or permission gap), the error is logged but lastChecks is never used to gate the next
//      run. A post younger than 3 days is ALWAYS checked; posts 3-30 days old use
//      checked_json (a 30-min window) but the retryable-timeout path skips that write too.
//      Result: 65+ identical warns per reel per day.
// Fix: in the per-post age gate add a 6-hour error cooldown from lastChecks[id].problem.
//      A recovered reel (empty problem) returns to the normal cadence.
import http from 'node:http';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { newId, nowIso } from '../src/core/util.js';
import { saveAccount } from '../src/publishing/oauth.js';

// ---------- helpers ----------

async function mockGraph(handler) {
  const calls = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const url = new URL(req.url, 'http://x');
      const call = { method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams), headers: req.headers };
      calls.push(call);
      handler(call, res);
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { server, calls, base: `http://127.0.0.1:${server.address().port}` };
}

function jsonReply(res, body, status = 200) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

function seedContentAndPost(db, { remoteId = '18283976377293608', ageMs = 0 } = {}) {
  const contentId = newId('cnt');
  const now = nowIso();
  // publishedAt in the past so age can be controlled by caller.
  const publishedAt = new Date(Date.now() - ageMs).toISOString();
  db.run(
    `INSERT INTO content_items (id, title, state, language, target_platforms_json, created_at, updated_at)
     VALUES (?, 'Test Reel', 'published', 'en', '["instagram"]', ?, ?)`,
    contentId, now, now,
  );
  const versionId = newId('ver');
  db.run(
    `INSERT INTO content_versions (id, content_id, version_no, package_json, content_hash, created_by, created_at)
     VALUES (?, ?, 1, '{}', 'abc', 'test', ?)`,
    versionId, contentId, now,
  );
  const approvalId = newId('apr');
  db.run(
    `INSERT INTO approvals (id, content_id, version_id, content_hash, decision, reviewer, created_at)
     VALUES (?, ?, ?, 'abc', 'approved', 'owner', ?)`,
    approvalId, contentId, versionId, now,
  );
  const postId = newId('pst');
  db.run(
    `INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, remote_id, published_at, created_at, updated_at)
     VALUES (?, ?, 'instagram', ?, ?, 'published', 'publish', ?, ?, ?, ?)`,
    postId, contentId, versionId, approvalId, remoteId, publishedAt, now, now,
  );
  return { contentId, postId, remoteId };
}

function connectInstagram(db) {
  saveAccount(db, 'instagram', {
    status: 'connected',
    account_id: '99999',
    account_name: 'creator',
    scopes: ['instagram_business_basic', 'instagram_business_manage_comments'],
    connected_at: nowIso(),
  });
}

// ── test 1 ─────────────────────────────────────────────────────────────────
// A young post (< 3 days) that returns 0 readable comments but reports count > 0.
// BEFORE fix: run 2 still checks the post (checkedPosts increments again).
// AFTER  fix: run 2 skips the post within the 6-hour error window (checkedPosts = 0).
test('instagram_comments_unavailable: second run within 6 h skips the same reel', async () => {
  const REMOTE_ID = '18283976377293608';
  let callCount = 0;
  const { server, base } = await mockGraph((call, res) => {
    callCount += 1;
    const isCount = call.query?.fields?.includes('comments_count');
    if (isCount) return jsonReply(res, { id: REMOTE_ID, comments_count: 5 });
    // comments endpoint: always returns empty (simulates the Development-mode gap)
    jsonReply(res, { data: [], paging: {} });
  });
  process.env.ASM_TEST_IG_GRAPH = base;
  try {
    const { runKeywordDms, saveKeywordRule } = await import(
      `../src/community/keyword-dm.js?dmspam1=${Date.now()}`
    );
    const db = freshDb('kdm-spam-1');
    const settings = settingsFor(db, { community: { keywordDm: { enabled: true } } });
    connectInstagram(db);
    const { contentId } = seedContentAndPost(db, { remoteId: REMOTE_ID, ageMs: 0 }); // brand-new post
    saveKeywordRule(db, { contentId, keywords: ['plus'], message: 'Link karo!', enabled: true });
    const secrets = { getJson: async () => ({ access_token: 'tok', user_id: '99999', expires_at: Date.now() + 86400_000 }), get: async () => null };

    // Run 1: post is checked, warn fires
    const warnings1 = [];
    const run1 = await runKeywordDms({
      db, secrets, settings,
      log: (msg, _d, level) => { if (level === 'warn') warnings1.push(msg); },
      now: new Date(),
      wait: async () => {},
    });
    assert.equal(run1.checkedPosts, 1, 'run 1 should check the post');
    assert.ok(warnings1.length >= 1, 'run 1 should log at least one warn');
    assert.ok(warnings1.some((w) => /unavailable|0 readable/i.test(w)), 'warn mentions unavailable comments');

    // Run 2: within 6-hour error window — the post must be SKIPPED (cooldown active).
    const warnings2 = [];
    const run2 = await runKeywordDms({
      db, secrets, settings,
      log: (msg, _d, level) => { if (level === 'warn') warnings2.push(msg); },
      now: new Date(Date.now() + 60_000),   // 1 minute later: still within 6 h
      wait: async () => {},
    });
    assert.equal(run2.checkedPosts, 0, 'run 2 must skip the post (6-hour error cooldown)');
    assert.equal(warnings2.filter((w) => /unavailable|0 readable/i.test(w)).length, 0,
      'the same warn must NOT repeat within 6 h');

    db.close();
  } finally {
    server.close();
    delete process.env.ASM_TEST_IG_GRAPH;
  }
});

// ── test 2 ─────────────────────────────────────────────────────────────────
// After the 6-hour window expires the reel goes back to the normal check cadence
// (not permanently blacklisted).
test('instagram_comments_unavailable: reel is re-checked again after the 6-hour cooldown', async () => {
  const REMOTE_ID = '18283976377293609';
  const { server, base } = await mockGraph((call, res) => {
    const isCount = call.query?.fields?.includes('comments_count');
    if (isCount) return jsonReply(res, { id: REMOTE_ID, comments_count: 3 });
    jsonReply(res, { data: [], paging: {} });
  });
  process.env.ASM_TEST_IG_GRAPH = base;
  try {
    const { runKeywordDms, saveKeywordRule } = await import(
      `../src/community/keyword-dm.js?dmspam2=${Date.now()}`
    );
    const db = freshDb('kdm-spam-2');
    const settings = settingsFor(db, { community: { keywordDm: { enabled: true } } });
    connectInstagram(db);
    // Post that is 2 days old (within the always-check window)
    const { contentId } = seedContentAndPost(db, { remoteId: REMOTE_ID, ageMs: 2 * 86400_000 });
    saveKeywordRule(db, { contentId, keywords: ['plus'], message: 'Link here!', enabled: true });
    const secrets = { getJson: async () => ({ access_token: 'tok2', user_id: '99999', expires_at: Date.now() + 86400_000 }), get: async () => null };

    // Run 1: error fires, lastChecks written with problem
    await runKeywordDms({ db, secrets, settings, log: () => {}, now: new Date(), wait: async () => {} });

    // Run 2: 7 hours later — error cooldown expired, reel is re-checked
    const run2 = await runKeywordDms({
      db, secrets, settings, log: () => {},
      now: new Date(Date.now() + 7 * 3600_000),
      wait: async () => {},
    });
    assert.equal(run2.checkedPosts, 1, 'after 6-hour cooldown reel is re-checked');

    db.close();
  } finally {
    server.close();
    delete process.env.ASM_TEST_IG_GRAPH;
  }
});

// ── test 3 ─────────────────────────────────────────────────────────────────
// A rule whose last_check_json records a problem is not permanently suppressed:
// clearing the problem (run after the window) and getting a clean read restores normal cadence.
test('a reel that recovers (no more error) is not permanently suppressed', async () => {
  const REMOTE_ID = '18283976377293610';
  let round = 0;
  const { server, base } = await mockGraph((call, res) => {
    round += 1;
    const isCount = call.query?.fields?.includes('comments_count');
    if (round <= 2) {
      // First two API contacts: the count check (round 1) then empty list (round 2 but
      // the count was already checked in round 1 so we may only get the list).
      if (isCount) return jsonReply(res, { id: REMOTE_ID, comments_count: 3 });
      return jsonReply(res, { data: [], paging: {} });
    }
    // After recovery: the comments endpoint returns real comments and count = 0
    if (isCount) return jsonReply(res, { id: REMOTE_ID, comments_count: 0 });
    jsonReply(res, { data: [], paging: {} });
  });
  process.env.ASM_TEST_IG_GRAPH = base;
  try {
    const { runKeywordDms, saveKeywordRule } = await import(
      `../src/community/keyword-dm.js?dmspam3=${Date.now()}`
    );
    const db = freshDb('kdm-spam-3');
    const settings = settingsFor(db, { community: { keywordDm: { enabled: true } } });
    connectInstagram(db);
    const { contentId } = seedContentAndPost(db, { remoteId: REMOTE_ID, ageMs: 0 });
    saveKeywordRule(db, { contentId, keywords: ['hi'], message: 'Check this out!', enabled: true });
    const secrets = { getJson: async () => ({ access_token: 'tok3', user_id: '99999', expires_at: Date.now() + 86400_000 }), get: async () => null };

    // Run 1: error
    await runKeywordDms({ db, secrets, settings, log: () => {}, now: new Date(), wait: async () => {} });
    // Run 2: 8 hours later — cooldown expired, re-checks. This time count = 0 (no error).
    const run2 = await runKeywordDms({
      db, secrets, settings, log: () => {},
      now: new Date(Date.now() + 8 * 3600_000),
      wait: async () => {},
    });
    assert.equal(run2.checkedPosts, 1, 'recovered reel is checked again');
    // problem in lastChecks should now be null (clean read)
    const rule = db.get('SELECT last_check_json FROM keyword_dm_rules WHERE content_id = ?', contentId);
    const lastCheck = JSON.parse(rule.last_check_json ?? '{}');
    const entry = Object.values(lastCheck)[0];
    assert.ok(!entry?.problem, 'a clean read clears the problem in lastChecks');

    db.close();
  } finally {
    server.close();
    delete process.env.ASM_TEST_IG_GRAPH;
  }
});

// ── test 4 ─────────────────────────────────────────────────────────────
// Only "Instagram hides this reel's comments" waits 6 h; any other failed read is tried again on the next run.
test('a reel whose comments could not be read for another reason (Instagram error) is checked again next run', async () => {
  const REMOTE_ID = '18283976377293699';
  const { server, base } = await mockGraph((call, res) => {
    if (call.query?.fields?.includes('comments_count')) return jsonReply(res, { id: REMOTE_ID, comments_count: 5 });
    jsonReply(res, { error: { message: 'An unexpected error has occurred. Please retry your request later.', code: 2 } }, 500);
  });
  process.env.ASM_TEST_IG_GRAPH = base;
  try {
    const { runKeywordDms, saveKeywordRule } = await import(`../src/community/keyword-dm.js?dmspam4=${Date.now()}`);
    const db = freshDb('kdm-spam-4');
    const settings = settingsFor(db, { community: { keywordDm: { enabled: true } } });
    connectInstagram(db);
    const { contentId } = seedContentAndPost(db, { remoteId: REMOTE_ID, ageMs: 0 });
    saveKeywordRule(db, { contentId, keywords: ['plus'], message: 'Link karo!', enabled: true });
    const secrets = { getJson: async () => ({ access_token: 'tok', user_id: '99999', expires_at: Date.now() + 86400_000 }), get: async () => null };
    const run = (at) => runKeywordDms({ db, secrets, settings, log: () => {}, now: at, wait: async () => {} });
    const run1 = await run(new Date());
    assert.equal(run1.checkedPosts, 1);
    const run2 = await run(new Date(Date.now() + 60_000));
    assert.equal(run2.checkedPosts, 1, 'checked again: no 6-hour wait for a passing Instagram error');
    db.close();
  } finally {
    server.close();
    delete process.env.ASM_TEST_IG_GRAPH;
  }
});
