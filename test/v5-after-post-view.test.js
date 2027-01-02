// UI3 D1a: the "Your posts" panel with the after-Post buttons. Pure: entries and the flow's state in, markup out (core/html.js escapes every value).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { postStates } from '../public/v5/features/post/states.model.js';
import { statesView } from '../public/v5/features/post/states.view.js';
import { afterPost } from '../public/v5/strings/en.after-post.js';
import { TZ, NOW } from './v5-after-post-standin.mjs';

const post = (over = {}) => ({ id: 'p1', platform: 'youtube', state: 'failed', version_id: 'v2', approval_id: 'a1', scheduled_at: '2026-12-10T11:00:00Z', ...over });
const OK = Object.freeze({ id: 'a1', revoked_at: null, revoked_reason: null });
const entries = (rows, over = {}) => postStates({ posts: rows, approvals: [OK], versionId: 'v2', currentApprovalId: 'a1', tz: TZ, now: NOW, ...over });
const IDLE = Object.freeze({ step: null, action: null, busy: false, error: '', failed: null, input: Object.freeze({ date: '', time: '', url: '' }), field: '', nudge: false, done: '', folder: '', focus: '', opener: null });
const after = (state = {}, extra = {}) => ({ state: { ...IDLE, ...state }, phone: false, limited: [], canExport: false, ...extra });
const draw = (rows, a = after(), over) => String(statesView(entries(rows, over), a));
const buttons = (markup) => [...markup.matchAll(/<button [^>]*data-after="([^"]+)"[^>]*>([^<]*)<\/button>/g)].map(([, kind, label]) => [kind, label]);

test('without the after-Post state the panel is exactly what it was: words and lines, no buttons', () => {
  const markup = String(statesView(entries([post()])));
  assert.match(markup, /Failed/);
  assert.doesNotMatch(markup, /data-after/);
});

test('each state gets its own buttons, named in plain words', () => {
  const labels = (rows, over) => buttons(draw(rows, after(), over)).map(([, label]) => label);
  assert.deepEqual(labels([post({ state: 'scheduled' })]), ['Change time', 'Cancel this post']);
  assert.deepEqual(labels([post({ state: 'failed' })]), ['Try again', 'I posted it myself', 'Check the platform', 'Cancel this post']);
  assert.deepEqual(labels([post({ state: 'missed' })]), ['Choose a new time', 'Try again', 'I posted it myself', 'Cancel this post']);
  assert.deepEqual(labels([post({ state: 'needs_reconciliation', needsManualCheck: true })]), ['I posted it myself', 'Try again', 'Check the platform']);
  assert.deepEqual(labels([post({ state: 'needs_reconciliation', needsManualCheck: true, retryBlocked: true })]), ['I posted it myself', 'Not on my account', 'Check the platform']);
  assert.deepEqual(labels([post({ state: 'scheduled' })], { approvals: [{ id: 'a1', revoked_at: '2026-12-07T00:00:00Z', revoked_reason: 'x' }], currentApprovalId: 'a2' }), ['Cancel this post']);
  assert.deepEqual(labels([post({ state: 'published' })]), []);
  assert.deepEqual(labels([post({ state: 'something_new' })]), []);
  assert.deepEqual(labels([post({ state: 'cancelled' })]), []);
});

test('a button names its post (kind and platform) so the page can find the action again', () => {
  const markup = draw([post({ platform: 'instagram', state: 'missed' })]);
  assert.match(markup, /<button type="button" class="btn sm pa-btn" data-after="chooseTime" data-key="instagram">Choose a new time<\/button>/);
  assert.match(markup, /<button type="button" class="btn sm pa-btn" data-after="tryAgain" data-key="instagram">Try again<\/button>/);
});

test('Export for a manual upload sits under the rows when it is offered, and not otherwise', () => {
  assert.doesNotMatch(draw([post()]), /Export for a manual upload/);
  const markup = draw([post()], after({}, { canExport: true }));
  assert.match(markup, /<button type="button" class="btn sm pa-btn" data-after="export">Export for a manual upload<\/button>/);
  assert.ok(markup.indexOf('data-after="export"') > markup.lastIndexOf('class="pl"'));
});

test('after an export: the folder name is plain text, nothing says posted, and there is no link and no path', () => {
  const markup = draw([post()], after({ folder: '2026-12-07_demo_v2', done: afterPost.export.done }, { canExport: true }));
  assert.match(markup, /<code class="pa-folder">2026-12-07_demo_v2<\/code>/);
  assert.match(markup, /Nothing was posted/);
  assert.doesNotMatch(markup, /file:|href="(?!#)|<a |download|[A-Za-z]:\\|\/files\//); // the only href is the logo sprite's own
});

test('the question before an action: its title names the platform, its words say what it does, Cancel comes first', () => {
  const posted = draw([post({ state: 'needs_reconciliation', needsManualCheck: true })], after({ step: 'confirm', action: { kind: 'postedMyself', postId: 'p1', key: 'youtube' }, opener: { kind: 'postedMyself', key: 'youtube' }, focus: 'confirm' }));
  assert.match(posted, /Did you post it on YouTube yourself\?/);
  assert.match(posted, /The app will stop trying to post it and mark it as posted\. Only do this if it really is on YouTube\./);
  assert.match(posted, /<label class="fl" for="after-url">Link to your post<\/label><input class="in" id="after-url" type="url"/);
  const acts = posted.slice(posted.indexOf('class="acts"'));
  assert.deepEqual(buttons(acts), [['no', 'Cancel'], ['go', 'Yes, mark it as posted']]);
  const cancel = draw([post({ state: 'scheduled' })], after({ step: 'confirm', action: { kind: 'cancelPost', postId: 'p1', key: 'youtube' }, focus: 'confirm' }), { approvals: [{ id: 'a1', revoked_at: '2026-12-07T00:00:00Z', revoked_reason: 'x' }], currentApprovalId: 'a2' });
  assert.match(cancel, /Cancel this YouTube post\?/);
  assert.match(cancel, /It will not go out on YouTube\. The video itself is not deleted\./);
  assert.deepEqual(buttons(cancel.slice(cancel.indexOf('class="acts"'))), [['no', 'Keep it'], ['go', 'Cancel this post']]);
  const mine = draw([post({ state: 'needs_reconciliation', needsManualCheck: true, retryBlocked: true })], after({ step: 'confirm', action: { kind: 'notMine', postId: 'p1', key: 'youtube' } }));
  assert.match(mine, /Is it really not on YouTube\?/);
  assert.doesNotMatch(mine, /after-url/);
  const again = draw([post({ state: 'needs_reconciliation', needsManualCheck: true })], after({ step: 'confirm', action: { kind: 'sendAgain', postId: 'p1', key: 'youtube' } }));
  assert.match(again, /Send it to YouTube again\?/);
  assert.match(again, /If the video is already there, it would be posted a second time\./);
});

test('review: Try again after a lost answer is a question in the Send it again words, Cancel first', () => {
  const markup = draw([post()], after({ step: 'confirm', action: { kind: 'tryAgain', postId: 'p1', key: 'youtube' }, focus: 'confirm' }));
  assert.match(markup, /Send it to YouTube again\?/);
  assert.match(markup, /If the video is already there, it would be posted a second time\./);
  assert.deepEqual(buttons(markup.slice(markup.indexOf('class="acts"'))), [['no', 'Cancel'], ['go', 'Send it again']]);
});

test('while a question is open, the other buttons are off, so there is one thing to answer', () => {
  const markup = draw([post({ state: 'missed' })], after({ step: 'confirm', action: { kind: 'sendAgain', postId: 'p1', key: 'youtube' } }));
  assert.equal([...markup.matchAll(/class="btn sm pa-btn"[^>]*disabled/g)].length, 4);
});

test('the time form: a day and a time in the video\'s own time zone, what he typed stays, an error sits next to the field', () => {
  const form = after({ step: 'time', action: { kind: 'changeTime', postId: 'p1', key: 'youtube' }, input: { date: '2026-12-07', time: '09:00', url: '' }, error: afterPost.time.passed, field: 'date' }, { tz: TZ });
  const markup = draw([post({ state: 'scheduled' })], form);
  assert.match(markup, /<h4 id="after-h">Change the time<\/h4>/);
  assert.match(markup, /<label class="fl" for="after-date">Day<\/label><input class="in" id="after-date" type="date" value="2026-12-07" aria-invalid="true" aria-describedby="after-err">/);
  assert.match(markup, /<label class="fl" for="after-time">Time \(Asia\/Kolkata\)<\/label><input class="in" id="after-time" type="time" value="09:00">/);
  assert.match(markup, /<p class="say bad" id="after-err" role="alert">That time has passed\. Choose a time that is still ahead\.<\/p>/);
  assert.deepEqual(buttons(markup.slice(markup.indexOf('class="acts"'))), [['go', 'Save the new time'], ['no', 'Keep it as it is']]);
  assert.match(draw([post({ state: 'missed' })], after({ step: 'time', action: { kind: 'chooseTime', postId: 'p1', key: 'youtube' } }, { tz: TZ })), /<h4 id="after-h">Choose a new time<\/h4>/);
});

test('a failed request: one plain sentence under the rows and a button that asks again, named for what it does', () => {
  const failed = draw([post()], after({ error: 'The approval for this post was revoked or replaced. Approve the current version and publish it.', failed: { kind: 'tryAgain', key: 'youtube' }, focus: 'repeat' }));
  assert.match(failed, /<div class="say bad pa-err" role="alert"><span>The approval for this post was revoked or replaced\. Approve the current version and publish it\.<\/span><button type="button" class="btn sm pa-btn" data-after="repeat">Post it again<\/button><\/div>/);
  const notRepeatable = draw([post()], after({ error: afterPost.savedNoRefresh }));
  assert.match(notRepeatable, /pa-err/);
  assert.doesNotMatch(notRepeatable, /data-after="repeat"/);
});

test('item 4: no two buttons on the screen read the same when they do different things', () => {
  // a failed post with its own one-tap Try again, an export that failed, and Export itself
  const markup = draw([post()], after({ error: 'It failed.', failed: { kind: 'export', key: '' } }, { canExport: true }));
  const labels = buttons(markup).map(([, label]) => label);
  assert.deepEqual(labels, ['Try again', 'I posted it myself', 'Check the platform', 'Cancel this post', 'Try the export again', 'Export for a manual upload']);
  assert.equal(new Set(labels).size, labels.length);
  const repeatLabel = (kind) => buttons(draw([post()], after({ error: 'x', failed: { kind, key: 'youtube' } }))).find(([k]) => k === 'repeat')[1];
  assert.equal(repeatLabel('export'), 'Try the export again');
  assert.equal(repeatLabel('tryAgain'), 'Post it again');
  assert.equal(repeatLabel('sendAgain'), 'Post it again');
  const row = new Set(Object.values(afterPost.labels));
  for (const kind of Object.keys(afterPost.repeatLabels)) assert.ok(!row.has(afterPost.repeatLabels[kind]), `${kind}: the repeat button is not named like a row button`);
  assert.deepEqual(Object.keys(afterPost.repeatLabels).sort(), ['cancelPost', 'changeTime', 'checkPlatform', 'chooseTime', 'export', 'notMine', 'postedMyself', 'sendAgain', 'sendNew', 'tryAgain']);
});

test('item 7: after a change that could not be read back, the old buttons are off, and Try again where offered stays on', () => {
  const stale = draw([post({ state: 'missed' })], after({ stale: true, error: afterPost.savedNoRefresh }, { canExport: true }));
  const all = [...stale.matchAll(/<button [^>]*pa-btn[^>]*>/g)].map((m) => m[0]);
  assert.equal(all.length, 5);
  assert.ok(all.every((b) => /disabled/.test(b)));
  const withRepeat = draw([post()], after({ stale: true, error: 'It may have gone through.', failed: { kind: 'tryAgain', key: 'youtube' } }));
  assert.match(withRepeat, /data-after="repeat">Post it again</);
  assert.doesNotMatch(withRepeat, /data-after="repeat"[^>]*disabled/);
});

test('while a request is on its way every button is off and the one pressed says it is working', () => {
  const markup = draw([post({ state: 'missed' })], after({ busy: true, action: { kind: 'tryAgain', postId: 'p1', key: 'youtube' } }, { canExport: true }));
  const all = [...markup.matchAll(/<button [^>]*pa-btn[^>]*>/g)].map((m) => m[0]);
  assert.equal(all.length, 5);
  assert.ok(all.every((b) => /disabled/.test(b)));
  assert.equal(all.filter((b) => /aria-busy="true"/.test(b)).length, 1);
  assert.match(all.find((b) => /aria-busy/.test(b)), /data-after="tryAgain"/);
});

test('on a phone a button the server limits is off, says why next to it, and the others stay on', () => {
  const markup = draw([post({ state: 'missed' })], after({}, { phone: true, limited: ['tryAgain'] }));
  assert.match(markup, /<button type="button" class="btn sm pa-btn" data-after="tryAgain" data-key="youtube" disabled aria-describedby="after-why-tryAgain-youtube">Try again<\/button><span class="d" id="after-why-tryAgain-youtube">Only on the laptop<\/span>/);
  assert.doesNotMatch(markup, /data-after="chooseTime"[^>]*disabled/);
  const laptop = draw([post({ state: 'missed' })], after({}, { phone: false, limited: ['tryAgain'] }));
  assert.doesNotMatch(laptop, /Only on the laptop/);
});

test('every value is escaped and the markup has no style attribute and no script', () => {
  const evil = '<img src=x onerror=1>';
  const markup = draw([post()], after({ error: evil, folder: evil, done: evil, input: { date: evil, time: evil, url: evil } }, { canExport: true }));
  assert.doesNotMatch(markup, /<img|<script| style=/);
  assert.match(markup, /&lt;img src=x onerror=1&gt;/);
});

test('the new strings are plain English: no Hinglish word, no path, no tool name, and the new button words are the ones named in the plan', () => {
  const words = JSON.stringify(afterPost);
  assert.doesNotMatch(words, /\b(abhi|karo|nahi|kaise|bhai|hai)\b/i);
  assert.doesNotMatch(words, /[A-Za-z]:\\|\/Users\//);
  const labels = afterPost.labels;
  assert.deepEqual(Object.values(labels).sort(), ['Cancel this post', 'Change time', 'Check the platform', 'Choose a new time', 'Export for a manual upload', 'I posted it myself', 'Not on my account', 'Send it as a new video', 'Try again', 'Try again'].sort());
});

test('the stylesheet gives the new buttons a 44 px target and no inline style is needed', () => {
  const css = readFileSync(new URL('../public/v5/css/post.css', import.meta.url), 'utf8');
  assert.match(css, /\.pa-btn\s*\{[^}]*min-height:\s*44px/);
});

test('with its question or form open the openers are aria-disabled, not disabled: a second press still arrives', () => {
  for (const step of [{ step: 'confirm', action: { kind: 'cancelPost', postId: 'p1', key: 'youtube' } }, { step: 'time', action: { kind: 'chooseTime', postId: 'p1', key: 'youtube' } }]) {
    const markup = draw([post({ state: 'missed' })], after(step, { canExport: true }));
    const openers = [...markup.matchAll(/<button [^>]*data-after="(?!go|no)[^>]*>/g)].map((m) => m[0]);
    assert.ok(openers.length >= 2, markup);
    for (const b of openers) assert.ok(/ aria-disabled="true"/.test(b) && !/ disabled[ >]/.test(b), b);
  }
});

// UI3 build order item 2 (upload)
test('before any post the panel is about uploading by hand: Export and one link button for each platform without a post', () => {
  const offers = ['instagram', 'facebook'].map((key) => ({ kind: 'postedMyself', postId: null, key, at: null }));
  const markup = String(statesView([], after({}, { canExport: true, manual: offers })));
  assert.match(markup, /<details class="box pstates by-hand"><summary class="sh">Upload it yourself<\/summary>/, 'one folded line');
  assert.deepEqual(buttons(markup).map(([, label]) => label), ['I posted it on Instagram myself', 'I posted it on Facebook myself', 'Export for a manual upload']);
  assert.match(markup, /data-after="postedMyself" data-key="facebook"/);
  assert.equal(String(statesView([], after())), '', 'nothing to offer: nothing drawn');
  assert.equal(String(statesView([], null)), '');
});

test('the folded upload panel stands open while a question, an error or a request is in it, and stays open when it is drawn again', () => {
  const offer = { kind: 'postedMyself', postId: null, key: 'youtube', at: null };
  const isOpen = (state, extra = {}) => /<details class="box pstates by-hand" open>/.test(String(statesView([], { ...after(state, { manual: [offer] }), ...extra })));
  assert.equal(isOpen({}), false);
  assert.equal(isOpen({ step: 'confirm', action: offer }), true);
  assert.equal(isOpen({ error: 'It did not work.' }), true);
  assert.equal(isOpen({ busy: true, action: offer }), true);
  assert.equal(isOpen({}, { unfolded: true }), true);
});

test('the link question for a platform with no post names that platform and asks for the link', () => {
  const offer = { kind: 'postedMyself', postId: null, key: 'youtube', at: null };
  const markup = String(statesView([], after({ step: 'confirm', action: offer, opener: { kind: 'postedMyself', key: 'youtube' } }, { manual: [offer] })));
  assert.match(markup, /Did you post it on YouTube yourself\?/);
  assert.match(markup, /<input class="in" id="after-url" type="url"/);
});

test('a look that found something shows on that post\'s row, escaped, with when it was looked', () => {
  const hint = 'Reconciliation: <b>x</b> Nothing was sent now. Press Try again if you want to send it.';
  const markup = draw([post({ recovery_hint: hint, updated_at: '2026-12-07T04:00:00Z' })]);
  assert.match(markup, /<span class="d pa-look">The app looked at the platform\. The video is not there\. Nothing was sent\. Press Try again to send it\. Looked Today 9:30 am<\/span>/);
  assert.doesNotMatch(markup, /<b>x<\/b>/);
  assert.doesNotMatch(draw([post({ recovery_hint: null })]), /pa-look/);
});
