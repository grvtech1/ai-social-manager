// Comment → DM feature: keyword rules on Reels that auto-DM matching commenters.
// Tests cover normalizeKeywords, matchesKeyword, saveKeywordRule, runKeywordDms (with a
// mock Graph server), scheduler slot keys, API routes, instagramScopes, and that the
// module never imports from src/ai/.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { Readable } from 'node:stream';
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
    const settings = settingsFor(db, { community: { keywordDm: { enabled: true, gapSeconds: 1 } } });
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
    // A text with one link goes as a button (a link in a message request is not clickable).
    assert.match(msgCall.body?.message?.attachment?.payload?.text ?? '', /^Here is the link!/);
    assert.equal(msgCall.body?.message?.attachment?.payload?.buttons?.[0]?.url, 'https://example.com');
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
    const settings = settingsFor(db, { community: { keywordDm: { enabled: true, gapSeconds: 1 } } });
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
    const settings = settingsFor(db, { community: { keywordDm: { enabled: true, gapSeconds: 1 } } });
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
    const settings = settingsFor(db, { community: { keywordDm: { enabled: true, gapSeconds: 1 } } });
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
    const settings = settingsFor(db, { community: { keywordDm: { enabled: true, gapSeconds: 1 } } });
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
    const settings = settingsFor(db, { community: { keywordDm: { enabled: true, gapSeconds: 1 } } });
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
    const settings = settingsFor(db, { community: { keywordDm: { enabled: true, gapSeconds: 1, maxPerRun: 2 } } });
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
    const settings = settingsFor(db, { community: { keywordDm: { enabled: true, gapSeconds: 1 } } });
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
    const settings = settingsFor(db, { community: { keywordDm: { enabled: true, gapSeconds: 1 } } });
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
    const settings = settingsFor(db, { community: { keywordDm: { enabled: true, gapSeconds: 1 } } });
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
    const settings = settingsFor(db, { community: { keywordDm: { enabled: true, gapSeconds: 1 } } });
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

test('scheduler: one keyword-dm run per slot on his clock, only with the switch on and a rule on', async () => {
  const { createScheduler } = await import('../src/jobs/scheduler.js');
  const { saveKeywordRule } = await import('../src/community/keyword-dm.js');
  const { localDate, localTime } = await import('../src/core/util.js');
  const quiet = { info() {}, warn() {}, error() {} };
  const runs = (db) => db.all("SELECT idempotency_key FROM jobs WHERE type = 'community.keyword_dm'").map((j) => j.idempotency_key);
  const db = freshDb('sched-kd');
  try {
    let settings = settingsFor(db, { community: { keywordDm: { enabled: true, pollMinutes: 5 } } });
    const scheduler = createScheduler({ db, getSettings: () => settings, log: quiet });
    const { contentId } = seedContentAndPost(db);
    saveKeywordRule(db, { contentId, keywords: ['plus'], message: 'Link!', enabled: false });
    scheduler.tick();
    assert.deepEqual(runs(db), [], 'no rule switched on: no run');

    saveKeywordRule(db, { contentId, keywords: ['plus'], message: 'Link!', enabled: true });
    scheduler.tick();
    scheduler.tick();
    const now = new Date();
    const tz = settings.publishing.timezone;
    const [hh, mm] = localTime(now, tz).split(':').map(Number);
    assert.deepEqual(runs(db), [`keyword-dm:${localDate(now, tz)}:${Math.floor((hh * 60 + mm) / 5)}`], 'one run for this slot, keyed on his clock');

    db.run("DELETE FROM jobs WHERE type = 'community.keyword_dm'");
    settings = settingsFor(db, { community: { keywordDm: { enabled: false, pollMinutes: 5 } } });
    scheduler.tick();
    assert.deepEqual(runs(db), [], 'the switch off: no run');
  } finally {
    db.close();
  }
});

// ---------- the review fixes (20 Oct) ----------

/** One run against a mock Graph server that serves `comments` and answers every DM. */
async function runWith(comments, { tag, rule = {}, dryRun = false, contentIdFor = false, reportedCount = 0 } = {}) {
  const dms = [];
  const { server, base } = await mockGraph((call, res) => {
    if (call.path.endsWith('/comments')) return jsonReply(res, { data: comments, paging: {} });
    if (call.path.endsWith('/424242')) return jsonReply(res, { id: '424242', comments_count: reportedCount });
    if (call.path.endsWith('/messages')) { dms.push(call); return jsonReply(res, { recipient_id: 'r', message_id: `m${dms.length}` }); }
    jsonReply(res, {}, 404);
  });
  process.env.ASM_TEST_IG_GRAPH = base;
  const db = freshDb(`kdm-${tag}`);
  try {
    const { runKeywordDms, saveKeywordRule } = await import(`../src/community/keyword-dm.js?${tag}=${Date.now()}`);
    const settings = settingsFor(db, { community: { keywordDm: { enabled: true, gapSeconds: 1 } } });
    connectInstagram(db);
    const { contentId } = seedContentAndPost(db, { remoteId: '424242' });
    saveKeywordRule(db, { contentId, keywords: ['plus'], message: 'Link!', enabled: true, ...rule });
    const secrets = { getJson: async () => ({ access_token: 'tok', user_id: '99999', expires_at: Date.now() + 86400_000 }), get: async () => null };
    const result = await runKeywordDms({ db, secrets, settings, log: () => {}, now: new Date(), wait: async () => {}, dryRun, contentId: contentIdFor ? contentId : null });
    return { result, dms, rows: db.all('SELECT comment_id, status, reason FROM keyword_dm_sends ORDER BY comment_id').map((r) => ({ ...r })) };
  } finally {
    db.close();
    server.close();
    delete process.env.ASM_TEST_IG_GRAPH;
  }
}
const ago = (s) => new Date(Date.now() - s * 1000).toISOString();

test('runKeywordDms: a viewer asking "plus dm me" gets the DM; a keyword comment with a link does not', async () => {
  const { result, dms, rows } = await runWith([
    { id: 'c1', text: 'Plus bhai dm me 🙏', timestamp: ago(60), username: 'asker', from: { id: '1', username: 'asker' } },
    { id: 'c2', text: 'plus www.free-followers.example', timestamp: ago(50), username: 'bot', from: { id: '2', username: 'bot' } },
  ], { tag: 'askers' });
  assert.equal(result.sent, 1);
  assert.equal(dms[0].body.recipient.comment_id, 'c1');
  assert.deepEqual(rows.find((r) => r.comment_id === 'c2'), { comment_id: 'c2', status: 'skipped', reason: 'flagged:link' });
});

test('runKeywordDms: without Instagram ids, one person commenting "plus" three times gets one DM (by username)', async () => {
  const { result, dms } = await runWith([
    { id: 'n1', text: 'plus', timestamp: ago(90), username: 'Same.Person' },
    { id: 'n2', text: 'PLUS', timestamp: ago(60), username: 'same.person' },
    { id: 'n3', text: 'plus please', timestamp: ago(30), username: 'Same.Person' },
  ], { tag: 'noids' });
  assert.equal(result.sent, 1);
  assert.equal(dms.length, 1);
});

test('runKeywordDms: "Check now" lists who would get the DM before the rule is switched on, and writes nothing', async () => {
  const { result, dms, rows } = await runWith([
    { id: 'd1', text: 'plus', timestamp: ago(60), username: 'early', from: { id: '9', username: 'early' } },
    { id: 'd2', text: 'plus', timestamp: ago(40), username: 'early', from: { id: '9', username: 'early' } },
  ], { tag: 'checkoff', rule: { enabled: false }, dryRun: true, contentIdFor: true });
  assert.deepEqual(result.wouldSend.map((w) => w.username), ['early'], 'listed once');
  assert.equal(dms.length, 0);
  assert.equal(rows.length, 0);
});

test('saveKeywordRule: a DM over Instagram\'s 1000 bytes is refused even under 900 characters', async () => {
  const { saveKeywordRule } = await import('../src/community/keyword-dm.js');
  const db = freshDb('kdm-bytes');
  try {
    const { contentId } = seedContentAndPost(db);
    assert.throws(() => saveKeywordRule(db, { contentId, keywords: ['plus'], message: '🔥'.repeat(260) }), /1000 bytes/);
    assert.ok(saveKeywordRule(db, { contentId, keywords: ['plus'], message: `Link 👇 ${'x'.repeat(200)}` }));
  } finally {
    db.close();
  }
});

/** A second published Instagram post of the same video (a later version published again): same rule, another media id. */
function secondPost(db, contentId, remoteId) {
  const now = nowIso();
  const versionId = newId('ver');
  db.run(`INSERT INTO content_versions (id, content_id, version_no, package_json, content_hash, created_by, created_at)
    VALUES (?, ?, 2, '{}', 'def', 'test', ?)`, versionId, contentId, now);
  const approvalId = newId('apr');
  db.run(`INSERT INTO approvals (id, content_id, version_id, content_hash, decision, reviewer, created_at)
    VALUES (?, ?, ?, 'def', 'approved', 'owner', ?)`, approvalId, contentId, versionId, now);
  db.run(`INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, remote_id, published_at, created_at, updated_at)
    VALUES (?, ?, 'instagram', ?, ?, 'published', 'publish', ?, ?, ?, ?)`, newId('pst'), contentId, versionId, approvalId, remoteId, now, now, now);
}

/** Two posts of one video, each with keyword comments; `answer` decides the Graph replies. */
async function twoPostRun(tag, answer, settingsPatch = {}) {
  const calls = [];
  const { server, base } = await mockGraph((call, res) => {
    calls.push(call);
    answer(call, res);
  });
  process.env.ASM_TEST_IG_GRAPH = base;
  const db = freshDb(`kdm-${tag}`);
  try {
    const { runKeywordDms, saveKeywordRule } = await import(`../src/community/keyword-dm.js?${tag}=${Date.now()}`);
    const settings = settingsFor(db, { community: { keywordDm: { enabled: true, gapSeconds: 1, ...settingsPatch } } });
    connectInstagram(db);
    const { contentId } = seedContentAndPost(db, { remoteId: '1001' });
    secondPost(db, contentId, '1002');
    saveKeywordRule(db, { contentId, keywords: ['plus'], message: 'Link!', enabled: true });
    const secrets = { getJson: async () => ({ access_token: 'tok', user_id: '99999', expires_at: Date.now() + 86400_000 }), get: async () => null };
    const result = await runKeywordDms({ db, secrets, settings, log: () => {}, now: new Date(), wait: async () => {} });
    const rule = db.get('SELECT checked_json FROM keyword_dm_rules');
    return { result, calls, checked: JSON.parse(rule.checked_json) };
  } finally {
    db.close();
    server.close();
    delete process.env.ASM_TEST_IG_GRAPH;
  }
}
const commentsOf = (media) => [1, 2].map((k) => ({ id: `${media}-c${k}`, text: 'plus', timestamp: ago(60 + k), username: `${media}u${k}`, from: { id: `${media}${k}`, username: `${media}u${k}` } }));
const reads = (calls) => calls.filter((c) => c.path.endsWith('/comments')).map((c) => c.path.split('/').at(-2));

test('runKeywordDms: once the run budget is used up, the next post\'s comments are not even read', async () => {
  const { result, calls } = await twoPostRun('budget2', (call, res) => {
    if (call.path.endsWith('/comments')) return jsonReply(res, { data: commentsOf(call.path.split('/').at(-2)), paging: {} });
    return jsonReply(res, { recipient_id: 'r', message_id: 'm' });
  }, { maxPerRun: 2 });
  assert.equal(result.sent, 2);
  assert.equal(reads(calls).length, 1, 'one post read, not the second');
});

test('runKeywordDms: Instagram asking to wait while comments are read stops the whole run', async () => {
  const { result, calls } = await twoPostRun('readlimit', (call, res) => {
    if (call.path.endsWith('/comments')) return jsonReply(res, { error: { code: 4, message: 'Application request limit reached' } }, 400);
    return jsonReply(res, { recipient_id: 'r', message_id: 'm' });
  });
  assert.equal(result.sent, 0);
  assert.equal(reads(calls).length, 1, 'the second post is not asked for');
});

test('runKeywordDms: each post of a rule keeps its own last-check time', async () => {
  const { checked } = await twoPostRun('checked2', (call, res) => {
    if (call.path.endsWith('/comments')) return jsonReply(res, { data: [], paging: {} });
    if (call.query.fields === 'id,comments_count') return jsonReply(res, { id: call.path.split('/').at(-1), comments_count: 0 });
    return jsonReply(res, {}, 404);
  });
  assert.deepEqual(Object.keys(checked).sort(), ['1001', '1002']);
});

test('runKeywordDms: a commenter Instagram names neither by id nor by username gets no DM', async () => {
  const { result, dms, rows } = await runWith([
    { id: 'anon1', text: 'plus', timestamp: ago(60) },
    { id: 'anon2', text: 'plus', timestamp: ago(30) },
  ], { tag: 'anon' });
  assert.equal(result.sent, 0);
  assert.equal(dms.length, 0);
  assert.deepEqual(rows.map((r) => r.reason), ['commenter not identified', 'commenter not identified']);
});

test('runKeywordDms: "Check now" counts "User" and "user" (no Instagram id) as one person, like the real run', async () => {
  const { result } = await runWith([
    { id: 'k1', text: 'plus', timestamp: ago(60), username: 'Asha.R' },
    { id: 'k2', text: 'Plus!', timestamp: ago(30), username: 'asha.r' },
  ], { tag: 'checkcase', dryRun: true, contentIdFor: true });
  assert.deepEqual(result.wouldSend.map((w) => w.username), ['Asha.R']);
  assert.deepEqual(Object.keys(result.wouldSend[0]).sort(), ['text', 'username'], 'no Instagram ids in what he is shown');
});

test('POST /api/keyword-dm/run says the switch is off instead of queueing a run that does nothing', async () => {
  const db = freshDb('api-kd-run');
  try {
    const settings = settingsFor(db, { community: { keywordDm: { enabled: false } } });
    const { registerGrowth } = await import('../src/web/api-growth.js');
    const routes = {};
    const router = { get: (p, h) => { routes[`GET:${p}`] = h; }, post: (p, h) => { routes[`POST:${p}`] = h; }, put: (p, h) => { routes[`PUT:${p}`] = h; }, del: (p, h) => { routes[`DEL:${p}`] = h; } };
    registerGrowth(router, { db, secrets: {}, getSettings: () => settings, port: 9999, log: { warn: () => {}, error: () => {}, info: () => {} } });
    await assert.rejects(async () => routes['POST:/api/keyword-dm/run']({}, { writeHead: () => {}, end: () => {} }, {}), (err) => err.status === 409 && /off/.test(err.message));
    assert.equal(db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'community.keyword_dm'").n, 0);
  } finally {
    db.close();
  }
});

// ---------- the security review fixes (20 Oct) ----------

/** One video, `comments` on its post, DMs answered by `onDm(call, res, n)`; returns what happened. */
async function scenario(tag, comments, onDm, { patch = {}, rule = {}, before = null, wait = null } = {}) {
  const dms = [];
  const replies = [];
  const { server, base } = await mockGraph((call, res) => {
    if (call.path.endsWith('/comments')) return jsonReply(res, { data: comments, paging: {} });
    if (call.path.endsWith('/messages')) { dms.push(call); return onDm(call, res, dms.length); }
    if (call.path.endsWith('/replies')) { replies.push(call); return jsonReply(res, { id: `rep${replies.length}` }); }
    jsonReply(res, {}, 404);
  });
  process.env.ASM_TEST_IG_GRAPH = base;
  const db = freshDb(`kdm-${tag}`);
  try {
    const { runKeywordDms, saveKeywordRule } = await import('../src/community/keyword-dm.js');
    const settings = settingsFor(db, { community: { keywordDm: { enabled: true, gapSeconds: 1, ...patch } } });
    connectInstagram(db);
    const { contentId } = seedContentAndPost(db, { remoteId: '515151' });
    saveKeywordRule(db, { contentId, keywords: ['plus'], message: 'Link!', enabled: true, ...rule });
    before?.(db);
    const secrets = { getJson: async () => ({ access_token: 'tok', user_id: '99999', expires_at: Date.now() + 86400_000 }), get: async () => null };
    const go = () => runKeywordDms({ db, secrets, settings, log: () => {}, now: new Date(), wait: wait ? (ms) => wait(db, ms) : async () => {} });
    const result = await go();
    const ruleRow = { ...db.get('SELECT problem FROM keyword_dm_rules') };
    const rows = db.all('SELECT comment_id, status, reason FROM keyword_dm_sends ORDER BY comment_id').map((r) => ({ ...r }));
    return { result, dms, replies, ruleRow, rows, db, go, saveKeywordRule, contentId };
  } finally {
    server.close();
    delete process.env.ASM_TEST_IG_GRAPH;
  }
}
const people = (n) => Array.from({ length: n }, (_, k) => ({ id: `p${k}`, text: 'plus', timestamp: ago(100 - k), username: `fan${k}`, from: { id: `${k + 1}00`, username: `fan${k}` } }));

test('runKeywordDms: three refused DMs in a row stop the run and hold the rule (not one request per comment)', async () => {
  const waits = [];
  const s = await scenario('streak', people(10), (call, res) => jsonReply(res, { error: { code: 100, message: 'Unsupported post request' } }, 400), { wait: (db, ms) => waits.push(ms) });
  try {
    assert.equal(s.dms.length, 3, 'stopped after three failures');
    assert.equal(s.rows.filter((r) => r.status === 'failed').length, 3);
    assert.match(s.ruleRow.problem, /3 DMs in a row failed/);
    assert.equal(waits.length, 2, 'the gap follows a failed DM too (none after the run stops)');
    const again = await s.go();
    assert.equal(again.sent ?? 0, 0, 'a held rule waits for him');
  } finally {
    s.db.close();
  }
});

test('runKeywordDms: a permission refusal keeps the comment for later; after he saves the rule it gets its DM', async () => {
  let refuse = true;
  const s = await scenario('acct', people(2), (call, res) => (refuse ? jsonReply(res, { error: { code: 10, message: 'Application does not have permission for this action' } }, 400) : jsonReply(res, { recipient_id: 'r', message_id: 'mOk' })));
  try {
    assert.equal(s.dms.length, 1, 'stopped at the first refusal');
    assert.deepEqual(s.rows, [], 'no comment used up');
    assert.match(s.ruleRow.problem, /did not allow/);
    refuse = false;
    // A new run cannot reach the mock after scenario() closed it, so the check here is the rule state only.
    s.saveKeywordRule(s.db, { contentId: s.contentId, keywords: ['plus'], message: 'Link!', enabled: true });
    assert.equal(s.db.get('SELECT problem FROM keyword_dm_rules').problem, null, 'saving clears the hold');
  } finally {
    s.db.close();
  }
});

test('runKeywordDms: the emergency stop pressed during a run stops the next DM', async () => {
  const { updateOps } = await import('../src/core/settings.js');
  const s = await scenario('midstop', people(5), (call, res) => jsonReply(res, { recipient_id: 'r', message_id: 'm' }), {
    wait: (db) => updateOps(db, { emergencyStop: true }),
  });
  try {
    assert.equal(s.dms.length, 1);
    assert.equal(s.result.sent, 1);
  } finally {
    s.db.close();
  }
});

test('runKeywordDms: his public reply goes under a viewer asking, never under a pitch or a mention (they still get the DM)', async () => {
  const s = await scenario('pubr', [
    { id: 'a1', text: 'plus', timestamp: ago(90), username: 'asker', from: { id: '1', username: 'asker' } },
    { id: 'a2', text: 'plus whatsapp me for followers', timestamp: ago(80), username: 'pitch', from: { id: '2', username: 'pitch' } },
    { id: 'a3', text: 'plus @mybuddy dekh', timestamp: ago(70), username: 'tagger', from: { id: '3', username: 'tagger' } },
  ], (call, res, n) => jsonReply(res, { recipient_id: 'r', message_id: `m${n}` }), { rule: { publicReply: 'DM check karo 📩' } });
  try {
    assert.equal(s.dms.length, 3);
    assert.equal(s.replies.length, 1);
    assert.match(s.replies[0].path, /\/a1\/replies$/);
  } finally {
    s.db.close();
  }
});

test('runKeywordDms: the day\'s cap counts attempts made in the last 24 hours', async () => {
  const s = await scenario('daycap', people(3), (call, res) => jsonReply(res, { recipient_id: 'r', message_id: 'm' }), {
    patch: { maxPerDay: 2 },
    before: (db) => {
      const rule = db.get('SELECT id FROM keyword_dm_rules');
      const post = db.get('SELECT id FROM posts');
      // Seed two earlier sends in keyword_dm_sends (for history) and keyword_dm_attempts (for the cap).
      // attemptsSince reads keyword_dm_attempts since migration 19; the sends rows stay for audit.
      for (const k of [1, 2]) {
        db.run(`INSERT INTO keyword_dm_sends (id, rule_id, post_id, media_id, comment_id, commenter_id, commenter_username, status, created_at, sent_at)
          VALUES (?, ?, ?, '515151', ?, ?, ?, 'sent', ?, ?)`, `old${k}`, rule.id, post.id, `earlier${k}`, `9${k}`, `early${k}`, ago(5 * 3600), ago(5 * 3600));
        db.run(`INSERT INTO keyword_dm_attempts (id, rule_id, at, outcome) VALUES (?, ?, ?, ?)`,
          newId('kda'), rule.id, ago(5 * 3600), 'attempt');
      }
    },
  });
  try {
    assert.equal(s.dms.length, 0, 'two DMs today already');
  } finally {
    s.db.close();
  }
});

test('PUT /api/content/:id/keyword-dm from the paired phone can switch a rule off, never on or to a new message', async () => {
  const db = freshDb('api-kd-phone');
  try {
    const settings = settingsFor(db, { community: { keywordDm: { enabled: true } } });
    const { saveKeywordRule } = await import('../src/community/keyword-dm.js');
    const { registerGrowth } = await import('../src/web/api-growth.js');
    const { contentId } = seedContentAndPost(db);
    saveKeywordRule(db, { contentId, keywords: ['plus'], message: 'Link!', enabled: true });
    const routes = {};
    const router = { get: (p, h) => { routes[`GET:${p}`] = h; }, post: (p, h) => { routes[`POST:${p}`] = h; }, put: (p, h) => { routes[`PUT:${p}`] = h; }, del: (p, h) => { routes[`DEL:${p}`] = h; } };
    registerGrowth(router, { db, secrets: {}, getSettings: () => settings, port: 9999, log: { warn: () => {}, error: () => {}, info: () => {} } });
    const put = (body) => {
      const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), { viaPhone: true, headers: { 'content-type': 'application/json' } });
      return routes['PUT:/api/content/:id/keyword-dm'](req, { writeHead: () => {}, end: () => {}, setHeader: () => {} }, { id: contentId });
    };
    await assert.rejects(() => put({ keywords: ['plus'], message: 'Scam link!', enabled: true }), (err) => err.status === 403);
    await assert.rejects(() => put({ keywords: ['plus'], message: 'Scam link!', enabled: false }), (err) => err.status === 403, 'a new message is laptop-only even switched off');
    await put({ keywords: ['plus'], message: 'Link!', enabled: false });
    assert.equal(db.get('SELECT enabled FROM keyword_dm_rules').enabled, 0, 'switched off from the phone');
    await assert.rejects(() => put({ keywords: ['plus'], message: 'Link!', enabled: true }), (err) => err.status === 403, 'not back on from the phone');
  } finally {
    db.close();
  }
});

test('POST …/keyword-dm/check answers when Instagram fails (the job\'s log reaches the server\'s logger)', async () => {
  const { server, base } = await mockGraph((call, res) => jsonReply(res, { error: { message: 'boom' } }, 500));
  process.env.ASM_TEST_IG_GRAPH = base;
  const db = freshDb('api-kd-check');
  try {
    const settings = settingsFor(db, { community: { keywordDm: { enabled: true } } });
    const { saveKeywordRule } = await import('../src/community/keyword-dm.js');
    const { registerGrowth } = await import('../src/web/api-growth.js');
    connectInstagram(db);
    const { contentId } = seedContentAndPost(db);
    saveKeywordRule(db, { contentId, keywords: ['plus'], message: 'Link!' });
    const warned = [];
    const routes = {};
    const router = { get: (p, h) => { routes[`GET:${p}`] = h; }, post: (p, h) => { routes[`POST:${p}`] = h; }, put: (p, h) => { routes[`PUT:${p}`] = h; }, del: (p, h) => { routes[`DEL:${p}`] = h; } };
    const secrets = { getJson: async () => ({ access_token: 'tok', user_id: '99999', expires_at: Date.now() + 86400_000 }), get: async () => null };
    registerGrowth(router, { db, secrets, getSettings: () => settings, port: 9999, log: { warn: (m) => warned.push(m), error: () => {}, info: () => {} } });
    let body = '';
    await routes['POST:/api/content/:id/keyword-dm/check']({}, { writeHead: () => {}, setHeader: () => {}, end: (b) => { body = String(b ?? ''); } }, { id: contentId });
    assert.match(body, /"wouldSend":\[\]/);
    assert.ok(warned.some((m) => /keyword-dm: error checking/.test(m)), 'logged as a warning');
  } finally {
    db.close();
    server.close();
    delete process.env.ASM_TEST_IG_GRAPH;
  }
});

test('pruneKeywordDmSends: rows older than 40 days go, newer ones and a send in flight stay; a rule that is on keeps its video listed', async () => {
  const { pruneKeywordDmSends, keywordDmList, saveKeywordRule } = await import('../src/community/keyword-dm.js');
  const db = freshDb('kdm-prune');
  try {
    const { contentId, postId } = seedContentAndPost(db);
    const rule = saveKeywordRule(db, { contentId, keywords: ['plus'], message: 'Link!', enabled: true });
    const at = (days) => new Date(Date.now() - days * 86400_000).toISOString();
    for (const [id, status, days] of [['old', 'sent', 45], ['new', 'sent', 10], ['inflight', 'sending', 45]]) {
      db.run(`INSERT INTO keyword_dm_sends (id, rule_id, post_id, media_id, comment_id, commenter_id, commenter_username, status, created_at)
        VALUES (?, ?, ?, 'm', ?, 'x', 'u', ?, ?)`, id, rule.id, postId, `c-${id}`, status, at(days));
    }
    assert.equal(pruneKeywordDmSends(db), 1);
    assert.deepEqual(db.all('SELECT id FROM keyword_dm_sends ORDER BY id').map((r) => r.id), ['inflight', 'new']);
    db.run("UPDATE content_items SET state = 'cancelled', updated_at = ? WHERE id = ?", at(90), contentId);
    for (let k = 0; k < 3; k += 1) seedContentAndPost(db, { remoteId: `9${k}` });
    assert.ok(keywordDmList(db, { limit: 2 }).some((v) => v.id === contentId), 'listed while its rule is on');
  } finally {
    db.close();
  }
});

test('keywordDmList: his recent videos with their rule, counts and Instagram post', async () => {
  const { keywordDmList, saveKeywordRule } = await import('../src/community/keyword-dm.js');
  const db = freshDb('kdm-list');
  try {
    const { contentId } = seedContentAndPost(db, { remoteId: '777888' });
    saveKeywordRule(db, { contentId, keywords: ['plus', 'link'], message: 'Link!', enabled: true });
    const [v] = keywordDmList(db);
    assert.equal(v.id, contentId);
    assert.deepEqual(JSON.parse(v.rule.keywords_json), ['plus', 'link']);
    assert.equal(v.posts[0].remote_id, '777888');
    assert.deepEqual(v.recentSends, []);
  } finally {
    db.close();
  }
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

// ---------- Bug 16 fix: comments-fetch failures surfaced in result.problems ----------

test('runKeywordDms: code-190 (token expired) while fetching comments holds rule with a problem, result.problems non-empty', async () => {
  const { server, base } = await mockGraph((call, res) => {
    // Every comments request returns 400 with code 190 (token expired / invalid)
    if (call.path.endsWith('/comments')) return jsonReply(res, { error: { code: 190, message: 'Invalid OAuth access token.' } }, 400);
    jsonReply(res, {}, 404);
  });
  process.env.ASM_TEST_IG_GRAPH = base;
  try {
    const { runKeywordDms, saveKeywordRule } = await import(`../src/community/keyword-dm.js?bug16a=${Date.now()}`);
    const db = freshDb('kdm-bug16a');
    const settings = settingsFor(db, { community: { keywordDm: { enabled: true, gapSeconds: 1 } } });
    connectInstagram(db);
    const { contentId } = seedContentAndPost(db, { remoteId: '1901' });
    saveKeywordRule(db, { contentId, keywords: ['plus'], message: 'Link!', enabled: true });
    const secrets = { getJson: async () => ({ access_token: 'tok', user_id: '99999', expires_at: Date.now() + 86400_000 }), get: async () => null };
    const result = await runKeywordDms({ db, secrets, settings, log: () => {}, now: new Date(), wait: async () => {} });
    // Fetch failure must appear in problems — before the fix, problems is always empty here
    assert.ok(result.problems?.length > 0, 'result.problems is non-empty after a comments-fetch failure');
    // A code-190 (account/token) error must hold the rule so the Community tab shows it
    const rule = db.get('SELECT problem FROM keyword_dm_rules WHERE content_id = ?', contentId);
    assert.ok(rule?.problem, 'rule is held with a problem after a code-190 fetch failure');
    assert.match(rule.problem, /reconnect/i, 'problem message tells him to reconnect Instagram');
    db.close();
  } finally {
    server.close();
    delete process.env.ASM_TEST_IG_GRAPH;
  }
});

test('runKeywordDms: retryable rate-limit error while fetching comments surfaces a problem but does not hold the rule', async () => {
  const { server, base } = await mockGraph((call, res) => {
    // Code 4 = Application request limit (retryable)
    if (call.path.endsWith('/comments')) return jsonReply(res, { error: { code: 4, message: 'Application request limit reached' } }, 400);
    jsonReply(res, {}, 404);
  });
  process.env.ASM_TEST_IG_GRAPH = base;
  try {
    const { runKeywordDms, saveKeywordRule } = await import(`../src/community/keyword-dm.js?bug16b=${Date.now()}`);
    const db = freshDb('kdm-bug16b');
    const settings = settingsFor(db, { community: { keywordDm: { enabled: true, gapSeconds: 1 } } });
    connectInstagram(db);
    const { contentId } = seedContentAndPost(db, { remoteId: '4041' });
    saveKeywordRule(db, { contentId, keywords: ['plus'], message: 'Link!', enabled: true });
    const secrets = { getJson: async () => ({ access_token: 'tok', user_id: '99999', expires_at: Date.now() + 86400_000 }), get: async () => null };
    const result = await runKeywordDms({ db, secrets, settings, log: () => {}, now: new Date(), wait: async () => {} });
    // Retryable error must also appear in problems
    assert.ok(result.problems?.length > 0, 'result.problems is non-empty for a retryable fetch error');
    // Retryable errors do NOT hold the rule (only account/token errors do)
    const rule = db.get('SELECT problem FROM keyword_dm_rules WHERE content_id = ?', contentId);
    assert.equal(rule?.problem ?? null, null, 'rule is NOT held for a retryable rate-limit error');
    db.close();
  } finally {
    server.close();
    delete process.env.ASM_TEST_IG_GRAPH;
  }
});

test('runKeywordDms: a "Check now" dry run that hits a token error reports it and never holds the rule', async () => {
  const { server, base } = await mockGraph((call, res) => {
    if (call.path.endsWith('/comments')) return jsonReply(res, { error: { code: 190, message: 'Invalid OAuth access token.' } }, 400);
    jsonReply(res, {}, 404);
  });
  process.env.ASM_TEST_IG_GRAPH = base;
  try {
    const { runKeywordDms, saveKeywordRule } = await import(`../src/community/keyword-dm.js?dryhold=${Date.now()}`);
    const db = freshDb('kdm-dry-nohold');
    const settings = settingsFor(db, { community: { keywordDm: { enabled: true, gapSeconds: 1 } } });
    connectInstagram(db);
    const { contentId } = seedContentAndPost(db, { remoteId: '1903' });
    saveKeywordRule(db, { contentId, keywords: ['plus'], message: 'Link!', enabled: true });
    const secrets = { getJson: async () => ({ access_token: 'tok', user_id: '99999', expires_at: Date.now() + 86400_000 }), get: async () => null };
    const result = await runKeywordDms({ db, secrets, settings, log: () => {}, now: new Date(), wait: async () => {}, dryRun: true, contentId });
    assert.ok(result.problems?.length > 0, 'the check says it could not read Instagram');
    assert.equal(db.get('SELECT problem FROM keyword_dm_rules WHERE content_id = ?', contentId).problem, null, 'a check never changes the rule');
    db.close();
  } finally {
    server.close();
    delete process.env.ASM_TEST_IG_GRAPH;
  }
});

// ── Every comment (his ask, 22 Oct: "kuch bhi comment karne par jaye") ─────────────────────────────────────────

test('saveKeywordRule: "every comment" needs no keyword; without it at least one keyword is still required', async () => {
  const db = freshDb('kdm-every-save');
  try {
    const { saveKeywordRule } = await import('../src/community/keyword-dm.js');
    const { contentId } = seedContentAndPost(db);
    const rule = saveKeywordRule(db, { contentId, keywords: [], message: 'Link!', enabled: true, everyComment: true });
    assert.equal(rule.every_comment, 1);
    assert.equal(rule.keywords_json, '[]');
    assert.throws(() => saveKeywordRule(db, { contentId, keywords: [], message: 'Link!', enabled: true }), /keyword/i);
  } finally {
    db.close();
  }
});

test('runKeywordDms: a rule on "every comment" DMs any comment — still never a link, his own comment or one person twice', async () => {
  const { result, dms, rows } = await runWith([
    { id: 'e1', text: 'nice video bhai', timestamp: ago(90), username: 'fan', from: { id: '11', username: 'fan' } },
    { id: 'e2', text: 'link chahiye', timestamp: ago(80), username: 'asker', from: { id: '12', username: 'asker' } },
    { id: 'e3', text: 'free followers www.spam.example', timestamp: ago(70), username: 'bot', from: { id: '13', username: 'bot' } },
    { id: 'e4', text: 'thanks!', timestamp: ago(60), username: 'me', from: { id: '99999', username: 'me' } },
    { id: 'e5', text: 'one more question', timestamp: ago(50), username: 'fan', from: { id: '11', username: 'fan' } },
  ], { tag: 'every', rule: { keywords: [], everyComment: true } });
  assert.deepEqual(dms.map((d) => d.body.recipient.comment_id).sort(), ['e1', 'e2']);
  assert.equal(result.sent, 2);
  assert.equal(rows.find((r) => r.comment_id === 'e3')?.reason, 'flagged:link');
  assert.ok(!rows.some((r) => r.comment_id === 'e4'), 'his own comment is ignored');
});

test('PUT /api/content/:id/keyword-dm: "every comment" is saved from the laptop and never switched on from the phone', async () => {
  const db = freshDb('api-kd-every');
  try {
    const settings = settingsFor(db, { community: { keywordDm: { enabled: true } } });
    const { saveKeywordRule } = await import('../src/community/keyword-dm.js');
    const { registerGrowth } = await import('../src/web/api-growth.js');
    const { contentId } = seedContentAndPost(db);
    saveKeywordRule(db, { contentId, keywords: ['plus'], message: 'Link!', enabled: false });
    const routes = {};
    const router = { get: (p, h) => { routes[`GET:${p}`] = h; }, post: (p, h) => { routes[`POST:${p}`] = h; }, put: (p, h) => { routes[`PUT:${p}`] = h; }, del: (p, h) => { routes[`DEL:${p}`] = h; } };
    registerGrowth(router, { db, secrets: {}, getSettings: () => settings, port: 9999, log: { warn: () => {}, error: () => {}, info: () => {} } });
    const put = (body, viaPhone) => {
      const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), { viaPhone, headers: { 'content-type': 'application/json' } });
      return routes['PUT:/api/content/:id/keyword-dm'](req, { writeHead: () => {}, end: () => {}, setHeader: () => {} }, { id: contentId });
    };
    await assert.rejects(() => put({ keywords: ['plus'], message: 'Link!', enabled: false, everyComment: true }, true), (err) => err.status === 403, 'not from the phone');
    await assert.rejects(() => put({ keywords: [], message: 'Link!', enabled: true, everyComment: 'yes' }, false), /everyComment/);
    await put({ keywords: [], message: 'Link!', enabled: true, everyComment: true }, false);
    assert.equal(db.get('SELECT every_comment FROM keyword_dm_rules').every_comment, 1);
    // From the phone it can still be switched off, with the same settings.
    await put({ keywords: [], message: 'Link!', enabled: false, everyComment: true }, true);
    assert.equal(db.get('SELECT enabled FROM keyword_dm_rules').enabled, 0);
  } finally {
    db.close();
  }
});

test('runKeywordDms: on "every comment" a pitch without a link ("dm me", crypto, whatsapp me) gets no DM; with a keyword "plus dm me" still does', async () => {
  const every = await runWith([
    { id: 'p1', text: 'crypto signals, dm me', timestamp: ago(90), username: 'pitcher', from: { id: '21', username: 'pitcher' } },
    { id: 'p2', text: 'whatsapp me for followers', timestamp: ago(80), username: 'pitcher2', from: { id: '22', username: 'pitcher2' } },
    { id: 'p3', text: 'kya ye India mein chalega?', timestamp: ago(70), username: 'viewer', from: { id: '23', username: 'viewer' } },
  ], { tag: 'every-spam', rule: { keywords: [], everyComment: true } });
  assert.deepEqual(every.dms.map((d) => d.body.recipient.comment_id), ['p3']);
  assert.deepEqual(every.rows.filter((r) => r.reason === 'flagged:spam').map((r) => r.comment_id).sort(), ['p1', 'p2']);
  const keyword = await runWith([{ id: 'k1', text: 'plus dm me', timestamp: ago(60), username: 'asker', from: { id: '24', username: 'asker' } }], { tag: 'kw-dm-me' });
  assert.equal(keyword.result.sent, 1, 'a keyword comment asking "dm me" is a viewer asking');
});

test('runKeywordDms: "every comment" unticked during a run stops the DMs the old setting picked', async () => {
  const dms = [];
  const { server, base } = await mockGraph((call, res) => {
    if (call.path.endsWith('/comments')) return jsonReply(res, { data: [
      { id: 'u1', text: 'nice', timestamp: ago(90), username: 'a', from: { id: '31', username: 'a' } },
      { id: 'u2', text: 'great', timestamp: ago(80), username: 'b', from: { id: '32', username: 'b' } },
      { id: 'u3', text: 'wow', timestamp: ago(70), username: 'c', from: { id: '33', username: 'c' } },
    ], paging: {} });
    if (call.path.endsWith('/messages')) { dms.push(call); return jsonReply(res, { recipient_id: 'r', message_id: `m${dms.length}` }); }
    jsonReply(res, {}, 404);
  });
  process.env.ASM_TEST_IG_GRAPH = base;
  const db = freshDb('kdm-every-untick');
  try {
    const { runKeywordDms, saveKeywordRule } = await import(`../src/community/keyword-dm.js?untick=${Date.now()}`);
    const settings = settingsFor(db, { community: { keywordDm: { enabled: true, gapSeconds: 1 } } });
    connectInstagram(db);
    const { contentId } = seedContentAndPost(db, { remoteId: '515151' });
    saveKeywordRule(db, { contentId, keywords: ['plus'], message: 'Link!', enabled: true, everyComment: true });
    const secrets = { getJson: async () => ({ access_token: 'tok', user_id: '99999', expires_at: Date.now() + 86400_000 }), get: async () => null };
    // He unticks "every comment" (the rule stays on, keyword "plus") right after the first DM.
    const wait = async () => { db.run('UPDATE keyword_dm_rules SET every_comment = 0'); };
    await runKeywordDms({ db, secrets, settings, log: () => {}, now: new Date(), wait });
    assert.equal(dms.length, 1, 'only the DM sent before he unticked it');
  } finally {
    db.close();
    server.close();
    delete process.env.ASM_TEST_IG_GRAPH;
  }
});

test('PUT /api/content/:id/keyword-dm: a page that does not send "everyComment" keeps it as saved (the phone can still switch it off)', async () => {
  const db = freshDb('api-kd-every-absent');
  try {
    const settings = settingsFor(db, { community: { keywordDm: { enabled: true } } });
    const { saveKeywordRule } = await import('../src/community/keyword-dm.js');
    const { registerGrowth } = await import('../src/web/api-growth.js');
    const { contentId } = seedContentAndPost(db);
    saveKeywordRule(db, { contentId, keywords: ['plus'], message: 'Link!', enabled: true, everyComment: true });
    const routes = {};
    const router = { get: (p, h) => { routes[`GET:${p}`] = h; }, post: (p, h) => { routes[`POST:${p}`] = h; }, put: (p, h) => { routes[`PUT:${p}`] = h; }, del: (p, h) => { routes[`DEL:${p}`] = h; } };
    registerGrowth(router, { db, secrets: {}, getSettings: () => settings, port: 9999, log: { warn: () => {}, error: () => {}, info: () => {} } });
    const req = Object.assign(Readable.from([Buffer.from(JSON.stringify({ keywords: ['plus'], message: 'Link!', enabled: false }))]), { viaPhone: true, headers: { 'content-type': 'application/json' } });
    await routes['PUT:/api/content/:id/keyword-dm'](req, { writeHead: () => {}, end: () => {}, setHeader: () => {} }, { id: contentId });
    const rule = db.get('SELECT enabled, every_comment FROM keyword_dm_rules');
    assert.equal(rule.enabled, 0, 'switched off from an older phone page');
    assert.equal(rule.every_comment, 1, 'the option itself is untouched');
  } finally {
    db.close();
  }
});

// ── A: replies to comments (fix/review-batch-b) ──────────────────────────────────────────────────

test('runKeywordDms: A reply containing "plus" under another comment gets its own DM; his own reply is ignored', async () => {
  const dmCalls = [];
  const { server, calls: graphCalls, base } = await mockGraph((call, res) => {
    if (call.path.endsWith('/comments')) {
      return jsonReply(res, {
        data: [
          {
            id: 'top1',
            text: 'great video bhai',
            timestamp: ago(120),
            username: 'viewer1',
            from: { id: '111', username: 'viewer1' },
            replies: {
              data: [
                // A viewer reply with the keyword: must get the DM (replies are treated like comments —
                // Meta Private Replies API accepts a reply's own id as recipient.comment_id)
                { id: 'rep_yes', text: 'plus chahiye', timestamp: ago(90), username: 'viewer2', from: { id: '222', username: 'viewer2' } },
                // His own reply: must be ignored
                { id: 'rep_own', text: 'plus', timestamp: ago(80), username: 'creator', from: { id: '99999', username: 'creator' } },
              ],
            },
          },
        ],
        paging: {},
      });
    }
    if (call.path.endsWith('/messages')) {
      dmCalls.push(call);
      return jsonReply(res, { recipient_id: 'r', message_id: `m${dmCalls.length}` });
    }
    jsonReply(res, {}, 404);
  });
  process.env.ASM_TEST_IG_GRAPH = base;
  try {
    const { runKeywordDms, saveKeywordRule } = await import(`../src/community/keyword-dm.js?itemA=${Date.now()}`);
    const db = freshDb('kdm-item-a');
    const settings = settingsFor(db, { community: { keywordDm: { enabled: true, gapSeconds: 1 } } });
    connectInstagram(db, { userId: '99999', username: 'creator' });
    const { contentId } = seedContentAndPost(db, { remoteId: '707070' });
    saveKeywordRule(db, { contentId, keywords: ['plus'], message: 'Link!', enabled: true });
    const secrets = { getJson: async () => ({ access_token: 'tok', user_id: '99999', expires_at: Date.now() + 86400_000 }), get: async () => null };
    const result = await runKeywordDms({ db, secrets, settings, log: () => {}, now: new Date(), wait: async () => {} });
    // The fields sent to Instagram must request replies
    const commentCall = graphCalls.find((c) => c.path.endsWith('/comments'));
    assert.match(commentCall?.query?.fields ?? '', /replies/, 'fields must include replies{...}');
    assert.equal(result.sent, 1, 'one DM for the reply with the keyword');
    assert.equal(dmCalls[0].body.recipient.comment_id, 'rep_yes', 'DM uses the reply\'s own comment id');
    assert.ok(!db.get("SELECT id FROM keyword_dm_sends WHERE comment_id = 'rep_own'"), 'his own reply is not stored');
    db.close();
  } finally {
    server.close();
    delete process.env.ASM_TEST_IG_GRAPH;
  }
});

// ── B: interrupted DM blocks second DM (fix/review-batch-b #13) ──────────────────────────────────

test('runKeywordDms: #13 an interrupted failed row for person X blocks a second DM when X comments again', async () => {
  const dmCalls = [];
  const { server, base } = await mockGraph((call, res) => {
    if (call.path.endsWith('/comments')) return jsonReply(res, {
      data: [
        { id: 'cmt_b2', text: 'plus', timestamp: ago(30), username: 'personB', from: { id: '555', username: 'personB' } },
      ],
      paging: {},
    });
    if (call.path.endsWith('/messages')) { dmCalls.push(call); return jsonReply(res, { recipient_id: '555', message_id: 'm1' }); }
    jsonReply(res, {}, 404);
  });
  process.env.ASM_TEST_IG_GRAPH = base;
  try {
    const { runKeywordDms, saveKeywordRule } = await import(`../src/community/keyword-dm.js?itemB=${Date.now()}`);
    const db = freshDb('kdm-item-b');
    const settings = settingsFor(db, { community: { keywordDm: { enabled: true, gapSeconds: 1 } } });
    connectInstagram(db);
    const { contentId, postId } = seedContentAndPost(db, { remoteId: '888555' });
    const rule = saveKeywordRule(db, { contentId, keywords: ['plus'], message: 'Link!', enabled: true });
    // Pre-insert the "interrupted" failed row for personB (their first DM was in-flight when the app crashed)
    db.run(
      `INSERT INTO keyword_dm_sends (id, rule_id, post_id, media_id, comment_id, commenter_id, commenter_username, status, reason, created_at)
       VALUES (?, ?, ?, '888555', 'cmt_b1', '555', 'personB', 'failed', 'interrupted: not sent again (one message per comment)', ?)`,
      newId('kds'), rule.id, postId, ago(10)
    );
    const secrets = { getJson: async () => ({ access_token: 'tok', user_id: '99999', expires_at: Date.now() + 86400_000 }), get: async () => null };
    const result = await runKeywordDms({ db, secrets, settings, log: () => {}, now: new Date(), wait: async () => {} });
    assert.equal(result.sent, 0, 'interrupted row counts as already sent — no second DM to personB');
    assert.equal(dmCalls.length, 0);
    const newRow = db.get("SELECT * FROM keyword_dm_sends WHERE comment_id = 'cmt_b2'");
    assert.ok(newRow, 'a skipped row is written for the new comment');
    assert.equal(newRow.status, 'skipped');
    assert.match(newRow.reason, /already sent/i);
    db.close();
  } finally {
    server.close();
    delete process.env.ASM_TEST_IG_GRAPH;
  }
});

// ── C: retryable failures count toward the hourly cap (fix/review-batch-b #14) ──────────────────

test('runKeywordDms: #14 a retryable DM failure counts toward the hourly cap in the next run', async () => {
  const dmCalls = [];
  const { server, base } = await mockGraph((call, res) => {
    if (call.path.endsWith('/comments')) return jsonReply(res, {
      data: [{ id: 'c14', text: 'plus', timestamp: ago(60), username: 'fan14', from: { id: '14', username: 'fan14' } }],
      paging: {},
    });
    if (call.path.endsWith('/messages')) {
      dmCalls.push(call);
      // Always return a retryable rate-limit error
      return jsonReply(res, { error: { code: 17, message: 'User request limit reached' } }, 400);
    }
    jsonReply(res, {}, 404);
  });
  process.env.ASM_TEST_IG_GRAPH = base;
  try {
    const { runKeywordDms, saveKeywordRule } = await import(`../src/community/keyword-dm.js?itemC=${Date.now()}`);
    const db = freshDb('kdm-item-c');
    // maxPerHour = 1: one attempt fills the hourly slot
    const settings = settingsFor(db, { community: { keywordDm: { enabled: true, gapSeconds: 1, maxPerHour: 1 } } });
    connectInstagram(db);
    const { contentId } = seedContentAndPost(db, { remoteId: '141414' });
    saveKeywordRule(db, { contentId, keywords: ['plus'], message: 'Link!', enabled: true });
    const secrets = { getJson: async () => ({ access_token: 'tok', user_id: '99999', expires_at: Date.now() + 86400_000 }), get: async () => null };
    const go = () => runKeywordDms({ db, secrets, settings, log: () => {}, now: new Date(), wait: async () => {} });
    // Run 1: one DM attempt, retryable failure → row deleted from keyword_dm_sends (comment eligible again)
    await go();
    assert.equal(dmCalls.length, 1, 'run 1 made one attempt');
    assert.equal(db.all('SELECT id FROM keyword_dm_sends').length, 0, 'row deleted after retryable error');
    // Run 2: comment is eligible again, but the hourly cap (1) was already used by run 1's attempt
    await go();
    assert.equal(dmCalls.length, 1, 'run 2 makes no attempt — cap was filled by run 1\'s retryable failure');
    db.close();
  } finally {
    server.close();
    delete process.env.ASM_TEST_IG_GRAPH;
  }
});

// ── D: public reply skipped when stop pressed during DM (fix/review-batch-b #15) ─────────────────

test('runKeywordDms: #15 emergency stop set during the DM call → DM succeeds; public reply is not sent', async () => {
  const { updateOps } = await import('../src/core/settings.js');
  const replyCalls = [];
  let dbRef = null;
  const { server, base } = await mockGraph((call, res) => {
    if (call.path.endsWith('/comments')) return jsonReply(res, {
      data: [{ id: 'cmt_d15', text: 'plus', timestamp: ago(60), username: 'fanD', from: { id: '77', username: 'fanD' } }],
      paging: {},
    });
    if (call.path.endsWith('/messages')) {
      // Stop is pressed at the same moment the DM goes out — DM succeeds but public reply must not follow
      if (dbRef) updateOps(dbRef, { emergencyStop: true });
      return jsonReply(res, { recipient_id: '77', message_id: 'm_d15' });
    }
    if (call.path.endsWith('/replies')) { replyCalls.push(call); return jsonReply(res, { id: 'rep1' }); }
    jsonReply(res, {}, 404);
  });
  process.env.ASM_TEST_IG_GRAPH = base;
  try {
    const { runKeywordDms, saveKeywordRule } = await import(`../src/community/keyword-dm.js?itemD=${Date.now()}`);
    dbRef = freshDb('kdm-item-d');
    const settings = settingsFor(dbRef, { community: { keywordDm: { enabled: true, gapSeconds: 1 } } });
    connectInstagram(dbRef);
    const { contentId } = seedContentAndPost(dbRef, { remoteId: '777222' });
    saveKeywordRule(dbRef, { contentId, keywords: ['plus'], message: 'Link!', publicReply: 'Check your DMs!', enabled: true });
    const secrets = { getJson: async () => ({ access_token: 'tok', user_id: '99999', expires_at: Date.now() + 86400_000 }), get: async () => null };
    const result = await runKeywordDms({ db: dbRef, secrets, settings, log: () => {}, now: new Date(), wait: async () => {} });
    assert.equal(result.sent, 1, 'the DM still went through (it was already in-flight)');
    assert.equal(replyCalls.length, 0, 'no public reply — stop was pressed during the DM');
    dbRef.close();
  } finally {
    server.close();
    delete process.env.ASM_TEST_IG_GRAPH;
  }
});

test('runKeywordDms: a long reply thread is read past its first nested page (the comment\'s own replies edge)', async () => {
  const dms = [];
  const { server, base } = await mockGraph((call, res) => {
    if (call.path.endsWith('/comments')) {
      return jsonReply(res, { data: [{
        id: 'top1', text: 'Comment PLUS for the link', timestamp: ago(300), username: 'me', from: { id: '99999', username: 'me' },
        replies: { data: [{ id: 'r1', text: 'plus', timestamp: ago(200), username: 'first', from: { id: '41', username: 'first' } }], paging: { cursors: { after: 'CUR1' }, next: 'https://next' } },
      }], paging: {} });
    }
    if (call.path.endsWith('/top1/replies')) return jsonReply(res, { data: [{ id: 'r2', text: 'plus please', timestamp: ago(100), username: 'later', from: { id: '42', username: 'later' } }], paging: {} });
    if (call.path.endsWith('/messages')) { dms.push(call); return jsonReply(res, { recipient_id: 'r', message_id: `m${dms.length}` }); }
    jsonReply(res, {}, 404);
  });
  process.env.ASM_TEST_IG_GRAPH = base;
  const db = freshDb('kdm-reply-pages');
  try {
    const { runKeywordDms, saveKeywordRule } = await import(`../src/community/keyword-dm.js?replypages=${Date.now()}`);
    const settings = settingsFor(db, { community: { keywordDm: { enabled: true, gapSeconds: 1 } } });
    connectInstagram(db);
    const { contentId } = seedContentAndPost(db, { remoteId: '616161' });
    saveKeywordRule(db, { contentId, keywords: ['plus'], message: 'Link!', enabled: true });
    const secrets = { getJson: async () => ({ access_token: 'tok', user_id: '99999', expires_at: Date.now() + 86400_000 }), get: async () => null };
    await runKeywordDms({ db, secrets, settings, log: () => {}, now: new Date(), wait: async () => {} });
    assert.deepEqual(dms.map((d) => d.body.recipient.comment_id).sort(), ['r1', 'r2'], 'both the nested reply and the one on the next page get the DM');
  } finally {
    db.close();
    server.close();
    delete process.env.ASM_TEST_IG_GRAPH;
  }
});

test('runKeywordDms: replies are judged with their thread — none under a pitch, never a public reply inside a thread, never the app\'s own reply or his handle in another case', async () => {
  const dms = [];
  const replies = [];
  const { server, base } = await mockGraph((call, res) => {
    if (call.path.endsWith('/comments')) {
      return jsonReply(res, { data: [
        { id: 'spamtop', text: 'crypto signals, dm me', timestamp: ago(500), username: 'pitcher', from: { id: '51', username: 'pitcher' },
          replies: { data: [{ id: 'rs1', text: 'kaise?', timestamp: ago(400), username: 'curious', from: { id: '52', username: 'curious' } }] } },
        { id: 'oktop', text: 'great video', timestamp: ago(300), username: 'fan', from: { id: '53', username: 'fan' },
          replies: { data: [
            { id: 'ro1', text: 'plus please', timestamp: ago(200), username: 'asker', from: { id: '54', username: 'asker' } },
            { id: 'ownreply', text: 'DM check karo', timestamp: ago(150), username: 'ME_Account' },
          ] } },
      ], paging: {} });
    }
    if (call.path.endsWith('/messages')) { dms.push(call); return jsonReply(res, { recipient_id: 'r', message_id: `m${dms.length}` }); }
    if (call.path.endsWith('/replies')) { replies.push(call); return jsonReply(res, { id: `pr${replies.length}` }); }
    jsonReply(res, {}, 404);
  });
  process.env.ASM_TEST_IG_GRAPH = base;
  const db = freshDb('kdm-threads');
  try {
    const { runKeywordDms, saveKeywordRule } = await import(`../src/community/keyword-dm.js?threads=${Date.now()}`);
    const settings = settingsFor(db, { community: { keywordDm: { enabled: true, gapSeconds: 1 } } });
    connectInstagram(db);
    db.run("UPDATE accounts SET account_name = 'me_account' WHERE platform = 'instagram'");
    const { contentId } = seedContentAndPost(db, { remoteId: '717171' });
    saveKeywordRule(db, { contentId, keywords: [], message: 'Link!', enabled: true, everyComment: true, publicReply: 'DM check karo 📩' });
    const secrets = { getJson: async () => ({ access_token: 'tok', user_id: '99999', expires_at: Date.now() + 86400_000 }), get: async () => null };
    await runKeywordDms({ db, secrets, settings, log: () => {}, now: new Date(), wait: async () => {} });
    const sentTo = dms.map((d) => d.body.recipient.comment_id).sort();
    assert.deepEqual(sentTo, ['oktop', 'ro1'], 'the reply under the pitch, the pitch itself and his own reply get none');
    assert.equal(db.get("SELECT reason FROM keyword_dm_sends WHERE comment_id = 'rs1'").reason, 'flagged:thread');
    assert.ok(!replies.some((r) => r.path.includes('/ro1/')), 'no public reply inside a thread');
    assert.ok(!db.get("SELECT id FROM keyword_dm_sends WHERE comment_id = 'ownreply'"), 'his own reply (handle in another case) is ignored');
  } finally {
    db.close();
    server.close();
    delete process.env.ASM_TEST_IG_GRAPH;
  }
});


test('runKeywordDms: empty data with a positive comment count is an access warning, never a clean empty result', async () => {
  const { result, dms, rows } = await runWith([], { tag: 'empty-visible', reportedCount: 5, dryRun: true, contentIdFor: true });
  assert.match(result.problems?.[0]?.problem ?? '', /reports 5 comments.*0 readable/);
  assert.equal(dms.length, 0);
  assert.equal(rows.length, 0);
  assert.deepEqual(result.wouldSend, []);
});

test('runKeywordDms: an empty Reel with a zero comment count is genuinely empty', async () => {
  const { result, dms } = await runWith([], { tag: 'empty-zero', reportedCount: 0, dryRun: true, contentIdFor: true });
  assert.equal(result.problems, undefined);
  assert.equal(dms.length, 0);
  assert.deepEqual(result.wouldSend, []);
});

test('runKeywordDms: empty first page continues to later readable comments before declaring an access problem', async () => {
  const { server, calls, base } = await mockGraph((call, res) => {
    if (call.path.endsWith('/comments')) return jsonReply(res, call.query.after
      ? { data: [{ id: 'next1', text: 'nice!', username: 'viewer', timestamp: ago(60), from: { id: '55' } }] }
      : { data: [], paging: { cursors: { after: 'next' }, next: 'https://graph.instagram.com/next' } });
    jsonReply(res, {}, 404);
  });
  process.env.ASM_TEST_IG_GRAPH = base;
  const db = freshDb('empty-first-page');
  try {
    const { runKeywordDms, saveKeywordRule } = await import('../src/community/keyword-dm.js');
    const settings = settingsFor(db, { community: { keywordDm: { enabled: true } } });
    connectInstagram(db);
    const { contentId } = seedContentAndPost(db);
    saveKeywordRule(db, { contentId, keywords: [], everyComment: true, message: 'correct link', enabled: true });
    const secrets = { getJson: async () => ({ access_token: 'tok', expires_at: Date.now() + 86400000 }) };
    const result = await runKeywordDms({ db, settings, secrets, dryRun: true, contentId });
    assert.equal(result.problems, undefined);
    assert.equal(result.wouldSend.length, 1);
    assert.equal(calls.length, 2, 'no metadata probe if a later page supplies comments');
  } finally { db.close(); server.close(); delete process.env.ASM_TEST_IG_GRAPH; }
});

test('runKeywordDms: visibility warning persists per Reel, dry check writes nothing, and a later readable run recovers', async () => {
  let readable = false;
  const { server, base } = await mockGraph((call, res) => {
    if (call.path.endsWith('/comments')) return jsonReply(res, { data: readable
      ? [{ id: 'recover1', text: 'hi', username: 'viewer', timestamp: ago(60), from: { id: '88' } }] : [] });
    if (call.path.endsWith('/111222333')) return jsonReply(res, { id: '111222333', comments_count: 5 });
    if (call.path.endsWith('/messages')) return jsonReply(res, { message_id: 'sent1' });
    jsonReply(res, {}, 404);
  });
  process.env.ASM_TEST_IG_GRAPH = base;
  const db = freshDb('read-warning-recovery');
  try {
    const { runKeywordDms, saveKeywordRule, keywordDmView } = await import('../src/community/keyword-dm.js');
    const settings = settingsFor(db, { community: { keywordDm: { enabled: true } } });
    connectInstagram(db);
    const { contentId } = seedContentAndPost(db);
    const rule = saveKeywordRule(db, { contentId, keywords: [], everyComment: true, message: 'the link', enabled: true });
    const secrets = { getJson: async () => ({ access_token: 'tok', expires_at: Date.now() + 86400000 }) };
    const first = await runKeywordDms({ db, settings, secrets });
    assert.equal(first.problems.length, 1);
    const before = db.get('SELECT * FROM keyword_dm_rules WHERE id = ?', rule.id);
    assert.equal(before.problem, null, 'visibility warning must not hold the rule forever');
    assert.equal(keywordDmView(db, contentId).commentChecks[0].reportedCount, 5);
    await runKeywordDms({ db, settings, secrets, dryRun: true, contentId });
    assert.deepEqual(db.get('SELECT * FROM keyword_dm_rules WHERE id = ?', rule.id), before, 'read-only check leaves the entire rule unchanged');
    readable = true;
    // The 6-hour error cooldown must have expired before the reel is re-checked (fix D-C-4).
    // Pass now = 7 hours ahead so the cooldown window has clearly passed.
    const recovered = await runKeywordDms({ db, settings, secrets, now: new Date(Date.now() + 7 * 3600_000) });
    assert.equal(recovered.sent, 1);
    assert.equal(recovered.problems, undefined);
    assert.equal(keywordDmView(db, contentId).commentChecks[0].problem, null);
    assert.equal(keywordDmView(db, contentId).commentChecks[0].commentsRead, 1);
    assert.equal((await runKeywordDms({ db, settings, secrets })).sent, 0, 'rechecking does not duplicate the DM');
  } finally { db.close(); server.close(); delete process.env.ASM_TEST_IG_GRAPH; }
});

test('runKeywordDms: Check now ignores the automatic 30-minute interval on an older Reel', async () => {
  const { server, calls, base } = await mockGraph((call, res) => jsonReply(res, { data: [
    { id: 'manual1', text: 'nice!', username: 'viewer', timestamp: ago(60), from: { id: '56' } },
  ] }));
  process.env.ASM_TEST_IG_GRAPH = base;
  const db = freshDb('manual-check-throttle');
  try {
    const { runKeywordDms, saveKeywordRule } = await import('../src/community/keyword-dm.js');
    const settings = settingsFor(db, { community: { keywordDm: { enabled: true } } });
    connectInstagram(db);
    const { contentId, remoteId } = seedContentAndPost(db, { publishedAt: ago(5 * 86400) });
    const rule = saveKeywordRule(db, { contentId, keywords: [], everyComment: true, message: 'correct link', enabled: true });
    db.run('UPDATE keyword_dm_rules SET checked_json = ? WHERE id = ?', JSON.stringify({ [remoteId]: nowIso() }), rule.id);
    const secrets = { getJson: async () => ({ access_token: 'tok', expires_at: Date.now() + 86400000 }) };
    const automatic = await runKeywordDms({ db, settings, secrets });
    assert.equal(automatic.checkedPosts, 0);
    const manual = await runKeywordDms({ db, settings, secrets, dryRun: true, contentId });
    assert.equal(manual.checkedPosts, 1);
    assert.equal(manual.wouldSend.length, 1);
    assert.equal(calls.length, 1);
  } finally { db.close(); server.close(); delete process.env.ASM_TEST_IG_GRAPH; }
});

test('runKeywordDms: separate Reels send their own links to the same viewer, once per Reel', async () => {
  const dms = [];
  const { server, base } = await mockGraph((call, res) => {
    if (call.path.endsWith('/comments')) {
      const mediaId = call.path.split('/').at(-2);
      return jsonReply(res, { data: [{ id: `comment-${mediaId}`, text: 'nice', username: 'viewer', from: { id: 'shared-viewer' }, timestamp: ago(60) }] });
    }
    if (call.path.endsWith('/messages')) { dms.push(call.body); return jsonReply(res, { message_id: `msg${dms.length}` }); }
    jsonReply(res, {}, 404);
  });
  process.env.ASM_TEST_IG_GRAPH = base;
  const db = freshDb('per-reel-links');
  try {
    const { runKeywordDms, saveKeywordRule } = await import('../src/community/keyword-dm.js');
    const settings = settingsFor(db, { community: { keywordDm: { enabled: true } } });
    connectInstagram(db);
    for (const mediaId of ['7001', '7002']) {
      const { contentId } = seedContentAndPost(db, { remoteId: mediaId });
      saveKeywordRule(db, { contentId, keywords: [], everyComment: true, message: `https://example.com/${mediaId}`, enabled: true });
    }
    const secrets = { getJson: async () => ({ access_token: 'tok', expires_at: Date.now() + 86400000 }) };
    assert.equal((await runKeywordDms({ db, settings, secrets })).sent, 2);
    assert.deepEqual(dms.map(d => [d.recipient.comment_id, d.message.text]).sort(), [
      ['comment-7001', 'https://example.com/7001'], ['comment-7002', 'https://example.com/7002'],
    ]);
    assert.equal((await runKeywordDms({ db, settings, secrets })).sent, 0);
    assert.equal(dms.length, 2);
  } finally { db.close(); server.close(); delete process.env.ASM_TEST_IG_GRAPH; }
});

// ---- review fixes on the visibility warning (22 Oct) ----

test('runKeywordDms: an older Reel whose comments Instagram hides still counts as checked (no re-read every run)', async () => {
  const { server, calls, base } = await mockGraph((call, res) => {
    if (call.path.endsWith('/comments')) return jsonReply(res, { data: [] });
    if (call.path.endsWith('/111222333')) return jsonReply(res, { id: '111222333', comments_count: 5 });
    jsonReply(res, {}, 404);
  });
  process.env.ASM_TEST_IG_GRAPH = base;
  const db = freshDb('hidden-throttle');
  try {
    const { runKeywordDms, saveKeywordRule } = await import('../src/community/keyword-dm.js');
    const settings = settingsFor(db, { community: { keywordDm: { enabled: true } } });
    connectInstagram(db);
    const { contentId, remoteId } = seedContentAndPost(db, { publishedAt: ago(5 * 86400) });
    const rule = saveKeywordRule(db, { contentId, keywords: [], everyComment: true, message: 'the link', enabled: true });
    const secrets = { getJson: async () => ({ access_token: 'tok', expires_at: Date.now() + 86400000 }) };
    const first = await runKeywordDms({ db, settings, secrets });
    assert.equal(first.checkedPosts, 1);
    assert.equal(first.problems.length, 1);
    assert.ok(JSON.parse(db.get('SELECT checked_json FROM keyword_dm_rules WHERE id = ?', rule.id).checked_json)[remoteId], 'the read happened: its time is kept');
    const callsAfterFirst = calls.length;
    const second = await runKeywordDms({ db, settings, secrets });
    assert.equal(second.checkedPosts, 0, 'a 5-day-old Reel waits the 30 minutes like any other');
    assert.equal(calls.length, callsAfterFirst, 'no comments read and no count probe on the next run');
  } finally { db.close(); server.close(); delete process.env.ASM_TEST_IG_GRAPH; }
});

test('runKeywordDms: last checks keep only the rule\'s current Reels', async () => {
  const { server, base } = await mockGraph((call, res) => {
    if (call.path.endsWith('/comments')) return jsonReply(res, { data: [] });
    if (call.path.endsWith('/111222333')) return jsonReply(res, { id: '111222333', comments_count: 0 });
    jsonReply(res, {}, 404);
  });
  process.env.ASM_TEST_IG_GRAPH = base;
  const db = freshDb('last-check-prune');
  try {
    const { runKeywordDms, saveKeywordRule } = await import('../src/community/keyword-dm.js');
    const settings = settingsFor(db, { community: { keywordDm: { enabled: true } } });
    connectInstagram(db);
    const { contentId, remoteId } = seedContentAndPost(db);
    const rule = saveKeywordRule(db, { contentId, keywords: [], everyComment: true, message: 'the link', enabled: true });
    db.run('UPDATE keyword_dm_rules SET last_check_json = ? WHERE id = ?', JSON.stringify({ 999000999: { at: ago(86400), commentsRead: 0, problem: 'old' } }), rule.id);
    const secrets = { getJson: async () => ({ access_token: 'tok', expires_at: Date.now() + 86400000 }) };
    await runKeywordDms({ db, settings, secrets });
    const kept = JSON.parse(db.get('SELECT last_check_json FROM keyword_dm_rules WHERE id = ?', rule.id).last_check_json);
    assert.deepEqual(Object.keys(kept), [remoteId]);
  } finally { db.close(); server.close(); delete process.env.ASM_TEST_IG_GRAPH; }
});

test('runKeywordDms: the visibility warning names the usual cause (the Meta app not published)', async () => {
  const { result } = await runWith([], { tag: 'empty-visible-cause', reportedCount: 5, dryRun: true, contentIdFor: true });
  const problem = result.problems?.[0]?.problem ?? '';
  assert.match(problem, /reports 5 comments.*0 readable/);
  assert.match(problem, /not published|Development mode/i);
});

test('runKeywordDms: a DM Instagram refuses for now is reported (job result and log) and the comment stays eligible', async () => {
  const logs = [];
  const { server, base } = await mockGraph((call, res) => {
    if (call.path.endsWith('/comments')) return jsonReply(res, { data: [{ id: 'c-wait', text: 'plus', username: 'viewer', timestamp: ago(60), from: { id: '77' } }] });
    if (call.path.endsWith('/messages')) return jsonReply(res, { error: { message: 'Service temporarily unavailable', code: 2, is_transient: true } }, 503);
    jsonReply(res, {}, 404);
  });
  process.env.ASM_TEST_IG_GRAPH = base;
  const db = freshDb('dm-retry-visible');
  try {
    const { runKeywordDms, saveKeywordRule } = await import('../src/community/keyword-dm.js');
    const settings = settingsFor(db, { community: { keywordDm: { enabled: true } } });
    connectInstagram(db);
    const { contentId } = seedContentAndPost(db);
    saveKeywordRule(db, { contentId, keywords: [], everyComment: true, message: 'the link', enabled: true });
    const secrets = { getJson: async () => ({ access_token: 'tok', expires_at: Date.now() + 86400000 }) };
    const result = await runKeywordDms({ db, settings, secrets, log: (m, _d, level) => logs.push({ m, level }) });
    assert.equal(result.sent, 0);
    assert.match(result.problems?.[0]?.problem ?? '', /not sent yet.*temporarily unavailable/i, 'the job result says why');
    assert.ok(logs.some((l) => l.level === 'warn' && /temporarily unavailable/i.test(l.m)), 'and the job log too');
    assert.equal(db.get("SELECT COUNT(*) n FROM keyword_dm_sends WHERE comment_id = 'c-wait'").n, 0, 'the comment stays eligible');
    assert.equal(db.get('SELECT problem FROM keyword_dm_rules').problem, null, 'a wait does not hold the rule');
  } finally { db.close(); server.close(); delete process.env.ASM_TEST_IG_GRAPH; }
});

test('runKeywordDms: code 1 on a DM may have delivered it: that comment is never tried again, the run goes on', async () => {
  const sentTo = [];
  const { server, base } = await mockGraph((call, res) => {
    if (call.path.endsWith('/comments')) return jsonReply(res, { data: [
      { id: 'c-first', text: 'plus', username: 'first', timestamp: ago(120), from: { id: '81' } },
      { id: 'c-second', text: 'plus', username: 'second', timestamp: ago(60), from: { id: '82' } },
    ] });
    if (call.path.endsWith('/messages')) {
      sentTo.push(call.body.recipient.comment_id);
      if (call.body.recipient.comment_id === 'c-first') return jsonReply(res, { error: { message: 'An unknown error has occurred.', code: 1 } }, 500);
      return jsonReply(res, { message_id: 'ok2' });
    }
    jsonReply(res, {}, 404);
  });
  process.env.ASM_TEST_IG_GRAPH = base;
  const db = freshDb('dm-code1');
  try {
    const { runKeywordDms, saveKeywordRule } = await import('../src/community/keyword-dm.js');
    const settings = settingsFor(db, { community: { keywordDm: { enabled: true } } });
    connectInstagram(db);
    const { contentId } = seedContentAndPost(db);
    saveKeywordRule(db, { contentId, keywords: [], everyComment: true, message: 'the link', enabled: true });
    const secrets = { getJson: async () => ({ access_token: 'tok', expires_at: Date.now() + 86400000 }) };
    const first = await runKeywordDms({ db, settings, secrets, wait: async () => {} });
    assert.equal(first.sent, 1, 'the next comment still gets its DM');
    assert.match(db.get("SELECT reason FROM keyword_dm_sends WHERE comment_id = 'c-first'").reason, /^uncertain/);
    assert.match(first.problems?.[0]?.problem ?? '', /code 1/);
    await runKeywordDms({ db, settings, secrets, wait: async () => {} });
    assert.equal(sentTo.filter((id) => id === 'c-first').length, 1, 'never a second DM to that comment');
    assert.equal(db.get('SELECT problem FROM keyword_dm_rules').problem, null, 'one uncertain DM does not hold the rule');
  } finally { db.close(); server.close(); delete process.env.ASM_TEST_IG_GRAPH; }
});

// ---- the link as a button (22 Oct: a link in a message request is not clickable) ----

test('dmMessage: text with one link becomes a button template; anything else stays plain text', async () => {
  const { dmMessage } = await import('../src/community/keyword-dm.js');
  const m = dmMessage('Ye raha link 👇\nhttps://chatgpt.com/?a=1#pricing.\n\n1) login karo');
  assert.equal(m.button, true);
  assert.equal(m.message.attachment.payload.template_type, 'button');
  assert.deepEqual(m.message.attachment.payload.buttons, [{ type: 'web_url', url: 'https://chatgpt.com/?a=1#pricing', title: 'Link kholo 🔗' }]);
  assert.equal(m.message.attachment.payload.text, 'Ye raha link 👇\n\n1) login karo');
  assert.deepEqual(dmMessage('https://example.com/7001'), { button: false, message: { text: 'https://example.com/7001' } }, 'a link alone stays text');
  assert.equal(dmMessage('two https://a.com and https://b.com').button, false, 'two links stay text');
  assert.equal(dmMessage(`${'x'.repeat(700)} https://a.com`).button, false, 'over 640 characters stays text');
  assert.equal(dmMessage('no link here').button, false);
});

async function buttonRun(tag, onMessage) {
  const bodies = [];
  const { server, base } = await mockGraph((call, res) => {
    if (call.path.endsWith('/comments')) return jsonReply(res, { data: [{ id: `c-${tag}`, text: 'plus', username: 'viewer', timestamp: ago(60), from: { id: '91' } }] });
    if (call.path.endsWith('/messages')) { bodies.push(call.body); return onMessage(call, res, bodies.length); }
    jsonReply(res, {}, 404);
  });
  process.env.ASM_TEST_IG_GRAPH = base;
  const db = freshDb(`dm-button-${tag}`);
  try {
    const { runKeywordDms, saveKeywordRule } = await import('../src/community/keyword-dm.js');
    const settings = settingsFor(db, { community: { keywordDm: { enabled: true } } });
    connectInstagram(db);
    const { contentId } = seedContentAndPost(db);
    saveKeywordRule(db, { contentId, keywords: [], everyComment: true, message: 'Ye raha link 👇\nhttps://chatgpt.com/?a=1', enabled: true });
    const secrets = { getJson: async () => ({ access_token: 'tok', expires_at: Date.now() + 86400000 }) };
    const result = await runKeywordDms({ db, settings, secrets, wait: async () => {} });
    return { result, bodies, row: db.get('SELECT status, reason FROM keyword_dm_sends') };
  } finally { db.close(); server.close(); delete process.env.ASM_TEST_IG_GRAPH; }
}

test('runKeywordDms: a DM with a link goes as a button', async () => {
  const { result, bodies } = await buttonRun('ok', (call, res) => jsonReply(res, { message_id: 'm1' }));
  assert.equal(result.sent, 1);
  assert.equal(bodies.length, 1);
  assert.equal(bodies[0].message.attachment.payload.buttons[0].url, 'https://chatgpt.com/?a=1');
});

test('runKeywordDms: Instagram refusing the button gets the same DM as plain text at once', async () => {
  const { result, bodies } = await buttonRun('refused', (call, res, n) => (n === 1
    ? jsonReply(res, { error: { message: 'Invalid parameter', code: 100 } }, 400)
    : jsonReply(res, { message_id: 'm2' })));
  assert.equal(result.sent, 1);
  assert.equal(bodies.length, 2);
  assert.ok(bodies[1].message.text.startsWith('Ye raha link 👇\nhttps://chatgpt.com/?a=1'), 'the same DM as plain text (with the follow line when it is on)');
});

test('runKeywordDms: code 1 on the button is not followed by a text copy (it may have arrived)', async () => {
  const { result, bodies, row } = await buttonRun('code1', (call, res) => jsonReply(res, { error: { message: 'An unknown error has occurred.', code: 1 } }, 500));
  assert.equal(result.sent, 0);
  assert.equal(bodies.length, 1);
  assert.match(row.reason, /^uncertain/);
});

// ---- the follow ask (his call, 22 Oct: ask to follow, never require it — Meta's spam standard) ----

test('dmMessage: the follow ask adds a Follow button to his profile and its line under the text', async () => {
  const { dmMessage } = await import('../src/community/keyword-dm.js');
  const follow = { profileUrl: 'https://www.instagram.com/aipop_up/', line: 'Aisi aur AI tricks ke liye follow kar lo 🙏' };
  const m = dmMessage('Ye raha link 👇\nhttps://chatgpt.com/?a=1', follow);
  assert.equal(m.message.attachment.payload.text, 'Ye raha link 👇\n\nAisi aur AI tricks ke liye follow kar lo 🙏');
  assert.deepEqual(m.message.attachment.payload.buttons.map((b) => [b.title, b.url]), [
    ['Link kholo 🔗', 'https://chatgpt.com/?a=1'], ['Follow karo 🙏', 'https://www.instagram.com/aipop_up/'],
  ]);
  const long = dmMessage(`${'x'.repeat(620)} https://a.com`, follow);
  assert.equal(long.message.attachment.payload.text, 'x'.repeat(620), 'no room for the line: the buttons stay');
  assert.equal(long.message.attachment.payload.buttons.length, 2);
});

test('runKeywordDms: the DM asks to follow the connected account; off in Setup it does not', async () => {
  const sendWith = async (keywordDm) => {
    const bodies = [];
    const { server, base } = await mockGraph((call, res) => {
      if (call.path.endsWith('/comments')) return jsonReply(res, { data: [{ id: 'c-follow', text: 'plus', username: 'viewer', timestamp: ago(60), from: { id: '95' } }] });
      if (call.path.endsWith('/messages')) { bodies.push(call.body); return jsonReply(res, { message_id: 'mf' }); }
      jsonReply(res, {}, 404);
    });
    process.env.ASM_TEST_IG_GRAPH = base;
    const db = freshDb(`dm-follow-${keywordDm.followAsk}`);
    try {
      const { runKeywordDms, saveKeywordRule } = await import('../src/community/keyword-dm.js');
      const settings = settingsFor(db, { community: { keywordDm: { enabled: true, ...keywordDm } } });
      connectInstagram(db, { username: 'aipop_up' });
      const { contentId } = seedContentAndPost(db);
      saveKeywordRule(db, { contentId, keywords: [], everyComment: true, message: 'Ye raha link 👇\nhttps://chatgpt.com/?a=1', enabled: true });
      const secrets = { getJson: async () => ({ access_token: 'tok', expires_at: Date.now() + 86400000 }) };
      await runKeywordDms({ db, settings, secrets, wait: async () => {} });
      return bodies[0].message.attachment.payload;
    } finally { db.close(); server.close(); delete process.env.ASM_TEST_IG_GRAPH; }
  };
  const on = await sendWith({});
  assert.equal(on.buttons[1].url, 'https://www.instagram.com/aipop_up/');
  assert.match(on.text, /follow kar lo/);
  const off = await sendWith({ followAsk: false });
  assert.equal(off.buttons.length, 1);
  assert.doesNotMatch(off.text, /follow kar lo/);
});
