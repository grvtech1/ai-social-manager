// The New video window: three choices (edit my recording, AI animated reel, 3D reel). The first two ask which script, and always offer a new one.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { shellDocument, press, FakeEvent } from './v2-fake-dom.mjs';

const { doc } = shellDocument();
globalThis.document = doc;
globalThis.window = globalThis;
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.CustomEvent = class CustomEvent extends FakeEvent {
  constructor(type, init = {}) { super(type, init); this.detail = init.detail ?? null; }
};
const { openNewVideoChooser, startChooserListener } = await import('../public/v2/ui/new-video-chooser.js');

const tick = async () => { for (let i = 0; i < 3; i += 1) await new Promise((r) => setTimeout(r, 0)); };
function open({ getVideos = async () => [] } = {}) {
  const { doc: d, view: v } = shellDocument();
  const before = d.createElement('button');
  before.setAttribute('tabindex', '0');
  v.append(before);
  before.focus();
  const went = [];
  openNewVideoChooser({ doc: d, getVideos, onNavigate: (hash) => went.push(hash) });
  const dialog = d.querySelector('dialog');
  const choices = () => Array.from(dialog.querySelectorAll('[data-chooser-target]'));
  const pick = (target) => choices().find((c) => c.getAttribute('data-chooser-target') === target).click();
  return { d, before, dialog, went, choices, pick };
}
const VIDEO = [{ id: 'a b/c?d', title: 'Meri video' }];
const labels = (w) => w.choices().map((c) => c.querySelector('.chooser-label').textContent);

test('three choices, in plain words', () => {
  const w = open();
  assert.ok(w.dialog.open);
  assert.deepEqual(labels(w), ['Edit my recording', 'AI animated reel', '3D reel']);
  for (const c of w.choices()) assert.match(c.querySelector('.chooser-hint').textContent, /\S{3}/);
});

test('3D reel opens its page', () => {
  const w = open();
  w.pick('make-3d');
  assert.deepEqual(w.went, ['#/make/3d']);
  assert.equal(w.dialog.open, false);
});

for (const [target, href] of [['recording', '#/videos/a%20b%2Fc%3Fd?tab=takes'], ['animated', '#/videos/a%20b%2Fc%3Fd']]) {
  test(`${target}: asks which script, and opens that video in the right place`, async () => {
    const w = open({ getVideos: async () => VIDEO });
    w.pick(target);
    await tick();
    assert.deepEqual(w.went, [], 'nothing opens before he picks');
    const link = w.dialog.querySelector('.chooser-video-link');
    assert.equal(link.textContent, 'Meri video');
    assert.equal(link.getAttribute('href'), href);
    link.click();
    assert.deepEqual(w.went, [href]);
    assert.equal(w.dialog.open, false);
  });

  test(`${target}: a new script is one press away, whether the list is there, is empty or did not load`, async () => {
    for (const getVideos of [async () => VIDEO, async () => [], async () => { throw new Error('x'); }, () => new Promise(() => {})]) {
      const w = open({ getVideos });
      w.pick(target);
      await tick();
      const fresh = w.dialog.querySelectorAll('[data-go-ideas]');
      assert.equal(fresh.length, 1);
      fresh[0].click();
      assert.deepEqual(w.went, ['#/ideas']);
    }
  });
}

test('each step says what it is for', () => {
  const hint = (target) => { const w = open(); w.pick(target); return w.dialog.querySelector('.chooser-substep-hint').textContent; };
  assert.match(hint('recording'), /recording/i);
  assert.match(hint('animated'), /Make it as/);
});

test('an empty list says so; a list that did not load can be tried again', async () => {
  const empty = open();
  empty.pick('animated');
  await tick();
  assert.match(empty.dialog.querySelector('.chooser-status').textContent, /No script/);
  let calls = 0;
  const w = open({ getVideos: async () => { calls += 1; if (calls === 1) throw new Error('x'); return VIDEO; } });
  w.pick('recording');
  await tick();
  w.dialog.querySelector('[data-retry]').click();
  await tick();
  assert.equal(calls, 2);
  assert.ok(w.dialog.querySelector('.chooser-video-link'));
});

test('Back returns to the three choices; a list that comes later does not fill the closed step', async () => {
  let release;
  const w = open({ getVideos: () => new Promise((r) => { release = r; }) });
  w.pick('recording');
  await tick();
  w.dialog.querySelector('[data-back]').click();
  assert.equal(w.choices().length, 3);
  assert.equal(w.d.activeElement.getAttribute('data-chooser-target'), 'recording');
  release(VIDEO);
  await tick();
  assert.equal(w.dialog.querySelector('.chooser-video-link'), null);
});

test('Escape closes the window and the focus goes back', async () => {
  const w = open();
  press(w.d, 'Escape');
  await tick();
  assert.equal(w.dialog.open, false);
  assert.equal(w.d.activeElement, w.before);
});

test('the New video button opens it (its own way to Ideas is stopped)', () => {
  let opened = 0;
  const stop = startChooserListener({ win: doc.defaultView, doc, openChooser: () => { opened += 1; } });
  const ev = new FakeEvent('pp:new-video', { bubbles: true, cancelable: true });
  doc.defaultView.dispatchEvent(ev);
  stop();
  assert.equal(opened, 1);
  assert.equal(ev.defaultPrevented, true);
});

test('the app gives it the real list: newest first, only the videos that can still be made', () => {
  const src = fs.readFileSync(new URL('../public/v2/app.js', import.meta.url), 'utf8');
  const block = src.slice(src.indexOf('startChooserListener({'), src.indexOf('startChooserListener({') + 1100);
  assert.match(block, /loadVideos\(\)/);
  assert.match(block, /unfinishedVideos\(/);
});

test('unfinishedVideos: scripts to record, videos being made and videos to review, newest first', async () => {
  const { unfinishedVideos } = await import('../public/v2/features/videos/videos.api.js');
  const video = (id, state, createdAt, over = {}) => ({ id, state, createdAt, title: id, topic: '', posts: [], jobs: [], ...over });
  const list = [
    video('idea', 'idea', '2026-12-01'), video('old', 'scripted', '2026-12-02'), video('new', 'review_required', '2026-12-05'), video('broken', 'failed', '2026-12-04'),
    video('live', 'published', '2026-12-06', { posts: [{ state: 'published', publishedAt: '2026-12-06' }] }), video('gone', 'cancelled', '2026-12-07'), video('ok', 'approved', '2026-12-07'),
  ];
  assert.deepEqual(unfinishedVideos(list).map((v) => v.id), ['new', 'broken', 'old']);
});
