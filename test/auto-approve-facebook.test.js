// Auto mode and Facebook: a video longer than a Facebook Reel (90 s) never gets a Facebook post on its own, but the
// 90 second Facebook version is started (as the manual Publish does) so the owner only has to watch and confirm it.
// Facebook not connected: nothing about Facebook is checked or logged.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor, fakeRenderAndQc } from './helpers.js';
import { addVersion, createContentItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { saveAccount } from '../src/publishing/oauth.js';
import { maybeAutoApprove } from '../src/jobs/handlers.js';

const CHECKS = [{ id: 'claims.sourced', status: 'pass', label: 'x', group: 'g', detail: '' }, { id: 'disclosure.ai', status: 'manual', label: 'x', group: 'g', detail: '' }];

async function autoItem(db, { durationS, facebookConnected }) {
  db.run("INSERT INTO topics (id, title, pillar, kind, origin, created_at, updated_at) VALUES ('tp_auto', 'Agents explained', 'tutorial', 'evergreen', 'manual', datetime('now'), datetime('now'))");
  const idea = getIdea('agents-explained');
  const item = createContentItem(db, { topicId: 'tp_auto', title: idea.title, series: idea.series, pillar: idea.pillar });
  const settings = settingsFor(db, { publishing: { mode: 'auto', platforms: ['youtube', 'instagram', 'facebook'], auto: { enabled: true, allowedSeries: [item.series], preAcknowledged: ['disclosure.ai'], minEvidenceScore: 0 } } });
  const version = addVersion(db, item.id, packageFromIdea(idea, settings), { createdBy: 'template' });
  const { renderId } = await fakeRenderAndQc(db, item.id, version.id, { qcResult: 'pass', checks: CHECKS });
  db.run('UPDATE renders SET duration_s = ? WHERE id = ?', durationS, renderId);
  saveAccount(db, 'youtube', { status: 'connected' });
  saveAccount(db, 'instagram', { status: 'connected' });
  if (facebookConnected) saveAccount(db, 'facebook', { status: 'connected' });
  return { item, settings, renderId };
}

const platformsOf = (db, contentId) => db.all('SELECT platform FROM posts WHERE content_id = ? ORDER BY platform', contentId).map((p) => p.platform);
const fbJobs = (db) => db.all("SELECT payload_json, status FROM jobs WHERE type = 'content.fb_version'");

test('auto mode, 118 s video, Facebook connected, no Facebook version: YouTube and Instagram only, and the Facebook version is started', async () => {
  const db = freshDb('auto-fb-long');
  try {
    const { item, settings, renderId } = await autoItem(db, { durationS: 118, facebookConnected: true });
    const lines = [];
    const r = await maybeAutoApprove({ db, settings, contentId: item.id, log: (m) => lines.push(m) });
    assert.equal(r.autoApproved, true, JSON.stringify(r));
    assert.deepEqual(platformsOf(db, item.id), ['instagram', 'youtube'], 'no Facebook post row');
    const jobs = fbJobs(db);
    assert.equal(jobs.length, 1, 'one Facebook version job');
    assert.equal(jobs[0].status, 'queued');
    assert.deepEqual(JSON.parse(jobs[0].payload_json), { renderId, manual: true }, 'manual: the cut waits for his review, it is never auto-published');
    assert.ok(lines.some((l) => /Facebook left out/.test(l)), lines.join(' | '));
  } finally {
    db.close();
  }
});

test('auto mode with Facebook not connected: nothing about Facebook is checked, logged or started', async () => {
  const db = freshDb('auto-fb-off');
  try {
    const { item, settings } = await autoItem(db, { durationS: 118, facebookConnected: false });
    const lines = [];
    const r = await maybeAutoApprove({ db, settings, contentId: item.id, log: (m) => lines.push(m) });
    assert.equal(r.autoApproved, true, JSON.stringify(r));
    assert.deepEqual(platformsOf(db, item.id), ['instagram', 'youtube']);
    assert.equal(lines.filter((l) => /facebook/i.test(l)).length, 0, lines.join(' | '));
    assert.equal(fbJobs(db).length, 0);
  } finally {
    db.close();
  }
});
