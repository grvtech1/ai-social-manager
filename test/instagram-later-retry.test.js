// 30 Nov-3 Dec: Instagram said "could not process the video" on BOTH quick temporary-link tries for Ep.5, Ep.9, Ep.11
// and Ep.12, and the SAME file went out on a press of Retry minutes or hours later (the fetch through the temporary
// link fails now and then; the file is fine). Nothing was published by a container that ended in ERROR, so the app now
// tries again by itself later (at least 15 minutes, within the job's attempts), from a clean session.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor, fakeRenderAndQc } from './helpers.js';
import { paths } from '../src/config.js';
import { addVersion, approve, createContentItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { instagramWithVideoLink, publishPost, schedulePublishing, IG_LATER_RETRY_SEC } from '../src/publishing/publisher.js';
import { saveAccount } from '../src/publishing/oauth.js';
import { IntegrationError } from '../src/core/errors.js';
import { claimNext } from '../src/jobs/queue.js';
import { readSession } from '../src/publishing/post-check.js';

const needsLink = () => Object.assign(new IntegrationError('Instagram container creation failed: The parameter video_url is required', { status: 400 }), { details: { needsVideoUrl: true } });
const containerError = () => new IntegrationError('Instagram could not process the video: ERROR', { details: { containerFailed: true } });
const tunnel = { available: () => true, acquire: async () => ({ origin: 'https://able-baker.trycloudflare.com', release: () => {} }) };

function videoFile(name) {
  const file = path.join(paths.media, 'ig-later-retry', `${name}.mp4`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.alloc(2_000, 1));
  return file;
}

test('two ERROR containers on the temporary link: the error asks for a later try (at least 15 min), nothing more right now', async () => {
  const db = freshDb('ig-later-retry-error');
  try {
    let withUrl = 0;
    const publish = async (url) => { if (!url) throw needsLink(); withUrl += 1; throw containerError(); };
    const err = await instagramWithVideoLink({ db, postId: 'pst_later', filePath: videoFile('error'), tunnel, publish }).catch((e) => e);
    assert.ok(err instanceof IntegrationError);
    assert.match(err.message, /two temporary-link attempts/);
    assert.equal(err.retryable, true, 'a container that ended in ERROR published nothing: it may be tried again later');
    assert.equal(err.details.containerFailed, true);
    assert.ok(IG_LATER_RETRY_SEC >= 15 * 60 && err.details.retryAfterSec === IG_LATER_RETRY_SEC);
    assert.equal(withUrl, 2, 'still only two quick tries');
    assert.match(err.hint ?? '', /tries again[\s\S]*H\.264/, '9 Dec: it says what to check and that the app tries again');
  } finally { db.close(); }
});

test('a PUBLISHED-but-uncertain container is never marked for a later try', async () => {
  const db = freshDb('ig-later-retry-uncertain');
  try {
    const uncertain = () => new IntegrationError('Instagram publish state unknown', { details: { containerFailed: true, uncertain: true } });
    const publish = async (url) => { if (!url) throw needsLink(); throw uncertain(); };
    const err = await instagramWithVideoLink({ db, postId: 'pst_unc', filePath: videoFile('uncertain'), tunnel, publish }).catch((e) => e);
    assert.notEqual(err.retryable, true);
    assert.equal(err.details.uncertain, true);
  } finally { db.close(); }
});

test('publishPost: the later try is queued, the post waits as scheduled, and the dead container is not resumed', async () => {
  const db = freshDb('ig-later-retry-job');
  try {
    const settings = settingsFor(db, { publishing: { mode: 'publish_approved' } });
    saveAccount(db, 'instagram', { status: 'connected', scopes: ['instagram_business_content_publish'] });
    const item = createContentItem(db, { title: 'Later retry', series: 'ai-in-30', pillar: 'tutorial' });
    const version = addVersion(db, item.id, packageFromIdea(getIdea('agents-explained'), settings), { createdBy: 'test' });
    await fakeRenderAndQc(db, item.id, version.id);
    await approve(db, item.id, { reviewer: 'owner', versionId: version.id, acknowledged: ['disclosure.ai'] });
    const [postId] = schedulePublishing(db, settings, item.id, { platforms: ['instagram'] });
    const job = claimNext(db, 'fixture-worker', 60000);
    const before = Date.now();
    const out = await publishPost({ db, settings, postId, job, secrets: null, adapters: { instagram: async ({ saveSession }) => {
      saveSession({ containerId: 'dead_after_two_tries', uploaded: true });
      throw new IntegrationError('Instagram could not process the video after two temporary-link attempts (Instagram could not process the video: ERROR)', { retryable: true, details: { containerFailed: true, retryAfterSec: IG_LATER_RETRY_SEC } });
    } } });
    assert.equal(out.retrying, true);
    const post = db.get('SELECT state, upload_session_json FROM posts WHERE id = ?', postId);
    assert.equal(post.state, 'scheduled');
    assert.ok(!readSession(post.upload_session_json)?.containerId, 'the dead container must not be resumed by the later try');
    const next = db.get('SELECT run_after, status FROM jobs WHERE id = ?', out.jobId);
    assert.equal(next.status, 'queued');
    assert.ok(Date.parse(next.run_after) - before >= IG_LATER_RETRY_SEC * 1000 - 1000, `waits at least ${IG_LATER_RETRY_SEC} s`);
  } finally { db.close(); }
});

test('a later try that misses the slot says what it was retrying after, not "computer asleep"', async () => {
  const db = freshDb('ig-later-retry-missed');
  try {
    const settings = settingsFor(db, { publishing: { mode: 'publish_approved', missedGraceMinutes: 30, missedPolicy: 'hold_for_review' } });
    saveAccount(db, 'instagram', { status: 'connected', scopes: ['instagram_business_content_publish'] });
    const item = createContentItem(db, { title: 'Later retry missed', series: 'ai-in-30', pillar: 'tutorial' });
    const version = addVersion(db, item.id, packageFromIdea(getIdea('agents-explained'), settings), { createdBy: 'test' });
    await fakeRenderAndQc(db, item.id, version.id);
    await approve(db, item.id, { reviewer: 'owner', versionId: version.id, acknowledged: ['disclosure.ai'] });
    const [postId] = schedulePublishing(db, settings, item.id, { platforms: ['instagram'] });
    const first = claimNext(db, 'fixture-worker', 60000);
    const reason = 'Instagram could not process the video after two temporary-link attempts (Instagram could not process the video: ERROR)';
    const out = await publishPost({ db, settings, postId, job: first, secrets: null, adapters: { instagram: async () => {
      throw new IntegrationError(reason, { retryable: true, details: { containerFailed: true, retryAfterSec: IG_LATER_RETRY_SEC } });
    } } });
    // the later try runs after the slot's grace (40 min late)
    db.run('UPDATE posts SET scheduled_at = ? WHERE id = ?', new Date(Date.now() - 40 * 60_000).toISOString(), postId);
    db.run("UPDATE jobs SET run_after = ? WHERE id = ?", new Date(Date.now() - 1000).toISOString(), out.jobId);
    const later = claimNext(db, 'fixture-worker', 60000);
    assert.equal(later.id, out.jobId);
    const r = await publishPost({ db, settings, postId, job: later, secrets: null, adapters: { instagram: async () => { throw new Error('must not publish'); } } });
    assert.equal(r.missed, true);
    const post = db.get('SELECT state, last_error FROM posts WHERE id = ?', postId);
    assert.equal(post.state, 'missed');
    assert.match(post.last_error, /while trying again after: Instagram could not process the video/);
    assert.doesNotMatch(post.last_error, /computer asleep/);
  } finally { db.close(); }
});

test('the second link is late or paused: the dead first container is forgotten, so the later try starts fresh', async () => {
  const db = freshDb('ig-later-retry-late-link');
  try {
    const settings = settingsFor(db, { publishing: { mode: 'publish_approved' } });
    saveAccount(db, 'instagram', { status: 'connected', scopes: ['instagram_business_content_publish'] });
    const item = createContentItem(db, { title: 'Late link', series: 'ai-in-30', pillar: 'tutorial' });
    const version = addVersion(db, item.id, packageFromIdea(getIdea('agents-explained'), settings), { createdBy: 'test' });
    await fakeRenderAndQc(db, item.id, version.id);
    await approve(db, item.id, { reviewer: 'owner', versionId: version.id, acknowledged: ['disclosure.ai'] });
    const [postId] = schedulePublishing(db, settings, item.id, { platforms: ['instagram'] });
    for (const second of [Object.assign(new Error('name late'), { details: { linkLate: true } }), Object.assign(new Error('paused'), { paused: true })]) {
      db.run('UPDATE posts SET upload_session_json = NULL WHERE id = ?', postId);
      let opened = 0;
      const links = { available: () => true, acquire: async () => { opened += 1; if (opened === 2) throw second; return { origin: 'https://able-baker.trycloudflare.com', release: () => {} }; } };
      const publish = async (url) => {
        if (!url) throw needsLink();
        db.run('UPDATE posts SET upload_session_json = ? WHERE id = ?', JSON.stringify({ containerId: 'dead', uploaded: true }), postId);
        throw containerError();
      };
      await assert.rejects(instagramWithVideoLink({ db, postId, filePath: videoFile('latelink'), tunnel: links, publish }));
      assert.ok(!readSession(db.get('SELECT upload_session_json FROM posts WHERE id = ?', postId).upload_session_json)?.containerId, second.message);
    }
  } finally { db.close(); }
});
