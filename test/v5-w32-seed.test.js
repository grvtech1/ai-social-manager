import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';
import { canApprove, gateFor } from '../public/v2/features/videos/approve.model.js';
import { ROOT } from '../src/config.js';
import { probeMp4 } from '../src/media/ffmpeg.js';
import { creatorReviewChecks } from '../src/qc/creator-review.js';

const helper = () => import('./v5-w32-server-helper.mjs');

test('unset data is refused even when a shots copy is supplied', async () => {
  const { serverDirectory } = await helper();
  assert.throws(() => serverDirectory({ V5_SHOTS_DATA: process.env.ASM_DATA_DIR }), /ASM_DATA_DIR/);
});

test('refuse scratch root, its prefix sibling and outside shots overrides', async () => {
  const { serverDirectory, checkedDirectory } = await helper();
  assert.throws(() => checkedDirectory(os.tmpdir() + '-other', [os.tmpdir()], [], p => p), /scratch|protected/);
  for (const dir of [os.tmpdir(), path.parse(os.tmpdir()).root]) {
    assert.throws(() => serverDirectory({ ASM_DATA_DIR: dir }), /scratch|protected/);
    assert.throws(() => serverDirectory({ ASM_DATA_DIR: process.env.ASM_DATA_DIR, V5_SHOTS_DATA: dir }), /scratch|protected/);
  }
});

for (const alias of ['live', 'LIVE', 'junction', 'short~1', 'child']) {
  test('live directory refused through ' + alias, async () => {
    const { checkedDirectory } = await helper();
    const root = path.join(os.tmpdir(), 'imaginary');
    const live = path.join(root, 'live');
    const candidate = path.join(root, alias);
    const real = p => p !== candidate ? p : alias === 'child' ? path.join(live, 'media')
      : ['junction', 'short~1'].includes(alias) ? live : p;
    assert.throws(() => checkedDirectory(candidate, [root], [live], real), /protected/);
  });
}

test('shots override is independently checked and an attempted publish fails teardown', async () => {
  const { serverDirectory, assertNoAttempts } = await helper();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'w32-copy-'));
  try {
    assert.equal(serverDirectory({ ASM_DATA_DIR: process.env.ASM_DATA_DIR, V5_SHOTS_DATA: dir }), fs.realpathSync.native(dir));
    const db = new DatabaseSync(path.join(dir, 'app.db'));
    try {
      db.exec('CREATE TABLE publish_attempts (id INTEGER PRIMARY KEY); INSERT INTO publish_attempts DEFAULT VALUES');
    } finally { db.close(); }
    assert.throws(() => assertNoAttempts(dir), /publish attempt/i);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// The parent of wt was only ever a root when the test TEMP sits directly under wt, so that is where this
// check can tell the two apart.
test('a folder beside the worktrees folder is not a scratch root', async () => {
  const { serverDirectory } = await helper();
  const outside = path.join(path.dirname(path.dirname(ROOT)), 'w32-outside-probe');
  assert.throws(() => serverDirectory({ ASM_DATA_DIR: outside }), /below the scratch root/);
  assert.throws(() => serverDirectory({ ASM_DATA_DIR: process.env.ASM_DATA_DIR, V5_SHOTS_DATA: outside }), /below the scratch root/);
});

test('a write is refused before any request leaves unless the test opts in', async t => {
  const { scratchClient } = await helper();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'w32-client-'));
  try {
    fs.writeFileSync(path.join(dir, 'session.key'), 'made-up');
    const fetchMock = t.mock.method(globalThis, 'fetch', async () => new Response('{}'));
    const client = scratchClient('http://127.0.0.1:1', dir);
    for (const method of ['POST', 'put', 'PATCH', 'DELETE']) {
      assert.throws(() => client.request('/api/posts', { method }), /allowWrite/);
    }
    assert.equal(fetchMock.mock.callCount(), 0);
    await client.request('/api/posts', { method: 'head' });
    await client.request('/api/posts', { method: 'POST', allowWrite: true });
    assert.equal(fetchMock.mock.callCount(), 2);
    assert.equal('allowWrite' in fetchMock.mock.calls[1].arguments[1], false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a linked file or folder is refused at any depth', async () => {
  const { assertUnlinked } = await helper();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'w32-links-'));
  try {
    const data = path.join(dir, 'data');
    const deep = path.join(data, 'a', 'b');
    const other = path.join(dir, 'other');
    fs.mkdirSync(deep, { recursive: true });
    fs.mkdirSync(other);
    fs.writeFileSync(path.join(other, 'secret.txt'), 'made-up');
    assert.doesNotThrow(() => assertUnlinked(data));
    const hard = path.join(deep, 'hard.txt');
    fs.linkSync(path.join(other, 'secret.txt'), hard);
    assert.throws(() => assertUnlinked(data), /linked/);
    fs.unlinkSync(hard);
    const junction = path.join(deep, 'junction');
    fs.symlinkSync(other, junction, 'junction');
    try { assert.throws(() => assertUnlinked(data), /linked/); }
    finally { fs.rmSync(junction, { force: true, recursive: false }); }
    assert.ok(fs.existsSync(path.join(other, 'secret.txt')), 'the link target was left alone');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the server does not start on a data folder that holds a linked file', async t => {
  const { startW32Server } = await helper();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'w32-start-'));
  const before = { data: process.env.ASM_DATA_DIR, shots: process.env.V5_SHOTS_DATA };
  try {
    const data = path.join(dir, 'data');
    fs.mkdirSync(path.join(data, 'deep'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'outside.txt'), 'made-up');
    fs.linkSync(path.join(dir, 'outside.txt'), path.join(data, 'deep', 'hard.txt'));
    process.env.ASM_DATA_DIR = data;
    delete process.env.V5_SHOTS_DATA;
    await assert.rejects(startW32Server(t), /linked/);
  } finally {
    process.env.ASM_DATA_DIR = before.data;
    if (before.shots !== undefined) process.env.V5_SHOTS_DATA = before.shots;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('teardown ends the whole process tree of the scratch server', { skip: process.platform !== 'win32' }, async () => {
  const { trackServer } = await helper();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'w32-tree-'));
  const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
  let grandchild;
  try {
    const db = new DatabaseSync(path.join(dir, 'app.db'));
    try { db.exec('CREATE TABLE publish_attempts (id INTEGER PRIMARY KEY)'); } finally { db.close(); }
    const pidFile = path.join(dir, 'grandchild.pid');
    const script = path.join(dir, 'parent.cjs');
    fs.writeFileSync(script, `const { spawn } = require('node:child_process');
const fs = require('node:fs');
const c = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { detached: true, stdio: 'ignore' });
fs.writeFileSync(process.argv[2], String(c.pid));
setTimeout(() => {}, 60000);
`);
    const child = spawn(process.execPath, [script, pidFile], { stdio: 'ignore', windowsHide: true });
    let cleanup;
    await trackServer({ after: fn => { cleanup = fn; } }, child, dir);
    for (let i = 0; i < 100 && !fs.existsSync(pidFile); i++) await sleep(50);
    grandchild = Number(fs.readFileSync(pidFile, 'utf8'));
    assert.equal(alive(grandchild), true);
    await cleanup();
    for (let i = 0; i < 100 && alive(grandchild); i++) await sleep(50);
    assert.equal(alive(grandchild), false, 'the grandchild must be gone');
  } finally {
    if (grandchild && alive(grandchild)) process.kill(grandchild);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a spawn error without close rejects startup and releases teardown', async () => {
  const { trackServer } = await helper();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'w32-error-'));
  try {
    const db = new DatabaseSync(path.join(dir, 'app.db'));
    try { db.exec('CREATE TABLE publish_attempts (id INTEGER PRIMARY KEY)'); } finally { db.close(); }
    const child = new EventEmitter();
    let cleanup;
    const ready = trackServer({ after: fn => { cleanup = fn; } }, child, dir);
    child.emit('error', new Error('Synthetic startup failure'));
    await assert.rejects(ready, /Synthetic startup failure/);
    let timer;
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => reject(Error('Teardown waited for close after spawn failed')), 1000);
    });
    try { await Promise.race([cleanup(), deadline]); } finally { clearTimeout(timer); }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

const modes = ['camera', 'avatar', 'clone', 'narration'];
const states = ['scheduled', 'uploading', 'published', 'failed', 'missed', 'cancelled', 'held_for_review',
  'needs_reconciliation', 'processing_remote', 'scheduled_remote', 'uploaded_private', 'uploaded_unlisted'];

async function checkReview(get, seed) {
  for (const mode of modes) {
    for (const gate of ['open', 'shut']) {
      const d = await get(seed.review[mode][gate]);
      assert.equal(d.item.state, 'review_required');
      assert.equal(d.qc.render_id, d.render.id);
      assert.equal(d.version.package.presenter.mode, mode === 'clone' ? 'avatar' : mode === 'narration' ? 'none' : mode);
      const checks = creatorReviewChecks(d.version.package, d.render);
      assert.ok(checks.length >= 3);
      assert.deepEqual(d.qc.checks.filter(c => c.id.startsWith('creator.')), checks);
      assert.equal(checks.some(c => c.id === 'creator.voice'), mode === 'clone');
      assert.equal(canApprove(d), gate === 'open');
      assert.equal(gateFor(d, new Set()).enabled, false);
      assert.equal(gateFor(d, new Set(checks.map(c => c.id))).enabled, gate === 'open');
      assert.equal(d.approvals.length, 0);
    }
  }
}

async function checkEdges(get, seed, request) {
  const held = await get(seed.held);
  assert.equal(held.item.state, 'review_required');
  assert.equal(held.item.approved_version_id, null);
  assert.equal(held.posts[0].state, 'held_for_review');
  assert.ok(held.approvals.some(a => a.revoked_at && a.revoked_reason && a.id === held.posts[0].approval_id));
  const missing = await get(seed.deleted);
  assert.ok(missing.render && missing.urls.video);
  assert.equal((await request(missing.urls.video)).status, 404);
  const noQc = await get(seed.noQc);
  assert.ok(noQc.render);
  assert.equal(noQc.qc, null);
  const empty = await get(seed.noRender);
  assert.equal(empty.render, null);
  assert.equal(empty.qc, null);
  const warn = await get(seed.warning);
  assert.ok(warn.qc.checks.some(c => c.id === 'creator.voice' && c.status === 'warn'));
  const review = await get(seed.review.camera.open);
  const video = await request(review.urls.video);
  assert.equal(video.status, 200);
  assert.ok((await video.arrayBuffer()).byteLength > 0);
  const stream = (await probeMp4(review.render.video_path)).streams.find(s => s.codec_type === 'video');
  assert.equal(stream.width * 16, stream.height * 9);
  assert.equal(Number(stream.nb_frames), 6);
}

async function checkPosts(get, seed, posts) {
  assert.deepEqual([...new Set(posts.map(p => p.state))].sort(), [...states].sort());
  assert.equal(posts.length, 50);
  for (const state of states) {
    const p = posts.find(row => row.id === seed.states[state]);
    assert.equal(p.state, state);
    const d = await get(p.content_id);
    assert.ok(d.posts.some(x => x.id === p.id && x.state === state));
  }
  const kinds = new Set();
  for (const id of [...seed.weeks.flat(), ...Object.values(seed.edges)]) {
    const d = await get(id);
    assert.equal(d.item.state, 'published');
    const pkg = d.version.package;
    kinds.add(pkg.presenter.mode === 'avatar' && pkg.disclosures.syntheticVoice ? 'clone' : pkg.presenter.mode);
    assert.equal(d.posts.length, 3);
    assert.ok(d.posts.every(p => p.state === 'published' && posts.some(x => x.id === p.id)));
    assert.ok(d.qc && d.render && d.approvals.some(a => a.id === d.posts[0].approval_id));
  }
  assert.deepEqual(kinds, new Set(['camera', 'avatar', 'clone', 'none']));
}

function checkWeeks(seed, rows, age) {
  const groups = [rows.filter(p => age(p) >= 10 && age(p) <= 14), rows.filter(p => age(p) >= 0 && age(p) < 7)];
  for (const [i, n] of [4, 6].entries()) {
    const group = groups[i];
    assert.equal(new Set(group.map(p => p.contentId)).size, n);
    assert.deepEqual(new Set(group.map(p => p.contentId)), new Set(seed.weeks[i]));
    for (const id of seed.weeks[i]) {
      assert.deepEqual(group.filter(p => p.contentId === id).map(p => p.platform).sort(), ['facebook', 'instagram', 'youtube']);
    }
    for (const platform of ['youtube', 'instagram']) {
      const ordered = group.filter(p => p.platform === platform).sort((a, b) => age(b) - age(a));
      const interval = age(ordered[0]) - age(ordered[1]);
      assert.ok(interval > 0);
      for (const [j, p] of ordered.entries()) {
        assert.ok(Math.abs(age(ordered[0]) - j * interval - age(p)) < 0.00001);
        assert.ok(p.raw.views >= 100 && (!j || p.raw.views > ordered[j - 1].raw.views));
        assert.equal(p.sample, false);
      }
    }
  }
}

function checkAnalytics(seed, rows) {
  const now = Date.now();
  const age = p => (now - Date.parse(p.publishedAt)) / 86400000;
  checkWeeks(seed, rows, age);
  assert.equal(rows.length, 39);
  const extra = rows.filter(p => age(p) >= 8 && age(p) <= 9.5);
  assert.equal(extra.length, 9);
  const at = (id, platform) => extra.find(p => p.contentId === id && p.platform === platform);
  for (const platform of ['youtube', 'instagram']) {
    assert.ok(at(seed.edges.low, platform).raw.views < 100);
  }
  const loss = at(seed.edges.loss, 'youtube');
  assert.ok(loss.raw.subscribersLost > loss.raw.subscribersGained && loss.calc.net_subscribers < 0);
  for (const platform of ['youtube', 'instagram', 'facebook']) {
    assert.equal(at(seed.edges.sample, platform).sample, true);
  }
  assert.deepEqual(new Set(rows.map(p => p.ttsProvider)), new Set(['avatar', 'camera', 'upload']));
  for (const p of rows) {
    assert.equal(p.rawMeta.views.age, 72);
    assert.ok(age(p) > 3, 'the snapshot is in the past');
    if (p.platform === 'facebook') assert.ok(Object.values(p.raw).every(n => n === 0));
    else assert.ok(p.raw.views > 0);
    if (p.platform === 'instagram') assert.ok(p.raw.reels_skip_rate > 0 && p.raw.ig_reels_avg_watch_time > 0);
    if (p.platform === 'youtube') assert.equal(p.calc.net_subscribers, p.raw.subscribersGained - p.raw.subscribersLost);
  }
}

test('the real offline API serves all review, publish and analytics fixtures', async t => {
  const { startW32Server } = await helper();
  const { seedW32, WRITTEN_STATES } = await import('./v5-w32-seed.mjs');
  assert.deepEqual(WRITTEN_STATES, states);
  const { POST_STATES, READ_ONLY_STATES } = await import('../src/publishing/post-states.js');
  assert.deepEqual([...states].sort(), POST_STATES.filter(s => !READ_ONLY_STATES.includes(s)).sort()); // the seed covers every written state
  const seed = await seedW32();
  const server = await startW32Server(t);
  assert.notEqual(new URL(server.base).port, '8787');
  assert.throws(() => server.request('https://example.invalid/'), /Only the scratch/);
  const get = id => server.get('/api/content/' + id);
  await checkReview(get, seed);
  await checkEdges(get, seed, server.request);
  checkAnalytics(seed, (await server.get('/api/analytics/summary')).posts);
  await checkPosts(get, seed, await server.get('/api/posts'));
});
