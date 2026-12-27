// He cannot approve a video while the hidden copy of a screen recording in it, or a new render of it, still waits, nor
// when the copy changed after the video was made: once approved it is never made again. Made-up data only.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor, fakeRenderAndQc } from './helpers.js';
import { addVersion, approve, createContentItem, getItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { enqueue } from '../src/jobs/queue.js';
import { maybeAutoApprove } from '../src/jobs/handlers.js';
import { saveAccount } from '../src/publishing/oauth.js';
import { screenScanCheck } from '../src/qc/screen.js';

const ASSET = 'ast_hold01';
const EMAIL = { id: 'p1', kind: 'email', label: 'a•••@example.com', vk: 'v1', t0: 1, t1: 2, keys: [] };

/** A video in review whose render plays a screen recording. `noted` = the copy the render noted, `now` = the copy there is. */
async function review(db, { noted = 'c1', now = 'c1', keep = [], itemKeep = false, recording = true, auto = false } = {}) {
  db.run("INSERT INTO topics (id, title, pillar, kind, origin, created_at, updated_at) VALUES ('tp_hold', 'Agents explained', 'tutorial', 'evergreen', 'manual', datetime('now'), datetime('now'))");
  const idea = getIdea('agents-explained');
  const item = createContentItem(db, { topicId: 'tp_hold', title: idea.title, series: idea.series, pillar: idea.pillar });
  const settings = settingsFor(db, auto ? { publishing: { mode: 'auto', platforms: ['youtube'], auto: { enabled: true, allowedSeries: [item.series], preAcknowledged: [], minEvidenceScore: 0 } } } : {});
  const version = addVersion(db, item.id, packageFromIdea(idea, settings), { createdBy: 'template' });
  const { renderId } = await fakeRenderAndQc(db, item.id, version.id, { qcResult: 'pass', checks: [{ id: 'claims.sourced', status: 'pass', label: 'x', group: 'g', detail: '' }] });
  if (recording) {
    const sc = {
      v: 1, sha: 'sha1', keep,
      privacy: { status: 'ok', frames: 1, items: [{ ...EMAIL, keep: itemKeep }], blurs: [] },
      clean: now ? { file: 'made-up.mp4', sha: now, blurred: 1 } : null,
    };
    db.run("INSERT INTO assets (id, kind, path, sha256, origin, usage_rights, privacy_checked, created_at, meta_json) VALUES (?, 'screen_recording', 'made-up.mp4', 'sha1', 'user_upload', 'owned', 1, datetime('now'), ?)", ASSET, JSON.stringify({ screen: sc }));
    db.run('UPDATE renders SET assets_json = ?, timings_json = ? WHERE id = ?', JSON.stringify([{ assetId: ASSET, kind: 'screen_recording' }]), JSON.stringify({ screen: [{ assetId: ASSET, cleanSha: noted }] }), renderId);
  }
  if (auto) saveAccount(db, 'youtube', { status: 'connected' });
  return { item, version, settings };
}

const scanJob = (db) => enqueue(db, { type: 'screen.analyze', payload: { assetId: ASSET, reblur: true } });
const renderJob = (db, contentId) => enqueue(db, { type: 'content.render', payload: { contentId, chain: true } });
const ok = (db, v, reviewer = 'owner') => approve(db, v.item.id, { versionId: v.version.id, reviewer });

async function refused(setup, match, reviewer) {
  const db = freshDb('hold');
  try {
    const v = await review(db, setup.over);
    setup.then?.(db, v);
    await assert.rejects(ok(db, v, reviewer), (e) => {
      assert.equal(e.status, 409);
      assert.equal(e.code, 'screen_waiting');
      assert.match(e.message, match);
      assert.ok(e.message.length <= 150, `fits a phone message with the words around it: ${e.message.length}`);
      assert.doesNotMatch(e.message, /[–—]/);
      return true;
    });
    assert.equal(getItem(db, v.item.id).state, 'review_required');
    assert.equal(db.get('SELECT COUNT(*) AS n FROM approvals').n, 0);
  } finally { db.close(); }
}

const WAITS = /still being made/;
const CHANGED = /changed after this video was made/;

test('the hidden copy waits, runs or is paused: not approved', async () => {
  for (const status of ['queued', 'running', 'paused']) {
    await refused({ then: (db) => { scanJob(db); db.run("UPDATE jobs SET status = ? WHERE type = 'screen.analyze'", status); } }, WAITS);
  }
});

test('a new render of the video waits or runs: not approved, on the phone message too', async () => {
  for (const status of ['queued', 'running', 'paused']) {
    await refused({ then: (db, v) => { renderJob(db, v.item.id); db.run("UPDATE jobs SET status = ? WHERE type = 'content.render'", status); } }, WAITS, 'owner (Telegram)');
  }
});

test('the copy is another one than the video was made with, also when that was the untouched original: not approved', async () => {
  await refused({ over: { noted: 'c1', now: 'c2' } }, CHANGED);
  await refused({ over: { noted: null, now: 'c2' } }, CHANGED);
  await refused({ over: { noted: 'c1', now: null } }, CHANGED);
});

test('"hide it again" whose redraw failed: not approved', async () => {
  await refused({ over: { keep: [], itemKeep: true } }, CHANGED);
});

test('nothing waiting and the same copy: approved; a finished job does not hold it', async () => {
  const db = freshDb('hold');
  try {
    const v = await review(db);
    scanJob(db);
    renderJob(db, v.item.id);
    db.run("UPDATE jobs SET status = 'succeeded'");
    assert.equal((await ok(db, v)).decision, 'approved');
  } finally { db.close(); }
});

test('a video with no screen recording is approved as before, whatever waits', async () => {
  const db = freshDb('hold');
  try {
    const v = await review(db, { recording: false });
    renderJob(db, v.item.id);
    assert.equal((await ok(db, v)).decision, 'approved');
  } finally { db.close(); }
});

test('the auto-publish rules leave it for review and say why, instead of failing', async () => {
  const db = freshDb('hold');
  try {
    const v = await review(db, { auto: true, now: 'c2' });
    const result = await maybeAutoApprove({ db, settings: v.settings, contentId: v.item.id, log: () => {} });
    assert.equal(result.autoApproved, false);
    assert.ok(result.reasons.some((r) => CHANGED.test(r)), JSON.stringify(result.reasons));
    assert.equal(getItem(db, v.item.id).state, 'review_required');
  } finally { db.close(); }
});

test('the scan check warns when the video was made with the untouched original and a copy exists now', () => {
  const timings = { screen: [{ assetId: ASSET, name: 'rec.mp4', status: 'ok', frames: 3, cleanSha: null }] };
  const warned = screenScanCheck({ timings, assets: [{ assetId: ASSET, id: ASSET, kind: 'screen_recording', screenCleanSha: 'c2' }] });
  assert.equal(warned.status, 'warn');
  assert.match(warned.detail, /render again/);
  const same = screenScanCheck({ timings, assets: [{ assetId: ASSET, id: ASSET, kind: 'screen_recording', screenCleanSha: null }] });
  assert.equal(same.status, 'pass');
});
