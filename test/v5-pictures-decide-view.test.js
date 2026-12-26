// UI3 step 9 (S2): the decision as markup: the bar with the one main button, the places it goes, and the questions in native dialogs. Pure views.
import test from 'node:test';
import assert from 'node:assert/strict';
import { decide } from '../public/v5/features/pictures/picture.decide.model.js';
import { pictureModel } from '../public/v5/features/pictures/picture.model.js';
import { askView, barView, nextView } from '../public/v5/features/pictures/picture.decide.view.js';
import { pictureView } from '../public/v5/features/pictures/picture.view.js';
import { raw } from '../public/v5/core/html.js';
import { IDLE } from '../public/v5/features/pictures/picture.flow.js';

const files = (n) => Array.from({ length: n }, (_, i) => ({ n: i + 1, jpg: `/files/p/ip_w/${i + 1}.jpg` }));
const detail = (over = {}) => ({
  id: 'ip_w', title: 'Post', state: 'review', spec: { slides: [{}, {}, {}] }, slideFiles: files(3), slideText: [], caption: 'c', renderIssues: [], job: null,
  igUrl: null, fbUrl: null, ytUrl: null, igPostedAt: null, fbPostedAt: null, ytPostedAt: null, facebookSendAgain: null,
  instagram: { ready: true, missing: [] }, facebook: { ready: true, missing: [] }, publishStatus: 'none', publishLive: [], publishMissing: [], publishUnconfirmed: [], publishNotes: {}, ...over,
});
const parts = (over = {}, st = {}, ui = {}) => {
  const d = detail(over);
  const m = pictureModel(d);
  const state = { ...IDLE, ...st };
  const c = decide(d, m, { off: state.off, held: state.hold, busy: state.busy });
  return { bar: String(barView(c, state)), next: String(nextView(c, state, ui)), ask: String(askView(c, state)), c };
};
const count = (s, re) => (s.match(re) ?? []).length;
const noStyle = (s) => assert.doesNotMatch(s, /\sstyle=|<style|<script|\son[a-z]+=/i);

test('Your turn: the bar holds the sentence, ONE main button (Approve this version) and Reject', () => {
  const { bar, next } = parts();
  assert.equal(count(bar, /class="btn k pic-main"/g), 1);
  assert.match(bar, /data-pic="approve"[^>]*>Approve this version</);
  assert.match(bar, /data-pic="reject"/);
  assert.match(bar, /Look at the pictures and the caption/);
  assert.equal(count(bar, /<button/g), 2);
  assert.doesNotMatch(next, /pic-where|pic-mark/, 'no places before it is approved');
  noStyle(bar);
});

test('Approved: the main button is Post to both places, each place is a row with an On switch, and Reject stays', () => {
  const { bar, next } = parts({ state: 'approved' });
  assert.match(bar, /data-pic="post"[^>]*>Post to Instagram and Facebook</);
  assert.equal(count(next, /role="switch"/g), 2);
  assert.equal(count(next, /aria-checked="true"/g), 2);
  assert.match(next, /Instagram/);
  assert.match(next, /Where it goes/);
  assert.equal(count(bar, /class="btn k pic-main"/g), 1);
  noStyle(next);
});

test('a place that is not ready is a row that is off, with the server\u2019s own first missing line; a grey Post says the same under it', () => {
  const miss = 'Your Facebook Page is not connected (Publishing → Facebook → Paste a token)';
  const { next } = parts({ state: 'approved', facebook: { ready: false, missing: [miss, 'other'] } });
  assert.match(next, /class="pl bad"/);
  assert.ok(next.includes(miss));
  assert.doesNotMatch(next, /other/);
  assert.match(next, /aria-checked="false"[^>]*disabled|disabled[^>]*aria-checked="false"/);
  const grey = parts({ state: 'approved', instagram: { ready: false, missing: ['Instagram is not connected'] }, facebook: { ready: false, missing: [miss] } });
  assert.match(grey.bar, /class="btn k pic-main"[^>]*disabled/);
  assert.match(grey.bar, /<p class="pic-bar-why" id="pic-why">Instagram is not connected<\/p>/);
  assert.match(grey.bar, /aria-describedby="pic-why"/);
});

test('a reason with markup is escaped, never drawn', () => {
  const { next, bar } = parts({ state: 'approved', instagram: { ready: false, missing: ['<img src=x onerror=alert(1)>'] }, facebook: { ready: false, missing: ['<b>x</b>'] } });
  assert.doesNotMatch(next + bar, /<img src=x|<b>x/);
  assert.match(bar, /&lt;img src=x/);
});

test('the question before posting is a native dialog that names the places and has a safe button', () => {
  const { ask } = parts({ state: 'approved' }, { ask: { kind: 'post', platforms: ['instagram', 'facebook'] } });
  assert.match(ask, /^<dialog [^>]*id="pic-dialog"[^>]*role="alertdialog"/);
  assert.match(ask, /Post to Instagram and Facebook now\?/);
  assert.match(ask, /This goes public as soon as you press Post now/);
  assert.match(ask, /data-pic="cancel"[^>]*>Not now</);
  assert.match(ask, /data-pic="confirm"[^>]*>Post now</);
  const one = parts({ state: 'approved' }, { ask: { kind: 'post', platforms: ['facebook'] } }).ask;
  assert.match(one, /Post to Facebook now\?/);
  noStyle(ask);
});

test('the question before sending to Facebook again warns that it may show twice', () => {
  const { ask } = parts({ state: 'approved', publishUnconfirmed: ['facebook'], publishMissing: ['facebook'], facebookSendAgain: { sentAt: 'x' } }, { ask: { kind: 'again', sentAt: 'x' } });
  assert.match(ask, /Send to Facebook again\?/);
  assert.match(ask, /may show twice/);
  assert.match(ask, /data-pic="confirm"[^>]*>Send again</);
});

test('the reject question has a reason box that keeps what he typed, its error, and Keep the post as the safe button', () => {
  const { ask } = parts({}, { ask: { kind: 'reject' }, reason: 'Too <b>wordy</b>', error: 'Write a short reason first.', focus: 'field' });
  assert.match(ask, /<label[^>]*for="pic-reason"[^>]*>Why\? \(the app keeps this note\)</);
  assert.match(ask, /<textarea[^>]*id="pic-reason"[^>]*maxlength="300"[^>]*>Too &lt;b&gt;wordy&lt;\/b&gt;<\/textarea>/);
  assert.match(ask, /role="alert"[^>]*>Write a short reason first\./);
  assert.match(ask, /data-pic="cancel"[^>]*>Keep the post</);
  assert.match(ask, /data-pic="confirm"[^>]*>Reject post</);
});

test('no question is drawn unless one is open', () => {
  assert.equal(parts({ state: 'approved' }).ask, '');
});

test('"I posted it myself" lists the places not posted yet, a link field, one button, and is not a form (Enter sends nothing)', () => {
  const { next } = parts({ state: 'approved' });
  assert.match(next, /<details class="pic-mark"/);
  assert.match(next, /<summary[^>]*>I posted it myself</);
  assert.equal(count(next, /type="radio"/g), 3);
  assert.match(next, /type="text"[^>]*id="pic-link"/);
  assert.match(next, /data-pic="mark"[^>]*>Mark as posted</);
  assert.doesNotMatch(next, /<form/);
  const kept = parts({ state: 'approved' }, {}, { markOpen: true, markPlatform: 'youtube', markUrl: 'https://x.example/p' }).next;
  assert.match(kept, /<details class="pic-mark" open/);
  assert.match(kept, /value="youtube" checked/);
  assert.match(kept, /value="https:\/\/x\.example\/p"/);
});

test('Partly posted: the posted place shows its link, the place left has the main button', () => {
  const { bar, next } = parts({ state: 'published', igPostedAt: 'x', igUrl: 'https://www.instagram.com/p/x/', publishStatus: 'partial', publishLive: ['instagram'], publishMissing: ['facebook'] });
  assert.match(bar, /Instagram is posted\. Facebook is left\./);
  assert.match(bar, /data-pic="post"[^>]*>Post to Facebook</);
  assert.match(next, /<a class="link" href="https:\/\/www\.instagram\.com\/p\/x\/" rel="noopener noreferrer" target="_blank">Open the post/);
  assert.doesNotMatch(bar, /data-pic="reject"/);
});

test('Posted: read only. The links stay; no main button and no question', () => {
  const { bar, next, ask } = parts({ state: 'published', igPostedAt: 'x', fbPostedAt: 'y', igUrl: 'https://i.example/p', fbUrl: 'https://f.example/p', publishStatus: 'live', publishLive: ['instagram', 'facebook'] });
  assert.doesNotMatch(bar, /<button/);
  assert.match(bar, /Posted\. There is nothing more to do here\./);
  assert.equal(count(next, /role="switch"/g), 0);
  assert.equal(count(next, /Open the post/g), 2);
  assert.equal(ask, '');
});

test('a link that is not https is never drawn as a link', () => {
  const { next } = parts({ state: 'published', igPostedAt: 'x', igUrl: 'javascript:alert(1)', publishLive: ['instagram'] });
  assert.doesNotMatch(next, /javascript:/);
});

test('a lost reply: the bar says check first in an alert, and nothing can be pressed', () => {
  const { bar, next } = parts({ state: 'approved' }, { hold: 'We couldn\u2019t confirm the result. Reload and check.' });
  assert.match(bar, /role="alert"[^>]*>We couldn.t confirm the result/);
  assert.match(bar, /class="btn k pic-main"[^>]*disabled/);
  assert.doesNotMatch(bar, /data-pic="reject"/);
  assert.doesNotMatch(next, /pic-mark|data-pic="again"/);
});

test('done and error lines are live regions in the bar; a press in work shows it with aria-busy', () => {
  assert.match(parts({ state: 'approved' }, { done: 'Approved.' }).bar, /role="status"[^>]*>Approved\./);
  assert.match(parts({ state: 'approved' }, { error: 'Not done: nope' }).bar, /role="alert"[^>]*>Not done: nope/);
  assert.match(parts({}, { busy: 'approve' }).bar, /aria-busy="true"[^>]*>Approving…|>Approving…/);
});

test('while it is drawn the bar has only a grey Approve that says wait; failed or rejected it only offers to make it again; unknown it only talks', () => {
  for (const over of [{ state: 'generating', slideFiles: [], job: { type: 'imagepost.make', status: 'running' } }, { state: 'failed' }, { state: 'rejected' }, { state: 'parked_for_legal' }]) {
    const { bar } = parts(over);
    if (over.job) { assert.equal(count(bar, /<button/g), 1, 'only a grey Approve that says to wait'); assert.match(bar, /<button[^>]*disabled/); assert.match(bar, /Wait until the new pictures are drawn/); } else if (over.state === 'parked_for_legal') assert.doesNotMatch(bar, /<button/, over.state); else assert.deepEqual([...new Set([...bar.matchAll(/data-pic="(\w+)"/g)].map((m) => m[1]))].filter((k) => !['redraw', 'rewrite'].includes(k)), [], over.state);
    assert.match(bar, /pic-bar-line/);
  }
});

test('the post page takes the three parts into its slots and still draws no editing control', () => {
  const d = detail({ state: 'approved' });
  const p = parts({ state: 'approved' });
  const html = String(pictureView(pictureModel(d), { next: raw(p.next), bar: raw(p.bar), ask: raw(p.ask) }));
  assert.match(html, /id="pic-next">[\s\S]*Where it goes/);
  assert.match(html, /id="pic-bar">[\s\S]*pic-main/);
  assert.doesNotMatch(html, /\b(Undo|Redo|Remove|Duplicate|Rewrite|Make a picture)\b/);
});

test('"I posted it myself" names the place when only one is left, so a post live on Instagram and Facebook offers YouTube by name', () => {
  const both = { state: 'published', igPostedAt: 'x', fbPostedAt: 'y', igUrl: 'https://i.example/p', fbUrl: 'https://f.example/p', publishStatus: 'live', publishLive: ['instagram', 'facebook'] };
  const { next } = parts(both);
  assert.equal(count(next, /type="radio"/g), 1);
  assert.match(next, /<summary[^>]*>I posted it on YouTube myself</);
  assert.doesNotMatch(next, /<summary[^>]*>I posted it myself</);
  assert.match(next, /value="youtube" checked/, 'the one place left is already chosen');
  assert.match(parts({ ...both, ytPostedAt: 'z', ytUrl: 'https://y.example/v' }).next, /^(?![\s\S]*pic-mark)/, 'nothing is left: no fold-out at all');
});

test('a reason every place has is said once in the bar; the places say Cannot post yet; places with different reasons each say their own', async () => {
  const { decide } = await import('../public/v5/features/pictures/picture.decide.model.js');
  const { pictureModel } = await import('../public/v5/features/pictures/picture.model.js');
  const { nextView, barView } = await import('../public/v5/features/pictures/picture.decide.view.js');
  const OFF = 'Posting from the app is off. Turn it on in Settings, under Publishing rules, in the card called When and where: set "How videos go out" to "Post after I approve".';
  const base = { id: 'ip_d', title: 'Post', state: 'approved', spec: { format: 'carousel', slides: [{}, {}, {}] }, slideFiles: [1, 2, 3].map((n) => ({ n, jpg: `/files/p/ip_d/${n}.jpg` })), slideText: [], caption: 'c', renderIssues: [], job: null, publishStatus: 'none', publishLive: [], publishMissing: [], publishUnconfirmed: [], publishNotes: {} };
  const same = { ...base, instagram: { ready: false, missing: [OFF] }, facebook: { ready: false, missing: [OFF] } };
  const c = decide(same, pictureModel(same));
  const st = { busy: '', hold: '', error: null, focus: null };
  const side = String(nextView(c, st, { markOpen: false, markPlatform: '', markUrl: '' }));
  const bar = String(barView(c, st));
  assert.equal(side.split(OFF).length - 1, 0, 'not repeated at the places');
  assert.equal(bar.split(OFF.replace(/"/g, '&quot;')).length - 1, 1, 'once, in the bar');
  assert.equal(side.split('Cannot post yet.').length - 1, 2);
  assert.doesNotMatch(bar, /see the reason below/i);
  const other = { ...base, instagram: { ready: false, missing: ['Instagram is not connected'] }, facebook: { ready: false, missing: [OFF] } };
  const side2 = String(nextView(decide(other, pictureModel(other)), st, { markOpen: false, markPlatform: '', markUrl: '' }));
  assert.match(side2, /Instagram is not connected/);
  assert.match(side2, /Posting from the app is off/);
});
