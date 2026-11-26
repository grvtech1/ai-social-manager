// The one request that makes a Facebook picture post (POST /{page}/feed). Only a certain "no" takes the "sent" record
// back, so the next Publish sends the post; any other end keeps it, because Facebook may have made the post.
import test, { after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { approvedWorld, fakeFacebook, networkError, reply, timeout } from './fb-post-helpers.js';
import { paths } from '../src/config.js';
import { facebookPublishPhotos } from '../src/publishing/facebook.js';
import { publishImagePostFacebook } from '../src/imageposts/jobs.js';
import { publishAttention } from '../src/imageposts/publish-status.js';
import { AppError } from '../src/core/errors.js';
import { withJobContext } from '../src/core/job-context.js';

const fb = fakeFacebook();
after(() => fb.restore());
beforeEach(() => fb.reset());

fs.mkdirSync(paths.media, { recursive: true });
const picture = path.join(paths.media, 'one.jpg');
fs.writeFileSync(picture, 'jpg');

/** One attempt that sends /feed; `saved` is what a restart would read back. */
async function attempt(extra = {}) {
  const states = [];
  const run = facebookPublishPhotos({ token: 't', pageId: '111', version: 'v26.0', files: [picture], caption: 'Caption', state: { photoIds: ['801'] }, onState: async (s) => { states.push(s); }, ...extra });
  const outcome = await run.then((value) => ({ value }), (error) => ({ error }));
  return { ...outcome, states, saved: states.at(-1) ?? null };
}

const graphRefusal = (status, error) => reply(status, { error: { message: 'Facebook says no', ...error } });

const NOT_MADE = [
  ['the connection was refused', networkError('ECONNREFUSED')],
  ['the address could not be looked up', networkError('ENOTFOUND')],
  ['400 invalid parameter', graphRefusal(400, { code: 100 })],
  ['401 expired token', graphRefusal(401, { code: 190 })],
  ['403 missing permission', graphRefusal(403, { code: 200 })],
  ['429 rate limit that is not marked transient', graphRefusal(429, { code: 4 })],
];

for (const [name, answer] of NOT_MADE) {
  test(`Facebook did not make the post (${name}): the sent record is taken back before the error`, async () => {
    fb.script.feed = answer;
    const r = await attempt();
    assert.ok(r.error, 'the attempt still fails');
    assert.equal(fb.count('feed'), 1);
    assert.equal(r.states[0].postSent, true, 'recorded before the request');
    assert.ok(r.states[0].sentAt);
    assert.deepEqual(r.saved, { photoIds: ['801'] }, 'no postSent, no sentAt; the pictures are kept');
  });
}

const UNKNOWN = [
  ['a timeout', timeout()],
  ['a dropped connection', networkError('ECONNRESET')],
  ['a closed socket', networkError('UND_ERR_SOCKET')],
  ['a crash inside the request', () => { throw new Error('boom'); }],
  ['500 with a Graph error', graphRefusal(500, { code: 100 })],
  ['502 that is not JSON', reply(502, '<html>bad gateway</html>')],
  ['400 that is not JSON', reply(400, '<html>bad request</html>')],
  ['400 without a Graph error', reply(400, { message: 'no' })],
  ['400 with an error that has no code', graphRefusal(400, {})],
  ['400 marked transient', graphRefusal(400, { code: 100, is_transient: true })],
  ['400 code 1 (unknown error)', graphRefusal(400, { code: 1 })],
  ['400 code 2 (service error)', graphRefusal(400, { code: 2 })],
  ['400 code -1 (unexpected error)', graphRefusal(400, { code: -1 })],
  ['400 code 506 (duplicate post: one with this text exists)', graphRefusal(400, { code: 506 })],
  ['408 request timeout', graphRefusal(408, { code: 100 })],
  ['200 with a Graph error', graphRefusal(200, { code: 100 })],
  ['200 without an id', reply(200, {})],
  ['200 that is not JSON', reply(200, 'OK')],
  ['200 with an id that is not a post id', reply(200, { id: '../me' })],
];

for (const [name, answer] of UNKNOWN) {
  test(`Facebook may have made the post (${name}): the sent record stays`, async () => {
    fb.script.feed = answer;
    const r = await attempt();
    assert.ok(r.error);
    assert.equal(fb.count('feed'), 1);
    assert.equal(r.saved.postSent, true);
    assert.ok(r.saved.sentAt);
    assert.equal(r.saved.postId, undefined);
  });
}

test('a stop while the request is in flight keeps the sent record', async () => {
  const stop = new AbortController();
  const scope = { signal: stop.signal, active: true, ownsLease: () => true };
  fb.script.feed = () => { const reason = new AppError('publishing_stopped', 'Stopped'); stop.abort(reason); throw reason; };
  const r = await withJobContext(scope, () => attempt());
  assert.ok(r.error);
  assert.equal(r.saved.postSent, true);
});

test('if the record cannot be taken back, it stays (the next Publish does not send)', async () => {
  fb.script.feed = graphRefusal(400, { code: 100 });
  let writes = 0;
  let saved = null;
  const r = await attempt({ onState: async (s) => { writes += 1; if (writes > 1) throw new Error('disk full'); saved = s; } });
  assert.match(r.error.message, /disk full/);
  assert.equal(saved.postSent, true);
});

test('job: a refused post unlocks the post, shows no "not confirmed", and the next Publish sends it', async () => {
  const w = await approvedWorld('fb-refused-job');
  fb.script.feed = graphRefusal(400, { code: 100 });
  await assert.rejects(publishImagePostFacebook(w.base), /Facebook post failed: Facebook says no/);
  const failed = w.get();
  assert.equal(failed.state, 'approved');
  assert.equal(failed.fbState.postSent, undefined);
  assert.equal(failed.fbState.sentAt, undefined);
  assert.equal(failed.fbState.photoIds.length, 4);
  assert.deepEqual(publishAttention(failed).unconfirmed, []);

  delete fb.script.feed;
  const res = await publishImagePostFacebook(w.base);
  assert.equal(res.postId, '111_222');
  assert.equal(fb.count('feed'), 2);
  assert.equal(fb.count('search'), 0, 'nothing was in doubt, so nothing to look for');
  assert.ok(w.get().fbPostedAt);
  w.db.close();
});
