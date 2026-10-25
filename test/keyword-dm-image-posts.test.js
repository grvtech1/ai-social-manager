// Comment → DM on image posts: a rule may target an Instagram carousel made in Posts (image_posts), not only a video.
// The poller reads the carousel's comments by its Instagram media id (ig_state_json.mediaId) once it is published,
// with the same caps, dedup and send rules as a Reel. A mock Graph server stands in for Instagram (never Meta itself).
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { Readable } from 'node:stream';
import { DatabaseSync } from 'node:sqlite';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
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
      const call = { method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams), body: parsed };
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

const ago = (s) => new Date(Date.now() - s * 1000).toISOString();
const secrets = { getJson: async () => ({ access_token: 'tok', user_id: '99999', expires_at: Date.now() + 86400_000 }), get: async () => null };

function connectInstagram(db) {
  saveAccount(db, 'instagram', {
    status: 'connected', account_id: '99999', account_name: 'creator',
    scopes: ['instagram_business_basic', 'instagram_business_manage_comments'], connected_at: nowIso(),
  });
}

/** An image post (carousel). `mediaId` + `postedAt`: published on Instagram the way src/imageposts/jobs.js leaves it. */
function seedCarousel(db, { mediaId = null, postedAt = null, state = null } = {}) {
  const id = newId('ip');
  const now = nowIso();
  const igState = mediaId ? JSON.stringify({ items: ['c1', 'c2'], carouselId: '1790', mediaId }) : null;
  db.run(
    `INSERT INTO image_posts (id, kind, title, state, ig_state_json, ig_posted_at, ig_url, created_at, updated_at)
     VALUES (?, 'news', 'Muse AI carousel', ?, ?, ?, ?, ?, ?)`,
    id, state ?? (postedAt ? 'published' : 'approved'), igState, postedAt, postedAt ? 'https://www.instagram.com/p/ABC123/' : null, now, now,
  );
  return id;
}

/** A video with a published Instagram Reel (as in keyword-dm.test.js). */
function seedVideo(db, remoteId) {
  const contentId = newId('cnt');
  const now = nowIso();
  db.run(`INSERT INTO content_items (id, title, state, language, target_platforms_json, created_at, updated_at) VALUES (?, 'Reel', 'published', 'en', '["instagram"]', ?, ?)`, contentId, now, now);
  const versionId = newId('ver');
  db.run(`INSERT INTO content_versions (id, content_id, version_no, package_json, content_hash, created_by, created_at) VALUES (?, ?, 1, '{}', 'abc', 'test', ?)`, versionId, contentId, now);
  const approvalId = newId('apr');
  db.run(`INSERT INTO approvals (id, content_id, version_id, content_hash, decision, reviewer, created_at) VALUES (?, ?, ?, 'abc', 'approved', 'owner', ?)`, approvalId, contentId, versionId, now);
  db.run(
    `INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, remote_id, published_at, created_at, updated_at)
     VALUES (?, ?, 'instagram', ?, ?, 'published', 'publish', ?, ?, ?, ?)`,
    newId('pst'), contentId, versionId, approvalId, remoteId, now, now, now,
  );
  return contentId;
}

/** Instagram with one "MUSE" comment under every media id it is asked about. */
async function graphWithComments() {
  const dms = [];
  const mock = await mockGraph((call, res) => {
    if (call.path.endsWith('/comments')) {
      const mediaId = call.path.split('/').at(-2);
      return jsonReply(res, { data: [{ id: `cmt-${mediaId}`, text: 'MUSE please', timestamp: ago(60), username: 'viewer1', from: { id: '888', username: 'viewer1' } }], paging: {} });
    }
    if (call.path.endsWith('/messages')) {
      dms.push(call.body);
      return jsonReply(res, { recipient_id: '888', message_id: `mid${dms.length}` });
    }
    return jsonReply(res, {}, 404);
  });
  process.env.ASM_TEST_IG_GRAPH = mock.base;
  return { ...mock, dms };
}

const MESSAGE = 'Ye raha Muse ka invite code 👇\nhttps://example.com/join';

function routerStub() {
  const routes = {};
  const router = { get: (p, h) => { routes[`GET:${p}`] = h; }, post: (p, h) => { routes[`POST:${p}`] = h; }, put: (p, h) => { routes[`PUT:${p}`] = h; }, del: (p, h) => { routes[`DEL:${p}`] = h; } };
  return { routes, router };
}

function captureRes() {
  const out = { status: null, body: null };
  return { out, res: { writeHead: (s) => { out.status = s; }, setHeader: () => {}, end: (b) => { out.body = b ? JSON.parse(b) : null; } } };
}

// ---------- migration 25 ----------

test('migration 25: rules keep every row and their sends, a rule may name an image post, sends still need their rule', async () => {
  const { migrations } = await import('../src/db/migrations.js');
  const { openDatabase } = await import('../src/db/database.js');
  const file = path.join(paths.data, `kdm-m25-${Date.now()}-${Math.random().toString(36).slice(2)}.db`);
  // A database as main left it (migration 24), with a video's rule and one DM sent.
  const raw = new DatabaseSync(file);
  raw.exec('PRAGMA foreign_keys = ON;');
  raw.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT, applied_at TEXT)');
  for (const m of migrations.filter((x) => x.version <= 24)) {
    raw.exec(m.sql);
    raw.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(m.version, m.name, nowIso());
  }
  const now = nowIso();
  raw.prepare(`INSERT INTO content_items (id, title, state, language, target_platforms_json, created_at, updated_at) VALUES ('cnt_v1', 'Reel', 'published', 'en', '["instagram"]', ?, ?)`).run(now, now);
  raw.prepare(`INSERT INTO keyword_dm_rules (id, content_id, platform, keywords_json, message, public_reply, enabled, problem, checked_json, created_at, updated_at, every_comment, offer_link, auto_enabled_at, last_check_json)
    VALUES ('kdr_v1', 'cnt_v1', 'instagram', '["plus"]', 'Link!', 'DM check karo', 1, NULL, '{"555":"2026-10-24T10:00:00.000Z"}', ?, ?, 1, 'https://example.com', ?, '{"555":{"commentsRead":3}}')`).run(now, now, now);
  raw.prepare(`INSERT INTO keyword_dm_sends (id, rule_id, post_id, media_id, comment_id, commenter_id, commenter_username, status, created_at) VALUES ('kds_1', 'kdr_v1', 'pst_1', '555', 'cmt_1', '888', 'viewer1', 'sent', ?)`).run(now);
  raw.close();

  const db = openDatabase(file);
  try {
    assert.ok(db.get('SELECT version FROM schema_migrations WHERE version = 25'), 'migration 25 applied');
    const rule = db.get("SELECT * FROM keyword_dm_rules WHERE id = 'kdr_v1'");
    assert.equal(rule.content_id, 'cnt_v1');
    assert.equal(rule.public_reply, 'DM check karo');
    assert.equal(rule.enabled, 1);
    assert.equal(rule.every_comment, 1);
    assert.equal(rule.offer_link, 'https://example.com');
    assert.equal(rule.auto_enabled_at, now);
    assert.equal(rule.checked_json, '{"555":"2026-10-24T10:00:00.000Z"}');
    assert.equal(rule.last_check_json, '{"555":{"commentsRead":3}}');
    assert.equal(db.get('SELECT COUNT(*) AS n FROM keyword_dm_sends').n, 1, 'the DM log stays');
    assert.equal(db.get('PRAGMA foreign_keys').foreign_keys, 1, 'foreign keys are on again after the migration');
    assert.deepEqual(db.all('PRAGMA foreign_key_list(keyword_dm_rules)'), [], 'a rule no longer has to name a video');
    assert.deepEqual(db.all('PRAGMA foreign_key_list(keyword_dm_sends)').map((f) => [f.table, f.from]), [['keyword_dm_rules', 'rule_id']]);
    // A rule's target is still one per platform.
    assert.throws(() => db.run(`INSERT INTO keyword_dm_rules (id, content_id, platform, keywords_json, message, created_at, updated_at) VALUES ('kdr_dup', 'cnt_v1', 'instagram', '[]', 'x', ?, ?)`, now, now), /UNIQUE/);
    // A send must still name a real rule.
    assert.throws(() => db.run(`INSERT INTO keyword_dm_sends (id, rule_id, post_id, media_id, comment_id, commenter_id, commenter_username, status, created_at) VALUES ('kds_2', 'kdr_none', 'p', 'm', 'cmt_2', '1', 'u', 'sent', ?)`, now), /FOREIGN KEY/);
    assert.equal(db.get('PRAGMA integrity_check').integrity_check, 'ok');
  } finally {
    db.close();
  }
});

test('migration runner: a table rebuild that would break a foreign key is rolled back, keys are on again either way', async () => {
  const { migrate } = await import('../src/db/database.js');
  const raw = new DatabaseSync(':memory:');
  raw.exec('PRAGMA foreign_keys = ON;');
  const base = [{ version: 1, name: 'parent and child', sql: `CREATE TABLE parent (id TEXT PRIMARY KEY, v TEXT);
    CREATE TABLE child (id TEXT PRIMARY KEY, parent_id TEXT NOT NULL REFERENCES parent(id));
    INSERT INTO parent VALUES ('p1', 'a'); INSERT INTO child VALUES ('c1', 'p1');` }];
  migrate(raw, base);
  // Rebuilding the parent without its row would leave the child pointing nowhere: refused, nothing changes.
  const lossy = { version: 2, name: 'lossy rebuild', foreignKeyCheck: ['child'], sql: `CREATE TABLE parent_new (id TEXT PRIMARY KEY, v TEXT);
    DROP TABLE parent; ALTER TABLE parent_new RENAME TO parent;` };
  assert.throws(() => migrate(raw, [...base, lossy]), /Migration 2 \(lossy rebuild\) failed: 1 row\(s\) of child lost their foreign key/);
  assert.equal(raw.prepare("SELECT v FROM parent WHERE id = 'p1'").get().v, 'a', 'rolled back');
  assert.equal(raw.prepare('SELECT version FROM schema_migrations WHERE version = 2').get(), undefined);
  assert.equal(raw.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
  // The same rebuild copying its rows goes through.
  const kept = { ...lossy, name: 'rebuild', sql: `CREATE TABLE parent_new (id TEXT PRIMARY KEY, v TEXT NOT NULL DEFAULT '');
    INSERT INTO parent_new SELECT id, v FROM parent; DROP TABLE parent; ALTER TABLE parent_new RENAME TO parent;` };
  migrate(raw, [...base, kept]);
  assert.ok(raw.prepare('SELECT version FROM schema_migrations WHERE version = 2').get());
  assert.equal(raw.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
  assert.throws(() => raw.exec("INSERT INTO child VALUES ('c2', 'nope')"), /FOREIGN KEY/);
  raw.close();
});

test('migration 25: a DM log row that already lost its rule (written with keys off) does not stop the app from starting', async () => {
  const { migrations } = await import('../src/db/migrations.js');
  const { openDatabase } = await import('../src/db/database.js');
  const file = path.join(paths.data, `kdm-m25-orphan-${Date.now()}-${Math.random().toString(36).slice(2)}.db`);
  // Foreign keys off on this connection (SQLite's own default), as in a script outside the app.
  const raw = new DatabaseSync(file, { enableForeignKeyConstraints: false });
  raw.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT, applied_at TEXT)');
  for (const m of migrations.filter((x) => x.version <= 24)) {
    raw.exec(m.sql);
    raw.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(m.version, m.name, nowIso());
  }
  raw.prepare(`INSERT INTO keyword_dm_sends (id, rule_id, post_id, media_id, comment_id, commenter_id, commenter_username, status, created_at) VALUES ('kds_old', 'kdr_gone', 'p', 'm', 'cmt_old', '1', 'u', 'sent', ?)`).run(nowIso());
  raw.close();
  const db = openDatabase(file);
  try {
    assert.ok(db.get('SELECT version FROM schema_migrations WHERE version = 25'));
    assert.equal(db.get('SELECT COUNT(*) AS n FROM keyword_dm_sends').n, 1, 'kept as it was');
  } finally {
    db.close();
  }
});

// ---------- saveKeywordRule ----------

test('saveKeywordRule: a carousel (image post) rule saves with the same checks as a video\'s', async () => {
  const { saveKeywordRule } = await import('../src/community/keyword-dm.js');
  const db = freshDb('kdm-ip-save');
  try {
    const ipId = seedCarousel(db);
    const rule = saveKeywordRule(db, { contentId: ipId, keywords: ['MUSE'], message: MESSAGE, enabled: true });
    assert.ok(rule.id.startsWith('kdr_'));
    assert.equal(rule.content_id, ipId);
    assert.deepEqual(JSON.parse(rule.keywords_json), ['muse']);
    assert.equal(rule.enabled, 1);
    // Saving again updates the one rule of this post.
    const again = saveKeywordRule(db, { contentId: ipId, keywords: ['MUSE'], message: MESSAGE, enabled: false });
    assert.equal(again.id, rule.id);
    assert.equal(again.enabled, 0);
    assert.equal(db.all('SELECT id FROM keyword_dm_rules WHERE content_id = ?', ipId).length, 1);
    // Unchanged validation: 900 characters, 1000 bytes, a known target.
    assert.throws(() => saveKeywordRule(db, { contentId: ipId, keywords: ['muse'], message: 'x'.repeat(901) }), /900/);
    assert.throws(() => saveKeywordRule(db, { contentId: ipId, keywords: ['muse'], message: '😀'.repeat(251) }), /1000 bytes/);
    assert.throws(() => saveKeywordRule(db, { contentId: 'ip_missing', keywords: ['muse'], message: 'hi there' }), /not found/i);
    assert.throws(() => saveKeywordRule(db, { contentId: 'cnt_missing', keywords: ['muse'], message: 'hi there' }), /not found/i);
  } finally {
    db.close();
  }
});

// ---------- the poller ----------

test('runKeywordDms: a published carousel\'s matching comment gets the DM once, read by the carousel\'s media id', async () => {
  const { server, calls, dms } = await graphWithComments();
  const db = freshDb('kdm-ip-send');
  try {
    const { runKeywordDms, saveKeywordRule } = await import('../src/community/keyword-dm.js');
    const settings = settingsFor(db, { community: { keywordDm: { enabled: true, gapSeconds: 1, followAsk: false } } });
    connectInstagram(db);
    const ipId = seedCarousel(db, { mediaId: '17900000000000001', postedAt: ago(3600) });
    const rule = saveKeywordRule(db, { contentId: ipId, keywords: ['muse'], message: MESSAGE, enabled: true });

    const first = await runKeywordDms({ db, secrets, settings, wait: async () => {} });
    assert.equal(first.sent, 1);
    assert.equal(first.checkedPosts, 1);
    assert.ok(calls.some((c) => c.path.endsWith('/17900000000000001/comments')), 'comments read by the carousel media id');
    assert.equal(dms.length, 1);
    assert.equal(dms[0].recipient.comment_id, 'cmt-17900000000000001');
    // The one-link rule: the link goes as a button under the text.
    assert.equal(dms[0].message.attachment.payload.buttons[0].url, 'https://example.com/join');
    const row = db.get('SELECT * FROM keyword_dm_sends WHERE rule_id = ?', rule.id);
    assert.equal(row.status, 'sent');
    assert.equal(row.media_id, '17900000000000001');
    assert.equal(row.post_id, ipId);
    assert.equal(db.get('SELECT COUNT(*) AS n FROM keyword_dm_attempts WHERE rule_id = ?', rule.id).n, 1, 'the attempt counts towards the caps');

    // The next run sees the same comment: no second DM.
    const second = await runKeywordDms({ db, secrets, settings, wait: async () => {} });
    assert.equal(second.sent, 0);
    assert.equal(dms.length, 1);
  } finally {
    db.close(); server.close(); delete process.env.ASM_TEST_IG_GRAPH;
  }
});

test('runKeywordDms: a carousel not yet published (or published by hand with no media id) asks Instagram nothing', async () => {
  const { server, calls, dms } = await graphWithComments();
  const db = freshDb('kdm-ip-unpublished');
  try {
    const { runKeywordDms, saveKeywordRule } = await import('../src/community/keyword-dm.js');
    const settings = settingsFor(db, { community: { keywordDm: { enabled: true, gapSeconds: 1 } } });
    connectInstagram(db);
    const cases = [
      seedCarousel(db, { state: 'review' }),                                   // not approved yet
      seedCarousel(db, { mediaId: '17900000000000002', state: 'publishing' }), // media made, publish not finished
      seedCarousel(db, { postedAt: ago(60) }),                                 // marked posted by hand: no media id
    ];
    for (const id of cases) saveKeywordRule(db, { contentId: id, keywords: ['muse'], message: MESSAGE, enabled: true });
    const result = await runKeywordDms({ db, secrets, settings, wait: async () => {} });
    assert.equal(result.sent, 0);
    assert.equal(result.checkedPosts, 0);
    assert.equal(calls.length, 0, 'no comment read, no DM');
    assert.equal(dms.length, 0);
    assert.equal(db.get('SELECT COUNT(*) AS n FROM keyword_dm_sends').n, 0);
    // "Check now" on one of them says there is nothing to check yet.
    const check = await runKeywordDms({ db, secrets, settings, dryRun: true, contentId: cases[0] });
    assert.equal(check.checkedPosts, 0);
    assert.deepEqual(check.wouldSend, []);
  } finally {
    db.close(); server.close(); delete process.env.ASM_TEST_IG_GRAPH;
  }
});

test('runKeywordDms: a video rule works unchanged next to a carousel rule (each by its own media id)', async () => {
  const { server, calls, dms } = await graphWithComments();
  const db = freshDb('kdm-ip-video');
  try {
    const { runKeywordDms, saveKeywordRule } = await import('../src/community/keyword-dm.js');
    const settings = settingsFor(db, { community: { keywordDm: { enabled: true, gapSeconds: 1 } } });
    connectInstagram(db);
    const videoId = seedVideo(db, '555666');
    const ipId = seedCarousel(db, { mediaId: '17900000000000003', postedAt: ago(3600) });
    const videoRule = saveKeywordRule(db, { contentId: videoId, keywords: ['muse'], message: 'Reel link: https://example.com/reel', enabled: true });
    const postRule = saveKeywordRule(db, { contentId: ipId, keywords: ['muse'], message: MESSAGE, enabled: true });
    const result = await runKeywordDms({ db, secrets, settings, wait: async () => {} });
    assert.equal(result.sent, 2);
    assert.deepEqual(calls.filter((c) => c.path.endsWith('/comments')).map((c) => c.path.split('/').at(-2)).sort(), ['17900000000000003', '555666']);
    assert.deepEqual(dms.map((d) => d.recipient.comment_id).sort(), ['cmt-17900000000000003', 'cmt-555666']);
    const videoRow = db.get('SELECT * FROM keyword_dm_sends WHERE rule_id = ?', videoRule.id);
    assert.equal(videoRow.media_id, '555666');
    assert.ok(videoRow.post_id.startsWith('pst_'), 'a video send still names its posts row');
    assert.equal(db.get('SELECT media_id FROM keyword_dm_sends WHERE rule_id = ?', postRule.id).media_id, '17900000000000003');
  } finally {
    db.close(); server.close(); delete process.env.ASM_TEST_IG_GRAPH;
  }
});

// ---------- view + API ----------

test('keywordDmView: an image post shows its carousel as its Instagram post once published', async () => {
  const { keywordDmView, saveKeywordRule } = await import('../src/community/keyword-dm.js');
  const db = freshDb('kdm-ip-view');
  try {
    const draft = seedCarousel(db);
    saveKeywordRule(db, { contentId: draft, keywords: ['muse'], message: MESSAGE });
    assert.deepEqual(keywordDmView(db, draft).posts, [], 'not on Instagram yet');
    const live = seedCarousel(db, { mediaId: '17900000000000004', postedAt: '2026-10-25T12:00:00.000Z' });
    const v = keywordDmView(db, live);
    assert.equal(v.rule, null);
    assert.deepEqual(v.posts, [{ id: live, remote_id: '17900000000000004', published_at: '2026-10-25T12:00:00.000Z' }]);
  } finally {
    db.close();
  }
});

test('GET and PUT /api/content/:id/keyword-dm take an image post id (and say "not found" for an unknown one)', async () => {
  const db = freshDb('kdm-ip-api');
  try {
    const settings = settingsFor(db, { community: { keywordDm: { enabled: true } } });
    const { registerGrowth } = await import('../src/web/api-growth.js');
    const { routes, router } = routerStub();
    registerGrowth(router, { db, secrets: {}, getSettings: () => settings, port: 9999, log: { warn: () => {}, error: () => {}, info: () => {} } });
    const ipId = seedCarousel(db, { mediaId: '17900000000000005', postedAt: ago(60) });

    const put = captureRes();
    const req = Object.assign(Readable.from([Buffer.from(JSON.stringify({ keywords: ['MUSE'], message: MESSAGE, enabled: true }))]), { headers: { 'content-type': 'application/json' } });
    await routes['PUT:/api/content/:id/keyword-dm'](req, put.res, { id: ipId });
    assert.equal(put.out.body.data?.content_id ?? put.out.body.content_id, ipId);
    assert.equal(db.get('SELECT enabled FROM keyword_dm_rules WHERE content_id = ?', ipId).enabled, 1);

    const get = captureRes();
    await routes['GET:/api/content/:id/keyword-dm']({}, get.res, { id: ipId });
    const view = get.out.body.data ?? get.out.body;
    assert.equal(view.rule.content_id, ipId);
    assert.equal(view.posts[0].remote_id, '17900000000000005');
    assert.equal(typeof view.canSend, 'boolean');

    await assert.rejects(async () => routes['GET:/api/content/:id/keyword-dm']({}, captureRes().res, { id: 'ip_missing' }), (err) => err.status === 404);
  } finally {
    db.close();
  }
});
