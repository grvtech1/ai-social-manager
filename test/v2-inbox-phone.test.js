// R4-V2 wave 4, phone pass (R4-PHONE-PASS-PLAN-nov06.md: N2, N5, X1, X2) for the Inbox. Dependency-free (fake DOM, no browser).
// - "More tools" (the older community page, 17,604 px at 390 with 45 comments): on a phone its tabs and buttons are 44 px, a long list shows the
//   first 8 cards and then "Show N more" (8, not 10: 10 cards made the page 2,733 px at 390, over the 2,500 px budget), and each comment's reply area (draft box and its five buttons) is folded behind one summary, one open at a
//   time, without removing a single function (every control is still in the page, and the older page's own handlers are untouched: nodes are moved, not copied);
// - the key chips and the keyboard lines are hidden when the device has no hover (a phone);
// - the reply box is scrolled above the on-screen keyboard (the route's focusin handler is tested in test/v2-triage-logic.test.js).
// Run: node --test test/v2-inbox-phone.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseRules, selectors, declarations } from './v2-css-util.mjs';

globalThis.document = { querySelector: () => null, addEventListener() {}, documentElement: { dataset: {} }, getElementById: () => null };
globalThis.window = globalThis;
globalThis.localStorage = { getItem: () => null, setItem() {} };

const { createDocument, FakeEvent } = await import('./v2-fake-dom.mjs');
const P = await import('../public/v2/features/bridges/inbox.phone.js');
const inbox = await import('../public/v2/features/bridges/inbox.bridge.js');

const tick = () => new Promise((r) => setImmediate(r));
const phone = { isPhone: () => true };
const wide = { isPhone: () => false };

/** The older community page as it is after its first paint: the head, the tabs, and #c-body with n comment cards (flagged ones have no reply area). */
function community(n, { flagged = [], doc = createDocument(), into = null } = {}) {
  const el = (tag, cls = '') => { const e = doc.createElement(tag); if (cls) e.className = cls; return e; };
  const page = into ?? el('div', 'pp-bridge__page');
  if (!into) doc.body.append(page);
  const body = el('div');
  body.id = 'c-body';
  page.append(body);
  const fill = (ids = Array.from({ length: n }, (_, i) => `c${i + 1}`)) => {
    body.replaceChildren(...ids.map((id) => {
      const card = el('div', 'card');
      const head = el('div', 'spread');
      const text = el('p');
      text.textContent = `Comment ${id}`;
      card.append(head, text);
      if (flagged.includes(id)) {
        card.append(el('p', 'small muted'));
        return card;
      }
      const box = el('textarea');
      box.setAttribute('data-draft', id);
      const row = el('div', 'row');
      for (const k of ['gen', 'approve', 'ignore']) { const b = el('button', 'btn sm'); b.setAttribute(`data-${k}`, id); b.textContent = k; row.append(b); }
      card.append(box, row);
      return card;
    }));
  };
  fill();
  return { doc, page, body, fill, el };
}
const folds = (body) => [...body.querySelectorAll('details.pp-bridge-reply')];
const cards = (body) => body.children.filter((c) => c.classList.contains('card'));
const hiddenCards = (body) => cards(body).filter((c) => c.hasAttribute('data-pp-hidden'));
const moreButton = (body) => body.querySelector('.pp-bridge-more button');

test('not a phone: the older page is left exactly as it is', () => {
  const c = community(25);
  P.enhancePage(c.page, wide);
  assert.equal(folds(c.body).length, 0);
  assert.equal(hiddenCards(c.body).length, 0);
  assert.equal(moreButton(c.body), null);
});

test('phone: each comment folds its draft box and its buttons behind one summary; nothing is removed or copied', () => {
  const c = community(3);
  const before = [...c.body.querySelectorAll('button')];
  P.enhancePage(c.page, phone);
  const d = folds(c.body);
  assert.equal(d.length, 3);
  assert.equal(d[0].children[0].localName, 'summary');
  assert.equal(d[0].children[0].textContent, 'Write or send a reply');
  assert.equal(d[0].children[1].localName, 'textarea');
  assert.equal(d[0].children[2].className, 'row');
  assert.deepEqual([...c.body.querySelectorAll('button')], before, 'the same button nodes: the older page\'s own handlers still sit on them');
  assert.equal(c.body.querySelectorAll('textarea[data-draft]').length, 3);
  assert.equal(hiddenCards(c.body).length, 0);
  assert.equal(moreButton(c.body), null, '3 comments need no "Show more"');
});

test('phone: folding twice is the same as folding once (the older page repaints, the watcher runs again)', () => {
  const c = community(12);
  P.enhancePage(c.page, phone);
  P.enhancePage(c.page, phone);
  assert.equal(folds(c.body).length, 12);
  assert.equal(c.body.querySelectorAll('.pp-bridge-more').length, 1);
  assert.equal(c.body.querySelectorAll('summary').length, 12);
});

test('phone: a flagged comment (no reply area) is left alone', () => {
  const c = community(3, { flagged: ['c2'] });
  P.enhancePage(c.page, phone);
  assert.equal(folds(c.body).length, 2);
  assert.equal(cards(c.body)[1].querySelector('details'), null);
});

test('phone: 45 comments show the first 8, then "Show 37 more"; the button reveals them all, and they stay revealed after a repaint', () => {
  assert.equal(P.SHOW_FIRST, 8);
  const c = community(45);
  P.enhancePage(c.page, phone);
  assert.equal(hiddenCards(c.body).length, 37);
  assert.equal(cards(c.body).slice(0, 8).some((x) => x.hasAttribute('data-pp-hidden')), false);
  assert.equal(cards(c.body)[8].hasAttribute('data-pp-hidden'), true, 'the 9th card waits');
  assert.equal(moreButton(c.body).textContent, 'Show 37 more');
  assert.equal(c.body.children.at(-1).className, 'pp-bridge-more', 'the button comes after the last card');
  moreButton(c.body).click();
  assert.equal(hiddenCards(c.body).length, 0);
  assert.equal(moreButton(c.body), null);
  assert.equal(c.body.hasAttribute('data-pp-all'), true);
  c.fill(Array.from({ length: 44 }, (_, i) => `c${i + 1}`)); // the older page repaints after one comment was handled
  P.enhancePage(c.page, phone);
  assert.equal(hiddenCards(c.body).length, 0, 'he asked for all of them');
  assert.equal(moreButton(c.body), null);
});

test('phone: "Show more" moves focus to the first comment it revealed', () => {
  const c = community(14);
  P.enhancePage(c.page, phone);
  moreButton(c.body).click();
  assert.equal(c.doc.activeElement, cards(c.body)[8].querySelector('summary'));
});

test('phone: the count on the button follows the list (a comment handled while it is closed)', () => {
  const c = community(14);
  P.enhancePage(c.page, phone);
  assert.equal(moreButton(c.body).textContent, 'Show 6 more');
  c.fill(Array.from({ length: 12 }, (_, i) => `c${i + 1}`));
  P.enhancePage(c.page, phone);
  assert.equal(moreButton(c.body).textContent, 'Show 4 more');
  c.fill(Array.from({ length: 10 }, (_, i) => `c${i + 1}`));
  P.enhancePage(c.page, phone);
  assert.equal(moreButton(c.body).textContent, 'Show 2 more');
  c.fill(Array.from({ length: 8 }, (_, i) => `c${i + 1}`));
  P.enhancePage(c.page, phone);
  assert.equal(moreButton(c.body), null, '8 or fewer: nothing is hidden');
});

test('phone: one reply area is open at a time, and the open one is reopened when the older page repaints', () => {
  const c = community(5);
  P.enhancePage(c.page, phone);
  const open = (details) => { details.setAttribute('open', ''); details.dispatchEvent(new FakeEvent('toggle', { bubbles: false })); };
  const [a, b] = folds(c.body);
  open(a);
  open(b);
  assert.equal(a.hasAttribute('open'), false, 'opening the second closed the first');
  assert.equal(b.hasAttribute('open'), true);
  c.fill(); // the older page repainted after "Draft reply": the card is new, the reply area must not close under his thumb
  P.enhancePage(c.page, phone);
  assert.deepEqual(folds(c.body).map((x) => x.hasAttribute('open')), [false, true, false, false, false]);
});

test('startPhoneLayout: folds at once, folds again when the older page paints its comments later, ignores its own changes, and stops when the page is gone', () => {
  const c = community(0);
  const ids = ['c1', 'c2', 'c3'];
  let callback = null;
  let disconnected = false;
  let taken = 0;
  class Watcher {
    constructor(fn) { callback = fn; }
    observe() {}
    takeRecords() { taken += 1; return []; }
    disconnect() { disconnected = true; }
  }
  P.startPhoneLayout(c.page, { ...phone, Observer: Watcher });
  assert.equal(folds(c.body).length, 0, 'the comments are not there yet');
  c.fill(ids);
  callback([]);
  assert.equal(folds(c.body).length, 3, 'every comment folded');
  assert.ok(taken >= 1, 'its own changes were taken off the watcher\'s list');
  c.page.remove();
  callback([]);
  assert.equal(disconnected, true);
});

test('startPhoneLayout needs no watcher to work, and a page that is not a phone is never touched', () => {
  const c = community(12);
  P.startPhoneLayout(c.page, { ...phone, Observer: null });
  assert.equal(folds(c.body).length, 12);
  const w = community(12);
  P.startPhoneLayout(w.page, { ...wide, Observer: null });
  assert.equal(folds(w.body).length, 0);
});

test('the Inbox "More tools" bridge hands the drawn page to the phone layout (and does nothing where there is no phone)', async () => {
  const build = (n) => async (page) => { community(n, { doc: page.ownerDocument, into: page }); return {}; };
  for (const [isPhone, expected] of [[true, 12], [false, 0]]) {
    const doc = createDocument();
    const host = doc.createElement('div');
    doc.body.append(host);
    const mod = { render: build(12) };
    const m = inbox.mountLegacy(host, { view: 'community' }, { load: async () => mod, say() {}, paint: (el, markup) => { el.textContent = String(markup); }, Observer: null, phone: { isPhone: () => isPhone, Observer: null } });
    await m.ready;
    await tick();
    assert.equal(host.querySelectorAll('details.pp-bridge-reply').length, expected, isPhone ? 'phone' : 'wide');
    m.destroy();
  }
});

// ---------- the sheets ----------
const css = (file) => fs.readFileSync(new URL(`../public/v2/css/features/${file}`, import.meta.url), 'utf8');
const rulesOf = (file) => parseRules(css(file)).filter((r) => !r.sel.startsWith('@'));
const find = (file, pick) => rulesOf(file).filter((r) => selectors(r.sel).some(pick));
const decl = (r, prop) => declarations(r.body).find((d) => d.prop === prop)?.value;

test('inbox.css: the key chips and the keyboard lines are hidden when the device has no hover (a phone), and also on a coarse pointer', () => {
  for (const klass of ['.pp-kbd', '.pp-kbd-hint', '.pp-tfocus .hint']) {
    const hit = find('inbox.css', (s) => s.endsWith(klass) && !s.includes(':')).filter((r) => /hover: none/.test(r.at ?? ''));
    assert.ok(hit.length, `${klass} is hidden under (hover: none)`);
    assert.equal(decl(hit[0], 'display'), 'none');
    assert.match(hit[0].at, /pointer: coarse/, 'and under a coarse pointer');
  }
});

test('inbox.css: the reply box keeps room above the keyboard when it is scrolled into view', () => {
  const hit = find('inbox.css', (s) => /\.pp-tfocus textarea$/.test(s));
  assert.ok(hit.length);
  assert.match(decl(hit[0], 'scroll-margin-block'), /var\(--pp-space-\d+\)/);
});

test('bridges.css: on a phone the older Inbox page\'s tabs and buttons are 44 px, its hidden cards are hidden, and the fold and the button have a 44 px summary and a full-width button', () => {
  const narrow = (r) => /max-width: 47\.99rem/.test(r.at ?? '');
  const tabs = find('bridges.css', (s) => s.includes('.pp-bridge--community') && s.includes('[role="tab"]')).filter(narrow);
  assert.ok(tabs.length, 'the tabs');
  assert.equal(decl(tabs[0], 'min-height'), 'var(--pp-target)');
  const btns = find('bridges.css', (s) => s.includes('.pp-bridge--community') && s.includes('[class~="btn"]')).filter(narrow);
  assert.ok(btns.length, 'the buttons');
  assert.equal(decl(btns[0], 'min-height'), 'var(--pp-target)');
  const hidden = find('bridges.css', (s) => s.includes('[data-pp-hidden]')).filter(narrow);
  assert.equal(decl(hidden[0], 'display'), 'none');
  const summary = find('bridges.css', (s) => s.includes('.pp-bridge-reply') && s.includes('summary')).filter(narrow);
  assert.equal(decl(summary[0], 'min-height'), 'var(--pp-target)');
  assert.ok(find('bridges.css', (s) => s.includes('.pp-bridge-more')).length, 'the Show more button');
});

test('bridges.css: the fold and the Show more button are only drawn on a phone (a wide screen never has them: the enhancer skips it, and no rule shows them)', () => {
  const wideRules = find('bridges.css', (s) => /pp-bridge-(reply|more)/.test(s)).filter((r) => !/max-width: 47\.99rem/.test(r.at ?? ''));
  assert.deepEqual(wideRules.map((r) => r.sel), [], 'every rule for them sits inside the phone media query');
});
