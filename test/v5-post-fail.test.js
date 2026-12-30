// Post: a failed post says why, in plain words. The sentences on the left are the ones the publisher saves with a failed post
// (src/publishing/*.js). Pure model and view; made-up values only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { failOf, platformWords, safeWords } from '../public/v5/features/post/fail.model.js';
import { postStates } from '../public/v5/features/post/states.model.js';
import { statesView } from '../public/v5/features/post/states.view.js';

const TZ = 'Asia/Kolkata';
const NOW = Date.parse('2027-01-05T15:00:00.000Z'); // 8:30 pm there
const AT = '2027-01-05T13:00:00.000Z'; // 6:30 pm there
const row = (last_error, more = {}) => ({ id: 'p1', platform: 'youtube', state: 'failed', approval_id: 'a1', version_id: 'v1', mode: 'publish_approved', last_error, recovery_hint: 'See the job history; fix the cause and press Retry.', updated_at: AT, ...more });
const why = (message, more) => failOf(row(message, more), { tz: TZ, now: NOW });

const CASES = [
  ['signin', 'YouTube access expired', 'The YouTube sign-in ran out.', 'Connect again in Settings, under Accounts.', 'Connect again'],
  ['signin', 'Google token refresh failed (HTTP 400)', 'The YouTube sign-in ran out.', 'Connect again in Settings, under Accounts.', 'Connect again'],
  ['notConnected', 'YouTube is not connected (disconnected)', 'YouTube is not connected.', 'Connect it in Settings, under Accounts.', 'Connect YouTube'],
  ['permission', 'YouTube account does not have upload permission', 'The app is not allowed to post on YouTube.', 'Connect again in Settings, under Accounts, and allow posting.', 'Connect again'],
  ['limit', 'YouTube upload failed: quotaExceeded — The request cannot be completed because you have exceeded your quota.', 'YouTube\u2019s limit for posting is used up for today.', 'Try again tomorrow.', ''],
  ['busy', 'Instagram asked to wait (rate limit, code 4) during upload', 'YouTube asked the app to wait.', 'Try again in a few minutes.', ''],
  ['size', 'This video is 200 s long, longer than a YouTube Reel', 'The video is too long or too big for YouTube.', 'Make a shorter video in Edit, then check it and post it again.', ''],
  ['offline', 'Network error calling www.googleapis.com: ETIMEDOUT', 'The app could not reach YouTube.', 'Check the internet, then try again.', ''],
  ['links', 'Instagram container creation failed: The parameter video_url is required (Meta code 100); the temporary link for the video did not open (Cloudflare is not giving out new temporary links right now: too many were asked for (error 429))', 'The app got no temporary link to hand the video to YouTube.', 'Nothing was sent. Wait an hour or so, then try again.', ''],
  ['link', "Instagram could not download the file from the app's temporary link", 'YouTube could not fetch the video from this laptop.', 'Keep the laptop online and the app open, then try again.', ''],
  ['words', 'YouTube upload failed: invalidTitle — The request metadata specifies an invalid or empty video title.', 'YouTube refused the title or caption.', 'Change it under Caption below, then check the video and post it again. Sent as it is, it will fail again.', ''],
  ['twin', 'YouTube: another post of this video is already there, so nothing was sent.', 'Another post of this video is on YouTube, or may be, so nothing was sent.', 'Look at YouTube before you try again.', ''],
  ['own', "Cannot read properties of undefined (reading 'id')", 'The app hit a problem of its own while sending.', 'Try again once. If it fails again, upload it yourself.', ''],
];

test('each known cause has its own sentence, what helps, and a connect button only when signing in is the cause', () => {
  for (const [cause, message, say, help, connect] of CASES) {
    const got = why(message);
    assert.deepEqual([got.cause, got.say, got.help, got.connect], [cause, say, help, connect], message);
    assert.equal(got.when, 'It failed today at 6:30 pm.', message);
  }
});

test("an unknown refusal is the platform's own words, quoted", () => {
  const got = why('YouTube upload failed: forbiddenPrivacy — The privacy setting is not allowed for this channel.');
  assert.deepEqual([got.cause, got.say, got.help], ['said', 'YouTube said: "The privacy setting is not allowed for this channel."', '']);
  assert.equal(platformWords('Facebook could not take the Reel: Video spec problem'), 'Video spec problem');
  assert.equal(platformWords('Instagram upload failed: The media could not be read (Meta code 100/2207026)'), 'The media could not be read');
  assert.equal(why(null, { recovery_hint: 'YouTube could not process this upload (codec). Check YouTube Studio before retrying.' }).say, 'YouTube said: "codec"');
});

test("a sentence of the app's own is shown as it is, with today's place names, and is not put in the platform's mouth", () => {
  const got = why('Publishing mode is "Export only". Change it in Setup → Publishing.');
  assert.equal(got.cause, 'app');
  assert.doesNotMatch(got.say, /YouTube said|Setup →/);
  assert.match(got.say, /Export only/);
});

test('nothing known: the app says the platform gave no reason', () => {
  for (const nothing of [null, '', '   ']) {
    const got = why(nothing);
    assert.deepEqual([got.cause, got.say, got.help, got.connect], ['none', 'YouTube gave no reason.', '', '']);
  }
});

test('no token, address, file path or stack reaches the screen, and a long quote is cut at 200 letters', () => {
  const token = ['ya29', `A0${'Example'.repeat(4)}1234`].join('.'); // built here: nothing in the file looks like a key
  const said = safeWords(`bad request https://example.com/v?access_token=${token} key=${'Example'.repeat(2)}123456 Bearer ${token} at D:\\work\\someone\\My Videos\\a.mp4\n    at send (file:///x.js:1:1)`);
  assert.doesNotMatch(said, /ya29|Example1|https?:|D:\\|someone|My Videos|\bat send\b/);
  assert.doesNotMatch(why(`YouTube upload failed: x — token ${token} was refused`).say, /ya29/);
  const long = safeWords('word '.repeat(100));
  assert.ok(long.length <= 201 && long.endsWith('\u2026'), String(long.length));
  assert.equal(safeWords('<html><body>502 Bad Gateway</body></html>'), '502 Bad Gateway');
});

const panel = (post, more = {}) => {
  const states = postStates({ posts: [post], approvals: [{ id: 'a1', version_id: 'v1' }], versionId: 'v1', currentApprovalId: 'a1', itemState: 'failed', tz: TZ, now: NOW, ...more });
  const after = { state: { phase: 'idle' }, phone: false, limited: [], canExport: true, manual: [], tz: TZ, contentId: 'c1', live: {} };
  return { states, markup: String(statesView(states, after)) };
};

test('the row says why, then one button; the other buttons wait under More', () => {
  const { markup } = panel(row('Network error calling YouTube'));
  assert.match(markup, /The app could not reach YouTube\./);
  assert.match(markup, /It failed today at 6:30 pm\./);
  assert.doesNotMatch(markup, /Choose a time below and post it again/);
  assert.match(markup, /<button type="button" class="btn sm k pa-btn" data-after="tryAgain"[^>]*>Try again<\/button>\s*<details class="pa-more" data-key="youtube">\s*<summary>More<\/summary>/);
  const more = markup.slice(markup.indexOf('<details class="pa-more"'), markup.indexOf('</details>'));
  for (const kind of ['postedMyself', 'checkPlatform', 'cancelPost']) assert.match(more, new RegExp(`data-after="${kind}"`), kind);
  assert.doesNotMatch(more, /data-after="tryAgain"/);
});

test('when signing in is the cause the one button connects again, until he has connected since', () => {
  const post = row('YouTube access expired');
  const before = panel(post, { accounts: { youtube: { status: 'expired', connected_at: '2026-12-01T00:00:00.000Z' } } }).markup;
  assert.match(before, /<a class="btn sm k pa-btn" href="#\/settings\/accounts">Connect again<\/a>/);
  assert.ok(before.indexOf('data-after="tryAgain"') > before.indexOf('<details class="pa-more"'), 'Try again waits under More');
  const since = panel(post, { accounts: { youtube: { status: 'connected', connected_at: '2027-01-05T14:00:00.000Z' } } }).markup;
  assert.doesNotMatch(since, />Connect again</);
  assert.match(since, /class="btn sm k pa-btn" data-after="tryAgain"/);
});
