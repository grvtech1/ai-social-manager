// A change he made in Edit after the video was made: Check says it beside the video and makes it again, the Approve box asks once, and Home and Videos
// say it in the line of the video. Stand-ins for the few elements the panel and the box use; made-up answers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildVideos } from '../public/v2/shared/status-model.js';
import { approveSlot } from '../public/v5/features/approve/approve.slot.js';
import { nextItems, stillLater } from '../public/v5/features/home/next.model.js';
import { wordsOf } from '../public/v5/features/home/now.view.js';
import { reviewModel } from '../public/v5/features/review/review.model.js';
import { reviewView } from '../public/v5/features/review/review.view.js';
import { mountWaits } from '../public/v5/features/review/waits.panel.js';
import { videosPage } from '../public/v5/features/videos/videos.model.js';
import { EDIT_WAITS as W } from '../public/v5/strings/en.edit-waits.js';
import { REMAKE } from '../public/v5/strings/en.remake.js';
import { editWaitsAsk } from '../src/content/waiting-edit.js';

const turn = async () => { for (let i = 0; i < 12; i += 1) await new Promise((resolve) => { setImmediate(resolve); }); };
const detailOf = (more = {}) => ({
  item: { id: 'c1', title: 'My video', state: 'review_required', current_version_id: 'v4' }, version: { id: 'v4', version_no: 4, package: { generation: { method: 'manual', provider: 'recording' } } },
  render: { id: 'r1', status: 'succeeded' }, qc: { id: 'q1', render_id: 'r1', result: 'pass', checks: [{ id: 'video.format', status: 'pass', label: 'x', detail: '' }] },
  urls: { video: '/files/media/a.mp4' }, approvals: [], posts: [], editWaits: { rev: 7 }, ...more,
});

/** A place on the page: its elements are read out of the markup; a new markup drops the focus to the page. */
function place(doc) {
  const on = {};
  let markup = '';
  let inside = [];
  const make = (tag) => {
    const data = Object.fromEntries([...tag.matchAll(/data-([\w-]+)(?:="([^"]*)")?/g)].map(([, k, v = '']) => [k, v]));
    const el = { tag, dataset: data, disabled: /\sdisabled/.test(tag), hasAttribute: (a) => a.slice(5) in data, getAttribute: (a) => data[a.slice(5)], matches: (s) => (s.startsWith('#') ? tag.includes(`id="${s.slice(1)}"`) : s.startsWith('[') && tag.includes(s.slice(1, -1))),
      closest: (s) => (el.matches(s) ? el : null), focus: () => { doc.activeElement = el; } };
    return el;
  };
  return {
    ownerDocument: doc, on,
    get innerHTML() { return markup; },
    set innerHTML(value) { if (inside.includes(doc.activeElement)) doc.activeElement = doc.body; markup = String(value); inside = [...markup.matchAll(/<[a-z][^>]*(?:data-|id=)[^>]*>/g)].map(([tag]) => make(tag)); },
    contains: (el) => inside.includes(el),
    querySelector: (s) => inside.find((el) => el.matches(s)) ?? null,
    addEventListener: (type, fn, { signal } = {}) => { on[type] = fn; signal?.addEventListener('abort', () => { delete on[type]; }); },
    async press(selector) { const el = this.querySelector(selector); assert.ok(el, `there is no ${selector}`); el.focus(); on.click({ target: el }); await turn(); },
  };
}
const page = () => { const body = { dataset: {} }; return { body, activeElement: body }; };

/** The panel on Check. posts: what was sent. answer: what the start does; next: what the page reads after a refusal. */
function panel({ detail = detailOf(), settings = { publishing: { mode: 'publish_approved' } }, answer = () => ({}), next = detail, blocked = () => '' } = {}) {
  const doc = page();
  const h = { doc, slot: place(doc), posts: [], loads: [], holds: [] };
  const api = async (method, path, body) => {
    if (path === '/api/settings') return { settings };
    if (method === 'GET') return next;
    h.posts.push([path, body]);
    return answer();
  };
  h.panel = mountWaits(h.slot, { detail, approved: detail.item.state === 'approved', api, reload: async (fresh) => { h.loads.push(fresh); }, blocked, onBusy: (on) => h.holds.push(on) });
  return h;
}

test('Check says it beside the video, only when the video is there and he looks at it or approved it', () => {
  const at = (more) => reviewModel(detailOf(more));
  assert.equal(at().editWaits, true);
  assert.match(String(reviewView(at())), /<div class="rv-grid"><div class="rv-waits" data-waits-slot><\/div><div class="rv-left">/);
  assert.equal(at({ item: { id: 'c1', state: 'approved' } }).editWaits, true);
  for (const [name, more] of Object.entries({ 'nothing waits': { editWaits: null }, 'no video yet': { render: null }, 'being made': { render: { id: 'r1', status: 'rendering' } }, posted: { item: { id: 'c1', state: 'published' }, posts: [{ id: 'p', platform: 'youtube', state: 'published', version_id: 'v4' }] } })) {
    assert.equal(at(more).editWaits, false, name);
    assert.doesNotMatch(String(reviewView(at(more))), /data-waits-slot/, name);
  }
});

test('"Make it again" sends his draft as "Next: Check" does, and the page loads again', async () => {
  const h = panel();
  assert.ok(h.slot.innerHTML.includes(W.title) && h.slot.innerHTML.includes(W.line));
  assert.match(h.slot.innerHTML, /<a class="btn" href="#\/edit\/c1">Open Edit<\/a>/);
  await h.slot.press('[data-waits="go"]');
  assert.deepEqual(h.posts, [['/api/content/c1/editor/apply', { rev: 7, make: 'full' }]]);
  assert.deepEqual([h.loads, h.holds], [[undefined], [true, false]]);
  h.panel.cleanup();
  assert.deepEqual(h.slot.on, {}, 'nothing listens after the page is left');
});

test('auto publishing is on: he is asked first, the focus is not on the yes, and Escape goes back', async () => {
  const h = panel({ settings: { publishing: { mode: 'auto', auto: { enabled: true } } } });
  await h.slot.press('[data-waits="go"]');
  assert.ok(h.slot.innerHTML.includes(REMAKE.autoOn));
  assert.equal(h.doc.activeElement.dataset.waits, 'no');
  h.slot.on.keydown({ key: 'Escape', preventDefault() {} });
  assert.equal(h.doc.activeElement.dataset.waits, 'go');
  assert.deepEqual(h.posts, [], 'nothing was sent');
  await h.slot.press('[data-waits="go"]');
  await h.slot.press('[data-waits="yes"]');
  assert.equal(h.posts.length, 1);
});

test('it could not start: the reason and the way, his press again works; a draft that moved on is shown, not sent', async () => {
  const no = (status, message, code) => () => { throw Object.assign(new Error(message), { status, code }); };
  for (const [answer, says] of [[no(409, 'This video still has an edit or render in progress', 'conflict'), W.working], [no(422, 'x', 'invalid'), W.failed], [no(0, 'x', 'offline'), W.noAnswer]]) {
    const h = panel({ answer });
    await h.slot.press('[data-waits="go"]');
    assert.ok(h.slot.innerHTML.includes(String(says).replaceAll('"', '&quot;')), says);
    assert.deepEqual([h.loads.length, h.doc.activeElement.dataset.waits], [0, 'go']);
    await h.slot.press('[data-waits="go"]');
    assert.equal(h.posts.length, 2);
  }
  const later = detailOf({ editWaits: { rev: 8 } });
  const moved = panel({ answer: no(409, 'This draft changed in another window', 'conflict'), next: later });
  await moved.slot.press('[data-waits="go"]');
  assert.deepEqual(moved.loads, [later]);
});

test('while his OK is on its way, or other work holds the video, it starts nothing', async () => {
  const held = panel();
  held.panel.onBusy(true);
  await held.slot.press('[data-waits="go"]');
  assert.deepEqual(held.posts, []);
  const busy = panel({ blocked: () => 'Wait a moment.' });
  await busy.slot.press('[data-waits="go"]');
  assert.deepEqual(busy.posts, []);
  assert.match(busy.slot.innerHTML, /Wait a moment\./);
});

test('approved as it is: the change is still named, and only Edit can put it in', () => {
  const { slot } = panel({ detail: detailOf({ item: { id: 'c1', state: 'approved' } }) });
  assert.ok(slot.innerHTML.includes(W.approved));
  assert.doesNotMatch(slot.innerHTML, /data-waits="go"/);
  assert.match(slot.innerHTML, /#\/edit\/c1/);
});

/** The Approve box; on Check it can make the video again itself, on Post it leads to Edit. */
function box({ detail = detailOf(), refuse = null, check = true, ask = false } = {}) {
  const doc = page();
  globalThis.document = doc;
  const h = { doc, el: place(doc), sent: [], again: 0, loads: 0, detail };
  let kept;
  const memo = { get: () => kept, set: (v) => { kept = v; } };
  const api = async (_method, _path, body) => { h.sent.push(body); if (refuse) { const err = refuse; refuse = null; throw err; } return {}; };
  h.mount = () => { h.slot = approveSlot.mount(h.el, { detail: h.detail, api, memo, ask, reload: async () => { h.loads += 1; h.slot.cleanup(); h.mount(); }, ...(check ? { makeAgain: () => { h.again += 1; } } : {}) }); };
  h.mount();
  return h;
}

test('Approve asks once, in the words of the server; "Approve as it is" names the draft he was asked about', async () => {
  assert.equal(W.ask, editWaitsAsk({ rev: 7 }));
  const h = box();
  assert.match(h.el.innerHTML, /<button type="button" class="btn ap-go" data-go>/, 'the black button is "Make it again"');
  await h.el.press('[data-go]');
  assert.deepEqual(h.sent, []);
  assert.ok(h.el.innerHTML.includes(W.ask));
  assert.ok('q' in h.doc.activeElement.dataset, 'the focus is on the question, on no button: a second Enter sends nothing');
  h.el.on.keydown({ key: 'Escape', preventDefault() {} });
  assert.ok(!h.el.innerHTML.includes(W.ask));
  await h.el.press('[data-go]');
  await h.el.press('[data-yes]');
  assert.deepEqual([h.sent.length, h.sent[0].withoutEdits, h.sent[0].versionId], [1, 7, 'v4']);
});

test('"Make it again first" approves nothing; without a waiting change nothing is asked and nothing is added', async () => {
  const h = box();
  await h.el.press('[data-go]');
  await h.el.press('[data-again]');
  assert.deepEqual([h.again, h.sent, h.el.innerHTML.includes(W.ask)], [1, [], false]);
  const plain = box({ detail: detailOf({ editWaits: null }) });
  assert.match(plain.el.innerHTML, /class="btn k ap-go"/);
  await plain.el.press('[data-go]');
  assert.deepEqual([plain.sent.length, 'withoutEdits' in plain.sent[0]], [1, false]);
  const post = box({ check: false, ask: true });
  await post.el.press('[data-go]');
  assert.match(post.el.innerHTML, /<a class="btn k" href="#\/edit\/c1">Open Edit<\/a>/);
});

test('he changed something in Edit while Check was open: the server asks, and the same question stands there after the page is read again', async () => {
  const h = box({ detail: detailOf({ editWaits: null }), refuse: Object.assign(new Error(editWaitsAsk({ rev: 7 })), { status: 409, code: 'edit_waiting' }) });
  h.detail = detailOf({ editWaits: { rev: 9 } });
  await h.el.press('[data-go]');
  assert.equal(h.loads, 1);
  assert.ok(h.el.innerHTML.includes(W.ask));
  await h.el.press('[data-yes]');
  assert.equal(h.sent.at(-1).withoutEdits, 9);
});

test('Home and Videos say it in the line of the video; "Later" does not hide the new change; an approved video keeps its line', () => {
  const item = (editWaits, state = 'review_required') => buildVideos({ items: [{ id: 'a', title: 'A', state, current_version_id: 'v1', renderedAt: '2026-12-01T10:00:00Z', updated_at: '2026-12-01T10:00:00Z', editWaits }] });
  const [before, after] = [false, true].map((waits) => nextItems({ videos: item(waits) })[0]);
  assert.notEqual(wordsOf(before).line, W.list);
  assert.deepEqual([wordsOf(after).line, after.kind, after.to], [W.list, 'review', 'review']);
  assert.deepEqual(stillLater([before.key], { videos: item(true) }), [], 'it is new to him');
  const note = (videos, tab) => videosPage(videos, { tab }).groups[0].rows[0].note;
  assert.equal(note(item(true), 'needs'), W.chip);
  assert.notEqual(note(item(false), 'needs'), W.chip);
  assert.notEqual(note(item(true, 'approved'), 'ready'), W.chip);
  assert.equal(nextItems({ videos: item(true, 'approved') })[0].editWaits, false);
});

test('a paid voice may be used again: he is asked before anything starts, and his own recording is never asked', async () => {
  const from = detailOf();
  const paid = panel({ detail: { ...from, render: { ...from.render, tts_provider: 'elevenlabs' } } });
  await paid.slot.press('[data-waits="go"]');
  assert.ok(paid.slot.innerHTML.includes(REMAKE.paid));
  assert.equal(paid.doc.activeElement.dataset.waits, 'no');
  assert.deepEqual(paid.posts, [], 'nothing was sent');
  await paid.slot.press('[data-waits="yes"]');
  assert.equal(paid.posts.length, 1);
  const own = panel({ detail: { ...from, render: { ...from.render, tts_provider: 'camera' } }, settings: { publishing: { mode: 'publish_approved' }, production: { voice: { provider: 'elevenlabs' } } } });
  await own.slot.press('[data-waits="go"]');
  assert.equal(own.posts.length, 1);
});

test('a video that is not from a recording: every line names "Captions and sound" and the way leads there', async () => {
  const detail = detailOf({ editWaits: { rev: 7, sound: true } });
  const { slot } = panel({ detail });
  assert.ok(slot.innerHTML.includes('Captions and sound'));
  assert.match(slot.innerHTML, /href="#\/captions\/c1\?from=check"/);
  assert.doesNotMatch(slot.innerHTML, /in Edit|#\/edit\//);
  const h = panel({ detail, answer: () => { throw new Error('no'); } });
  await h.slot.press('[data-waits="go"]');
  assert.ok(h.slot.innerHTML.includes('Your changes are still on'));
  const ask = box({ detail, check: false });
  await ask.el.press('[data-go]');
  assert.equal(W.askSound, editWaitsAsk(detail.editWaits));
  assert.ok(ask.el.innerHTML.replaceAll('&quot;', '"').includes(W.askSound), 'the words of the server');
  assert.match(ask.el.innerHTML, /#\/captions\/c1/);
  assert.doesNotMatch(ask.el.innerHTML, /in Edit/);
  const video = buildVideos({ items: [{ id: 'a', title: 'A', state: 'review_required', current_version_id: 'v1', renderedAt: '2026-12-01T10:00:00Z', updated_at: '2026-12-01T10:00:00Z', editWaits: true, soundWaits: true }] });
  assert.equal(wordsOf(nextItems({ videos: video })[0]).line, W.listSound);
  assert.equal(videosPage(video, { tab: 'needs' }).groups[0].rows[0].note, W.chipSound);
});
