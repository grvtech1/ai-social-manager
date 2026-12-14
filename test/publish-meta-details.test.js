// W0.4 F5: Meta's error code, subcode and type, and Instagram's container status, are kept with each failed attempt.
// Before, 57 failed attempts had an empty details_json and none of the stored errors held a Meta code.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor, fakeRenderAndQc } from './helpers.js';
import { addVersion, approve, createContentItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { publishPost, schedulePublishing } from '../src/publishing/publisher.js';
import { saveAccount } from '../src/publishing/oauth.js';
import { instagramContainerStatus, instagramPublish } from '../src/publishing/instagram.js';
import { facebookReelStatus } from '../src/publishing/facebook.js';
import { failureDetails } from '../src/publishing/meta-details.js';
import { IntegrationError, MissingRequirementError } from '../src/core/errors.js';
import { claimNext } from '../src/jobs/queue.js';

const metaError = (error, status = 400) => Response.json({ error }, { status });

async function scheduledPost(platform = 'instagram') {
  const db = freshDb();
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved' } });
  saveAccount(db, platform, { status: 'connected' });
  const item = createContentItem(db, { title: 'Agents', series: 'ai-in-30', pillar: 'tutorial' });
  const v = addVersion(db, item.id, packageFromIdea(getIdea('agents-explained'), settings), { createdBy: 'template' });
  await fakeRenderAndQc(db, item.id, v.id);
  await approve(db, item.id, { reviewer: 'owner', versionId: v.id, acknowledged: ['disclosure.ai'] });
  const [postId] = schedulePublishing(db, settings, item.id, { platforms: [platform] });
  return { db, settings, postId };
}

const lastAttempt = (db, postId) => db.get('SELECT * FROM publish_attempts WHERE post_id = ? ORDER BY id DESC LIMIT 1', postId);

test('190 error keeps code and subcode in details', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => metaError({ code: 190, error_subcode: 463, type: 'OAuthException', message: 'Error validating access token', fbtrace_id: 'AbC123' }));
  const err = await instagramContainerStatus({ token: 't', version: 'v26.0', containerId: '1' }).catch((e) => e);
  assert.equal(err.details.graphCode, 190);
  assert.equal(err.details.graphSubcode, 463);
  assert.equal(err.details.graphType, 'OAuthException');
  assert.equal(err.details.graphTrace, 'AbC123');
  assert.match(err.message, /invalid or expired/, 'the words he sees do not change');
});

test('another Instagram refusal keeps its subcode too', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => metaError({ code: 100, error_subcode: 2207026, type: 'OAuthException', message: 'Unsupported video' }));
  const err = await instagramContainerStatus({ token: 't', version: 'v26.0', containerId: '1' }).catch((e) => e);
  assert.deepEqual([err.details.graphCode, err.details.graphSubcode], [100, 2207026]);
});

test('a Facebook refusal keeps code and subcode, for every branch', async (t) => {
  const answers = [
    { code: 190, error_subcode: 467, message: 'x' },
    { code: 4, error_subcode: 1, message: 'x' },
    { code: 200, error_subcode: 2, message: 'x' },
    { code: 100, error_subcode: 1363, message: 'x' },
  ];
  for (const a of answers) {
    t.mock.method(globalThis, 'fetch', async () => metaError(a));
    const err = await facebookReelStatus({ token: 't', version: 'v26.0', videoId: '12345' }).catch((e) => e);
    assert.deepEqual([err.details?.graphCode, err.details?.graphSubcode], [a.code, a.error_subcode], `code ${a.code}`);
    t.mock.restoreAll();
  }
});

test('container ERROR stores the raw status and the upload method', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db);
  let call = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    call += 1;
    return call === 1 ? Response.json({ id: 'ctr-1' }) : Response.json({ status_code: 'ERROR', status: 'Error: media could not be fetched' });
  });
  const err = await instagramPublish({ token: 't', userId: '1', version: 'v26.0', filePath: 'unused', meta: { caption: 'c' }, settings, onState: async () => {}, publicUrl: 'https://example.invalid/v.mp4' }).catch((e) => e);
  assert.equal(err.details.containerFailed, true);
  assert.equal(err.details.containerStatus, 'ERROR');
  assert.match(err.details.containerDetail, /media could not be fetched/);
  assert.equal(err.details.uploadMethod, 'link');
});

test('failed attempt stores details_json with the Meta code', async () => {
  const { db, settings, postId } = await scheduledPost();
  const adapter = async () => { throw Object.assign(new MissingRequirementError('Instagram access token is invalid or expired', 'Reconnect.'), { details: { graphCode: 190, graphSubcode: 463, graphType: 'OAuthException' } }); };
  const notes = [];
  await assert.rejects(publishPost({ db, secrets: null, settings, postId, adapters: { instagram: adapter }, log: (m) => notes.push(m) }), /invalid or expired/);
  const row = lastAttempt(db, postId);
  assert.equal(row.outcome, 'failed');
  const details = JSON.parse(row.details_json);
  assert.deepEqual(details.meta, { code: 190, subcode: 463, type: 'OAuthException', trace: null });
  assert.ok(notes.some((m) => /Meta code 190\/463/.test(m)), 'the code is in the job log');
});

test('a retried attempt keeps the code as well, and a failure with no Meta answer still has details', async () => {
  const { db, settings, postId } = await scheduledPost();
  const adapter = async () => { throw new IntegrationError('Instagram asked to wait', { retryable: true, status: 429, details: { graphCode: 4, graphSubcode: 2207051 } }); };
  const job = claimNext(db, 'w', 60_000, new Date(Date.now() + 3600_000), { types: ['publish.post'] }); // the post's own job, running
  await publishPost({ db, secrets: null, settings, postId, job, adapters: { instagram: adapter } });
  const retry = lastAttempt(db, postId);
  assert.equal(retry.outcome, 'retry');
  assert.equal(JSON.parse(retry.details_json).meta.subcode, 2207051);

  const b = await scheduledPost();
  await assert.rejects(publishPost({ db: b.db, secrets: null, settings: b.settings, postId: b.postId, adapters: { instagram: async () => { throw new IntegrationError('boom'); } } }));
  const none = lastAttempt(b.db, b.postId);
  assert.equal(none.outcome, 'failed');
  assert.ok(none.details_json, 'new failed rows are never empty');
  assert.equal(JSON.parse(none.details_json).meta, undefined);
});

test('container status and upload method reach details_json', async () => {
  const { db, settings, postId } = await scheduledPost();
  const adapter = async () => { throw new IntegrationError('Instagram could not process the video: ERROR', { details: { containerFailed: true, containerStatus: 'ERROR', containerDetail: 'ERROR', uploadMethod: 'resumable' } }); };
  await assert.rejects(publishPost({ db, secrets: null, settings, postId, adapters: { instagram: adapter } }));
  const details = JSON.parse(lastAttempt(db, postId).details_json);
  assert.equal(details.containerStatus, 'ERROR');
  assert.equal(details.uploadMethod, 'resumable');
});

test('details_json never contains the access token or a url with one', async () => {
  const { db, settings, postId } = await scheduledPost();
  const secret = 'IGQVJ-secret-token-value';
  const adapter = async () => { throw new IntegrationError('x', { details: { graphCode: 100, containerStatus: 'ERROR', containerDetail: `fetch https://example.invalid/v.mp4?access_token=${secret}&x=1 failed`, uploadMethod: 'link' } }); };
  await assert.rejects(publishPost({ db, secrets: null, settings, postId, adapters: { instagram: adapter } }));
  const raw = lastAttempt(db, postId).details_json;
  assert.ok(!raw.includes(secret), raw);
  assert.ok(!/access_token/i.test(raw), raw);
});

test('failureDetails is pure and tolerates a plain Error', () => {
  assert.deepEqual(failureDetails(new Error('x')), { errorCode: null, status: null });
  assert.deepEqual(failureDetails(null), { errorCode: null, status: null });
  const e = new IntegrationError('x', { status: 502, details: { graphCode: 1, graphSubcode: null } });
  assert.deepEqual(failureDetails(e).meta, { code: 1, subcode: null, type: null, trace: null });
});
