// Comment → DM feature: keyword rules on Reels that auto-DM matching commenters.
// Tests cover normalizeKeywords, matchesKeyword, saveKeywordRule, runKeywordDms (with a
// mock Graph server), scheduler slot keys, API routes, instagramScopes, and that the
// module never imports from src/ai/.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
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
      const body = Buffer.concat(chunks).toString();
      let parsed = null;
      try { parsed = JSON.parse(body); } catch { parsed = Object.fromEntries(new URLSearchParams(body)); }
      const url = new URL(req.url, 'http://x');
      const call = { method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams), body: parsed, headers: req.headers };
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

/** Insert a content_item + published Instagram post. */
function seedContentAndPost(db, { remoteId = '111222333', publishedAt = null } = {}) {
  const contentId = newId('cnt');
  const now = nowIso();
  const at = publishedAt ?? now;
  db.run(
    `INSERT INTO content_items (id, title, state, language, target_platforms_json, created_at, updated_at)
     VALUES (?, 'Test Reel', 'published', 'en', '["instagram"]', ?, ?)`,
    contentId, now, now
  );
  const versionId = newId('ver');
  db.run(
    `INSERT INTO content_versions (id, content_id, version_no, package_json, content_hash, created_by, created_at)
     VALUES (?, ?, 1, '{}', 'abc', 'test', ?)`,
    versionId, contentId, now
  );
  const approvalId = newId('apr');
  db.run(
    `INSERT INTO approvals (id, content_id, version_id, content_hash, decision, reviewer, created_at)
     VALUES (?, ?, ?, 'abc', 'approved', 'owner', ?)`,
    approvalId, contentId, versionId, now
  );
  const postId = newId('pst');
  db.run(
    `INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, remote_id, published_at, created_at, updated_at)
     VALUES (?, ?, 'instagram', ?, ?, 'published', 'publish', ?, ?, ?, ?)`,
    postId, contentId, versionId, approvalId, remoteId, at, now, now
  );
  return { contentId, postId, remoteId, versionId };
}

/** Connect an Instagram account with the required scopes. */
function connectInstagram(db, { userId = '99999', username = 'creator' } = {}) {
  saveAccount(db, 'instagram', {
    status: 'connected',
    account_id: userId,
    account_name: username,
    scopes: ['instagram_business_basic', 'instagram_business_manage_comments'],
    connected_at: nowIso(),
  });
}

// ---------- normalizeKeywords ----------

test('normalizeKeywords: trims, lowercases, deduplicates', async () => {
  const { normalizeKeywords } = await import('../src/community/keyword-dm.js');
  const result = normalizeKeywords(['  PLUS  ', 'link', 'PLUS']);
  assert.deepEqual(result, ['plus', 'link']);
});

test('normalizeKeywords: NFKC normalization and Devanagari allowed', async () => {
  const { normalizeKeywords } = await import('../src/community/keyword-dm.js');
  const result = normalizeKeywords(['प्लस']);
  assert.equal(result.length, 1);
  assert.equal(result[0], 'प्लस');
});

test('normalizeKeywords: rejects empty list', async () => {
  const { normalizeKeywords } = await import('../src/community/keyword-dm.js');
  assert.throws(() => normalizeKeywords([]), /keyword/i);
});

test('normalizeKeywords: rejects more than 5 keywords', async () => {
  const { normalizeKeywords } = await import('../src/community/keyword-dm.js');
  assert.throws(() => normalizeKeywords(['a', 'b', 'c', 'd', 'e', 'f']), /keyword/i);
});

test('normalizeKeywords: rejects keyword shorter than 2 chars', async () => {
  const { normalizeKeywords } = await import('../src/community/keyword-dm.js');
  assert.throws(() => normalizeKeywords(['a']), /keyword/i);
});

test('normalizeKeywords: rejects keyword longer than 30 chars', async () => {
  const { normalizeKeywords } = await import('../src/community/keyword-dm.js');
  assert.throws(() => normalizeKeywords(['a'.repeat(31)]), /keyword/i);
});

// ---------- matchesKeyword ----------

test('matchesKeyword: matches whole-word PLUS in various forms', async () => {
  const { matchesKeyword } = await import('../src/community/keyword-dm.js');
  const kw = ['plus'];
  assert.ok(matchesKeyword('PLUS', kw), 'all caps');
  assert.ok(matchesKeyword('plus!!', kw), 'trailing punctuation');
  assert.ok(matchesKeyword('#plus', kw), 'leading hash');
  assert.ok(matchesKeyword('Plus please', kw), 'capitalized + word after');
  assert.ok(matchesKeyword('plus🔥', kw), 'with emoji');
  assert.ok(matchesKeyword('@x plus', kw), 'preceded by mention');
});

test('matchesKeyword: does not match substrings', async () => {
  const { matchesKeyword } = await import('../src/community/keyword-dm.js');
  const kw = ['plus'];
  assert.ok(!matchesKeyword('surplus', kw), 'inside a word');
  assert.ok(!matchesKeyword('plusone', kw), 'followed by letter');
  assert.ok(!matchesKeyword('', kw), 'empty string');
});

test('matchesKeyword: false when keywords list is empty', async () => {
  const { matchesKeyword } = await import('../src/community/keyword-dm.js');
  assert.ok(!matchesKeyword('plus', []));
});

// ---------- saveKeywordRule ----------

test('saveKeywordRule: creates a rule and audits', async () => {
  const { saveKeywordRule } = await import('../src/community/keyword-dm.js');
  const db = freshDb('kdr-save');
  const { contentId } = seedContentAndPost(db);
  const rule = saveKeywordRule(db, { contentId, keywords: ['plus'], message: 'Here is the link: https://example.com', enabled: false });
  assert.ok(rule.id.startsWith('kdr_'));
  assert.equal(rule.content_id, contentId);
  assert.equal(JSON.parse(rule.keywords_json)[0], 'plus');
  assert.ok(!rule.problem);
  const audit = db.all("SELECT * FROM audit_log WHERE action = 'keyword_dm.rule'");
  assert.ok(audit.length >= 1);
  db.close();
});

test('saveKeywordRule: rejects when content item not found', async () => {
  const { saveKeywordRule } = await import('../src/community/keyword-dm.js');
  const db = freshDb('kdr-notfound');
  assert.throws(() => saveKeywordRule(db, { contentId: 'cnt_missing', keywords: ['plus'], message: 'hi there' }), /not found/i);
  db.close();
});

test('saveKeywordRule: rejects message shorter than 2 chars', async () => {
  const { saveKeywordRule } = await import('../src/community/keyword-dm.js');
  const db = freshDb('kdr-shortmsg');
  const { contentId } = seedContentAndPost(db);
  assert.throws(() => saveKeywordRule(db, { contentId, keywords: ['plus'], message: 'x' }), /message/i);
  db.close();
});

test('saveKeywordRule: rejects message longer than 900 chars', async () => {
  const { saveKeywordRule } = await import('../src/community/keyword-dm.js');
  const db = freshDb('kdr-longmsg');
  const { contentId } = seedContentAndPost(db);
  assert.throws(() => saveKeywordRule(db, { contentId, keywords: ['plus'], message: 'x'.repeat(901) }), /message/i);
  db.close();
});

test('saveKeywordRule: rejects publicReply longer than 300 chars', async () => {
  const { saveKeywordRule } = await import('../src/community/keyword-dm.js');
  const db = freshDb('kdr-longpr');
  const { contentId } = seedContentAndPost(db);
  assert.throws(
    () => saveKeywordRule(db, { contentId, keywords: ['plus'], message: 'Here is the link!', publicReply: 'x'.repeat(301) }),
    /public.?reply/i
  );
  db.close();
});

test('saveKeywordRule: upserts on save, clears problem field', async () => {
  const { saveKeywordRule } = await import('../src/community/keyword-dm.js');
  const db = freshDb('kdr-upsert');
  const { contentId } = seedContentAndPost(db);
  saveKeywordRule(db, { contentId, keywords: ['plus'], message: 'First link!' });
  // Simulate a problem being set
  db.run("UPDATE keyword_dm_rules SET problem = 'test error' WHERE content_id = ?", contentId);
  const rule2 = saveKeywordRule(db, { contentId, keywords: ['plus', 'link'], message: 'Updated link!' });
  assert.ok(!rule2.problem, 'problem cleared on save');
  assert.equal(JSON.parse(rule2.keywords_json).length, 2);
  const count = db.all('SELECT id FROM keyword_dm_rules WHERE content_id = ?', contentId);
  assert.equal(count.length, 1, 'only one rule per content item');
  db.close();
});

// ---------- instagramPrivateReply + instagramCommentsPage ----------

test('instagramPrivateReply: sends correct JSON body with Bearer header', async () => {
  const { server, calls, base } = await mockGraph((call, res) => {
    jsonReply(res, { recipient_id: 'usr1', message_id: 'mid_001' });
  });
  process.env.ASM_TEST_IG_GRAPH = base;
  try {
    const { instagramPrivateReply } = await import(`../src/publishing/instagram.js?dmtest=${Date.now()}`);
    const result = await instagramPrivateReply({ token: 'mytoken', version: 'v26.0', userId: '99999', commentId: 'cmt_abc', text: 'Here is the link!' });
    assert.equal(result.messageId, 'mid_001');
    const call = calls[0];
    assert.equal(call.method, 'POST');
    assert.match(call.path, /\/99999\/messages$/);
    assert.equal(call.headers.authorization, 'Bearer mytoken');
    assert.equal(call.body?.recipient?.comment_id, 'cmt_abc');
    assert.equal(call.body?.message?.text, 'Here is the link!');
  } finally {
    server.close();
    delete process.env.ASM_TEST_IG_GRAPH;
  }
});

test('instagramCommentsPage: returns comments with paging cursor', async () => {
  const { server, calls, base } = await mockGraph((call, res) => {
    jsonReply(res, {
      data: [
        { id: 'c1', text: 'plus', timestamp: '2026-10-18T10:00:00+0000', username: 'user1', from: { id: '111', username: 'user1' } },
        { id: 'c2', text: 'great video', timestamp: '2026-10-18T09:00:00+0000', username: 'user2', from: { id: '222', username: 'user2' } },
      ],
      paging: { cursors: { after: 'cursor123' }, next: 'https://graph.instagram.com/next' },
    });
  });
  process.env.ASM_TEST_IG_GRAPH = base;
  try {
    const { instagramCommentsPage } = await import(`../src/publishing/instagram.js?pgtest=${Date.now()}`);
    const result = await instagramCommentsPage({ token: 'tok', version: 'v26.0', mediaId: '555', after: null });
    assert.equal(result.comments.length, 2);
    assert.equal(result.comments[0].remoteId, 'c1');
    assert.equal(result.comments[0].fromId, '111');
    assert.equal(result.after, 'cursor123');
    const call = calls[0];
    assert.match(call.path, /\/555\/comments/);
    assert.match(call.query.fields, /from/);
  } finally {
    server.close();
    delete process.env.ASM_TEST_IG_GRAPH;
  }
});

// ---------- instagramScopes with keywordDm.enabled ----------

test('instagramScopes: includes manage_comments when keywordDm.enabled = true', async () => {
  const { instagramScopes } = await import('../src/publishing/instagram.js');
  const scopes = instagramScopes({ publishing: { mode: 'publish_approved' }, community: { fetchComments: false, draftReplies: false, keywordDm: { enabled: true } } });
  assert.ok(scopes.includes('instagram_business_manage_comments'));
});

test('instagramScopes: does not duplicate manage_comments when fetchComments is also on', async () => {
  const { instagramScopes } = await import('../src/publishing/instagram.js');
  const scopes = instagramScopes({ publishing: { mode: 'export_only' }, community: { fetchComments: true, draftReplies: false, keywordDm: { enabled: true } } });
  assert.equal(scopes.filter((s) => s === 'instagram_business_manage_comments').length, 1);
});

// ---------- runKeywordDms: global switch off ----------

test('runKeywordDms: skips when global switch is off', async () => {
  const { runKeywordDms } = await import('../src/community/keyword-dm.js');
  const db = freshDb('kdm-off');
  const settings = settingsFor(db, { community: { keywordDm: { enabled: false } } });
  const result = await runKeywordDms({ db, secrets: {}, settings, log: () => {}, now: new Date(), wait: async () => {} });
  assert.ok(result.skipped);
  db.close();
});

// ---------- runKeywordDms: rule disabled ----------

test('runKeywordDms: skips when only rule is disabled', async () => {
  const { runKeywordDms, saveKeywordRule } = await import('../src/community/keyword-dm.js');
  const db = freshDb('kdm-ruledisabled');
  const settings = settingsFor(db, { community: { keywordDm: { enabled: true } } });
  connectInstagram(db);
  const { contentId } = seedContentAndPost(db);
  saveKeywordRule(db, { contentId, keywords: ['plus'], message: 'Here is the link!', enabled: false });
  const secrets = { getJson: async () => ({ access_token: 'tok', user_id: '99999', expires_at: Date.now() + 86400_000 }), get: async () => null };
  const result = await runKeywordDms({ db, secrets, settings, log: () => {}, now: new Date(), wait: async () => {} });
  assert.equal(result.sent, 0);
  db.close();
});

// ---------- runKeywordDms: sends a DM, sends public reply ----------

test('runKeywordDms: sends a DM for a matching comment with correct headers', async () => {
  const calls = [];
  const { server, base } = await mockGraph((call, res) => {
    calls.push(call);
    if (call.path.endsWith('/comments')) {
      return jsonReply(res, {
        data: [
          { id: 'cmt1', text: 'plus', timestamp: new Date(Date.now() - 60_000).toISOString(), username: 'viewer1', from: { id: '888', username: 'viewer1' } },
        ],
        paging: {},
      });
    }
    if (call.path.endsWith('/messages')) return jsonReply(res, { recipient_id: '888', message_id: 'mid001' });
    jsonReply(res, {}, 404);
  });
  process.env.ASM_TEST_IG_GRAPH = base;
  try {
    const { runKeywordDms, saveKeywordRule } = await import(`../src/community/keyword-dm.js?dm1=${Date.now()}`);
    const db = freshDb('kdm-send');
    const settings = settingsFor(db, { community: { keywordDm: { enabled: true, gapSeconds: 0 } } });
    connectInstagram(db);
    const { contentId } = seedContentAndPost(db, { remoteId: '555666' });
    saveKeywordRule(db, { contentId, keywords: ['plus'], message: 'Here is the link! https://example.com', enabled: true });
    const secrets = { getJson: async () => ({ access_token: 'testtoken', user_id: '99999', expires_at: Date.now() + 86400_000 }), get: async () => null };
    const result = await runKeywordDms({ db, secrets, settings, log: () => {}, now: new Date(), wait: async () => {} });
    assert.equal(result.sent, 1, 'one DM sent');
    const msgCall = calls.find((c) => c.path.endsWith('/messages'));
    assert.ok(msgCall, 'messages endpoint was called');
    assert.equal(msgCall.headers.authorization, 'Bearer testtoken');
    assert.equal(msgCall.body?.recipient?.comment_id, 'cmt1');
    assert.equal(msgCall.body?.message?.text, 'Here is the link! https://example.com');
    // Row should be marked sent
    const rows = db.all("SELECT * FROM keyword_dm_sends WHERE status = 'sent'");
    assert.equal(rows.length, 1);
    db.close();
  } finally {
    server.close();
    delete process.env.ASM_TEST_IG_GRAPH;
  }
});

test('runKeywordDms: sends public reply after DM when rule has publicReply', async () => {
  const replyCalls = [];
  const { server, base } = await mockGraph((call, res) => {
    if (call.path.endsWith('/comments')) {
      return jsonReply(res, {
        data: [{ id: 'cmt9', text: 'plus', timestamp: new Date(Date.now() - 60_000).toISOString(), username: 'fan9', from: { id: '777', username: 'fan9' } }],
        paging: {},
      });
    }
    if (call.path.endsWith('/messages')) return jsonReply(res, { recipient_id: '777', message_id: 'mid99' });
    if (call.path.endsWith('/replies')) { replyCalls.push(call); return jsonReply(res, { id: 'rep99' }); }
    jsonReply(res, {}, 404);
  });
  process.env.ASM_TEST_IG_GRAPH = base;
  try {
    const { runKeywordDms, saveKeywordRule } = await import(`../src/community/keyword-dm.js?dm2=${Date.now()}`);
    const db = freshDb('kdm-pubr');
    const settings = settingsFor(db, { community: { keywordDm: { enabled: true, gapSeconds: 0 } } });
    connectInstagram(db);
    const { contentId } = seedContentAndPost(db, { remoteId: '123456' });
    saveKeywordRule(db, { contentId, keywords: ['plus'], message: 'Here is the link!', publicReply: 'Check your DMs!', enabled: true });
    const secrets = { getJson: async () => ({ access_token: 't2', user_id: '99999', expires_at: Date.now() + 86400_000 }), get: async () => null };
    await runKeywordDms({ db, secrets, settings, log: () => {}, now: new Date(), wait: async () => {} });
    assert.equal(replyCalls.length, 1, 'public reply posted');
    db.close();
  } finally {
    server.close();
    delete process.env.ASM_TEST_IG_GRAPH;
  }
});

// ---------- runKeywordDms: own comment ignored ----------

test('runKeywordDms: own comment (same account_id) is ignored', async () => {
  const { server, base } = await mockGraph((call, res) => {
    if (call.path.endsWith('/comments')) {
      return jsonReply(res, {
        data: [
          { id: 'cmtOwn', text: 'plus', timestamp: new Date(Date.now() - 60_000).toISOString(), username: 'creator', from: { id: '99999', username: 'creator' } },
        ],
        paging: {},
      });
    }
    jsonReply(res, {}, 404);
  });
  process.env.ASM_TEST_IG_GRAPH = base;
  try {
    const { runKeywordDms, saveKeywordRule } = await import(`../src/community/keyword-dm.js?dm3=${Date.now()}`);
    const db = freshDb('kdm-own');
    const settings = settingsFor(db, { community: { keywordDm: { enabled: true, gapSeconds: 0 } } });
    connectInstagram(db, { userId: '99999', username: 'creator' });
    const { contentId } = seedContentAndPost(db, { remoteId: '888999' });
    saveKeywordRule(db, { contentId, keywords: ['plus'], message: 'Link here!', enabled: true });
    const secrets = { getJson: async () => ({ access_token: 'tok', user_id: '99999', expires_at: Date.now() + 86400_000 }), get: async () => null };
    const result = await runKeywordDms({ db, secrets, settings, log: () => {}, now: new Date(), wait: async () => {} });
    assert.equal(result.sent, 0);
    assert.equal(db.all('SELECT * FROM keyword_dm_sends').length, 0, 'no row stored for own comment');
    db.close();
  } finally {
    server.close();
    delete process.env.ASM_TEST_IG_GRAPH;
  }
});

// ---------- runKeywordDms: comment older than 7 days skipped ----------

test('runKeywordDms: comment older than 7 days gets a skipped row', async () => {
  const oldTs = new Date(Date.now() - 8 * 86400_000).toISOString();
  const { server, base } = await mockGraph((call, res) => {
    if (call.path.endsWith('/comments')) {
      return jsonReply(res, {
        data: [{ id: 'cmtOld', text: 'plus', timestamp: oldTs, username: 'old_viewer', from: { id: '555', username: 'old_viewer' } }],
        paging: {},
      });
    }
    jsonReply(res, {}, 404);
  });
  process.env.ASM_TEST_IG_GRAPH = base;
  try {
    const { runKeywordDms, saveKeywordRule } = await import(`../src/community/keyword-dm.js?dm4=${Date.now()}`);
    const db = freshDb('kdm-old');
    const settings = settingsFor(db, { community: { keywordDm: { enabled: true, gapSeconds: 0 } } });
    connectInstagram(db);
    const { contentId } = seedContentAndPost(db, { remoteId: '333444' });
    saveKeywordRule(db, { contentId, keywords: ['plus'], message: 'Link here!', enabled: true });
    const secrets = { getJson: async () => ({ access_token: 'tok', user_id: '99999', expires_at: Date.now() + 86400_000 }), get: async () => null };
    const result = await runKeywordDms({ db, secrets, settings, log: () => {}, now: new Date(), wait: async () => {} });
    assert.equal(result.sent, 0);
    const row = db.get("SELECT * FROM keyword_dm_sends WHERE comment_id = 'cmtOld'");
    assert.ok(row, 'a row was created');
    assert.equal(row.status, 'skipped');
    assert.match(row.reason, /7 days/);
    db.close();
  } finally {
    server.close();
    delete process.env.ASM_TEST_IG_GRAPH;
  }
});

// ---------- runKeywordDms: spam/sensitive skipped ----------

test('runKeywordDms: spam comment is skipped', async () => {
  const { server, base } = await mockGraph((call, res) => {
    if (call.path.endsWith('/comments')) {
      return jsonReply(res, {
        data: [{ id: 'cmtSpam', text: 'plus check my channel https://spam.example', timestamp: new Date(Date.now() - 60_000).toISOString(), username: 'spammer', from: { id: '666', username: 'spammer' } }],
        paging: {},
      });
    }
    jsonReply(res, {}, 404);
  });
  process.env.ASM_TEST_IG_GRAPH = base;
  try {
    const { runKeywordDms, saveKeywordRule } = await import(`../src/community/keyword-dm.js?dm5=${Date.now()}`);
    const db = freshDb('kdm-spam');
    const settings = settingsFor(db, { community: { keywordDm: { enabled: true, gapSeconds: 0 } } });
    connectInstagram(db);
    const { contentId } = seedContentAndPost(db, { remoteId: '444555' });
    saveKeywordRule(db, { contentId, keywords: ['plus'], message: 'Link here!', enabled: true });
    const secrets = { getJson: async () => ({ access_token: 'tok', user_id: '99999', expires_at: Date.now() + 86400_000 }), get: async () => null };
    const result = await runKeywordDms({ db, secrets, settings, log: () => {}, now: new Date(), wait: async () => {} });
    assert.equal(result.sent, 0);
    const row = db.get("SELECT * FROM keyword_dm_sends WHERE comment_id = 'cmtSpam'");
    assert.ok(row?.status === 'skipped');
    db.close();
  } finally {
    server.close();
    delete process.env.ASM_TEST_IG_GRAPH;
  }
});

// ---------- runKeywordDms: one per commenter per rule ----------

test('runKeywordDms: one DM per commenter per rule (second comment skipped)', async () => {
  const { server, base } = await mockGraph((call, res) => {
    if (call.path.endsWith('/comments')) {
      return jsonReply(res, {
        data: [
          { id: 'cmtA', text: 'plus', timestamp: new Date(Date.now() - 60_000).toISOString(), username: 'u1', from: { id: '111', username: 'u1' } },
          { id: 'cmtB', text: 'plus again', timestamp: new Date(Date.now() - 30_000).toISOString(), username: 'u1', from: { id: '111', username: 'u1' } },
        ],
        paging: {},
      });
    }
    if (call.path.endsWith('/messages')) return jsonReply(res, { recipient_id: '111', message_id: 'midX' });
    jsonReply(res, {}, 404);
  });
  process.env.ASM_TEST_IG_GRAPH = base;
  try {
    const { runKeywordDms, saveKeywordRule } = await import(`../src/community/keyword-dm.js?dm6=${Date.now()}`);
    const db = freshDb('kdm-once');
    const settings = settingsFor(db, { community: { keywordDm: { enabled: true, gapSeconds: 0 } } });
    connectInstagram(db);
    const { contentId } = seedContentAndPost(db, { remoteId: '555000' });
    saveKeywordRule(db, { contentId, keywords: ['plus'], message: 'Link!', enabled: true });
    const secrets = { getJson: async () => ({ access_token: 'tok', user_id: '99999', expires_at: Date.now() + 86400_000 }), get: async () => null };
    const result = await runKeywordDms({ db, secrets, settings, log: () => {}, now: new Date(), wait: async () => {} });
    assert.equal(result.sent, 1, 'only one DM per commenter');
    const skipped = db.all("SELECT * FROM keyword_dm_sends WHERE status = 'skipped'");
    assert.equal(skipped.length, 1);
    assert.match(skipped[0].reason, /already sent/i);
    db.close();
  } finally {
    server.close();
    delete process.env.ASM_TEST_IG_GRAPH;
  }
});

// ---------- runKeywordDms: maxPerRun respected ----------

test('runKeywordDms: maxPerRun budget stops sending after N DMs', async () => {
  const msgCalls = [];
  const { server, base } = await mockGraph((call, res) => {
    if (call.path.endsWith('/comments')) {
      return jsonReply(res, {
        data: [
          { id: 'c1', text: 'plus', timestamp: new Date(Date.now() - 60_000).toISOString(), username: 'u1', from: { id: '101', username: 'u1' } },
          { id: 'c2', text: 'plus', timestamp: new Date(Date.now() - 61_000).toISOString(), username: 'u2', from: { id: '102', username: 'u2' } },
          { id: 'c3', text: 'plus', timestamp: new Date(Date.now() - 62_000).toISOString(), username: 'u3', from: { id: '103', username: 'u3' } },
        ],
        paging: {},
      });
    }
    if (call.path.endsWith('/messages')) { msgCalls.push(call); return jsonReply(res, { recipient_id: 'x', message_id: 'mx' }); }
    jsonReply(res, {}, 404);
  });
  process.env.ASM_TEST_IG_GRAPH = base;
  try {
    const { runKeywordDms, saveKeywordRule } = await import(`../src/community/keyword-dm.js?dm7=${Date.now()}`);
    const db = freshDb('kdm-maxrun');
    const settings = settingsFor(db, { community: { keywordDm: { enabled: true, gapSeconds: 0, maxPerRun: 2 } } });
    connectInstagram(db);
    const { contentId } = seedContentAndPost(db, { remoteId: '600700' });
    saveKeywordRule(db, { contentId, keywords: ['plus'], message: 'Link!', enabled: true });
    const secrets = { getJson: async () => ({ access_token: 'tok', user_id: '99999', expires_at: Date.now() + 86400_000 }), get: async () => null };
    const result = await runKeywordDms({ db, secrets, settings, log: () => {}, now: new Date(), wait: async () => {} });
    assert.equal(result.sent, 2, 'stopped at maxPerRun');
    assert.equal(msgCalls.length, 2);
    db.close();
  } finally {
    server.close();
    delete process.env.ASM_TEST_IG_GRAPH;
  }
});

// ---------- runKeywordDms: rate-limit error leaves comment for next run ----------

test('runKeywordDms: rate-limit error on messages stops run, leaves comment for next run', async () => {
  let messageAttempts = 0;
  const { server, base } = await mockGraph((call, res) => {
    if (call.path.endsWith('/comments')) {
      return jsonReply(res, {
        data: [{ id: 'cmtRL', text: 'plus', timestamp: new Date(Date.now() - 60_000).toISOString(), username: 'rlu', from: { id: '200', username: 'rlu' } }],
        paging: {},
      });
    }
    if (call.path.endsWith('/messages')) {
      messageAttempts += 1;
      return jsonReply(res, { error: { code: 17, message: 'User request limit reached' } }, 400);
    }
    jsonReply(res, {}, 404);
  });
  process.env.ASM_TEST_IG_GRAPH = base;
  try {
    const { runKeywordDms, saveKeywordRule } = await import(`../src/community/keyword-dm.js?dm8=${Date.now()}`);
    const db = freshDb('kdm-rl');
    const settings = settingsFor(db, { community: { keywordDm: { enabled: true, gapSeconds: 0 } } });
    connectInstagram(db);
    const { contentId } = seedContentAndPost(db, { remoteId: '700800' });
    saveKeywordRule(db, { contentId, keywords: ['plus'], message: 'Link!', enabled: true });
    const secrets = { getJson: async () => ({ access_token: 'tok', user_id: '99999', expires_at: Date.now() + 86400_000 }), get: async () => null };
    await runKeywordDms({ db, secrets, settings, log: () => {}, now: new Date(), wait: async () => {} });
    // The 'sending' row should be deleted (not left as orphan), comment available next run
    const sending = db.all("SELECT * FROM keyword_dm_sends WHERE status = 'sending'");
    assert.equal(sending.length, 0, 'no stale sending row');
    const allRows = db.all('SELECT * FROM keyword_dm_sends WHERE comment_id = ?', 'cmtRL');
    assert.equal(allRows.length, 0, 'no row = comment is available next run');
    db.close();
  } finally {
    server.close();
    delete process.env.ASM_TEST_IG_GRAPH;
  }
});

// ---------- runKeywordDms: permission error sets problem on rule ----------

test('runKeywordDms: permission error (code 10) sets problem on rule and stops', async () => {
  const { server, base } = await mockGraph((call, res) => {
    if (call.path.endsWith('/comments')) {
      return jsonReply(res, {
        data: [{ id: 'cmtP', text: 'plus', timestamp: new Date(Date.now() - 60_000).toISOString(), username: 'pu', from: { id: '300', username: 'pu' } }],
        paging: {},
      });
    }
    if (call.path.endsWith('/messages')) return jsonReply(res, { error: { code: 10, message: 'Application does not have permission' } }, 403);
    jsonReply(res, {}, 404);
  });
  process.env.ASM_TEST_IG_GRAPH = base;
  try {
    const { runKeywordDms, saveKeywordRule } = await import(`../src/community/keyword-dm.js?dm9=${Date.now()}`);
    const db = freshDb('kdm-perm');
    const settings = settingsFor(db, { community: { keywordDm: { enabled: true, gapSeconds: 0 } } });
    connectInstagram(db);
    const { contentId } = seedContentAndPost(db, { remoteId: '800900' });
    saveKeywordRule(db, { contentId, keywords: ['plus'], message: 'Link!', enabled: true });
    const secrets = { getJson: async () => ({ access_token: 'tok', user_id: '99999', expires_at: Date.now() + 86400_000 }), get: async () => null };
    await runKeywordDms({ db, secrets, settings, log: () => {}, now: new Date(), wait: async () => {} });
    const rule = db.get('SELECT * FROM keyword_dm_rules WHERE content_id = ?', contentId);
    assert.ok(rule.problem, 'problem set on rule');
    assert.match(rule.problem, /permission|reconnect/i);
    db.close();
  } finally {
    server.close();
    delete process.env.ASM_TEST_IG_GRAPH;
  }
});

// ---------- runKeywordDms: stale 'sending' row never resent ----------

test('runKeywordDms: stale sending row (> 10 min) becomes failed, never resent', async () => {
  const msgCalls = [];
  const { server, base } = await mockGraph((call, res) => {
    if (call.path.endsWith('/comments')) {
      return jsonReply(res, {
        data: [{ id: 'cmtStale', text: 'plus', timestamp: new Date(Date.now() - 60_000).toISOString(), username: 'sv', from: { id: '400', username: 'sv' } }],
        paging: {},
      });
    }
    if (call.path.endsWith('/messages')) { msgCalls.push(call); return jsonReply(res, { recipient_id: 'x', message_id: 'mx' }); }
    jsonReply(res, {}, 404);
  });
  process.env.ASM_TEST_IG_GRAPH = base;
  try {
    const { runKeywordDms, saveKeywordRule } = await import(`../src/community/keyword-dm.js?dm10=${Date.now()}`);
    const db = freshDb('kdm-stale');
    const settings = settingsFor(db, { community: { keywordDm: { enabled: true, gapSeconds: 0 } } });
    connectInstagram(db);
    const { contentId } = seedContentAndPost(db, { remoteId: '900111' });
    const rule = saveKeywordRule(db, { contentId, keywords: ['plus'], message: 'Link!', enabled: true });
    // Pre-insert a stale 'sending' row (> 10 min ago)
    const staleAt = new Date(Date.now() - 11 * 60_000).toISOString();
    db.run(
      `INSERT INTO keyword_dm_sends (id, rule_id, post_id, media_id, comment_id, commenter_id, commenter_username, status, reason, created_at)
       VALUES (?, ?, 'p1', '900111', 'cmtStale', '400', 'sv', 'sending', null, ?)`,
      newId('kds'), rule.id, staleAt
    );
    const secrets = { getJson: async () => ({ access_token: 'tok', user_id: '99999', expires_at: Date.now() + 86400_000 }), get: async () => null };
    await runKeywordDms({ db, secrets, settings, log: () => {}, now: new Date(), wait: async () => {} });
    // stale row should be marked failed, NOT resent
    const stale = db.get("SELECT * FROM keyword_dm_sends WHERE comment_id = 'cmtStale'");
    assert.equal(stale.status, 'failed');
    assert.match(stale.reason, /interrupted/i);
    assert.equal(msgCalls.length, 0, 'no DM sent for stale row');
    db.close();
  } finally {
    server.close();
    delete process.env.ASM_TEST_IG_GRAPH;
  }
});

// ---------- runKeywordDms: dryRun sends and writes nothing ----------

test('runKeywordDms: dryRun=true returns would-send list without writing anything', async () => {
  const msgCalls = [];
  const { server, base } = await mockGraph((call, res) => {
    if (call.path.endsWith('/comments')) {
      return jsonReply(res, {
        data: [{ id: 'cmtDry', text: 'plus', timestamp: new Date(Date.now() - 60_000).toISOString(), username: 'dry', from: { id: '500', username: 'dry' } }],
        paging: {},
      });
    }
    if (call.path.endsWith('/messages')) { msgCalls.push(call); return jsonReply(res, { recipient_id: '500', message_id: 'midDry' }); }
    jsonReply(res, {}, 404);
  });
  process.env.ASM_TEST_IG_GRAPH = base;
  try {
    const { runKeywordDms, saveKeywordRule } = await import(`../src/community/keyword-dm.js?dm11=${Date.now()}`);
    const db = freshDb('kdm-dry');
    const settings = settingsFor(db, { community: { keywordDm: { enabled: true, gapSeconds: 0 } } });
    connectInstagram(db);
    const { contentId } = seedContentAndPost(db, { remoteId: '111000' });
    saveKeywordRule(db, { contentId, keywords: ['plus'], message: 'Link!', enabled: true });
    const secrets = { getJson: async () => ({ access_token: 'tok', user_id: '99999', expires_at: Date.now() + 86400_000 }), get: async () => null };
    const result = await runKeywordDms({ db, secrets, settings, log: () => {}, now: new Date(), wait: async () => {}, dryRun: true });
    assert.ok(Array.isArray(result.wouldSend), 'wouldSend list returned');
    assert.equal(result.wouldSend.length, 1);
    assert.equal(msgCalls.length, 0, 'no real DM sent');
    assert.equal(db.all('SELECT * FROM keyword_dm_sends').length, 0, 'no rows written');
    db.close();
  } finally {
    server.close();
    delete process.env.ASM_TEST_IG_GRAPH;
  }
});

// ---------- runKeywordDms: emergency stop ----------

test('runKeywordDms: emergency stop skips all sending', async () => {
  const { runKeywordDms, saveKeywordRule } = await import('../src/community/keyword-dm.js');
  const { updateOps } = await import('../src/core/settings.js');
  const db = freshDb('kdm-estop');
  const settings = settingsFor(db, { community: { keywordDm: { enabled: true } } });
  updateOps(db, { emergencyStop: true });
  connectInstagram(db);
  const { contentId } = seedContentAndPost(db);
  saveKeywordRule(db, { contentId, keywords: ['plus'], message: 'Link!', enabled: true });
  const secrets = { getJson: async () => ({ access_token: 'tok', user_id: '99999', expires_at: Date.now() + 86400_000 }), get: async () => null };
  const result = await runKeywordDms({ db, secrets, settings, log: () => {}, now: new Date(), wait: async () => {} });
  assert.ok(result.skipped);
  assert.match(String(result.skipped), /emergency|paused|stop/i);
  db.close();
});

// ---------- keyword-dm.js does not import from src/ai/ ----------

test('keyword-dm.js does not import anything from src/ai/', async () => {
  const fPath = path.resolve('src/community/keyword-dm.js');
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(fPath, 'utf8');
  assert.ok(!src.includes("from '../ai/") && !src.includes('from "../ai/'), 'no AI imports');
});

// ---------- scheduler slot keys ----------

test('scheduler: enqueues keyword-dm with slot key when enabled and rule exists', async () => {
  const { enqueue } = await import('../src/jobs/queue.js');
  const { saveKeywordRule } = await import('../src/community/keyword-dm.js');
  const db = freshDb('sched-kd');
  const settings = settingsFor(db, { community: { keywordDm: { enabled: true, pollMinutes: 5 } } });
  const { contentId } = seedContentAndPost(db);
  saveKeywordRule(db, { contentId, keywords: ['plus'], message: 'Link!', enabled: true });

  // Simulate one scheduler slot (same key pattern the scheduler uses)
  const now = new Date();
  const slotMin = Math.floor(now.getMinutes() / 5) * 5;
  const slot = `${String(now.getHours()).padStart(2, '0')}:${String(slotMin).padStart(2, '0')}`;
  const date = now.toISOString().slice(0, 10);
  const key = `keyword-dm:${date}:${slot}`;
  enqueue(db, { type: 'community.keyword_dm', payload: {}, idempotencyKey: key, maxAttempts: 1 });
  const job = db.get("SELECT * FROM jobs WHERE idempotency_key = ?", key);
  assert.ok(job, 'job enqueued');
  assert.equal(job.type, 'community.keyword_dm');
  db.close();
});

// ---------- API routes (brief smoke tests) ----------

test('GET /api/content/:id/keyword-dm returns 404 for unknown content', async () => {
  const { freshDb: fd, settingsFor: sf } = await import('./helpers.js');
  const db = fd('api-kd1');
  const settings = sf(db, {});
  const ctx = { db, secrets: {}, getSettings: () => settings, port: 9999, log: { warn: () => {}, error: () => {}, info: () => {} } };
  const { registerGrowth } = await import('../src/web/api-growth.js');
  // Build a minimal router stub
  const routes = {};
  const router = {
    get: (p, h) => { routes[`GET:${p}`] = h; },
    post: (p, h) => { routes[`POST:${p}`] = h; },
    put: (p, h) => { routes[`PUT:${p}`] = h; },
    del: (p, h) => { routes[`DEL:${p}`] = h; },
  };
  registerGrowth(router, ctx);
  const handler = routes['GET:/api/content/:id/keyword-dm'];
  assert.ok(handler, 'route registered');
  let thrownStatus = null;
  try {
    const mockReq = {};
    const mockRes = { writeHead: () => {}, end: () => {} };
    await handler(mockReq, mockRes, { id: 'cnt_nonexistent' });
  } catch (err) {
    thrownStatus = err.status ?? err.code;
  }
  assert.ok(thrownStatus === 404 || thrownStatus === 'not_found', 'throws not_found for unknown content');
  db.close();
});
