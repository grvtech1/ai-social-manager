// R4-V2 wave-2 browser round 2 (C): #/inbox/tools had two <h1>: "Inbox: more tools" from the v2 page header and "Inbox and DM rules" from the embedded
// v1 page, which is mounted 1-3 s after the page reports ready. A page has one h1. legacy-mount.js turns every h1 of an embedded v1 view into an
// h2 after the view has drawn AND whenever it repaints (a MutationObserver, stopped on destroy). Dependency-free: the fake DOM and a fake observer.
import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.document = { querySelector: () => null, addEventListener() {}, documentElement: { dataset: {} }, getElementById: () => null };
globalThis.window = globalThis;
globalThis.localStorage = { getItem: () => null, setItem() {} };

const { createDocument, FakeEvent } = await import('./v2-fake-dom.mjs');
const { mountLegacyView, demoteHeadings, scrubLocalPaths } = await import('../public/v2/features/bridges/legacy-mount.js');

const tick = () => new Promise((r) => setImmediate(r));

// Stands in for MutationObserver: remembers what it watches; the test delivers a batch of records by hand.
function fakeObserverClass() {
  const made = [];
  class FakeObserver {
    constructor(callback) { this.callback = callback; this.target = null; this.options = null; this.connected = false; made.push(this); }
    observe(target, options) { this.target = target; this.options = options; this.connected = true; }
    disconnect() { this.connected = false; }
    deliver() { if (this.connected) this.callback([{ type: 'childList' }]); }
  }
  return { FakeObserver, made };
}

function rig() {
  const doc = createDocument();
  const host = doc.createElement('div');
  doc.body.append(host);
  const { FakeObserver, made } = fakeObserverClass();
  const deps = { say() {}, paint: (el, m) => { el.markup = String(m); }, Observer: FakeObserver };
  // a v1 view that draws an h1 with an id, a class, a link inside it, and an h1-free body
  const drawn = [];
  const view = {
    render: async (el) => {
      const h1 = doc.createElement('h1');
      h1.id = 'dm-title';
      h1.className = 'page-title';
      h1.setAttribute('data-x', 'y');
      const link = doc.createElement('a');
      link.setAttribute('href', '#/x');
      link.textContent = 'Inbox and DM rules';
      h1.append(link);
      const p = doc.createElement('p');
      p.textContent = 'body';
      el.append(h1, p);
      drawn.push(el);
      return { destroy() {} };
    },
  };
  return { doc, host, deps, view, drawn, made };
}
const names = (el) => Array.from(el.querySelectorAll('h1, h2')).map((e) => e.localName);

test('demoteHeadings turns every h1 into an h2 and keeps its attributes and children (the same nodes, not copies)', () => {
  const doc = createDocument();
  const root = doc.createElement('div');
  const h1 = doc.createElement('h1');
  h1.id = 'a';
  h1.className = 'big';
  h1.setAttribute('lang', 'hi');
  const kid = doc.createElement('span');
  kid.textContent = 'Title';
  h1.append(kid);
  const second = doc.createElement('h1');
  second.textContent = 'Another';
  const h2 = doc.createElement('h2');
  h2.textContent = 'Already a level two';
  root.append(h1, h2, second);
  doc.body.append(root);
  assert.equal(demoteHeadings(root), 2, 'two were changed');
  assert.deepEqual(names(root), ['h2', 'h2', 'h2'], 'order is kept');
  const first = root.querySelector('#a');
  assert.equal(first.localName, 'h2');
  assert.equal(first.className, 'big');
  assert.equal(first.getAttribute('lang'), 'hi');
  assert.equal(first.children[0], kid, 'the child node itself was moved');
  assert.equal(root.querySelectorAll('h1').length, 0);
  assert.equal(demoteHeadings(root), 0, 'nothing left to change');
});

test('after the embedded v1 view has drawn, it has no h1 (the v2 page header keeps the only one)', async () => {
  const r = rig();
  const header = r.doc.createElement('h1');
  header.textContent = 'Inbox: more tools';
  r.doc.body.append(header);
  const handle = mountLegacyView(r.host, { name: 'community', load: async () => r.view }, r.deps);
  await handle.ready;
  assert.equal(r.doc.querySelectorAll('h1').length, 1, 'one h1 on the page');
  assert.equal(r.doc.querySelector('h1'), header);
  const demoted = r.host.querySelector('#dm-title');
  assert.equal(demoted.localName, 'h2');
  assert.equal(demoted.textContent, 'Inbox and DM rules');
  handle.destroy();
});

test('when the v1 view repaints later (a new h1 appears), it is demoted again; the observer watches the view\'s own element', async () => {
  const r = rig();
  const handle = mountLegacyView(r.host, { name: 'community', load: async () => r.view }, r.deps);
  await handle.ready;
  const observer = r.made.at(-1);
  assert.ok(observer.connected);
  assert.equal(observer.target, r.drawn[0], 'it watches the element the v1 view paints into');
  assert.deepEqual(observer.options, { childList: true, subtree: true });
  const again = r.doc.createElement('h1');
  again.textContent = 'Repainted';
  r.drawn[0].append(again);
  observer.deliver();
  assert.equal(r.host.querySelectorAll('h1').length, 0);
  assert.equal(r.host.querySelectorAll('h2').length, 2);
  handle.destroy();
});

test('destroy() stops the observer; a Try again attempt watches the new page and stops watching the old one', async () => {
  const r = rig();
  const handle = mountLegacyView(r.host, { name: 'community', load: async () => r.view }, r.deps);
  await handle.ready;
  const first = r.made.at(-1);
  handle.destroy();
  assert.equal(first.connected, false);
  const late = r.doc.createElement('h1');
  r.drawn[0].append(late);
  first.deliver();
  assert.equal(late.localName, 'h1', 'a stopped observer changes nothing');

  // Try again: a failed first load, then a good one
  const r2 = rig();
  let fail = true;
  const handle2 = mountLegacyView(r2.host, { name: 'community', load: async () => { if (fail) throw new Error('offline'); return r2.view; } }, r2.deps);
  await handle2.ready;
  assert.equal(r2.made.length, 0, 'nothing to watch while the page failed to load');
  fail = false;
  const ev = new FakeEvent('click');
  ev.target = { closest: (sel) => (sel.includes('retry') ? {} : null) };
  r2.host.querySelector('.pp-bridge').dispatchEvent(ev);
  await tick();
  await tick();
  assert.equal(r2.made.length, 1);
  assert.equal(r2.host.querySelectorAll('h1').length, 0);
  handle2.destroy();
  assert.equal(r2.made[0].connected, false);
});

test('no MutationObserver (an old browser): the first pass still runs and nothing throws', async () => {
  const r = rig();
  const handle = mountLegacyView(r.host, { name: 'community', load: async () => r.view }, { ...r.deps, Observer: undefined });
  await handle.ready;
  assert.equal(r.host.querySelectorAll('h1').length, 0);
  handle.destroy();
});

test('a view that fails to draw leaves no observer behind', async () => {
  const r = rig();
  const bad = { render: async () => { throw new Error('boom'); } };
  const handle = mountLegacyView(r.host, { name: 'community', load: async () => bad }, r.deps);
  await handle.ready;
  assert.equal(r.made.every((o) => !o.connected), true);
  handle.destroy();
});

// ---------- a folder of this PC is not shown on a bridged page (wave 4 real-data preview: "C:\Users\Gaurav\...\exports" printed under the weekly bundle) ----------
const para = (doc, ...parts) => {
  const p = doc.createElement('p');
  for (const part of parts) {
    if (typeof part === 'string') p.append(part);
    else { const el = doc.createElement(part.tag); el.textContent = part.text; p.append(el); }
  }
  return p;
};

test('scrubLocalPaths: the <code> of a folder goes with the dot that led to it; what follows stays', () => {
  const doc = createDocument();
  const root = doc.createElement('div');
  const p = para(doc, 'Latest: 3 videos for 2026-11-09 \u2192 2026-11-15 (1 spare) \u00b7 ', { tag: 'code', text: 'C:\\Users\\Gaurav\\Documents\\ai-social-manager\\data\\exports\\week-2026-11-09' }, { tag: 'span', text: 'Not exported: Reel 2 (the video file is missing)' });
  root.append(p);
  assert.equal(scrubLocalPaths(root), 1);
  assert.equal(p.querySelectorAll('code').length, 0, 'the folder element is gone');
  assert.equal(p.textContent.includes('Users'), false);
  assert.match(p.textContent, /\(1 spare\)\s*Not exported: Reel 2/);
  assert.doesNotMatch(p.textContent, /\u00b7/, 'no dangling dot');
});

test('scrubLocalPaths: a folder with spaces in its name, inside a <code>, goes whole', () => {
  const doc = createDocument();
  const root = doc.createElement('div');
  const p = para(doc, 'Latest: 1 video \u00b7 ', { tag: 'code', text: 'C:\\Users\\Gaurav\\Documents\\Deops mentor\\exports\\week one' });
  root.append(p);
  assert.equal(scrubLocalPaths(root), 1);
  assert.doesNotMatch(p.textContent, /mentor|week one|Users/);
  assert.match(p.textContent, /^Latest: 1 video\s*$/);
});

test('scrubLocalPaths: a drive path or a network share inside a sentence is cut out, with forward or back slashes, any letter', () => {
  const doc = createDocument();
  const root = doc.createElement('div');
  const a = para(doc, 'Saved to D:/exports/week-1/plan.md and C:\\x\\y.csv done');
  const b = para(doc, 'Copy of \\\\LAPTOP\\share\\exports\\week.zip is ready');
  root.append(a, b);
  assert.equal(scrubLocalPaths(root), 2);
  assert.doesNotMatch(a.textContent, /[A-Za-z]:[\\/]|exports|y\.csv/);
  assert.match(a.textContent, /^Saved to\s+and\s+done$/);
  assert.doesNotMatch(b.textContent, /LAPTOP|share|week\.zip/);
  assert.match(b.textContent, /^Copy of\s+is ready$/);
});

test('scrubLocalPaths leaves everything that is not a folder of this PC: web addresses, times, a lone letter and colon, what he typed in a box', () => {
  const doc = createDocument();
  const root = doc.createElement('div');
  const keep = [
    para(doc, 'Open https://www.instagram.com/reel/abc/ and http://127.0.0.1:8787/#/today now'),
    para(doc, 'Every Sun at 19:00 a: b c:d and 5:30 PM'),
    para(doc, 'Note: C is for cat, ratio 3:1/2'),
  ];
  const box = doc.createElement('textarea');
  box.append('C:\\keep\\this\\typed\\path');
  root.append(...keep, box);
  const before = root.textContent;
  assert.equal(scrubLocalPaths(root), 0);
  assert.equal(root.textContent, before);
});

test('scrubLocalPaths: a second pass changes nothing (the page watches itself and scrubs again after every repaint)', () => {
  const doc = createDocument();
  const root = doc.createElement('div');
  root.append(para(doc, 'x \u00b7 ', { tag: 'code', text: 'C:\\a\\b' }, { tag: 'span', text: 'tail' }));
  assert.equal(scrubLocalPaths(root), 1);
  const once = root.textContent;
  assert.equal(scrubLocalPaths(root), 0);
  assert.equal(root.textContent, once);
});

test('a bridged page is scrubbed once it has drawn and again whenever it repaints', async () => {
  const { host, deps, made } = rig();
  let page = null;
  const view = {
    render: async (el) => {
      const p = el.ownerDocument.createElement('p');
      p.append('Folder C:\\Users\\x\\exports ok');
      el.append(p);
      page = el;
      return { destroy() {} };
    },
  };
  await mountLegacyView(host, { name: 'connections', load: async () => view }, deps).ready;
  assert.doesNotMatch(page.textContent, /Users/, 'cut out after the first draw');
  assert.match(page.textContent, /Folder\s+ok/);
  const later = page.ownerDocument.createElement('p'); // the older page repaints and puts a folder in again
  later.append('Again D:/data/exports/week-2 here');
  page.append(later);
  made[0].deliver();
  assert.doesNotMatch(page.textContent, /data\/exports/, 'and again after a repaint');
});
