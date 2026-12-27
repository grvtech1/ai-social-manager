// Post, "Before it goes out": the real post.route.js on a stand-in page with a stand-in fetch. One save for the slip with its version,
// the question before an approved video loses its OK, one request at a time, the post button and leaving held while changes wait.
// Synthetic data only, no network, no browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { defaultSettings } from '../src/core/settings.js';
import { leaveGuard } from '../public/v2/core/leave-guard.js';
import { WAIT_MS } from '../public/v5/core/press-guard.js';
import { STRINGS } from '../public/v5/strings/en.js';
import { BG } from '../public/v5/strings/en.post-details.js';

const ID = 'cnt_slip1';
const settle = async () => { for (let i = 0; i < 20; i += 1) await new Promise((resolve) => { setImmediate(resolve); }); };

function place(extra = {}) {
  let markup = '';
  let listeners = [];
  return {
    textContent: '', className: '', hidden: false, disabled: false, value: '', dataset: {}, firstElementChild: {},
    get innerHTML() { return markup; },
    set innerHTML(v) { markup = String(v); },
    addEventListener: (type, fn, { signal } = {}) => {
      listeners = [...listeners, { type, fn }];
      signal?.addEventListener('abort', () => { listeners = listeners.filter((l) => l.fn !== fn); });
    },
    emit: (type, ev) => { for (const l of listeners.filter((x) => x.type === type)) l.fn(ev); },
    contains: () => false, focus: () => {}, removeAttribute: () => {}, scrollIntoView: () => {}, querySelector: () => null, ...extra,
  };
}

function page() {
  const places = new Map();
  const at = (sel) => { if (!places.has(sel)) places.set(sel, place()); return places.get(sel); };
  const view = place();
  let top = {}; // new markup in the view = a new top element, as in a browser: the route knows by it whether its page still stands
  let markup = '';
  Object.defineProperty(view, 'innerHTML', { get: () => markup, set: (v) => { markup = String(v); top = {}; } });
  Object.defineProperty(view, 'firstElementChild', { get: () => top });
  view.contains = (el) => el === top;
  view.querySelector = (sel) => at(sel);
  return { view, at };
}

const button = (dataset, more = {}) => ({ dataset, id: '', classList: { contains: () => false }, closest() { return this; }, ...more });

const pkgOf = () => {
  const pkg = packageFromIdea(getIdea('agents-explained'), defaultSettings());
  return { ...pkg, platforms: { ...pkg.platforms, youtube: { ...pkg.platforms.youtube, tags: ['one', 'two'] } } };
};
const detailOf = ({ approved, posts = [], finished = false }) => ({
  item: { id: ID, state: approved ? 'approved' : 'review_required', title: 'Synthetic video', language: 'english', current_version_id: 'v2', targetPlatforms: ['instagram', 'youtube'] },
  version: { id: 'v2', version_no: 2, package: pkgOf() },
  render: { id: 'r1', status: 'succeeded', duration_s: 40 },
  qc: { id: 'qc1', render_id: 'r1', result: 'pass', checks: [] }, qcOverridable: [], qcAccept: { renderId: 'r1', acceptable: [], hard: [] },
  urls: { video: null, cover: null, fb: null }, posts, keepsFinishedReel: finished,
  approvals: approved ? [{ id: 'a1', version_id: 'v2', render_id: 'r1', decision: 'approved', revoked_at: null }] : [],
});

const believedRight = (detail, body) => body.expectedApprovalId === (detail.approvals.find((a) => !a.revoked_at)?.id ?? null)
  && String(body.expectedWaitingPostIds) === String(detail.posts.filter((x) => ['pending', 'scheduled', 'missed'].includes(x.state)).map((x) => x.id));
// The same video, approved and set up for YouTube on the phone while this page stands open.
const okOnPhone = (d) => ({ ...d, item: { ...d.item, state: 'scheduled' }, approvals: detailOf({ approved: true }).approvals, posts: [SCHEDULED] });
const SCHEDULED = { id: 'p1', platform: 'youtube', state: 'scheduled', approval_id: 'a1', version_id: 'v2', scheduled_at: '2027-01-01T11:00:00Z' };

let mountNo = 0;
async function open(t, { approved = false, posts = [], finished = false, itemState = '' } = {}) {
  const { view, at } = page();
  const writes = [];
  const bodies = [];
  const held = [];
  let holdNext = false;
  let refuse = null;
  const first = detailOf({ approved, posts, finished });
  let detail = itemState ? { ...first, item: { ...first.item, state: itemState } } : first;
  const saved = { document: globalThis.document, window: globalThis.window, fetch: globalThis.fetch };
  globalThis.document = { activeElement: null, querySelector: () => ({ content: 't', getAttribute: () => 't' }), addEventListener() {}, createElement: () => place() };
  globalThis.window = { addEventListener() {}, removeEventListener() {}, location: { hash: '' } };
  let down = false;
  let dropped = false;
  globalThis.fetch = async (path, opts = {}) => {
    if (down && path === `/api/content/${ID}`) throw new TypeError('Failed to fetch');
    const method = opts.method ?? 'GET';
    const answer = (status, payload) => ({ ok: status < 400, status, headers: { get: () => 'application/json' }, json: async () => payload, text: async () => JSON.stringify(payload) });
    if (method !== 'GET') {
      writes.push(`${method} ${path}`);
      if (dropped) throw new TypeError('Failed to fetch');
      const body = JSON.parse(opts.body ?? 'null');
      bodies.push(body);
      if (holdNext) { holdNext = false; await new Promise((resolve) => held.push(resolve)); }
      if (refuse) return answer(refuse.status, { ok: false, error: { code: refuse.code, message: refuse.message } });
      if (path.endsWith('/package') && !believedRight(detail, body)) return answer(409, { ok: false, error: { code: 'approval_changed', message: 'changed' } });
      if (path.endsWith('/package')) detail = { ...detail, item: { ...detail.item, current_version_id: 'v3', state: 'scripted' }, version: { id: 'v3', version_no: 3, package: body.package }, approvals: [] };
      return answer(200, { ok: true, data: { versionId: 'v3' } });
    }
    const data = path === `/api/content/${ID}` ? detail
      : path === '/api/settings' ? { settings: { publishing: { timezone: 'Asia/Kolkata', platforms: ['youtube', 'instagram', 'facebook'] } } }
        : path === '/api/accounts' ? { youtube: { status: 'connected' }, instagram: { status: 'connected' }, facebook: { status: 'connected' } }
          : path.includes('ai-picks') ? { picks: [], canWrite: true }
            : path.includes('/covers') ? { renderId: 'r1', chosen: null, runs: [] } : [];
    return answer(200, { ok: true, data });
  };
  const { mount } = await import('../public/v5/features/post/post.route.js');
  mountNo += 1;
  const stop = await mount(view, { rest: [ID] });
  await settle();
  const release = async () => { for (const go of held.splice(0)) go(); await settle(); };
  t.after(async () => { await release(); stop(); Object.assign(globalThis, saved); });
  const click = async (target) => { view.emit('click', { target }); await settle(); };
  const bg = (name, more = {}) => click(button({ bg: name, ...more }));
  const type = async (field, value) => { view.emit('input', { target: { id: `bg-${field}`, value, dataset: { field } } }); await settle(); };
  const key = async (name, value, field = 'tagText') => {
    const ev = { key: name, target: { id: `bg-${field === 'tagText' ? 'tag' : field}`, value, dataset: { field }, closest: () => ({}) }, preventDefault() { ev.prevented = true; } };
    view.emit('keydown', ev);
    await settle();
    return ev;
  };
  const slip = () => at('#p-bg-body').innerHTML;
  const said = () => at('#p-bg-say').textContent;
  const cap = (kind) => click(button({ cap: kind }));
  const words = async (value) => { view.emit('input', { target: { id: 'cap-text', value, dataset: {} } }); await settle(); };
  return { view, at, writes, bodies, click, bg, type, key, slip, said, release, cap, words, hold: () => { holdNext = true; }, refuse: (r) => { refuse = r; }, detail: () => detail, readDown: () => { down = true; }, drop: () => { dropped = true; }, elsewhere: (fn) => { detail = fn(detail); } };
}

const PUT = `PUT /api/content/${ID}/package`;
const later = () => new Promise((resolve) => { setTimeout(resolve, WAIT_MS + 30); });

test('the slip is drawn closed with the true sentence', async (t) => {
  const p = await open(t);
  assert.match(p.slip(), /YouTube: 2 tags, not marked as altered\./);
  assert.doesNotMatch(p.slip(), /id="bg-more"/);
  await p.bg('toggle');
  assert.match(p.slip(), /id="bg-more"/);
});

test('one save for the whole slip, with the version he read, and only his changes', async (t) => {
  const p = await open(t);
  await p.bg('toggle');
  await p.bg('yt');
  await p.type('cover', 'New cover words');
  await p.key('Enter', 'gemini');
  await p.bg('untag', { i: '0' });
  assert.equal(p.writes.length, 0, 'nothing goes until he saves');
  await p.bg('save');
  assert.deepEqual(p.writes, [PUT]);
  const [body] = p.bodies;
  assert.equal(body.expectedVersionId, 'v2');
  assert.equal(body.note, 'Before it goes out, edited on the Post screen');
  assert.equal(body.package.platforms.youtube.containsSyntheticMedia, true);
  assert.deepEqual(body.package.platforms.youtube.tags, ['two', 'gemini']);
  assert.equal(body.package.cover.text, 'New cover words');
  assert.equal(body.package.platforms.instagram.caption, pkgOf().platforms.instagram.caption);
  assert.equal(p.said(), BG.saved);
  assert.match(p.slip(), /YouTube: 2 tags, marked as altered\./, 'the sentence now tells the saved values');
});

test('a tag still in the box goes with the save', async (t) => {
  const p = await open(t);
  await p.bg('toggle');
  await p.type('tagText', 'three');
  await p.bg('save');
  assert.deepEqual(p.bodies[0].package.platforms.youtube.tags, ['one', 'two', 'three']);
});

test('Backspace on an empty box takes the last tag back; a comma adds', async (t) => {
  const p = await open(t);
  await p.bg('toggle');
  const ev = await p.key('Backspace', '');
  assert.equal(ev.prevented, true);
  await p.type('tagText', 'alpha,');
  await p.bg('save');
  assert.deepEqual(p.bodies[0].package.platforms.youtube.tags, ['one', 'alpha']);
});

test('an approved video: the cost is asked first; keep editing sends nothing; yes sends once, also on a double press', async (t) => {
  const p = await open(t, { approved: true, posts: [{ id: 'p1', platform: 'youtube', state: 'scheduled', approval_id: 'a1', version_id: 'v2', scheduled_at: '2027-01-01T11:00:00Z' }] });
  await p.bg('toggle');
  await p.bg('yt');
  await p.bg('save');
  assert.deepEqual(p.writes, []);
  assert.match(p.slip(), /Saving this needs a new OK/);
  assert.match(p.slip(), /The waiting posts are cancelled: YouTube\./);
  await p.bg('save-cancel');
  assert.deepEqual(p.writes, []);
  assert.match(p.slip(), /data-bg="save">/, 'his change is still there');
  await later();
  await p.bg('save');
  p.hold();
  await p.bg('confirm');
  await p.bg('confirm');
  await p.bg('save');
  assert.deepEqual(p.writes, [PUT]);
  await p.release();
  assert.deepEqual(p.writes, [PUT]);
});

test('while changes wait, the post button is off and says why; Undo gives it back', async (t) => {
  const p = await open(t, { approved: true });
  const bar = () => p.at('#p-go').innerHTML;
  assert.doesNotMatch(bar(), /Save or undo your changes/);
  await p.bg('toggle');
  await p.bg('meta');
  assert.match(bar(), /id="post-go" disabled/);
  assert.match(bar(), /Save or undo your changes in &quot;Before it goes out&quot; first\./);
  await p.click(button({ when: 'now' }));
  await p.click(button({}, { id: 'post-go' }));
  assert.deepEqual(p.writes, []);
  await p.bg('undo');
  assert.doesNotMatch(bar(), /Save or undo your changes/);
});

test('while the slip is saving, no post and no caption save goes out', async (t) => {
  const p = await open(t);
  await p.bg('toggle');
  await p.bg('yt');
  p.hold();
  await p.bg('save');
  p.view.emit('input', { target: { id: 'cap-text', value: 'Words typed now' } });
  await p.click(button({ cap: 'save' }));
  assert.deepEqual(p.writes, [PUT]);
  await p.release();
});

test('a stale tab: the same plain message, a Reload button, and his change kept', async (t) => {
  const p = await open(t);
  await p.bg('toggle');
  await p.bg('yt');
  p.refuse({ status: 409, code: 'version_stale', message: 'This video changed since you opened it.' });
  await p.bg('save');
  assert.match(p.slip(), /This video changed since you opened it\. Reload to see the latest version\./);
  assert.match(p.slip(), /data-bg="reload"/);
  assert.match(p.slip(), /aria-checked="true"[^>]*data-bg="yt"|data-bg="yt"[^>]*aria-checked="true"/, 'his change is still on the switch');
  assert.match(p.slip(), /data-bg="undo">/);
});

test('a refusal is shown with its reason and nothing is lost', async (t) => {
  const p = await open(t);
  await p.bg('toggle');
  await p.type('cover', 'Other words');
  p.refuse({ status: 409, code: 'conflict', message: 'The finished video stays as it is' });
  await p.bg('save');
  assert.match(p.slip(), /Could not save: The finished video stays as it is/);
  assert.match(p.slip(), /value="Other words"/);
});

test('a paid line waits while caption typing is not saved', async (t) => {
  const p = await open(t);
  await p.bg('toggle');
  p.view.emit('input', { target: { id: 'cap-text', value: 'Words typed now' } });
  await p.bg('paid');
  await p.type('partner', 'Acme');
  await p.bg('save');
  assert.deepEqual(p.writes, []);
  assert.match(p.slip(), /Save or cancel your caption changes first\./);
});

const published = () => ['youtube', 'instagram'].map((platform, i) => ({ id: `p${i}`, platform, state: 'published', approval_id: 'a1', version_id: 'v2' }));

test('a posted video is read only and says why', async (t) => {
  // a save here would take the OK away for good: a published video is never approved again (content/store.js addVersion)
  const p = await open(t, { approved: true, posts: published(), itemState: 'published' });
  await p.bg('toggle');
  assert.match(p.slip(), /This video is already out on Instagram and YouTube, so these stay as they are\./); // Facebook can still take it
  assert.doesNotMatch(p.slip(), /role="switch"|data-bg="save"/);
  await p.bg('yt');
  assert.deepEqual(p.writes, []);
});

test('posted on two platforms while Facebook still waits: it can change, and the note says what a change does not reach', async (t) => {
  const p = await open(t, { approved: true, posts: published() });
  assert.match(p.slip(), /<p>Instagram and YouTube already have this video\.<\/p>/);
  assert.match(p.slip(), /A change here does not reach Instagram and YouTube\./);
  assert.doesNotMatch(p.slip(), /YouTube: 2 tags/);
  await p.bg('toggle');
  assert.match(p.slip(), /data-bg="meta"/);
});

test('leaving with changes asks first; clean leaves at once', async (t) => {
  const p = await open(t);
  const ask = () => leaveGuard.get()({ from: '#/post/x', to: '#/videos' });
  assert.equal(ask(), true);
  await p.bg('toggle');
  await p.bg('yt');
  const stay = ask();
  await settle();
  assert.match(p.slip(), /Leave without saving\?/);
  await p.bg('leave-cancel');
  assert.equal(await stay, false);
  const go = ask();
  await settle();
  await p.bg('leave-go');
  assert.equal(await go, true);
  assert.equal(ask(), true, 'the changes were given up');
});

const answered = (promise) => Promise.race([promise, settle().then(() => 'never answered')]);
const fiddle = async (p) => {
  await p.bg('meta');
  await p.bg('paid');
  await p.type('cover', 'Typed instead of answering');
  await p.type('tagText', 'typed,');
  await p.key('Enter', 'pressed');
  await p.key('Backspace', '');
  await p.bg('untag', { i: '0' });
};

test('while it asks about the OK the fields are read only, so the yes sends only what was named', async (t) => {
  const p = await open(t, { approved: true });
  await p.bg('toggle');
  await p.bg('yt');
  await p.bg('save');
  assert.match(p.slip(), /<div class="bg-form" inert>/);
  assert.doesNotMatch(p.slip(), /class="bg-foot"[^>]*inert/);
  await fiddle(p);
  assert.match(p.slip(), /Saving this needs a new OK/);
  await later();
  await p.bg('confirm');
  const [{ package: sent }] = p.bodies;
  assert.equal(sent.platforms.youtube.containsSyntheticMedia, true);
  assert.deepEqual(sent.platforms.youtube.tags, ['one', 'two']);
  assert.deepEqual([sent.cover, sent.platforms.instagram.isAiGenerated, sent.disclosures], [pkgOf().cover, pkgOf().platforms.instagram.isAiGenerated, pkgOf().disclosures]);
});

test('while it asks about leaving, the fields are read only, the question waits, and Escape is "Keep editing"', async (t) => {
  const p = await open(t);
  await p.bg('toggle');
  await p.bg('yt');
  const first = leaveGuard.get()({ from: '#/post/x', to: '#/videos' });
  await settle();
  assert.match(p.slip(), /<div class="bg-form" inert>/);
  await fiddle(p);
  assert.equal(await answered(first), 'never answered');
  assert.match(p.slip(), /Leave without saving\?/);
  await p.key('Escape', '');
  assert.equal(await answered(first), false);
  assert.doesNotMatch(p.slip(), /Leave without saving\?| inert/);
  await p.bg('save');
  assert.deepEqual(p.bodies[0].package.platforms.youtube.tags, ['one', 'two']);
});

test('the OK is held while changes wait: Approve sends nothing', async (t) => {
  const approve = async (p) => {
    for (const name of ['data-go', 'data-yes']) {
      const target = { dataset: {}, id: '', classList: { contains: () => false }, hasAttribute: (a) => a === name, getAttribute: () => '', closest(sel) { return sel === 'button' || sel.startsWith(`[${name}`) ? this : null; } };
      p.at('#p-approve').emit('click', { target });
      await settle();
    }
  };
  const clean = await open(t);
  await approve(clean);
  assert.deepEqual(clean.writes, [`POST /api/content/${ID}/approve`], 'the control: a clean slip approves');
  const p = await open(t);
  await p.bg('toggle');
  await p.bg('yt');
  await approve(p);
  assert.deepEqual(p.writes, []);
});

test('after a save the slip folds back to its one sentence', async (t) => {
  const p = await open(t);
  await p.bg('toggle');
  await p.bg('yt');
  await p.bg('save');
  assert.doesNotMatch(p.slip(), /id="bg-more"/);
});

test('a save says what the page believes about the OK and the waiting posts', async (t) => {
  const p = await open(t);
  await p.bg('toggle');
  await p.bg('yt');
  await p.bg('save');
  assert.equal(p.bodies[0].expectedApprovalId, null);
  assert.deepEqual(p.bodies[0].expectedWaitingPostIds, []);
});

test('approved on the phone while the page stood open: nothing saved, the video is read again, his change stays and he is asked with the names', async (t) => {
  const p = await open(t);
  await p.bg('toggle');
  await p.bg('yt');
  p.elsewhere(okOnPhone);
  await p.bg('save');
  assert.equal(p.detail().approvals.length, 1, 'the OK stands');
  assert.match(p.slip(), /The OK or the waiting posts of this video changed while this page was open\. Nothing was saved\./);
  assert.match(p.slip(), /Saving this needs a new OK/);
  assert.match(p.slip(), /The waiting posts are cancelled: YouTube\./);
  assert.match(p.slip(), /data-bg="yt"[^>]*aria-checked="true"|aria-checked="true"[^>]*data-bg="yt"/, 'his change is still there');
  await later();
  await p.bg('confirm');
  assert.equal(p.writes.length, 2);
  assert.equal(p.bodies[1].expectedApprovalId, 'a1');
  assert.deepEqual(p.bodies[1].expectedWaitingPostIds, ['p1']);
  assert.equal(p.bodies[1].package.platforms.youtube.containsSyntheticMedia, true);
  assert.equal(p.said(), BG.saved);
});

test('the OK taken back elsewhere: nothing saved, and the next press saves what he typed', async (t) => {
  const p = await open(t, { approved: true });
  await p.bg('toggle');
  await p.bg('yt');
  await p.bg('save');
  p.elsewhere((d) => ({ ...d, item: { ...d.item, state: 'review_required' }, approvals: [] }));
  await later();
  await p.bg('confirm');
  assert.match(p.slip(), /Nothing was saved\./);
  assert.doesNotMatch(p.slip(), /Saving this needs a new OK/);
  await later();
  await p.bg('save');
  assert.equal(p.writes.length, 2);
  assert.equal(p.bodies[1].expectedApprovalId, null);
  assert.equal(p.said(), BG.saved);
});

test('an OK that no longer matches the render is still an OK the save takes back: he is asked', async (t) => {
  const p = await open(t, { approved: true });
  p.elsewhere((d) => ({ ...d, render: { ...d.render, id: 'r2' } }));
  await p.bg('reload');
  await p.bg('toggle');
  await p.bg('yt');
  await p.bg('save');
  assert.deepEqual(p.writes, []);
  assert.match(p.slip(), /Saving this needs a new OK/);
});

test('the caption save believes the same things: approved on the phone, nothing saved, his words stay and the question names the posts', async (t) => {
  const p = await open(t);
  await p.words('Naya caption');
  p.elsewhere(okOnPhone);
  await p.cap('save');
  const box = () => p.at('#p-cap').innerHTML;
  assert.equal(p.bodies[0].expectedApprovalId, null);
  assert.deepEqual(p.bodies[0].expectedWaitingPostIds, []);
  assert.match(box(), /The OK or the waiting posts of this video changed while this page was open\. Nothing was saved\./);
  assert.match(box(), />Naya caption<\/textarea>/);
  assert.match(box(), /Changing the caption needs a new OK/);
  assert.match(box(), /The waiting posts are cancelled: YouTube\./);
  await later();
  await p.cap('confirm');
  assert.equal(p.writes.length, 2);
  assert.equal(p.bodies[1].expectedApprovalId, 'a1');
  assert.deepEqual(p.bodies[1].expectedWaitingPostIds, ['p1']);
  assert.equal(p.bodies[1].package.platforms.instagram.caption, `Naya caption\n\n${pkgOf().platforms.instagram.hashtags.join(' ')}`);
});

test('what the caption boxes show is what is posted: a save writes the text and the tags box into the caption together', async (t) => {
  const p = await open(t);
  const tags = pkgOf().platforms.instagram.hashtags.join(' ');
  const box = () => p.at('#p-cap').innerHTML;
  assert.ok(box().includes(`value="${tags}"`), 'the tags box holds the last line of the caption');
  assert.doesNotMatch(box(), new RegExp(`${tags}</textarea>`));
  await p.words('Naya caption');
  assert.equal(p.at('#cap-count').textContent, `${[...`Naya caption\n\n${tags}`].length} of 2200`);
  await p.cap('save');
  assert.equal(p.bodies[0].package.platforms.instagram.caption, `Naya caption\n\n${tags}`);
});

test('"Add them" puts stored tags that were never posted into the box, and the save posts them', async (t) => {
  const p = await open(t);
  p.elsewhere((d) => {
    const ig = d.version.package.platforms.instagram;
    const bare = { ...ig, caption: 'Only words', hashtags: ['#a', '#b'] };
    return { ...d, version: { ...d.version, package: { ...d.version.package, platforms: { ...d.version.package.platforms, instagram: bare } } } };
  });
  await p.bg('reload');
  assert.match(p.at('#p-cap').innerHTML, /#a #b were saved here before/);
  await p.cap('add-tags');
  assert.equal(p.writes.length, 0, 'the press only fills the box');
  assert.match(p.at('#p-cap').innerHTML, /value="#a #b"/);
  assert.doesNotMatch(p.at('#p-cap').innerHTML, /saved here before/);
  await p.cap('save');
  assert.equal(p.bodies[0].package.platforms.instagram.caption, 'Only words\n\n#a #b');
});

test('after Reload, a newer value is never overwritten silently: both are shown, he chooses, and the rest of the new version stays', async (t) => {
  const p = await open(t);
  await p.bg('toggle');
  await p.type('cover', 'My cover words');
  await p.key('Enter', 'mine');
  p.refuse({ status: 409, code: 'version_stale', message: 'This video changed since you opened it.' });
  await p.bg('save');
  p.refuse(null);
  p.elsewhere((d) => {
    const pkg = d.version.package;
    const next = { ...pkg, cover: { ...pkg.cover, text: 'Their cover words' }, platforms: { ...pkg.platforms, youtube: { ...pkg.platforms.youtube, tags: ['one', 'two', 'theirs'] } } };
    return { ...d, item: { ...d.item, current_version_id: 'v9' }, version: { id: 'v9', version_no: 9, package: next } };
  });
  await p.bg('reload');
  assert.match(p.slip(), /Words on the cover<\/p><p>Saved now: &quot;Their cover words&quot;<\/p><p>Yours: &quot;My cover words&quot;<\/p>/);
  assert.match(p.slip(), /data-bg="save" disabled/);
  await later();
  await p.bg('save');
  assert.equal(p.writes.length, 1, 'only the refused one');
  await p.bg('keep-mine', { f: 'cover' });
  assert.doesNotMatch(p.slip(), /saved now/);
  await later();
  await p.bg('save');
  const [, body] = p.bodies;
  assert.equal(body.expectedVersionId, 'v9');
  assert.equal(body.package.cover.text, 'My cover words');
  assert.deepEqual(body.package.platforms.youtube.tags, ['one', 'two', 'theirs', 'mine']);
});

test('"Use the saved one" drops his change of that field', async (t) => {
  const p = await open(t);
  await p.bg('toggle');
  await p.type('cover', 'My cover words');
  p.elsewhere((d) => ({ ...d, version: { ...d.version, package: { ...d.version.package, cover: { ...d.version.package.cover, text: 'Their cover words' } } } }));
  await p.bg('reload');
  await p.bg('use-saved', { f: 'cover' });
  assert.match(p.slip(), /value="Their cover words"/);
  assert.doesNotMatch(p.slip(), /saved now/);
  assert.match(p.slip(), /data-bg="save" disabled/);
});

test('Reload reads the video again on the same page: what stands around the slip is not torn down and drawn anew', async (t) => {
  const p = await open(t);
  await p.bg('toggle');
  await p.bg('yt');
  p.refuse({ status: 409, code: 'version_stale', message: 'changed' });
  await p.bg('save');
  p.refuse(null);
  const page = p.view.firstElementChild;
  await p.bg('reload');
  assert.equal(p.view.firstElementChild, page);
  assert.doesNotMatch(p.slip(), /data-bg="reload"|This video changed since/);
  assert.match(p.slip(), /data-bg="save">/, 'his change is still there');
});

test('a Reload that fails keeps the page and his change, and says so', async (t) => {
  const p = await open(t);
  await p.bg('toggle');
  await p.bg('yt');
  p.refuse({ status: 409, code: 'version_stale', message: 'changed' });
  await p.bg('save');
  p.readDown();
  await p.bg('reload');
  assert.match(p.slip(), /Could not read the video again\. Try once more\./);
  assert.match(p.slip(), /data-bg="reload"/);
  assert.match(p.slip(), /data-bg="save">/);
});

test('saved but not read again: the caption box takes the saved words, so its save cannot write the old ones back', async (t) => {
  const p = await open(t);
  await p.bg('toggle');
  await p.bg('paid');
  await p.type('partner', 'Acme');
  p.readDown();
  await p.bg('save');
  assert.equal(p.said(), BG.savedNoRefresh);
  assert.match(p.at('#p-cap').innerHTML, /Paid partnership: Acme/);
  await p.words('New words\n\nPaid partnership: Acme');
  await p.cap('save');
  assert.match(p.bodies[1].package.platforms.instagram.caption, /^New words\n\nPaid partnership: Acme\n\n#/);
});

test('a lost answer: the app cannot know whether it was saved, says so, and offers Reload', async (t) => {
  const p = await open(t);
  await p.bg('toggle');
  await p.bg('yt');
  p.drop();
  await p.bg('save');
  assert.match(p.slip(), /role="alert">[^<]*(Reload|reload)/);
  assert.match(p.slip(), /data-bg="reload"/);
  assert.match(p.slip(), /data-bg="save">/, 'his change is still there');
});

test('a save takes the focus back only when it is still in the slip', async (t) => {
  const p = await open(t);
  let taken = 0;
  p.at('#p-before [data-bg="toggle"]').focus = () => { taken += 1; };
  await p.bg('toggle');
  await p.bg('yt');
  taken = 0;
  p.hold();
  await p.bg('save');
  globalThis.document.activeElement = { closest: () => null }; // he moved on to another field meanwhile
  await p.release();
  assert.equal(taken, 0);
  assert.equal(p.said(), BG.saved);
  globalThis.document.activeElement = null;
  await later();
  await p.bg('toggle');
  await p.bg('meta');
  taken = 0;
  await p.bg('save');
  assert.equal(taken, 1);
});

test('while the slip has unsaved changes, "Post it now" and "Try again" wait and say why beside the button', async (t) => {
  const p = await open(t, { approved: true });
  await p.bg('toggle');
  await p.bg('yt');
  await p.click(button({ catch: 'open', platform: 'youtube' }));
  await p.click(button({ catch: 'go' }));
  assert.equal(p.at('#p-catch-say').textContent, BG.holdPost);
  await p.click(button({ after: 'tryAgain', key: 'youtube' }));
  assert.equal(p.at('#p-after-say').textContent, BG.holdPost);
  assert.deepEqual(p.writes, []);
  await p.bg('undo');
  assert.equal(p.at('#p-catch-say').textContent, '');
  assert.equal(p.at('#p-after-say').textContent, '');
});

test('a save that takes back the OK takes the "Scheduled" note off the post bar too: those posts are cancelled', async (t) => {
  const p = await open(t, { approved: true });
  await p.click(button({}, { id: 'post-go' }));
  assert.match(p.at('#post-done').textContent, /\S/, 'the press said what it did');
  await later();
  await p.bg('toggle');
  await p.bg('yt');
  await p.bg('save');
  await later();
  await p.bg('confirm');
  assert.equal(p.said(), BG.saved);
  assert.equal(p.at('#post-done').textContent, '');
});

const postedOnPhone = (d) => ({ ...d, item: { ...d.item, state: 'published' }, posts: ['youtube', 'instagram', 'facebook'].map((platform, i) => ({ ...SCHEDULED, id: `p${i + 1}`, platform, state: 'published' })) });
const scheduled = { approved: true, posts: [SCHEDULED] };

test('posted while the page stood open: "Nothing was saved" is said although the slip is now read only', async (t) => {
  const p = await open(t, scheduled);
  await p.bg('toggle');
  await p.bg('yt');
  await p.bg('save');
  p.elsewhere(postedOnPhone);
  await later();
  await p.bg('confirm');
  assert.doesNotMatch(p.slip(), /data-bg="save"/, 'read only now');
  assert.ok(p.slip().includes(`role="alert">${BG.changed}`));
  assert.equal(p.said(), BG.changed);
});

test('posted while the page stood open: the caption save says "Nothing was saved" at the top, where it is seen', async (t) => {
  const p = await open(t, scheduled);
  await p.words('Naya caption');
  await p.cap('save');
  p.elsewhere(postedOnPhone);
  await later();
  await p.cap('confirm');
  assert.equal(p.writes.length, 1);
  assert.equal(p.at('#post-done').textContent, BG.changed);
  assert.equal(p.at('#post-done').className, 'say bad');
});

test('while the caption or the Hashtags box is unsaved, "Post it now" and "Try again" wait and say why', async (t) => {
  const p = await open(t, { approved: true });
  const why = STRINGS.post.saveCaptionFirst;
  for (const id of ['cap-text', 'cap-tags']) {
    p.view.emit('input', { target: { id, value: id === 'cap-tags' ? '#new' : 'New words', dataset: {} } });
    await settle();
    await p.click(button({ catch: 'open', platform: 'youtube' }));
    await p.click(button({ catch: 'go' }));
    assert.equal(p.at('#p-catch-say').textContent, why);
    await p.click(button({ after: 'tryAgain', key: 'youtube' }));
    assert.equal(p.at('#p-after-say').textContent, why);
    assert.deepEqual(p.writes, []);
    await p.cap('cancel');
    assert.equal(p.at('#p-catch-say').textContent, '');
    assert.equal(p.at('#p-after-say').textContent, '');
  }
});

test('he switched tabs while the caption was saving: the question and its "yes" are for the tab he saved', async (t) => {
  const p = await open(t);
  await p.words('Naya caption');
  p.hold();
  await p.cap('save');
  await p.click(button({ tab: 'youtube' }));
  p.elsewhere(okOnPhone);
  await p.release();
  assert.match(p.at('#p-cap').innerHTML, />Naya caption<\/textarea>/, 'the Instagram box is back');
  await later();
  await p.cap('confirm');
  assert.match(p.bodies[1].package.platforms.instagram.caption, /^Naya caption\n/);
});
