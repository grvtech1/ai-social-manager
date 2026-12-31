// W1.2 lighter reads: GET /api/posts gives the same answer as before with far fewer steps, ?covers=0 leaves out the cover lookup (the new
// pages never show it), and v39 gives the jobs and evidence lists an index.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test test/light-reads.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fakeRenderAndQc, freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { newId } from '../src/core/util.js';
import { migrate } from '../src/db/database.js';
import { DOWN_39, DOWN_40, DOWN_41, DOWN_42 } from '../src/db/migrations-down.js';
import { activeApproval, addVersion, approve, createContentItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { listEvidence } from '../src/research/evidence.js';
import { listJobs } from '../src/jobs/queue.js';
import { chooseCover } from '../src/media/cover-choice.js';
import { svgToPng } from '../src/media/slides.js';
import { postCoverInfo } from '../src/publishing/publisher.js';
import { manualCheckState } from '../src/publishing/post-check.js';
import { registerContent } from '../src/web/api-content.js';
import { registerGrowth } from '../src/web/api-growth.js';
import { createRouter, mediaUrl } from '../src/web/http.js';

const RUN = '20261215T082304Z';
const AT = '2026-12-10T10:00:00.000Z';

/** The route's code as it was before W1.2 (main b86e36e3): the answer must not change by one byte. */
const before = (db) => db.all('SELECT p.*, c.title FROM posts p JOIN content_items c ON c.id = p.content_id ORDER BY p.updated_at DESC LIMIT 200').map((row) => {
  const { upload_session_json: _s, ...p } = row;
  const { chosenCover, ...cover } = postCoverInfo(db, row);
  const shown = chosenCover ? { choice: chosenCover.choice, id: chosenCover.id, url: mediaUrl(paths.data, chosenCover.file) } : null;
  return { ...p, ...cover, chosenCover: shown, ...manualCheckState(db, row, activeApproval(db, row.content_id)), attemptsLog: db.all('SELECT attempt_no, started_at, finished_at, outcome, error FROM publish_attempts WHERE post_id = ? ORDER BY attempt_no', p.id) };
});

function addPost(db, { contentId, versionId, approvalId, n }, platform, { state = 'published', mode = 'publish', session = { videoId: 'v1' }, attempts = 0 } = {}) {
  const id = newId('pst');
  db.run(`INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, remote_id, upload_session_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id, contentId, platform, versionId, approvalId, state, mode, state === 'published' ? `remote-${id}` : null, session === null ? null : JSON.stringify(session), AT, `2026-12-10T10:00:${String(n).padStart(2, '0')}.000Z`);
  // Written last try first: the answer lists them by number.
  for (let a = attempts; a > 0; a -= 1) db.run('INSERT INTO publish_attempts (post_id, attempt_no, started_at, finished_at, outcome, error) VALUES (?, ?, ?, ?, ?, ?)', id, a, AT, AT, a === attempts ? 'ok' : 'error', a === attempts ? null : 'timeout');
  return id;
}

/** `count` approved videos, the first with a chosen cover on disk; each on YouTube, Facebook and Instagram. */
async function videos(db, count) {
  const settings = settingsFor(db, {});
  const made = [];
  for (let n = 0; n < count; n += 1) {
    const item = createContentItem(db, { title: `Video ${n}`, series: 'ai-in-30', pillar: 'tutorial' });
    const v = addVersion(db, item.id, packageFromIdea(getIdea('agents-explained'), settings), { createdBy: 'test' });
    const { renderId } = await fakeRenderAndQc(db, item.id, v.id);
    if (n === 0) {
      const dir = path.join(db.get('SELECT dir FROM renders WHERE id = ?', renderId).dir, 'covers', RUN);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'cover-1A-pro.png'), svgToPng('<svg xmlns="http://www.w3.org/2000/svg" width="108" height="192"><rect width="108" height="192" fill="#d33"/></svg>'));
      fs.writeFileSync(path.join(dir, 'covers.json'), JSON.stringify({ line: 'AI *fix*', take: 'take.mp4', candidates: [{ id: '1A', look: 'pro', file: 'cover-1A-pro.png', t: 5, issues: [] }] }));
      chooseCover(db, renderId, { run: RUN, id: '1A' });
    }
    await approve(db, item.id, { reviewer: 'owner', versionId: v.id, acknowledged: ['disclosure.ai'] });
    const one = { contentId: item.id, versionId: v.id, approvalId: activeApproval(db, item.id).id, n };
    addPost(db, one, 'youtube', { session: { thumbnail: 'set', coverId: '1A' }, attempts: 2 });
    addPost(db, one, 'facebook', { session: { videoId: '9001' } });
    addPost(db, one, 'instagram', { attempts: 1 });
    made.push(one);
  }
  return made;
}

/** The route's answer as text, with the SQL it ran. */
async function ask(db, url, register = registerGrowth) {
  const router = createRouter();
  register(router, { db, secrets: { has: () => false, get: async () => null }, getSettings: () => settingsFor(db, {}), port: 0, log: { info() {}, warn() {}, error() {} } });
  const u = new URL(url, 'http://127.0.0.1');
  const match = router.match('GET', u.pathname);
  const sql = [];
  const spied = { get: db.get, all: db.all };
  for (const k of ['get', 'all']) db[k] = (text, ...p) => { sql.push(text); return spied[k](text, ...p); };
  try {
    const body = await new Promise((resolve, reject) => {
      const res = { writeHead() {}, setHeader() {}, end: (chunk) => resolve(String(chunk)) };
      Promise.resolve(match.handler({ method: 'GET', url, headers: {} }, res, match.params, u)).catch(reject);
    });
    return { body, data: JSON.parse(body).data, sql };
  } finally {
    Object.assign(db, spied);
  }
}

test('GET /api/posts answers exactly as before: covers, manual checks and attempts in order', async () => {
  const db = freshDb('light-posts');
  try {
    const [first, second] = await videos(db, 3);
    // A post that waits for his check while another post of the video is out, and one made with an earlier approval.
    addPost(db, { ...first, versionId: second.versionId, n: 10 }, 'instagram', { state: 'needs_reconciliation', session: { needsManualCheck: true } });
    db.run("DELETE FROM posts WHERE content_id = ? AND platform = 'instagram'", second.contentId);
    addPost(db, { ...second, n: 11 }, 'instagram', { state: 'needs_reconciliation', session: { needsManualCheck: true } });
    db.run("UPDATE approvals SET revoked_at = ? WHERE id = ?", AT, second.approvalId);

    // One post whose saved progress cannot be read.
    const youtube = db.all("SELECT id FROM posts WHERE platform = 'youtube' ORDER BY updated_at");
    db.run("UPDATE posts SET upload_session_json = 'not json' WHERE id = ?", youtube[2].id);

    const expected = before(db);
    const { body, data } = await ask(db, '/api/posts');
    assert.equal(JSON.stringify(data), JSON.stringify(expected));
    assert.ok(body.includes(JSON.stringify(expected)), 'the same text, not only the same values');
    // The fixture really holds every case.
    assert.equal(data.filter((p) => p.chosenCover?.id === '1A').length, 2, 'YouTube and Facebook of the first video');
    assert.equal(data.filter((p) => p.needsManualCheck && p.retryBlocked).length, 2);
    assert.deepEqual(data.find((p) => p.platform === 'youtube').attemptsLog.map((a) => a.attempt_no), [1, 2]);
  } finally {
    db.close();
  }
});

test('GET /api/posts?covers=0 is the same list without the two cover-button fields, and never reads a render', async () => {
  const db = freshDb('light-posts-slim');
  try {
    await videos(db, 3);
    const { data, sql } = await ask(db, '/api/posts?covers=0');
    assert.deepEqual(data, JSON.parse(JSON.stringify(before(db))).map(({ chosenCover: _c, canApplyCover: _a, ...rest }) => rest));
    assert.equal(data.find((p) => p.platform === 'youtube').cover, 'set', 'whether his cover went on the post stays');
    assert.ok(!sql.some((s) => /\brenders\b/.test(s)), 'no render, so no cover file is looked up on disk');
    const more = freshDb('light-posts-slim-more');
    try {
      await videos(more, 6);
      assert.equal((await ask(more, '/api/posts?covers=0')).sql.length, sql.length, 'twice the posts, the same number of statements');
    } finally {
      more.close();
    }
  } finally {
    db.close();
  }
});

test('one video on YouTube and Facebook: its cover is looked up once', async () => {
  const db = freshDb('light-posts-once');
  try {
    await videos(db, 2);
    const { sql } = await ask(db, '/api/posts');
    assert.equal(sql.filter((s) => /FROM renders\b/.test(s)).length, 2, 'two videos, two lookups (four posts)');
  } finally {
    db.close();
  }
});

test('an empty posts list is an empty array', async () => {
  const db = freshDb('light-posts-none');
  try {
    assert.deepEqual((await ask(db, '/api/posts')).data, []);
    assert.deepEqual((await ask(db, '/api/posts?covers=0')).data, []);
  } finally {
    db.close();
  }
});

const V39 = ['idx_evidence_recent', 'idx_jobs_created'];
const v39Indexes = (db) => db.all("SELECT name FROM sqlite_master WHERE type = 'index' ORDER BY name").map((r) => r.name).filter((n) => V39.includes(n));
const planOf = (db, sql) => db.raw.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...(sql.match(/\?/g) ?? []).map(() => '')).map((r) => r.detail).join('\n');

test('v39 adds two indexes; its down step removes only them, can run twice, and the app starts with one already there', () => {
  const db = freshDb('light-v39');
  try {
    assert.deepEqual(v39Indexes(db), V39);
    db.raw.exec(DOWN_42); // the newest step goes first
    db.raw.exec(DOWN_41);
    db.raw.exec(DOWN_40);
    db.raw.exec(DOWN_39);
    db.raw.exec(DOWN_39);
    assert.deepEqual(v39Indexes(db), []);
    assert.equal(db.get('SELECT MAX(version) AS v FROM schema_migrations').v, 38);
    db.raw.exec('CREATE INDEX idx_jobs_created ON jobs(created_at)');
    migrate(db.raw);
    assert.deepEqual(v39Indexes(db), V39);
    assert.equal(db.get('PRAGMA integrity_check').integrity_check, 'ok');
  } finally {
    db.close();
  }
});

test('the jobs and evidence lists read through their index; the job list of one video keeps its own plan', async () => {
  const db = freshDb('light-plans');
  try {
    const seen = [];
    const all = db.all;
    db.all = (sql, ...p) => { seen.push(sql); return all(sql, ...p); };
    listJobs(db, {});
    listEvidence(db, {});
    db.all = all;
    assert.match(planOf(db, seen[0]), /idx_jobs_created/);
    assert.match(planOf(db, seen[1]), /idx_evidence_recent/);
    // Walking the date index to find one video's jobs was slower on his data (15 -> 30 ms).
    const { sql } = await ask(db, '/api/content/none/jobs', registerContent);
    assert.equal(sql.length, 1);
    assert.doesNotMatch(planOf(db, sql[0]), /idx_jobs_created/);
  } finally {
    db.close();
  }
});
