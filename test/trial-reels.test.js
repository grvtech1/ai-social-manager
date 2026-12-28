// Instagram Trial Reels (review 125, 20 Oct 2026): a Reel shown to non-followers first, through Meta's trial_params on
// the Reel container (both Instagram APIs, since 3 Dec 2025). He chooses it per video in Publish; the choice is kept on
// the post, a change of mind starts a fresh container, and an account Instagram refuses it for is told so plainly.
// No network: a local mock server stands in for graph.instagram.com.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor, fakeRenderAndQc } from './helpers.js';
import { paths } from '../src/config.js';
import { addVersion, approve, createContentItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { schedulePublishing, trialOf } from '../src/publishing/publisher.js';
import { saveAccount } from '../src/publishing/oauth.js';

async function approvedItem(db, settings) {
  const item = createContentItem(db, { title: 'Agents', series: 'ai-in-30', pillar: 'tutorial' });
  const v = addVersion(db, item.id, packageFromIdea(getIdea('agents-explained'), settings), { createdBy: 'template' });
  await fakeRenderAndQc(db, item.id, v.id);
  await approve(db, item.id, { reviewer: 'owner', versionId: v.id, acknowledged: ['disclosure.ai'] });
  return item;
}

/** graph.instagram.com as far as a Reel goes; `refuse(body)` may answer container creation with an error. */
async function mockGraph(refuse = () => null) {
  const bodies = [];
  let base = '';
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      res.setHeader('Content-Type', 'application/json');
      if (req.method === 'POST' && req.url.endsWith('/42/media')) {
        const body = new URLSearchParams(Buffer.concat(chunks).toString());
        bodies.push(body);
        const no = refuse(body);
        if (no) {
          res.statusCode = 400;
          return res.end(JSON.stringify({ error: no }));
        }
        return res.end(JSON.stringify({ id: `C${bodies.length}`, uri: `${base}/rupload/C${bodies.length}` }));
      }
      if (req.url.startsWith('/rupload/')) return res.end('{"success":true}');
      if (/^\/v26\.0\/C\d+\?/.test(req.url)) return res.end('{"status_code":"FINISHED"}');
      if (req.url.startsWith('/v26.0/42/content_publishing_limit')) return res.end('{"data":[{"quota_usage":1,"config":{"quota_total":100}}]}');
      if (req.method === 'POST' && req.url.endsWith('/42/media_publish')) return res.end('{"id":"M1"}');
      if (req.url.startsWith('/v26.0/M1?')) return res.end('{"id":"M1","permalink":"https://www.instagram.com/reel/x/"}');
      res.statusCode = 404;
      res.end('{}');
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  return { server, base, bodies };
}

async function reelPublisher(base, tag) {
  process.env.ASM_TEST_IG_GRAPH = base;
  process.env.ASM_TEST_IG_POLL_MS = '10';
  const { instagramPublish } = await import(`../src/publishing/instagram.js?${tag}=${Date.now()}`);
  delete process.env.ASM_TEST_IG_GRAPH;
  return instagramPublish;
}

function videoFile() {
  const file = path.join(paths.tmp, `ig-trial-${Date.now()}.mp4`);
  fs.mkdirSync(paths.tmp, { recursive: true });
  fs.writeFileSync(file, Buffer.alloc(5_000, 1));
  return file;
}

test('a Trial Reel container carries trial_params and leaves share_to_feed out; a normal Reel goes as before', async () => {
  const { server, base, bodies } = await mockGraph();
  const db = freshDb();
  try {
    const instagramPublish = await reelPublisher(base, 'trial');
    const settings = settingsFor(db);
    const common = { token: 'tok', userId: '42', version: 'v26.0', filePath: videoFile(), settings, onState: async () => {} };
    await instagramPublish({ ...common, meta: { caption: 'hi', isAiGenerated: false, trial: 'SS_PERFORMANCE' } });
    await instagramPublish({ ...common, meta: { caption: 'hi', isAiGenerated: false, trial: 'MANUAL' } });
    await instagramPublish({ ...common, meta: { caption: 'hi', isAiGenerated: false } });
    assert.deepEqual(JSON.parse(bodies[0].get('trial_params')), { graduation_strategy: 'SS_PERFORMANCE' });
    assert.equal(bodies[0].has('share_to_feed'), false, 'a trial goes to non-followers first: no feed share');
    assert.equal(bodies[0].get('media_type'), 'REELS');
    assert.deepEqual(JSON.parse(bodies[1].get('trial_params')), { graduation_strategy: 'MANUAL' });
    assert.equal(bodies[2].has('trial_params'), false);
    assert.equal(bodies[2].get('share_to_feed'), String(settings.publishing.instagram.shareToFeed));
  } finally {
    server.close();
    db.close();
  }
});

test('Instagram refusing a Trial Reel says so plainly, with its own words and the way out, and is not retried', async () => {
  const { server, base, bodies } = await mockGraph((body) => (body.has('trial_params') ? { message: 'Trial reels are not available for this account', type: 'OAuthException', code: 100 } : null));
  const db = freshDb();
  try {
    const instagramPublish = await reelPublisher(base, 'refused');
    const settings = settingsFor(db);
    await assert.rejects(
      instagramPublish({ token: 'tok', userId: '42', version: 'v26.0', filePath: videoFile(), settings, meta: { caption: 'hi', isAiGenerated: false, trial: 'MANUAL' }, onState: async () => {} }),
      (err) => /Instagram did not take this video as a Trial Reel/.test(err.message) && /not available for this account/.test(err.message)
        && err.retryable === false && /normal Reel/.test(err.hint) && err.details?.trialRefused === true,
    );
    assert.equal(bodies.length, 1, 'one try, no second container');
  } finally {
    server.close();
    db.close();
  }
});

/** What the publish of a Trial Reel throws when Instagram answers the container with this error. */
async function refusedBy(error, tag) {
  const { server, base, bodies } = await mockGraph(() => error);
  const db = freshDb();
  try {
    const instagramPublish = await reelPublisher(base, tag);
    const failed = await instagramPublish({ token: 'tok', userId: '42', version: 'v26.0', filePath: videoFile(), settings: settingsFor(db), meta: { caption: 'hi', isAiGenerated: false, trial: 'MANUAL' }, onState: async () => {} }).then(() => null, (err) => err);
    assert.equal(bodies.length, 1, 'one try');
    return failed;
  } finally {
    server.close();
    db.close();
  }
}

test('another final error of a Trial Reel is told as it is, and says nothing about the account', async () => {
  const caption = await refusedBy({ message: 'The caption is too long', type: 'OAuthException', code: 100, error_subcode: 2207010 }, 'caption');
  assert.match(caption.message, /^Instagram container creation failed: The caption is too long/);
  assert.match(caption.hint, /shorten it/);
  assert.equal(caption.details?.trialRefused, undefined);
  const others = ['Invalid parameter', '(#10) Application does not have permission for this action', 'Too many hashtags', 'Trial reels cannot have collaborators', 'This music is not available in trial reels', 'Trial reels are shown to non-followers first: remove the product tags'];
  for (const [i, message] of others.entries()) {
    const err = await refusedBy({ message, type: 'OAuthException', code: 100 }, `other${i}`);
    assert.equal(err.details?.trialRefused, undefined, message);
    assert.ok(err.message.includes(message) && !/as a Trial Reel/.test(err.message), err.message);
  }
});

test('the follower rule of Trial Reels is the account\'s own refusal, in Hindi or in English', async () => {
  const hindi = await refusedBy({ message: 'Invalid parameter', error_user_title: 'ट्रायल रील पर पर्याप्त फ़ॉलोअर नहीं हैं', error_user_msg: 'यह Instagram अकाउंट, ट्रायल रील बनाने के लिए ...', code: 100 }, 'hindi');
  const english = await refusedBy({ message: 'Invalid parameter', error_user_title: 'Not enough followers for trial reels', error_user_msg: 'This Instagram account cannot create trial reels yet.', code: 100 }, 'english');
  for (const err of [hindi, english]) {
    assert.equal(err.details?.trialRefused, true, err.message);
    assert.match(err.message, /did not take this video as a Trial Reel: .*enough followers for Trial Reels/i);
    assert.match(err.hint, /normal Reel/);
  }
});

test('Publish keeps the Trial Reel choice on the Instagram post; a change of mind starts a fresh container; a wrong value is refused', async () => {
  const db = freshDb();
  try {
    const settings = settingsFor(db, { publishing: { mode: 'publish_approved' } });
    const item = await approvedItem(db, settings);
    for (const platform of ['youtube', 'instagram']) saveAccount(db, platform, { status: 'connected' });
    assert.throws(() => schedulePublishing(db, settings, item.id, { platforms: ['instagram'], options: { instagram: { trial: 'SOMETIMES' } } }), /Trial Reel/);
    const [yt, ig] = schedulePublishing(db, settings, item.id, { platforms: ['youtube', 'instagram'], options: { instagram: { trial: 'MANUAL' } } });
    assert.equal(db.get('SELECT options_json FROM posts WHERE id = ?', yt).options_json, null, 'YouTube has no trial');
    assert.deepEqual(JSON.parse(db.get('SELECT options_json FROM posts WHERE id = ?', ig).options_json), { trial: 'MANUAL' });
    // It failed after its container was made; he publishes it again as a normal Reel: a fresh container.
    db.run("UPDATE posts SET state = 'failed', upload_session_json = ? WHERE id = ?", JSON.stringify({ containerId: 'C9', createdAt: new Date().toISOString() }), ig);
    schedulePublishing(db, settings, item.id, { platforms: ['instagram'] });
    let row = db.get('SELECT options_json, upload_session_json FROM posts WHERE id = ?', ig);
    assert.equal(row.options_json, null);
    const cleared = JSON.parse(row.upload_session_json);
    assert.equal(cleared.containerId, undefined, 'the trial container is never reused for a normal Reel');
    assert.equal(cleared.earlier.containerId, 'C9', 'it is kept only to be checked on Instagram before the new upload');
    // The same choice again resumes the container it made (never a second one).
    db.run("UPDATE posts SET state = 'failed', upload_session_json = ? WHERE id = ?", JSON.stringify({ containerId: 'C10', createdAt: new Date().toISOString() }), ig);
    schedulePublishing(db, settings, item.id, { platforms: ['instagram'] });
    row = db.get('SELECT upload_session_json FROM posts WHERE id = ?', ig);
    assert.equal(JSON.parse(row.upload_session_json).containerId, 'C10');
  } finally {
    db.close();
  }
});

test('a saved choice is used only when it is one of the two: anything else in a restored or edited row sends a normal Reel', () => {
  assert.equal(trialOf({ options_json: '{"trial":"MANUAL"}' }), 'MANUAL');
  assert.equal(trialOf({ options_json: '{"trial":"SS_PERFORMANCE"}' }), 'SS_PERFORMANCE');
  for (const bad of ['{"trial":"constructor"}', '{"trial":{"graduation_strategy":"X"}}', '{"trial":"manual"}', 'not json', null, '[]']) {
    assert.equal(trialOf({ options_json: bad }), null, String(bad));
  }
});
