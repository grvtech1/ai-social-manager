// UI3 step 8 S3 (second review, item 5): after any change the patched transcript must be the same page as a fresh redraw. A small stand-in page parses the real
// docView markup; the patch is applied to it step after step (so a stale detail would pile up), and after every step its text is compared with a fresh docView.
// Two sources of changes: server-style cuts and restores (predict), and documents built from random cut plans (which flip the "All cut" note, make sentences
// drop out, and so on). Where the diff says null the whole transcript is drawn, as the route does, and that is fine: the test is about the cases it patches.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDoc } from '../public/v5/features/edit/doc.model.js';
import { predict } from '../public/v5/features/edit/optimistic.model.js';
import { outputClock } from '../public/v5/features/edit/clock.model.js';
import { docView } from '../public/v5/features/edit/doc.view.js';
import { diffDocView, applyOps } from '../public/v5/features/edit/doc.patch.js';
import { PKG, TAKE, TAKE_ID, RULES } from './v5-edit-fixture.js';

// ---- a small page: elements and text, parsed from the markup the view makes ----
function makePage(markup) {
  const ownerDocument = {
    createElement: (tag) => element(tag, {}),
    createTextNode: (text) => ({ text: String(text), parent: null }),
  };
  function element(tag, attrs) {
    const el = {
      tag, attrs: { ...attrs }, children: [], parent: null, ownerDocument,
      classList: {
        toggle: (c, on) => { const set = new Set((el.attrs.class ?? '').split(' ').filter(Boolean)); if (on) set.add(c); else set.delete(c); el.attrs.class = [...set].join(' '); },
        contains: (c) => (el.attrs.class ?? '').split(' ').includes(c),
      },
      hasAttribute: (k) => k in el.attrs,
      getAttribute: (k) => el.attrs[k] ?? null,
      setAttribute: (k, v) => { el.attrs[k] = String(v); },
      set className(v) { el.attrs.class = String(v); },
      get textContent() { return el.children.map((c) => (c.tag ? c.textContent : c.text)).join(''); },
      set textContent(v) { el.children = [{ text: String(v), parent: el }]; },
      remove: () => { if (el.parent) el.parent.children = el.parent.children.filter((c) => c !== el); },
      after: (...nodes) => { const at = el.parent.children.indexOf(el); nodes.forEach((n) => { n.parent = el.parent; }); el.parent.children.splice(at + 1, 0, ...nodes); },
      querySelector: (sel) => find(el, sel.split(' ').map(compound)),
    };
    return el;
  }
  const compound = (s) => {
    const parts = [...s.matchAll(/\.([\w-]+)|\[([\w-]+)="([^"]*)"\]/g)];
    return (el) => parts.every(([, cls, key, val]) => (cls ? el.classList.contains(cls) : el.attrs[key] === val));
  };
  const walk = (el) => el.children.filter((c) => c.tag).flatMap((c) => [c, ...walk(c)]);
  function find(root, chain) {
    const [head, ...rest] = chain;
    for (const el of walk(root)) {
      if (!head(el)) continue;
      if (!rest.length) return el;
      const inside = find(el, rest);
      if (inside) return inside;
    }
    return null;
  }
  const root = element('div', {});
  let at = root;
  for (const m of String(markup).matchAll(/<(\/?)([a-z0-9]+)([^>]*)>|([^<]+)/g)) {
    if (m[4] !== undefined) { at.children.push({ text: m[4], parent: at }); continue; }
    if (m[1] === '/') { at = at.parent; continue; }
    const attrs = Object.fromEntries([...m[3].matchAll(/([\w-]+)(?:="([^"]*)")?/g)].map((a) => [a[1], a[2] ?? '']));
    const el = element(m[2], attrs);
    el.parent = at;
    at.children.push(el);
    at = el;
  }
  return root;
}

/** The page as text, equal for equal pages: attributes sorted, classes sorted, runs of white space as one space (the browser shows them the same). */
function shape(el) {
  if (!el.tag) return el.text.replace(/\s+/g, ' ');
  const attrs = Object.entries(el.attrs).map(([k, v]) => [k, k === 'class' ? v.split(' ').filter(Boolean).sort().join(' ') : v]).filter(([k, v]) => !(k === 'class' && v === '')).sort(([a], [b]) => a.localeCompare(b));
  const inner = el.children.map(shape).join('').replace(/\s+/g, ' ');
  return `<${el.tag}${attrs.map(([k, v]) => ` ${k}="${v}"`).join('')}>${inner}</${el.tag}>`;
}

// ---- random, repeatable ----
function seeded(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const pick = (rnd, list) => list[Math.floor(rnd() * list.length)];

const N = TAKE.words.length;
const BASE = buildDoc({ pkg: PKG, take: TAKE, rules: RULES });
const planOf = (ranges) => ({ ...PKG, takePlan: { ...PKG.takePlan, wordCuts: ranges.length ? [{ takeId: TAKE_ID, ranges }] : [] } });

/** A random cut plan: sorted, apart from each other, each with its times. */
function randomPlan(rnd) {
  const ranges = [];
  let i = Math.floor(rnd() * 3);
  while (i < N && ranges.length < 4) {
    const last = Math.min(N - 1, i + Math.floor(rnd() * 4));
    if (rnd() < 0.55) ranges.push({ firstWord: i, lastWord: last, from: TAKE.words[i].start, to: TAKE.words[last].end });
    i = last + 2 + Math.floor(rnd() * 3);
  }
  return ranges;
}

const cmd = (ranges, flag) => ({ type: 'words.cut', takeId: TAKE_ID, ranges, cut: flag });
const drawOf = (a) => makePage(String(docView(a.doc, a)));

function chain(seed, step) {
  const rnd = seeded(seed);
  const view = { tab: pick(rnd, ['all', 'all', 'cuts', 'inserts']), selected: pick(rnd, [null, { line: 0 }, { line: 1 }, { insert: 1 }, { insert: 2 }]), offer: null, error: '', locked: false, after: pick(rnd, [{}, {}, { 0: '<div class="edock">dock</div>' }]), marked: pick(rnd, [[], [], [3, 4]]) };
  const mk = (doc, focusLine) => ({ ...view, doc, clock: outputClock(doc, { rules: RULES, speed: 1 }), focusLine });
  let shown = mk(step.first(rnd), 0);
  const page = drawOf(shown);
  const stats = { patched: 0, drawn: 0, allCutFlips: 0 };
  for (let n = 0; n < 40; n += 1) {
    const doc = step.next(rnd, shown.doc);
    const next = mk(doc, rnd() < 0.2 ? pick(rnd, [0, 1, 2, null]) : shown.focusLine);
    const ops = diffDocView(shown, next);
    if (shown.doc.inserts.some((x, i) => x.allCut !== doc.inserts[i]?.allCut)) stats.allCutFlips += 1;
    const fresh = drawOf(next);
    if (ops !== null && applyOps(page, ops)) {
      stats.patched += 1;
    } else {
      stats.drawn += 1; // the route draws the whole transcript
      page.children = fresh.children.map((c) => ({ ...c, parent: page }));
    }
    assert.equal(shape(page), shape(fresh), `seed ${seed}, step ${n}: the patched page differs from a fresh redraw (ops ${JSON.stringify(ops)})`);
    shown = next;
  }
  return stats;
}

const serverSteps = {
  first: () => BASE,
  next: (rnd, doc) => {
    const a = Math.floor(rnd() * N);
    const b = Math.min(N - 1, a + Math.floor(rnd() * 3));
    return predict(doc, cmd([{ firstWord: a, lastWord: b }], rnd() < 0.7));
  },
};
const planSteps = {
  first: (rnd) => buildDoc({ pkg: planOf(randomPlan(rnd)), take: TAKE, rules: RULES }),
  next: (rnd) => buildDoc({ pkg: planOf(randomPlan(rnd)), take: TAKE, rules: RULES }),
};

test('the stand-in page reads the real markup: two different documents differ, the same one does not, and the hooks are found', () => {
  const a = { doc: BASE, clock: outputClock(BASE, { rules: RULES, speed: 1 }), tab: 'all', selected: null, focusLine: 0, offer: null, error: '', locked: false };
  const cutDoc = predict(BASE, cmd([{ firstWord: 4, lastWord: 4 }], true));
  const b = { ...a, doc: cutDoc, clock: outputClock(cutDoc, { rules: RULES, speed: 1 }) };
  assert.equal(shape(drawOf(a)), shape(drawOf(a)));
  assert.notEqual(shape(drawOf(a)), shape(drawOf(b)));
  assert.ok(drawOf(a).querySelector('[data-w="4"]'), 'finds a word by its number');
  assert.ok(drawOf(a).querySelector('.ln[data-line="1"] .ts'), 'finds the time of a sentence');
  assert.ok(drawOf(a).querySelector('[data-tab="cuts"] .ct'), 'finds a count');
});

test('seeded: after every cut or restore the patched transcript is the same page as a fresh redraw (200 chains of 40 steps)', () => {
  let patched = 0;
  for (let seed = 1; seed <= 200; seed += 1) patched += chain(seed, serverSteps).patched;
  assert.ok(patched > 2000, `the patch was used ${patched} times: the test must not be mostly redraws`);
});

test('seeded: documents from random cut plans (insert all cut, sentences left out, pauses) patch to the same page as a redraw, or are drawn whole (200 chains of 40 steps)', () => {
  let flips = 0;
  let patched = 0;
  for (let seed = 1001; seed <= 1200; seed += 1) { const s = chain(seed, planSteps); flips += s.allCutFlips; patched += s.patched; }
  assert.ok(flips > 20, `the "All cut" note flipped ${flips} times`);
  assert.ok(patched > 0, 'some changes in this source are patched too');
});
