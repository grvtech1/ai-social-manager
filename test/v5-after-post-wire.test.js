// UI3 D1a review round, item 10: the wiring between the Post screen and the after-Post flow, run with a small stand-in for the page
// (a fake document with the two places the panel draws into) and the in-memory server. post.route.js stays thin and cannot run in node.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createAfterWire } from '../public/v5/features/post/after-post.wire.js';
import { fromDetail } from '../public/v5/features/post/post.data.js';
import { afterPost } from '../public/v5/strings/en.after-post.js';
import { standIn, TZ, NOW } from './v5-after-post-standin.mjs';

const ID = 'vid-77';
const row = (over = {}) => ({ id: 'p1', platform: 'youtube', state: 'failed', approval_id: 'a1', version_id: 'v2', scheduled_at: '2026-12-07T03:00:00Z', ...over });

/** The page's two drawing places, and a way to find a control in what was drawn. Counts every write, so a redraw that should not happen shows. */
function fakeDom(page) {
  const log = { focus: [], panelWrites: 0, sayWrites: 0 };
  const values = {};
  let panelHtml = '';
  let sayText = '';
  const panel = { get innerHTML() { return panelHtml; }, set innerHTML(v) { log.panelWrites += 1; panelHtml = v; } };
  const say = { focus() { log.focus.push('#p-after-say'); }, get textContent() { return sayText; }, set textContent(v) { log.sayWrites += 1; sayText = v; } };
  const present = (sel) => {
    const m = /^\[data-after="(\w+)"\](?:\[data-key="(\w+)"\])?$/.exec(sel);
    if (m) return panelHtml.includes(m[2] ? `data-after="${m[1]}" data-key="${m[2]}"` : `data-after="${m[1]}"`);
    if (sel.startsWith('#after-')) return panelHtml.includes(`id="${sel.slice(1)}"`);
    if (sel.includes('.pa-btn')) return /<button[^>]*pa-btn(?![^>]*disabled)[^>]*>/.test(panelHtml); // any enabled action button
    return false;
  };
  const $ = (sel) => {
    if (!page.here) return null; // the screen was left: its places are gone
    if (sel === '#p-states') return panel;
    if (sel === '#p-after-say') return say;
    return present(sel) ? { focus() { log.focus.push(sel); }, get value() { return values[sel] ?? ''; } } : null;
  };
  return { $, log, values, html: () => panelHtml, say: () => sayText };
}

function setup(rows, { canPost = true, canWrite = true, targets = [] } = {}) {
  const server = standIn({ rows, contentId: ID });
  const page = { here: true };
  const dom = fakeDom(page);
  const state = () => ({
    data: fromDetail({
      detail: { item: { id: ID, state: 'approved', targetPlatforms: targets }, version: { id: 'v2' }, render: { id: 'r1' }, posts: server.posts.map((p) => ({ ...p })),
        approvals: [{ id: 'a1', version_id: 'v2', render_id: 'r1', decision: 'approved', revoked_at: null },
          { id: 'a0', version_id: 'v1', render_id: 'r1', decision: 'approved', revoked_at: '2026-12-06T00:00:00Z', revoked_reason: 'cover changed after approval' }] },
      settings: { publishing: { timezone: TZ } }, now: NOW,
    }),
    rows: ['instagram', 'youtube', 'facebook'].map((key) => ({ key, canPost })),
    raw: { posts: [] }, canWrite,
  });
  let wire;
  const load = async () => { await server.api('GET', `/api/content/${ID}`); wire.afterLoad(); }; // what the screen's own load does after it reads the video
  wire = createAfterWire({ id: ID, api: server.api, $: dom.$, here: () => page.here, state, load, now: () => NOW });
  wire.afterLoad();
  const click = (after, key) => wire.onClick({ dataset: { after, ...(key ? { key } : {}) } });
  return { server, dom, page, wire, click };
}

test('item 10: the video id given to the screen is the id every request carries', async () => {
  const { server, dom, wire, click } = setup([row({ state: 'scheduled', scheduled_at: '2026-12-10T11:00:00Z' })]);
  await click('changeTime', 'youtube');
  dom.values['#after-date'] = '2026-12-08';
  dom.values['#after-time'] = '18:30';
  await click('go');
  assert.deepEqual(server.writes().map((c) => c.path), [`/api/content/${ID}/reschedule`]);
  assert.deepEqual(server.calls.map((c) => c.path).filter((p) => p.includes('/content/')), [`/api/content/${ID}/reschedule`, `/api/content/${ID}`]);
  assert.match(dom.say(), /^Moved to /);
  assert.ok(wire.flow.state().opener);
  const other = setup([row()]);
  await other.click('export');
  assert.equal(other.server.writes()[0].path, `/api/content/${ID}/export`);
});

test('item 10: a button the page does not show is not found, so a platform that cannot take the video sends nothing', async () => {
  const off = setup([row()], { canPost: false });
  assert.doesNotMatch(off.dom.html(), /data-after="tryAgain"/);
  assert.match(off.dom.html(), /data-after="export"/, 'Export may still make sense');
  await off.click('tryAgain', 'youtube');
  assert.equal(off.server.writes().length, 0);
  const on = setup([row()], { canPost: true });
  assert.match(on.dom.html(), /data-after="tryAgain" data-key="youtube"/);
  await on.click('tryAgain', 'youtube');
  assert.equal(on.server.writes().length, 1);
});

test('item 10: a click for another platform, or for a kind nothing offers, sends nothing', async () => {
  const { server, click } = setup([row()]);
  await click('tryAgain', 'instagram');
  await click('cancelPost', 'youtube');
  await click('deleteEverything', 'youtube');
  await click('tryAgain');
  assert.equal(server.calls.length, 0);
});

test('item 10: Export is pressed only when the page offers it', async () => {
  const { server, click } = setup([row({ state: 'published' })]);
  await click('export');
  assert.equal(server.calls.length, 0);
});

test('item 10: once the screen was left, nothing is drawn or focused any more, whatever the request does after', async () => {
  const { server, dom, page, click } = setup([row()]);
  let release;
  server.control.slow = new Promise((resolve) => { release = resolve; });
  const pressed = click('tryAgain', 'youtube');
  const writesBefore = dom.log.panelWrites;
  page.here = false; // he went to another screen
  release();
  await pressed; // would throw if the page tried to draw into the places that are gone
  assert.equal(dom.log.panelWrites, writesBefore);
  assert.deepEqual(dom.log.focus, []);
  assert.equal(server.writes().length, 1);
});

test('item 10: the first draw puts the buttons in the panel, and the status line is written only when its words change', async () => {
  const { dom, wire } = setup([row()]);
  assert.match(dom.html(), /Your posts/);
  assert.equal(dom.log.sayWrites, 0, 'an empty line is not written over an empty line');
  await wire.onClick({ dataset: { after: 'tryAgain', key: 'youtube' } });
  assert.equal(dom.say(), 'Queued again on YouTube.');
  const writes = dom.log.sayWrites;
  wire.afterLoad();
  wire.afterLoad();
  assert.equal(dom.log.sayWrites, writes);
});

test('item 4: focus goes to the question\'s Cancel, back to the pressed button, and when that button is gone to the status line, never to another action', async () => {
  const { dom, click, server } = setup([row({ state: 'scheduled', approval_id: 'a0' }), row({ id: 'p2', platform: 'instagram' })]);
  assert.match(dom.html(), /data-after="cancelPost" data-key="youtube"/);
  await click('cancelPost', 'youtube');
  assert.equal(dom.log.focus.at(-1), '[data-after="no"]');
  await click('no');
  assert.equal(dom.log.focus.at(-1), '[data-after="cancelPost"][data-key="youtube"]');
  await click('cancelPost', 'youtube');
  await click('go');
  assert.equal(server.posts[0].state, 'cancelled');
  assert.equal(dom.log.focus.at(-1), '#p-after-say', 'the Cancel button is gone: the status line, not the next platform\'s button');
  assert.ok(!dom.log.focus.some((f) => f.includes('.pa-btn')), 'no fallback to an action button');
  assert.match(dom.html(), /data-after="tryAgain" data-key="instagram"/, 'the other platform\'s button is still there to be mistaken for');
});

test('item 4: a time form puts the focus on the field to fix', async () => {
  const { dom, click } = setup([row({ state: 'scheduled', scheduled_at: '2026-12-10T11:00:00Z' })]);
  await click('changeTime', 'youtube');
  assert.equal(dom.log.focus.at(-1), '#after-date');
  dom.values['#after-date'] = '2026-12-07';
  dom.values['#after-time'] = '09:00';
  await click('go');
  assert.equal(dom.log.focus.at(-1), '#after-date');
  assert.match(dom.html(), /That time has passed/);
});

test('item 3: what he types into the open question is kept through a redraw from a fresh read', async () => {
  const { dom, wire, click } = setup([row({ state: 'needs_reconciliation', needsManualCheck: true })]);
  await click('postedMyself', 'youtube');
  assert.equal(wire.onInput({ id: 'after-url', value: 'https://example.com/p/demo' }), true);
  assert.equal(wire.onInput({ id: 'cap-text', value: 'a caption' }), false, 'other fields are not its business');
  wire.afterLoad();
  assert.match(dom.html(), /id="after-url" type="url" value="https:\/\/example.com\/p\/demo"/);
});

test('item 3: a fresh read in which the post moved on closes the question and says so', async () => {
  const { server, dom, wire, click } = setup([row({ state: 'needs_reconciliation', needsManualCheck: true })]);
  await click('postedMyself', 'youtube');
  assert.match(dom.html(), /data-after="go"/);
  server.posts[0].state = 'published';
  wire.afterLoad();
  assert.doesNotMatch(dom.html(), /data-after="go"/);
  assert.match(dom.html(), new RegExp(afterPost.changed.replaceAll('.', '\\.')));
});

test('item 2: after a lost answer the screen reads the video, and Try again asks the question again instead of sending', async () => {
  const { server, dom, click } = setup([row({ state: 'needs_reconciliation', needsManualCheck: true })]);
  await click('sendAgain', 'youtube');
  server.control.lost = true;
  await click('go');
  assert.match(dom.html(), /It may have gone through\. Look at the post below before you try again\./);
  assert.match(dom.html(), /data-after="repeat">Post it again</);
  server.control.lost = false;
  await click('repeat');
  assert.match(dom.html(), /Send it to YouTube again\?/);
  assert.equal(server.writes().length, 1);
});

test('review: Try again after a lost answer on a failed post asks first, and only his answer sends it', async () => {
  const { server, dom, click } = setup([row()]);
  server.control.lost = true;
  await click('tryAgain', 'youtube');
  assert.match(dom.html(), /data-after="repeat">Post it again</);
  server.control.lost = false;
  await click('repeat');
  assert.match(dom.html(), /Send it to YouTube again\?/);
  assert.equal(server.writes().length, 1, 'a question, not a send');
  assert.equal(dom.log.focus.at(-1), '[data-after="no"]', 'Cancel first');
  await click('go');
  assert.equal(server.writes().length, 2);
});

const key = (name, target) => ({ key: name, target, prevented: false, preventDefault() { this.prevented = true; } });
const INSIDE = { closest: (sel) => (sel === '.pa-step' ? {} : null) }; // a field or button inside the open question
const OUTSIDE = { closest: () => null };

test('review: Escape closes the open question like Cancel; the focus goes back to the button that opened it and nothing is sent', async () => {
  const { server, dom, wire, click } = setup([row({ state: 'scheduled', approval_id: 'a0' })]);
  await click('cancelPost', 'youtube');
  assert.match(dom.html(), /data-after="go"/);
  const ev = key('Escape', INSIDE);
  assert.equal(wire.onKey(ev), true);
  assert.equal(ev.prevented, true);
  assert.equal(wire.flow.state().step, null);
  assert.doesNotMatch(dom.html(), /data-after="go"/);
  assert.equal(dom.log.focus.at(-1), '[data-after="cancelPost"][data-key="youtube"]');
  assert.equal(server.calls.length, 0);
});

test('review: Escape closes the time form too', async () => {
  const { dom, wire, click } = setup([row({ state: 'scheduled', scheduled_at: '2026-12-10T11:00:00Z' })]);
  await click('changeTime', 'youtube');
  assert.match(dom.html(), /id="after-date"/);
  assert.equal(wire.onKey(key('Escape', INSIDE)), true);
  assert.doesNotMatch(dom.html(), /id="after-date"/);
});

test('review: Escape does nothing with no question open, from outside the question, while a request is on its way, and for other keys', async () => {
  const { server, wire, click } = setup([row({ state: 'scheduled', approval_id: 'a0' })]);
  assert.equal(wire.onKey(key('Escape', INSIDE)), false, 'nothing is open');
  await click('cancelPost', 'youtube');
  const outside = key('Escape', OUTSIDE);
  assert.equal(wire.onKey(outside), false);
  assert.equal(outside.prevented, false, 'the key stays free for the rest of the screen');
  assert.equal(wire.onKey(key('Enter', INSIDE)), false, 'Enter is not touched');
  assert.equal(wire.onKey(key('Escape', undefined)), false);
  assert.equal(wire.flow.state().step, 'confirm');
  let release;
  server.control.slow = new Promise((resolve) => { release = resolve; });
  const sending = click('go');
  assert.equal(wire.onKey(key('Escape', INSIDE)), false, 'a request on its way is not taken back');
  assert.equal(wire.flow.state().busy, true);
  release();
  await sending;
  assert.equal(server.writes().length, 1);
});

test('a second press on an opener while its question is open goes to the keep button, nothing else', async () => {
  const { server, dom, wire } = setup([row({ state: 'missed' })]);
  await wire.onClick({ dataset: { after: 'chooseTime', key: 'youtube' } });
  assert.match(dom.html(), /data-after="no"/);
  const drawn = dom.log.panelWrites;
  dom.log.focus.length = 0;
  await wire.onClick({ dataset: { after: 'chooseTime', key: 'youtube' } });
  await wire.onClick({ dataset: { after: 'export' } });
  assert.deepEqual(dom.log.focus, ['[data-after="no"]', '[data-after="no"]']);
  assert.equal(dom.log.panelWrites, drawn, 'nothing is drawn again');
  assert.equal(server.writes().length, 0);
});

// UI3 build order item 2 (upload): the panel before any post, and the extra buttons of a post.
test('before any post the panel offers Export and one hand-posted link per platform; a press records the link on that platform only', async () => {
  const { server, dom, click, wire } = setup([], { targets: ['instagram', 'youtube'] });
  const html = dom.html();
  assert.match(html, /Upload it yourself/);
  assert.match(html, /data-after="export"/);
  assert.match(html, /data-after="postedMyself" data-key="instagram"[^>]*>I posted it on Instagram myself</);
  assert.match(html, /data-after="postedMyself" data-key="youtube"[^>]*>I posted it on YouTube myself</);
  assert.match(html, /data-after="postedMyself" data-key="facebook"/, 'Facebook follows Instagram, as the platform rows do');
  await click('postedMyself', 'instagram');
  assert.equal(server.calls.length, 0, 'the press only opens the question');
  assert.match(dom.html(), /id="after-url"/);
  dom.values['#after-url'] = 'https://www.instagram.com/reel/abc123/';
  await click('go');
  const sent = server.calls.filter((c) => c.method === 'POST');
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].body, { platform: 'instagram', url: 'https://www.instagram.com/reel/abc123/', expectedApprovalId: 'a1' });
  assert.ok(wire);
});

test('before any post and nothing to offer, the panel stays empty', () => {
  const { dom } = setup([], { targets: [] });
  assert.match(dom.html(), /data-after="export"/, 'Export is still there for an approved video with a render');
  const none = setup([row({ state: 'published', approval_id: 'a1' })], { targets: ['youtube'] });
  assert.doesNotMatch(none.dom.html(), /Upload it yourself/);
});

test('a failed post shows Try again, I posted it myself, Check the platform and Cancel this post; a press of Check sends one request', async () => {
  const { server, dom, click } = setup([row()]);
  for (const kind of ['tryAgain', 'postedMyself', 'checkPlatform', 'cancelPost']) assert.match(dom.html(), new RegExp(`data-after="${kind}" data-key="youtube"`), kind);
  await click('checkPlatform', 'youtube');
  await click('checkPlatform', 'youtube');
  assert.equal(server.calls.filter((c) => c.path.endsWith('/reconcile')).length, 1);
});
