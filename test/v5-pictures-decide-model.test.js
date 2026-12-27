// UI3 step 9 (S2): what he can do with a post and its ONE main button, for every state. Pure: the detail of GET /api/image-posts/:id in, the choices out.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rowsOf } from '../public/v5/features/pictures/picture.rows.model.js';
import { callFor, decide, markChoice } from '../public/v5/features/pictures/picture.decide.model.js';
import { pictureModel } from '../public/v5/features/pictures/picture.model.js';

const files = (n) => Array.from({ length: n }, (_, i) => ({ n: i + 1, jpg: `/files/p/ip_d/${i + 1}.jpg` }));
const detail = (over = {}) => ({
  id: 'ip_d', title: 'Post', state: 'review', spec: { format: 'carousel', slides: [{}, {}, {}] }, slideFiles: files(3), slideText: [], caption: 'c', renderIssues: [], job: null,
  igUrl: null, fbUrl: null, ytUrl: null, igPostedAt: null, fbPostedAt: null, ytPostedAt: null, facebookSendAgain: null,
  instagram: { ready: true, missing: [] }, facebook: { ready: true, missing: [] }, publishStatus: 'none', publishLive: [], publishMissing: [], publishUnconfirmed: [], publishNotes: {}, ...over,
});
const choose = (over = {}, opts = {}) => { const d = detail(over); return decide(d, pictureModel(d), opts); };
const NOT_CONNECTED = 'Your Facebook Page is not connected (Publishing → Facebook → Paste a token)';

test('Your turn: the one main button is Approve, and Reject is the other way', () => {
  const c = choose();
  assert.equal(c.step, 'review');
  assert.deepEqual({ key: c.main.key, label: c.main.label, disabled: c.main.disabled }, { key: 'approve', label: 'Approve this version', disabled: false });
  assert.equal(c.reject, true);
  assert.equal(c.rows, null, 'no platform rows before it is approved');
  assert.match(c.sentence, /approve this version/i);
});

test('Your turn with no pictures: Approve is grey and says why; with a job running it waits', () => {
  const none = choose({ slideFiles: [] });
  assert.equal(none.main.disabled, true);
  assert.equal(none.main.reason, 'This post has no pictures yet.');
  const busy = choose({ job: { type: 'imagepost.make', status: 'running' } });
  assert.equal(busy.step, 'making');
  assert.deepEqual([busy.main.key, busy.main.disabled], ['approve', true], 'Approve waits, grey, while the pictures are drawn');
  assert.equal(busy.reject, false);
});

test('being drawn: nothing to press but a grey Approve that says wait, and the sentence says the page updates by itself', () => {
  const c = choose({ state: 'generating', slideFiles: [], job: { type: 'imagepost.make', status: 'queued' } });
  assert.deepEqual([c.step, c.main.disabled, c.reject], ['making', true, false]);
  assert.match(c.sentence, /updates by itself/);
  const stopped = choose({ state: 'generating', slideFiles: [], job: null });
  assert.equal(stopped.step, 'drawingStopped');
  assert.deepEqual([stopped.main.key, stopped.main.disabled], ['redraw', false], 'the way out: his words are drawn again');
});

test('Approved with both places ready: one main button, Post to Instagram and Facebook, one call for both', () => {
  const c = choose({ state: 'approved' });
  assert.equal(c.step, 'approved');
  assert.deepEqual({ key: c.main.key, label: c.main.label, disabled: c.main.disabled }, { key: 'post', label: 'Post to Instagram and Facebook', disabled: false });
  assert.deepEqual(c.main.platforms, ['instagram', 'facebook']);
  assert.equal(callFor(c.main.platforms), 'postBoth');
  assert.equal(c.reject, true);
});

test('Approved: a place switched off is not posted to; one place alone has its own call', () => {
  const c = choose({ state: 'approved' }, { off: ['facebook'] });
  assert.equal(c.main.label, 'Post to Instagram');
  assert.deepEqual(c.main.platforms, ['instagram']);
  assert.equal(callFor(['instagram']), 'postInstagram');
  assert.equal(callFor(['facebook']), 'postFacebook');
  const none = choose({ state: 'approved' }, { off: ['facebook', 'instagram'] });
  assert.equal(none.main.disabled, true);
  assert.equal(none.main.reason, 'Turn on a place to post to.');
  assert.equal(callFor([]), null);
});

test('Approved with a place not ready: it is off with the server\u2019s own first missing line, and only the ready one is posted', () => {
  const c = choose({ state: 'approved', facebook: { ready: false, missing: [NOT_CONNECTED, 'second line'] } });
  const fb = c.rows.find((r) => r.key === 'facebook');
  assert.equal(fb.canPost, false);
  assert.equal(fb.on, false);
  assert.equal(fb.reason, NOT_CONNECTED, 'missing[0], word for word');
  assert.equal(c.main.label, 'Post to Instagram');
});

test('Approved with nothing ready: the main button is grey and its reason is the first place\u2019s missing[0]', () => {
  const c = choose({ state: 'approved', instagram: { ready: false, missing: ['Instagram is not connected', 'x'] }, facebook: { ready: false, missing: [NOT_CONNECTED] } });
  assert.equal(c.main.disabled, true);
  assert.equal(c.main.label, 'Post');
  assert.equal(c.main.reason, 'Instagram is not connected');
  assert.equal(c.rows.find((r) => r.key === 'facebook').reason, NOT_CONNECTED);
  assert.match(c.sentence, /cannot be posted from here yet/);
});

test('a single picture cannot go to Instagram or Facebook: both places say the server\u2019s own sentence, and the one button saves the picture', () => {
  const single = { state: 'approved', spec: { format: 'single', slides: [{}] }, slideFiles: files(1) };
  const c = choose({ ...single, undoSteps: 0 });
  assert.deepEqual(c.rows.map((r) => [r.key, r.canPost, r.on]), [['instagram', false, false], ['facebook', false, false]]);
  for (const r of c.rows) assert.match(r.reason, /not a carousel/);
  assert.deepEqual([c.main.key, c.main.disabled, c.main.reason], ['export', false, null]);
  const off = choose(single); // the design tools off: saving the picture needs them
  for (const r of off.rows) assert.match(r.reason, /not a carousel/);
  assert.deepEqual([off.main, off.toolsOff, c.toolsOff], [null, true, false]); // nothing grey: the bar says why in the button's place
  assert.equal(rowsOf(detail({ slideFiles: files(1), spec: { slides: [{}] } }))[0].canPost, false);
});

test('a platform that may already show the post is never offered again with the plain button', () => {
  const c = choose({ state: 'approved', publishUnconfirmed: ['facebook'], publishMissing: ['facebook'], facebookSendAgain: { sentAt: '2026-12-25T10:00:00Z' } });
  const fb = c.rows.find((r) => r.key === 'facebook');
  assert.equal(fb.canPost, false);
  assert.match(fb.reason, /Not confirmed: open your Facebook profile before you publish again/);
  assert.equal(c.main.label, 'Post to Instagram');
  assert.deepEqual(c.again, { sentAt: '2026-12-25T10:00:00Z' });
  const ig = choose({ state: 'approved', publishUnconfirmed: ['instagram'], publishMissing: ['instagram'] });
  assert.equal(ig.rows.find((r) => r.key === 'instagram').canPost, false);
  assert.equal(ig.again, null, 'only Facebook has a way to send again');
});

test('Posting now: the post waits for the job, nothing is offered', () => {
  const c = choose({ state: 'publishing', job: { type: 'imagepost.publish', status: 'running' } });
  assert.equal(c.step, 'publishing');
  assert.equal(c.main, null);
  assert.equal(c.reject, false);
  assert.equal(c.again, null);
});

test('Posting stopped without a job: look at the profile first; the unconfirmed place is not posted blindly', () => {
  const c = choose({ state: 'publishing', job: null, publishUnconfirmed: ['instagram'], publishMissing: ['instagram'], facebook: { ready: false, missing: ['x'] } });
  assert.equal(c.step, 'publishingStopped');
  assert.equal(c.main.disabled, true);
});

test('Partly posted: it says which place is left, and the main button posts only that one', () => {
  const c = choose({ state: 'published', igPostedAt: '2026-12-25T09:00:00Z', igUrl: 'https://www.instagram.com/p/x/', publishStatus: 'partial', publishLive: ['instagram'], publishMissing: ['facebook'] });
  assert.equal(c.step, 'partly');
  assert.equal(c.sentence, 'Instagram is posted. Facebook is left.');
  assert.deepEqual(c.main.platforms, ['facebook']);
  assert.equal(c.main.label, 'Post to Facebook');
  assert.equal(c.reject, false, 'a post that is already live is not rejected');
  const ig = c.rows.find((r) => r.key === 'instagram');
  assert.deepEqual([ig.posted, ig.url, ig.canPost], [true, 'https://www.instagram.com/p/x/', false]);
});

test('Posted everywhere: read only, no main button, the links stay', () => {
  const c = choose({ state: 'published', igPostedAt: 'x', fbPostedAt: 'y', igUrl: 'https://i.example/p', fbUrl: 'https://f.example/p', publishStatus: 'live', publishLive: ['instagram', 'facebook'] });
  assert.equal(c.step, 'posted');
  assert.equal(c.main, null);
  assert.equal(c.reject, false);
  assert.equal(c.rows.every((r) => r.posted), true);
  assert.deepEqual(c.markable, ['youtube']);
});

test('Failed, rejected and an unknown state: words, no way to approve or post; only a failed one has a main button, the way out', () => {
  for (const [state, step] of [['failed', 'failed'], ['rejected', 'rejected'], ['parked_for_legal', 'other']]) {
    const c = choose({ state });
    assert.equal(c.step, step);
    assert.equal(c.main?.key ?? null, state === 'failed' ? 'redraw' : null, state);
    assert.equal(c.reject, false, state);
    assert.deepEqual(c.markable, [], state);
  }
  assert.match(choose({ state: 'parked_for_legal' }).sentence, /"parked_for_legal"/);
});

test('"I posted it myself" is offered for the places not yet posted, only once the post is approved', () => {
  assert.deepEqual(choose({ state: 'approved' }).markable, ['instagram', 'facebook', 'youtube']);
  assert.deepEqual(choose({ state: 'published', igPostedAt: 'x' }).markable, ['facebook', 'youtube'], 'a place that is posted is not offered');
  assert.deepEqual(choose({ state: 'review' }).markable, []);
});

test('a lost reply holds everything: no main button, no reject, no send-again, no marking until the page is opened again', () => {
  const c = choose({ state: 'approved', publishUnconfirmed: ['facebook'], publishMissing: ['facebook'], facebookSendAgain: { sentAt: 'x' } }, { held: 'We could not confirm the result.' });
  assert.equal(c.main.disabled, true);
  assert.equal(c.main.reason, 'We could not confirm the result.');
  assert.deepEqual([c.reject, c.again, c.markable], [false, null, []]);
});

test('while a press is on its way the main button shows the work and is off', () => {
  assert.deepEqual([choose({}, { busy: 'approve' }).main.disabled, choose({}, { busy: 'approve' }).main.label], [true, 'Approving…']);
  assert.deepEqual([choose({ state: 'approved' }, { busy: 'post' }).main.disabled, choose({ state: 'approved' }, { busy: 'post' }).main.label], [true, 'Sending…']);
});

test('marking as posted: a place from the list, and a link that is https or nothing', () => {
  const ok = markChoice({ platform: 'instagram', url: ' https://www.instagram.com/p/x/ ' }, ['instagram', 'youtube']);
  assert.deepEqual(ok, { ok: true, platform: 'instagram', url: 'https://www.instagram.com/p/x/' });
  assert.deepEqual(markChoice({ platform: 'youtube', url: '' }, ['youtube']), { ok: true, platform: 'youtube', url: '' });
  assert.equal(markChoice({ platform: 'youtube', url: 'http://x.example' }, ['youtube']).error, 'The link must be a web address that starts with https.');
  assert.equal(markChoice({ platform: 'youtube', url: 'javascript:alert(1)' }, ['youtube']).ok, false);
  assert.equal(markChoice({ platform: '', url: '' }, ['youtube']).error, 'Pick a place first.');
  assert.equal(markChoice({ platform: 'facebook', url: '' }, ['youtube']).ok, false, 'a place that is not on offer is refused');
});

test('a post with pictures but no saved text (no spec): Approve and every place are grey with one plain reason, never offered', () => {
  const approve = choose({ spec: null });
  assert.equal(approve.main.key, 'approve');
  assert.equal(approve.main.disabled, true);
  assert.match(approve.main.reason, /no saved text/i);
  const rows = rowsOf(detail({ state: 'approved', spec: null }));
  assert.deepEqual(rows.map((r) => r.canPost), [false, false]);
  assert.match(rows[0].reason, /no saved text/i);
  const post = choose({ state: 'approved', spec: null });
  assert.equal(post.main.disabled, true);
  assert.match(post.main.reason, /no saved text/i);
  assert.deepEqual(post.main.platforms, []);
});

test('Approve is off with the reason while text is not saved yet, while a conflict is open, and a draw running is its own waiting step', () => {
  assert.equal(choose({}, { blocked: 'Wait for Saved.' }).main.disabled, true);
  assert.equal(choose({}, { blocked: 'Wait for Saved.' }).main.reason, 'Wait for Saved.');
  assert.equal(choose({}, { blocked: '' }).main.disabled, false);
  const drawing = choose({ state: 'generating', job: { type: 'imagepost.make', status: 'running' } }, { blocked: '' });
  assert.equal(drawing.step, 'making');
  assert.equal(drawing.main.key, 'approve');
  assert.equal(drawing.main.disabled, true);
  assert.match(drawing.main.reason, /drawn/i);
  assert.equal(drawing.reject, false);
});

test('a paused draw or post says that it waits and why, not that the app is working', () => {
  const draw = choose({ state: 'generating', slideFiles: [], job: { type: 'imagepost.make', status: 'paused' } });
  assert.match(draw.sentence, /paused/i);
  assert.match(draw.sentence, /limit|emergency stop/i);
  assert.doesNotMatch(draw.sentence, /is drawing the pictures/i);
  const post = choose({ state: 'approved', job: { type: 'imagepost.publish', status: 'paused' } });
  assert.equal(post.step, 'publishing');
  assert.match(post.sentence, /paused/i);
});

const OFF = 'Posting from the app is off. Turn it on in Settings, under Posting rules, in the card called When and where: set "How videos go out" to "Post after I approve".';

test('both places stuck for the same reason: the bar says it once (no "see below"), and the places do not repeat it', () => {
  const c = choose({ state: 'approved', instagram: { ready: false, missing: [OFF, 'x'] }, facebook: { ready: false, missing: [OFF] } });
  assert.equal(c.shared, OFF);
  assert.equal(c.main.reason, OFF);
  assert.equal(c.sentence, 'Approved. It cannot be posted from here yet.');
  assert.doesNotMatch(c.sentence, /below/i);
});

test('the places stuck for different reasons: no shared reason, and the sentence points at the places, which do say why', () => {
  const c = choose({ state: 'approved', instagram: { ready: false, missing: ['Instagram is not connected'] }, facebook: { ready: false, missing: [NOT_CONNECTED] } });
  assert.equal(c.shared, null);
  assert.equal(c.sentence, 'Approved. It cannot be posted from here yet. Each place below says why.');
});

test('one place ready: nothing is shared and the sentence is the usual one', () => {
  const c = choose({ state: 'approved', instagram: { ready: true, missing: [] }, facebook: { ready: false, missing: [OFF] } });
  assert.equal(c.shared, null);
  assert.equal(c.sentence, 'Approved. Choose where it goes, then post it.');
});
