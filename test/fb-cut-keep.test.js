// fb-cut-keep: creator-chosen scene list for the Facebook cut.
// Tests (RED first, then GREEN with implementation).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { newId, nowIso } from '../src/core/util.js';
import { REEL_MAX_SECONDS } from '../src/publishing/facebook.js';
import { FB_FILE, fbParts } from '../src/media/fb-version.js';
import { fbVersionJob } from '../src/content/fb-version-job.js';
import { enqueueFbVersion } from '../src/web/api-fb-version.js';
// Set up the fake DOM before any v2 UI module is loaded (lib.js reads document at import time).
import { createDocument, FakeElement } from './v2-fake-dom.mjs';
const fdoc = createDocument();
globalThis.document = fdoc;
globalThis.window = globalThis;
globalThis.localStorage = { getItem: () => null, setItem() {} };
// Allow mount() / paintPanel() to set innerHTML on fake elements (stores it as a string, no HTML parser).
// This mirrors the same patch in v2-videos-logic.test.js and is required for createTabs to work.
Object.defineProperty(FakeElement.prototype, 'innerHTML', { set(v) { this.html = String(v); }, get() { return this.html ?? ''; }, configurable: true });

// ── shared fixtures ──────────────────────────────────────────────────────────

// A 115 s video: hook, ctx, fact1, take, fact2, cta
const PKG = {
  scenes: [
    { id: 'hook', role: 'hook', narration: 'w '.repeat(10) },
    { id: 'ctx',  role: 'context', narration: 'w '.repeat(10) },
    { id: 'fact1', role: 'explanation', claimIds: ['c1'], narration: 'w '.repeat(10) },
    { id: 'take', role: 'takeaway', narration: 'w '.repeat(10) },
    { id: 'fact2', role: 'demo', claimIds: ['c2'], narration: 'w '.repeat(10) },
    { id: 'cta',  role: 'cta', narration: 'w '.repeat(10) },
  ],
};
const LENGTHS = { hook: 12, ctx: 31, fact1: 27, take: 23, fact2: 15, cta: 7 };
function timings(lengths = LENGTHS, total = 115) {
  let t = 0;
  return PKG.scenes.map((s) => {
    const out = { sceneId: s.id, start: t, end: t + (lengths[s.id] ?? 0) };
    t += lengths[s.id] ?? 0;
    return out;
  });
}
const SCENE_TIMINGS = timings();
const TOTAL = 118; // 3 s end screen after cta

// ── 1. fbParts with keep list ────────────────────────────────────────────────

test('fbParts keep: valid list -> parts, seconds, sceneIds, dropped as expected', () => {
  // keep: hook, fact1, take, cta (drop ctx and fact2)
  const keep = ['hook', 'fact1', 'take', 'cta'];
  const plan = fbParts(PKG, SCENE_TIMINGS, TOTAL, keep);
  assert.ok(plan, 'must return a plan (not null)');
  // seconds <= REEL_MAX_SECONDS - 2 (88 s)
  assert.ok(plan.seconds <= REEL_MAX_SECONDS - 2, `seconds ${plan.seconds} must be <= 88`);
  assert.deepEqual(plan.sceneIds, keep);
  assert.deepEqual(plan.dropped, ['ctx', 'fact2']);
  // hook from 0, cta to total
  assert.equal(plan.parts[0].start, 0);
  assert.equal(plan.parts.at(-1).end, TOTAL);
});

test('fbParts keep: missing first scene (hook) -> rejected with clear reason', () => {
  const result = fbParts(PKG, SCENE_TIMINGS, TOTAL, ['ctx', 'fact1', 'cta']);
  assert.ok(result && result.rejected, 'must return rejected');
  assert.match(result.rejected, /first scene/i);
});

test('fbParts keep: missing final cta scene -> rejected with clear reason', () => {
  const result = fbParts(PKG, SCENE_TIMINGS, TOTAL, ['hook', 'fact1', 'take']);
  assert.ok(result && result.rejected, 'must return rejected');
  assert.match(result.rejected, /last scene/i);
});

test('fbParts keep: unknown scene id -> rejected with clear reason', () => {
  const result = fbParts(PKG, SCENE_TIMINGS, TOTAL, ['hook', 'unknown_scene', 'cta']);
  assert.ok(result && result.rejected, 'must return rejected');
  assert.match(result.rejected, /unknown_scene/);
});

test('fbParts keep: too long -> rejected naming the seconds', () => {
  // All 6 scenes = 115 s > 88 s limit
  const keep = PKG.scenes.map((s) => s.id);
  const result = fbParts(PKG, SCENE_TIMINGS, TOTAL, keep);
  assert.ok(result && result.rejected, 'must return rejected');
  assert.match(result.rejected, /\d+(\.\d+)? s/); // mentions the seconds
  assert.match(result.rejected, /88 s|Facebook Reel/i);
});

test('fbParts keep: null/undefined keep falls back to planFbCut (existing behaviour)', () => {
  const plan = fbParts(PKG, SCENE_TIMINGS, TOTAL, null);
  assert.ok(plan);
  assert.ok(!plan.rejected);
  assert.ok(plan.sceneIds.includes('hook'));
  assert.ok(plan.sceneIds.includes('cta'));
});

// ── 2. enqueueFbVersion with sceneIds ────────────────────────────────────────

function setupFbDb(opts = {}) {
  const db = freshDb();
  settingsFor(db, { publishing: { platforms: ['youtube', 'instagram', 'facebook'] } });
  const contentId = newId('cnt');
  const versionId = newId('ver');
  const now = nowIso();
  db.run(`INSERT INTO content_items (id, title, series, pillar, state, created_at, updated_at) VALUES (?, 'FB keep test', 's', 'p', 'approved', ?, ?)`, contentId, now, now);
  db.run(`INSERT INTO content_versions (id, content_id, version_no, package_json, content_hash, created_by, created_at) VALUES (?, ?, 1, ?, 'h1', 'test', ?)`,
    versionId, contentId, JSON.stringify(PKG), now);
  db.run('UPDATE content_items SET current_version_id = ? WHERE id = ?', versionId, contentId);
  const renderId = newId('rnd');
  const renderDir = path.join(paths.data, `render-${renderId}`);
  fs.mkdirSync(renderDir, { recursive: true });
  const videoPath = path.join(renderDir, 'final.mp4');
  fs.writeFileSync(videoPath, 'fake-video');
  const timingsJson = JSON.stringify({ scenes: SCENE_TIMINGS });
  db.run(`INSERT INTO renders (id, content_id, version_id, status, dir, video_path, video_sha256, duration_s, tts_provider, timings_json, created_at, finished_at)
          VALUES (?, ?, ?, 'succeeded', ?, ?, 'sha256x', ?, 'upload', ?, ?, ?)`,
    renderId, contentId, versionId, renderDir, videoPath, TOTAL, timingsJson, now, now);
  if (opts.writeFbFile) {
    fs.writeFileSync(path.join(renderDir, FB_FILE), 'fake-fb-cut');
    const existing = { file: FB_FILE, seconds: 60, sceneIds: ['hook', 'cta'], dropped: [], droppedPoints: [] };
    db.run('UPDATE renders SET timings_json = ? WHERE id = ?', JSON.stringify({ scenes: SCENE_TIMINGS, fbVersion: existing }), renderId);
  }
  return { db, contentId, renderId, renderDir };
}

test('enqueueFbVersion with sceneIds: queues job even when final_fb.mp4 already exists', () => {
  const { db, contentId, renderId } = setupFbDb({ writeFbFile: true });
  const result = enqueueFbVersion(db, contentId, ['hook', 'fact1', 'take', 'cta']);
  assert.equal(result.queued, true);
  const jobs = db.all("SELECT payload_json FROM jobs WHERE type = 'content.fb_version'");
  assert.equal(jobs.length, 1);
  const payload = JSON.parse(jobs[0].payload_json);
  assert.deepEqual(payload.sceneIds, ['hook', 'fact1', 'take', 'cta']);
  assert.equal(payload.renderId, renderId);
  db.close();
});

test('enqueueFbVersion with sceneIds: 409 when first scene is missing', () => {
  const { db, contentId } = setupFbDb();
  assert.throws(
    () => enqueueFbVersion(db, contentId, ['ctx', 'fact1', 'cta']),
    (err) => {
      assert.equal(err.status, 409);
      assert.match(err.message, /first scene/i);
      return true;
    },
  );
  db.close();
});

test('enqueueFbVersion with sceneIds: 409 when final cta is missing', () => {
  const { db, contentId } = setupFbDb();
  assert.throws(
    () => enqueueFbVersion(db, contentId, ['hook', 'fact1', 'take']),
    (err) => {
      assert.equal(err.status, 409);
      assert.match(err.message, /last scene/i);
      return true;
    },
  );
  db.close();
});

test('enqueueFbVersion with sceneIds: 409 when unknown id in list', () => {
  const { db, contentId } = setupFbDb();
  assert.throws(
    () => enqueueFbVersion(db, contentId, ['hook', 'unknown_xyz', 'cta']),
    (err) => {
      assert.equal(err.status, 409);
      assert.match(err.message, /unknown_xyz/);
      return true;
    },
  );
  db.close();
});

test('enqueueFbVersion with sceneIds: 409 when selection is too long', () => {
  const { db, contentId } = setupFbDb();
  const allIds = PKG.scenes.map((s) => s.id);
  assert.throws(
    () => enqueueFbVersion(db, contentId, allIds),
    (err) => {
      assert.equal(err.status, 409);
      assert.match(err.message, /\d+(\.\d+)? s/);
      return true;
    },
  );
  db.close();
});

test('enqueueFbVersion without sceneIds: still 409 when FB file already exists (existing behaviour preserved)', () => {
  const { db, contentId } = setupFbDb({ writeFbFile: true });
  assert.throws(
    () => enqueueFbVersion(db, contentId),
    (err) => {
      assert.equal(err.status, 409);
      return true;
    },
  );
  db.close();
});

test('enqueueFbVersion with sceneIds: idempotency key includes sorted sceneIds', () => {
  const { db, contentId, renderId } = setupFbDb();
  enqueueFbVersion(db, contentId, ['hook', 'cta']);
  const jobs = db.all("SELECT idempotency_key FROM jobs WHERE type = 'content.fb_version'");
  assert.equal(jobs.length, 1);
  // Key must contain ':choose:' AND each scene id (AND, not OR)
  const key = jobs[0].idempotency_key;
  assert.ok(key.includes(':choose:'), 'key must contain ":choose:" segment');
  assert.ok(key.includes('hook'), 'key must contain "hook"');
  assert.ok(key.includes('cta'), 'key must contain "cta"');
  assert.notEqual(key, `fb:${renderId}:manual`);
  db.close();
});

// ── 3. fbVersionJob with sceneIds ────────────────────────────────────────────

function fakeSettings(db) {
  return settingsFor(db, { publishing: { platforms: ['youtube', 'instagram', 'facebook'] } });
}

function insertContent(db) {
  const contentId = newId('cnt');
  const versionId = newId('ver');
  const now = nowIso();
  db.run(`INSERT INTO content_items (id, title, series, pillar, state, created_at, updated_at) VALUES (?, 'keep test', 's', 'p', 'approved', ?, ?)`, contentId, now, now);
  db.run(`INSERT INTO content_versions (id, content_id, version_no, package_json, content_hash, created_by, created_at) VALUES (?, ?, 1, ?, 'h1', 'test', ?)`,
    versionId, contentId, JSON.stringify(PKG), now);
  db.run('UPDATE content_items SET current_version_id = ? WHERE id = ?', versionId, contentId);
  return { contentId, versionId };
}

function insertRender(db, { contentId, versionId, withFbFile = false }) {
  const renderId = newId('rnd');
  const renderDir = path.join(paths.data, `render-${renderId}`);
  fs.mkdirSync(renderDir, { recursive: true });
  const videoPath = path.join(renderDir, 'final.mp4');
  fs.writeFileSync(videoPath, 'fake-video');
  const timingsJson = JSON.stringify({ scenes: SCENE_TIMINGS });
  db.run(`INSERT INTO renders (id, content_id, version_id, status, dir, video_path, video_sha256, duration_s, tts_provider, timings_json, created_at, finished_at)
          VALUES (?, ?, ?, 'succeeded', ?, ?, 'sha256x', ?, 'upload', ?, ?, ?)`,
    renderId, contentId, versionId, renderDir, videoPath, TOTAL, timingsJson, nowIso(), nowIso());
  if (withFbFile) {
    fs.writeFileSync(path.join(renderDir, FB_FILE), 'old-fb-cut');
    const fbVersion = { file: FB_FILE, seconds: 60, sceneIds: ['hook', 'cta'], dropped: [], droppedPoints: [] };
    db.run('UPDATE renders SET timings_json = ? WHERE id = ?', JSON.stringify({ scenes: SCENE_TIMINGS, fbVersion }), renderId);
  }
  return { renderId, renderDir };
}

test('fbVersionJob with sceneIds: passes keep through to makeFbVersion, result has needsReview/manual/chosen/sceneIds', async () => {
  const db = freshDb();
  const settings = fakeSettings(db);
  const { contentId, versionId } = insertContent(db);
  const { renderId } = insertRender(db, { contentId, versionId });
  const seen = [];
  const _makeFbVersion = async ({ pkg, render, timings, keep }) => {
    seen.push({ keep });
    return { file: FB_FILE, seconds: 65, sceneIds: keep ?? ['hook', 'cta'], dropped: [], droppedPoints: [] };
  };
  const result = await fbVersionJob({ db, settings, renderId, manual: true, sceneIds: ['hook', 'fact1', 'cta'], _makeFbVersion });
  assert.equal(seen.length, 1);
  assert.deepEqual(seen[0].keep, ['hook', 'fact1', 'cta']);
  assert.equal(result.needsReview, true);
  assert.equal(result.manual, true);
  assert.equal(result.chosen, true);
  assert.deepEqual(result.sceneIds, ['hook', 'fact1', 'cta']);
  db.close();
});

test('fbVersionJob with sceneIds: temp-then-rename keeps old file when join fails', async () => {
  const db = freshDb();
  const settings = fakeSettings(db);
  const { contentId, versionId } = insertContent(db);
  const { renderId, renderDir } = insertRender(db, { contentId, versionId, withFbFile: true });
  const originalContent = fs.readFileSync(path.join(renderDir, FB_FILE));
  // Inject a _makeFbVersion that simulates a failed join (returns null)
  const _makeFbVersion = async () => null;
  const result = await fbVersionJob({ db, settings, renderId, manual: true, sceneIds: ['hook', 'fact1', 'cta'], _makeFbVersion });
  assert.ok(result.skipped, 'must skip when join fails');
  // Old FB file must be untouched
  const afterContent = fs.readFileSync(path.join(renderDir, FB_FILE));
  assert.deepEqual(afterContent, originalContent, 'old final_fb.mp4 must survive a failed re-cut');
  // No temp file should remain
  assert.ok(!fs.existsSync(path.join(renderDir, 'final_fb.next.mp4')), 'temp file must be cleaned up');
  db.close();
});

test('fbVersionJob without sceneIds: chosen is not set (existing manual behaviour)', async () => {
  const db = freshDb();
  const settings = fakeSettings(db);
  const { contentId, versionId } = insertContent(db);
  const { renderId } = insertRender(db, { contentId, versionId });
  const _makeFbVersion = async () => ({ file: FB_FILE, seconds: 60, sceneIds: ['hook', 'cta'], dropped: [], droppedPoints: [] });
  const result = await fbVersionJob({ db, settings, renderId, manual: true, _makeFbVersion });
  assert.equal(result.chosen, undefined, 'chosen must only appear when sceneIds were provided');
  db.close();
});

// ── 4. v2: FB review row ──────────────────────────────────────────────────────
// Pure logic tests (no browser needed): the row appears only when fbNeedsReview.

test('v2 fbReviewRow: exported from publish-extras.js', async () => {
  const X = await import('../public/v2/shared/publish-extras.js');
  assert.equal(typeof X.buildFbReview, 'function', 'buildFbReview must be exported from publish-extras.js');
});

// h helper matching publish-sheet.js convention: h(doc, tag, attrs, ...kids)
function makeH(doc) {
  return (d, tag, attrs = {}, ...kids) => {
    const e = d.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v !== false && v !== null && v !== undefined) e.setAttribute(k, v === true ? '' : String(v));
    }
    e.append(...kids);
    return e;
  };
}

test('v2 fbReviewRow: not rendered when fbNeedsReview is false', async () => {
  const { shellDocument } = await import('./v2-fake-dom.mjs');
  const X = await import('../public/v2/shared/publish-extras.js');
  const { doc } = shellDocument();
  const row = X.buildFbReview(doc, { h: makeH(doc) }, { videoId: 'v1', fbNeedsReview: false, fbUrl: null, onDone: () => {} });
  assert.ok(row.node, 'must return a node object');
  assert.equal(row.node.hidden, true, 'hidden when no review needed');
});

test('v2 fbReviewRow: shown with watch link and confirm button when fbNeedsReview is true', async () => {
  const { shellDocument } = await import('./v2-fake-dom.mjs');
  const X = await import('../public/v2/shared/publish-extras.js');
  const { doc } = shellDocument();
  const calls = [];
  const row = X.buildFbReview(doc, { h: makeH(doc) }, { videoId: 'v1', fbNeedsReview: true, fbUrl: '/media/final_fb.mp4', approveFbCut: async (id) => { calls.push(id); return {}; }, onDone: () => {} });
  assert.equal(row.node.hidden, false, 'visible when review is needed');
  const links = [...row.node.querySelectorAll('a')];
  assert.ok(links.some((a) => a.getAttribute('href') === '/media/final_fb.mp4'), 'must include a link to watch the FB cut');
  const btn = row.node.querySelector('button[data-action="fb-ok"]');
  assert.ok(btn, 'must have a "Facebook cut looks good" button');
  const title = row.node.querySelector('.pp-publish__fblegend');
  assert.equal(title?.textContent, X.FB_REVIEW_TEXT.legend, 'the row says what it is about: "Facebook cut needs review"');
});

test('v2 fbReviewRow: no watch link without a Facebook cut file to watch', async () => {
  const { shellDocument } = await import('./v2-fake-dom.mjs');
  const X = await import('../public/v2/shared/publish-extras.js');
  const { doc } = shellDocument();
  const row = X.buildFbReview(doc, { h: makeH(doc) }, { videoId: 'v1', fbNeedsReview: true, fbUrl: null, approveFbCut: async () => ({}), onDone: () => {} });
  const link = row.node.querySelector('a');
  assert.equal(link.hidden, true, 'a link with nowhere to go is hidden');
  row.update({ fbNeedsReview: true, fbUrl: '/media/final_fb.mp4' });
  assert.equal(link.hidden, false, 'shown once the cut exists');
  assert.equal(link.getAttribute('href'), '/media/final_fb.mp4');
});

test('v2 fbReviewRow: confirm button posts to /fb-version/ok and calls onDone', async () => {
  const { shellDocument } = await import('./v2-fake-dom.mjs');
  const X = await import('../public/v2/shared/publish-extras.js');
  const { doc } = shellDocument();
  const approvals = [];
  const dones = [];
  const row = X.buildFbReview(doc, { h: makeH(doc) }, {
    videoId: 'vid1',
    fbNeedsReview: true,
    fbUrl: '/media/final_fb.mp4',
    approveFbCut: async (id) => { approvals.push(id); return {}; },
    onDone: () => dones.push(1),
  });
  const btn = row.node.querySelector('button[data-action="fb-ok"]');
  btn.click();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(approvals, ['vid1'], 'must call approveFbCut with the videoId');
  assert.equal(dones.length, 1, 'must call onDone after approval');
});

// ── 5. Input validation for sceneIds ─────────────────────────────────────────

test('enqueueFbVersion: non-string item in sceneIds -> 409 with plain message', () => {
  const { db, contentId } = setupFbDb();
  assert.throws(
    () => enqueueFbVersion(db, contentId, ['hook', 42, 'cta']),
    (err) => {
      assert.equal(err.status, 409);
      assert.match(err.message, /string/i);
      return true;
    },
  );
  db.close();
});

test('enqueueFbVersion: more than 40 items -> 409 with plain message', () => {
  const { db, contentId } = setupFbDb();
  const tooMany = Array.from({ length: 41 }, (_, i) => `scene_${i}`);
  assert.throws(
    () => enqueueFbVersion(db, contentId, tooMany),
    (err) => {
      assert.equal(err.status, 409);
      assert.match(err.message, /40/);
      return true;
    },
  );
  db.close();
});

test('enqueueFbVersion: duplicate ids are de-duplicated before validation (no double-counting)', () => {
  // hook + cta both appear twice; after de-dup this is a valid 2-scene cut
  const { db, contentId, renderId } = setupFbDb();
  const result = enqueueFbVersion(db, contentId, ['hook', 'hook', 'cta', 'cta']);
  const jobs = db.all("SELECT payload_json FROM jobs WHERE type = 'content.fb_version'");
  const payload = JSON.parse(jobs[0].payload_json);
  assert.deepEqual(payload.sceneIds, ['hook', 'cta'], 'duplicates must be removed before the job is queued');
  assert.equal(result.queued, true);
  db.close();
});

// ── 6. Honest job result when fbParts rejects at job time ─────────────────────

test('makeFbVersion: when fbParts returns { rejected }, returns { rejected } not null', async () => {
  const { makeFbVersion: mfv } = await import('../src/media/fb-version.js');
  // keep the first scene out so fbParts rejects
  const result = await mfv({
    pkg: PKG,
    render: { duration_s: TOTAL, dir: '.', video_path: 'x.mp4' },
    timings: { scenes: SCENE_TIMINGS },
    keep: ['ctx', 'fact1', 'cta'], // missing hook
    join: async () => { throw new Error('should not be called'); },
  });
  assert.ok(result && result.rejected, 'must return { rejected } not null');
  assert.match(result.rejected, /first scene/i);
});

test('fbVersionJob: when sceneIds are invalid at job time, returns { skipped } and leaves existing file untouched', async () => {
  const db = freshDb();
  const settings = fakeSettings(db);
  const { contentId, versionId } = insertContent(db);
  const { renderId, renderDir } = insertRender(db, { contentId, versionId, withFbFile: true });
  const originalContent = fs.readFileSync(path.join(renderDir, FB_FILE));

  // Inject a _makeFbVersion that simulates fbParts rejecting (timings changed after enqueue)
  const _makeFbVersion = async () => ({ rejected: 'The Facebook cut must keep the first scene (hook).' });
  const result = await fbVersionJob({ db, settings, renderId, manual: true, sceneIds: ['ctx', 'fact1', 'cta'], _makeFbVersion });

  assert.ok(result.skipped, `expected skipped, got: ${JSON.stringify(result)}`);
  assert.match(result.skipped, /first scene/i);
  // Existing file must be untouched
  const afterContent = fs.readFileSync(path.join(renderDir, FB_FILE));
  assert.deepEqual(afterContent, originalContent, 'existing final_fb.mp4 must survive a rejected re-cut');
  db.close();
});

// ── 7. Temp-then-rename path ──────────────────────────────────────────────────

test('makeFbVersion temp-then-rename: old file survives a join that throws; no next file left behind', async () => {
  const { makeFbVersion: mfv } = await import('../src/media/fb-version.js');
  const os = await import('node:os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fb-rename-test-'));
  const dest = path.join(dir, FB_FILE);
  const next = path.join(dir, 'final_fb.next.mp4');
  fs.writeFileSync(dest, 'old-content');
  // keep list that is valid: hook + cta
  const join = async ({ out }) => {
    fs.writeFileSync(out, 'tmp-content'); // writes to next file
    throw new Error('ffmpeg failed');
  };
  const result = await mfv({ pkg: PKG, render: { duration_s: TOTAL, dir, video_path: path.join(dir, 'final.mp4') }, timings: { scenes: SCENE_TIMINGS }, keep: ['hook', 'cta'], join });
  assert.equal(result, null, 'must return null when join throws');
  assert.deepEqual(fs.readFileSync(dest), Buffer.from('old-content'), 'old file must be untouched');
  assert.ok(!fs.existsSync(next), 'temp file must be cleaned up after failure');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('makeFbVersion temp-then-rename: old file is replaced on success', async () => {
  const { makeFbVersion: mfv } = await import('../src/media/fb-version.js');
  const os = await import('node:os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fb-rename-ok-'));
  const dest = path.join(dir, FB_FILE);
  const next = path.join(dir, 'final_fb.next.mp4');
  fs.writeFileSync(dest, 'old-content');
  const join = async ({ out }) => { fs.writeFileSync(out, 'new-content'); return { file: out, seconds: 65 }; };
  const result = await mfv({ pkg: PKG, render: { duration_s: TOTAL, dir, video_path: path.join(dir, 'final.mp4') }, timings: { scenes: SCENE_TIMINGS }, keep: ['hook', 'cta'], join });
  assert.ok(result, 'must return a result on success');
  assert.deepEqual(fs.readFileSync(dest), Buffer.from('new-content'), 'old file must be replaced by new content');
  assert.ok(!fs.existsSync(next), 'no temp file left after success');
  fs.rmSync(dir, { recursive: true, force: true });
});

// ── 7b. Rename throws (EPERM/EACCES — file open in another program) ───────────

test('makeFbVersion temp-then-rename: rename throws -> { rejected }, old file untouched, no next file left', async () => {
  const { makeFbVersion: mfv } = await import('../src/media/fb-version.js');
  const os = await import('node:os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fb-rename-eperm-'));
  const dest = path.join(dir, FB_FILE);
  const next = path.join(dir, 'final_fb.next.mp4');
  fs.writeFileSync(dest, 'old-content');
  // join writes the tmp file successfully, but rename is stubbed to throw EPERM
  const join = async ({ out }) => { fs.writeFileSync(out, 'new-content'); return { file: out, seconds: 65 }; };
  const rename = () => { const e = Object.assign(new Error('EPERM: operation not permitted'), { code: 'EPERM' }); throw e; };
  const result = await mfv({ pkg: PKG, render: { duration_s: TOTAL, dir, video_path: path.join(dir, 'final.mp4') }, timings: { scenes: SCENE_TIMINGS }, keep: ['hook', 'cta'], join, rename });
  assert.ok(result && result.rejected, `must return { rejected } not null; got ${JSON.stringify(result)}`);
  assert.match(result.rejected, /open in another program/i);
  assert.deepEqual(fs.readFileSync(dest), Buffer.from('old-content'), 'old final_fb.mp4 must be untouched');
  assert.ok(!fs.existsSync(next), 'temp file must be cleaned up after rename failure');
  fs.rmSync(dir, { recursive: true, force: true });
});

// ── 7c. QC re-enqueued after re-cut (allowRepeat) ─────────────────────────────

test('fbVersionJob: a re-cut after a succeeded QC enqueues a fresh QC job (allowRepeat)', async () => {
  const db = freshDb();
  const settings = fakeSettings(db);
  const { contentId, versionId } = insertContent(db);
  const { renderId } = insertRender(db, { contentId, versionId });
  const _makeFbVersion = async () => ({ file: FB_FILE, seconds: 65, sceneIds: ['hook', 'cta'], dropped: [], droppedPoints: [] });

  // First cut: a QC job is enqueued
  await fbVersionJob({ db, settings, renderId, manual: true, _makeFbVersion });
  const after1 = db.all("SELECT id, idempotency_key FROM jobs WHERE type = 'content.qc'");
  assert.equal(after1.length, 1, 'one QC job after first cut');
  // Mark that QC job as succeeded
  db.run("UPDATE jobs SET status = 'succeeded' WHERE type = 'content.qc'");
  // Second cut
  await fbVersionJob({ db, settings, renderId, manual: true, _makeFbVersion });
  const after2 = db.all("SELECT id, idempotency_key FROM jobs WHERE type = 'content.qc'");
  assert.equal(after2.length, 2, 'a fresh QC job must be queued after a re-cut (allowRepeat must be true)');
  db.close();
});

// ── 8. v2 wiring: approveFbCut in videos.api.js ──────────────────────────────

test('v2 videos.api.js exports approveFbCut', async () => {
  const api = await import('../public/v2/features/videos/videos.api.js');
  assert.equal(typeof api.approveFbCut, 'function', 'approveFbCut must be exported from videos.api.js');
});

// ── 9. v2 wiring: review row in mountDetail ───────────────────────────────────
// Use the same fixture pattern as v2-videos-logic.test.js.

const core = await import('../public/v2/shared/status-model.js');
const detailView = await import('../public/v2/features/videos/detail.view.js');
const videosApi = await import('../public/v2/features/videos/videos.api.js');

// Build the DOM slots mountDetail needs without using innerHTML (fake DOM has no HTML parser).
function makeDetailRoot(doc) {
  const root = doc.createElement('div');
  const slot = (tag, attrs = {}) => {
    const el = doc.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v === true ? '' : String(v));
    root.append(el);
    return el;
  };
  slot('div', { 'data-slot': 'player' });
  slot('div', { 'data-slot': 'tabs' });
  slot('div', { 'data-slot': 'error' });
  slot('div', { 'data-slot': 'tracker' });
  slot('div', { 'data-slot': 'status' });
  slot('div', { 'data-slot': 'bar', hidden: true });
  return root;
}

function detailFixtureApproved(id = 'cx', fbNeedsReview = false) {
  const check = (cid, status) => ({ id: cid, label: `Check ${cid}`, group: 'g', status, detail: 'd' });
  return {
    item: { id, title: 'FB review test', state: 'approved', current_version_id: 'v1', language: 'en', target_platforms_json: '["youtube","instagram"]' },
    version: { id: 'v1', version_no: 1, created_by: 'ai', package: { language: 'en', scenes: [] } },
    render: { id: 'r1', duration_s: 42, timings: { scenes: [] } },
    approvals: [{ id: 'a1', version_id: 'v1', render_id: 'r1', decision: 'approved' }],
    qc: { id: 'q1', render_id: 'r1', result: 'pass', checks: [check('p1', 'pass')] },
    // No video URL so buildDetailModel leaves m.player null (avoids mountPlayer with fake DOM)
    urls: { fbNeedsReview, fb: fbNeedsReview ? '/fb.mp4' : null },
    posts: [],
    next: { action: 'publish', text: 'Publish.' },
    qcOverridable: [], costs: 0.1,
  };
}

test('v2 mountDetail: fb review row present and visible when fbNeedsReview=true in deps', async () => {
  const d = detailFixtureApproved('c1', true);
  const video = core.toVideo(d.item, { posts: [], jobs: [] });
  const model = videosApi.buildDetailModel(d, video, { now: Date.now(), tz: 'Asia/Kolkata', enabledPlatforms: ['youtube'] });

  const root = makeDetailRoot(fdoc);
  const approvals = [];
  const dones = [];
  detailView.mountDetail(root, model, {
    tab: 'publishing', detail: d, refresh: async () => {},
    onTick: () => {}, onAccept: () => {}, onScreen: () => {},
    fbNeedsReview: true, fbUrl: '/fb.mp4',
    approveFbCut: async (id) => { approvals.push(id); },
    onFbDone: async () => dones.push(1),
  });

  const reviewRow = root.querySelector('#pub-fb-review');
  assert.ok(reviewRow, 'fb review row must exist in the DOM');
  assert.equal(reviewRow.hidden, false, 'fb review row must be visible when fbNeedsReview=true');
  const link = reviewRow.querySelector('a');
  assert.ok(link, 'must have a watch link');
  assert.equal(link.getAttribute('href'), '/fb.mp4');
  const btn = reviewRow.querySelector('button[data-action="fb-ok"]');
  assert.ok(btn, 'confirm button must exist');
  btn.click();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(approvals, ['c1']);
  assert.equal(dones.length, 1);
});

test('v2 mountDetail: fb review row absent when fbNeedsReview=false (or not provided)', async () => {
  const d = detailFixtureApproved('c2', false);
  const video = core.toVideo(d.item, { posts: [], jobs: [] });
  const model = videosApi.buildDetailModel(d, video, { now: Date.now(), tz: 'Asia/Kolkata', enabledPlatforms: ['youtube'] });

  const root = makeDetailRoot(fdoc);
  detailView.mountDetail(root, model, {
    tab: 'publishing', detail: d, refresh: async () => {},
    onTick: () => {}, onAccept: () => {}, onScreen: () => {},
    // no fbNeedsReview -> defaults to false
  });

  const reviewRow = root.querySelector('#pub-fb-review');
  assert.ok(!reviewRow || reviewRow.hidden, 'fb review row must not be visible when fbNeedsReview is false/absent');
});
