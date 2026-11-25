// A Facebook post request went out and no post id came back. A later Publish looks for the post on the Page and takes
// it when it is there. When it is not found, or the Page cannot be searched, nothing is sent: the search can miss a post
// that exists, and a second /feed would put it on the Page twice.
import test, { after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { approvedWorld, fakeFacebook, networkError, onPage, reply, timeout } from './fb-post-helpers.js';
import { paths } from '../src/config.js';
import { facebookPublishPhotos } from '../src/publishing/facebook.js';
import { publishImagePostAll, publishImagePostFacebook } from '../src/imageposts/jobs.js';
import { setFbState } from '../src/imageposts/store.js';
import { publishAttention } from '../src/imageposts/publish-status.js';

const fb = fakeFacebook();
after(() => fb.restore());
beforeEach(() => fb.reset());

fs.mkdirSync(paths.media, { recursive: true });
const picture = path.join(paths.media, 'one.jpg');
fs.writeFileSync(picture, 'jpg');

const CAPTION = 'Caption';
const SENT = Object.freeze({ photoIds: ['801'], postSent: true, sentAt: new Date(Date.now() - 60_000).toISOString() });
const OPEN_PAGE = /Check your Facebook Page: open it and look for the post\. If it is there, mark it as posted\. If it is not there, use "Send to Facebook again"\./;

async function again(extra = {}) {
  const states = [];
  const run = facebookPublishPhotos({ token: 't', pageId: '111', version: 'v26.0', files: [picture], caption: CAPTION, state: SENT, onState: async (s) => { states.push(s); }, ...extra });
  const outcome = await run.then((value) => ({ value }), (error) => ({ error }));
  return { ...outcome, states };
}

const NOTHING_FOUND = [
  ['an empty list', reply(200, { data: [] })],
  ['only other posts', onPage('Something else')],
  ['only an older post with the same text', onPage(CAPTION, '111_1', new Date(Date.now() - 48 * 3600_000))],
  ['a refused search', reply(400, { error: { message: 'no permission', code: 200 } })],
  ['an expired token', reply(401, { error: { message: 'expired', code: 190 } })],
  ['a search that fails on the server', reply(500, {})],
  ['a search that times out', timeout()],
  ['a search with no connection', networkError('ENOTFOUND')],
  ['a search answer that is not JSON', reply(200, 'OK')],
  ['a matching post with an id that is not a post id', onPage(CAPTION, 'not-an-id')],
];

for (const [name, answer] of NOTHING_FOUND) {
  test(`sent but unconfirmed, ${name}: nothing is sent and he is told to open the Page`, async () => {
    fb.script.search = answer;
    const r = await again();
    assert.equal(fb.count('feed'), 0, 'never a second /feed');
    assert.equal(fb.count('search'), 1);
    assert.equal(r.error?.details?.uncertain, true);
    assert.equal(r.error.retryable, false);
    assert.match(r.error.message, /^Facebook /);
    assert.match(r.error.message, OPEN_PAGE);
    assert.deepEqual(r.states, [], 'the saved record is not changed');
  });
}

test('sent but unconfirmed, the post is on the Page: it is taken, nothing is sent', async () => {
  fb.script.search = onPage(CAPTION);
  const r = await again();
  assert.equal(r.value.postId, '111_555');
  assert.equal(r.states.at(-1).postId, '111_555');
  assert.equal(fb.count('feed'), 0);
});

test('a record saved without the send time is searched over the last day and is not sent again either', async () => {
  const legacy = { photoIds: ['801'], postSent: true };
  fb.script.search = onPage(CAPTION, '111_555', new Date(Date.now() - 3600_000));
  assert.equal((await again({ state: legacy })).value.postId, '111_555');
  fb.script.search = reply(200, { data: [] });
  assert.equal((await again({ state: legacy })).error.details.uncertain, true);
  assert.equal(fb.count('feed'), 0);
});

test('job: a timed-out post is never sent again by Publish; the post shows "not confirmed" with the way out', async () => {
  const w = await approvedWorld('fb-unconfirmed-job');
  fb.script.feed = timeout();
  await assert.rejects(publishImagePostFacebook(w.base), /timeout/);
  for (let press = 0; press < 2; press += 1) await assert.rejects(publishImagePostFacebook(w.base), OPEN_PAGE);
  assert.equal(fb.count('feed'), 1);
  assert.equal(fb.count('search'), 2);
  const post = w.get();
  assert.equal(post.state, 'approved', 'unlocked, so it can be marked as posted');
  assert.equal(post.fbState.postSent, true);
  assert.equal(post.fbState.failure.check, true);
  assert.match(post.lastError, OPEN_PAGE);
  const attention = publishAttention(post);
  assert.deepEqual(attention.unconfirmed, ['facebook']);
  assert.match(attention.notes.facebook, OPEN_PAGE);
  w.db.close();
});

test('publish-all does not send an unconfirmed Facebook post again', async () => {
  const w = await approvedWorld('fb-unconfirmed-all');
  setFbState(w.db, w.post.id, { photoIds: ['1', '2', '3', '4'], postSent: true, sentAt: SENT.sentAt });
  const { platforms, fb: job } = publishImagePostAll(w.db, w.settings, w.post.id);
  assert.deepEqual(platforms, ['facebook']);
  assert.deepEqual(job.payload, { postId: w.post.id });
  await assert.rejects(publishImagePostFacebook(w.base), OPEN_PAGE);
  assert.equal(fb.count('feed'), 0);
  w.db.close();
});
