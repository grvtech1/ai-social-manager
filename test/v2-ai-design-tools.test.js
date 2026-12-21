// P09 step 4 (v2): the Settings card for imagePosts.designTools, and the rule that with the switch OFF every Image posts screen is today's,
// byte for byte (the golden hashes below were taken from the screens before this step). Built like v2-ai-suggest.test.js.
import './posts-design-helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createDocument } from './v2-fake-dom.mjs';
import * as H from './posts-design-helpers.js';

const A = await import('../public/v2/features/posts/posts.api.js');
const { detailHtml } = await import('../public/v2/features/posts/detail.view.js');
const { listHtml, makeFormHtml } = await import('../public/v2/features/posts/list.view.js');
const { designToolsState, designToolsHtml, wireDesignTools } = await import('../public/v2/features/settings/ai.designtools.js');
const { STRINGS: S } = await import('../public/v2/strings/en.js');

const sha = (s) => createHash('sha256').update(String(s)).digest('hex').slice(0, 16);
const md = (d, ui = {}) => detailHtml(A.buildDetail(d, { options: H.OPTIONS }), ui);
const ready = () => H.detail('approved', { instagram: { ready: true, missing: [], via: null }, value: { passed: 1, total: 2, items: [{ ok: true, label: 'Hook', fix: null, critical: true }, { ok: false, label: 'Source', fix: 'Add a source.', critical: false }] } });
const ROWS = [
  { id: 'a', kind: 'daily', template: 'classic', title: 'One', state: 'review', slides: 4, slideImages: ['/files/a/0.jpg'] },
  { id: 'b', kind: 'news', template: 'chat', title: 'Two', state: 'approved', slides: 5, slideImages: [] },
];

test('guard (green before and after): with the switch off every screen is byte for byte today\'s', () => {
  assert.deepEqual({
    review: sha(md(H.detail('review'))), approved: sha(md(H.detail('approved'))), ready: sha(md(ready())),
    imported: sha(md(H.detail('review', { importStatus: 'verified', importChecks: 'passed' }))),
    pngOnly: sha(md(H.detail('review', { importStatus: 'verified', importChecks: 'passed', spec: null, slideFiles: [], slideText: [] }))), // M2: taken from the parent commit
    list: sha(listHtml(A.buildList(ROWS), {})), empty: sha(listHtml(A.buildList([]), {})), make: sha(makeFormHtml()),
  }, {
    // ready: re-pinned 22 Dec when the checks title changed from "Value check" to "Layout checks" (the only difference on that screen).
    review: 'd8a00f8a1d964465', approved: 'db7d7bdae699ab77', ready: '5b0aecc703c42e2b', imported: '5d3477018588209b', pngOnly: 'e40abaf163d83564',
    list: 'a8728d1044eb490d', empty: 'b62875a29e495b99', make: '895a66fb095d2d70',
  });
});

test('the switch off: an ordinary post, and the list, show nothing new', () => {
  const m = A.buildDetail(H.detail('approved'), { options: H.OPTIONS });
  assert.equal(m.design, null);
  const page = String(detailHtml(m, {}));
  assert.doesNotMatch(page, /Undo last change|Make one picture|Export picture|Approve anyway|You will need to approve again/);
  const list = String(listHtml(A.buildList(ROWS), { designTools: false }));
  assert.doesNotMatch(list, /Single picture|Short guide|Made from/);
  assert.doesNotMatch(String(makeFormHtml({ designTools: false })), /What do you want to make/);
});

test('the switch on: an ordinary post gets the two slide buttons, and the Make form asks what to make', () => {
  const page = String(md(H.detail('review', {}, { on: true, ids: true })));
  assert.match(page, /data-action="slide-single"/);
  assert.match(page, /data-action="undo"/);
  const form = String(makeFormHtml({ designTools: true }));
  assert.match(form, /What do you want to make\?/);
  assert.match(form, /Carousel \(4 to 9 slides\)/);
  assert.match(form, /Short guide \(6 slides: question, examples, how to choose, caveat\)/);
  assert.match(form, /name="shape" value="carousel"[^>]*checked/);
});

test('the empty list keeps today\'s words with the switch off, and names the guide only with it on', () => {
  const off = H.textOf(listHtml(A.buildList([]), { designTools: false }));
  assert.match(off, /No image posts yet/);
  assert.doesNotMatch(off, /short guide/i);
  const on = H.textOf(listHtml(A.buildList([]), { designTools: true }));
  assert.match(on, /No posts yet\. Make a carousel or a short guide\./);
});

test('list tags: "Single picture" / "Short guide" before the kind, and a link to the post a single was made from (switch on only)', () => {
  const rows = [
    { ...ROWS[0], id: 's', shape: 'single', madeFrom: { postId: 'p0', title: 'Gmail tricks' } },
    { ...ROWS[0], id: 'g', shape: 'guide' },
    ROWS[1],
  ];
  const on = String(listHtml(A.buildList(rows), { designTools: true }));
  assert.match(H.textOf(on), /Single picture · Daily trick|Single picture · /);
  assert.match(on, /Made from: <a[^>]*href="#\/posts\/p0"[^>]*>Gmail tricks<\/a>/);
  assert.match(H.textOf(on), /Short guide · /);
  const off = String(listHtml(A.buildList(rows), { designTools: false }));
  assert.doesNotMatch(off, /Single picture|Short guide|Made from/);
});

test('M5: a card links to the post a single was made from only when madeFrom names a post id (a string)', () => {
  const link = (madeFrom) => String(listHtml(A.buildList([{ ...ROWS[0], id: 's', shape: 'single', madeFrom }]), { designTools: true }));
  assert.match(link({ postId: 'p0', title: 'Gmail tricks' }), /href="#\/posts\/p0"/);
  for (const bad of [{ postId: 5, title: 'x' }, { title: 'x' }, { postId: null, title: 'x' }, 'p0', null]) {
    const out = link(bad);
    assert.doesNotMatch(out, /Made from|href="#\/posts\/(5|null|undefined)/, JSON.stringify(bad));
  }
  assert.equal(A.buildList([{ ...ROWS[0], madeFrom: { postId: 5 } }]).cards[0].madeFrom, undefined);
});

const WORDS = S.posts.design.settings;

test('designToolsState: off by default, on only for true', () => {
  assert.deepEqual(designToolsState({}), { checked: false });
  assert.deepEqual(designToolsState({ imagePosts: { designTools: false } }), { checked: false });
  assert.deepEqual(designToolsState({ imagePosts: { designTools: true } }), { checked: true });
});

test('designToolsHtml: the card, its label and help words, the switch pattern of v2', () => {
  const out = String(designToolsHtml({}));
  assert.match(out, /id="ai-design-tools-sw"/);
  assert.match(out, /role="switch"/);
  assert.match(out, /aria-checked="false"/);
  assert.match(out, /aria-labelledby="ai-design-tools-l"/);
  assert.match(H.textOf(out), /Design tools for image posts/);
  assert.match(H.textOf(out), /Adds Short guide, Make one picture, Undo and Export picture\. Off by default\./);
  assert.match(String(designToolsHtml({ imagePosts: { designTools: true } })), /aria-checked="true"/);
});

function rig(doc, checked) {
  const host = doc.createElement('div');
  const sw = doc.createElement('button');
  sw.id = 'ai-design-tools-sw';
  sw.setAttribute('role', 'switch');
  sw.setAttribute('aria-checked', checked);
  const word = doc.createElement('span');
  word.className = 'sw-word';
  word.textContent = checked === 'true' ? 'On' : 'Off';
  sw.append(word);
  host.append(sw);
  doc.body.append(host);
  return { host, sw, word };
}

test('a click saves { imagePosts: { designTools } } and tells him; a failure is anchored on the switch', async () => {
  const doc = createDocument();
  const { host, sw, word } = rig(doc, 'false');
  const calls = [];
  const says = [];
  const problems = [];
  const stop = wireDesignTools(host, { onSaved: () => says.push('refresh') }, { saveSettings: async (patch) => { calls.push(patch); }, done: (t) => says.push(t), problem: (m, a) => problems.push([m, a]) });
  sw.click();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(calls, [{ imagePosts: { designTools: true } }]);
  assert.equal(sw.getAttribute('aria-checked'), 'true');
  assert.equal(word.textContent, 'On');
  assert.deepEqual(says, ['refresh', WORDS.savedOn]);
  stop();
  const bad = rig(doc, 'false');
  const stopBad = wireDesignTools(bad.host, {}, { saveSettings: async () => { throw new Error('Refused'); }, done() {}, problem: (m, a) => problems.push([m, a]) });
  bad.sw.click();
  await new Promise((r) => setImmediate(r));
  assert.equal(bad.sw.getAttribute('aria-checked'), 'false');
  assert.deepEqual(problems, [['Refused', bad.sw]]);
  stopBad();
});

test('L11: the switch keeps keyboard focus after saving, when the card is drawn again', async () => {
  const doc = createDocument();
  const { host, sw } = rig(doc, 'false');
  const redraw = () => { const fresh = rig(doc, 'true'); host.replaceChildren(...fresh.host.childNodes); }; // the page draws the card again: a new switch node
  const stop = wireDesignTools(host, { onSaved: async () => redraw() }, { saveSettings: async () => {}, done() {}, problem() {} });
  sw.focus();
  assert.equal(doc.activeElement, sw);
  sw.click();
  await new Promise((r) => setImmediate(r));
  const now = host.querySelector('#ai-design-tools-sw');
  assert.notEqual(now, sw, 'the switch is a new node');
  assert.equal(doc.activeElement, now, 'focus is back on the same control');
  stop();
  // a switch that did not have focus is not given it
  const other = rig(doc, 'false');
  const stopOther = wireDesignTools(other.host, { onSaved: async () => {} }, { saveSettings: async () => {}, done() {}, problem() {} });
  const input = doc.createElement('button');
  doc.body.append(input);
  input.focus();
  other.sw.click();
  await new Promise((r) => setImmediate(r));
  assert.equal(doc.activeElement, input);
  stopOther();
});

test('Settings > AI draws the card in its own slot, and read-only on a phone', async () => {
  const { aiHtml } = await import('../public/v2/features/settings/ai.view.js');
  const data = {
    settings: { ai: { freeFallbacks: false, fallbackChain: [] }, aiEdit: {}, imagePosts: { designTools: true } }, secrets: { groups: [] }, legBudgets: [], tools: null, aiPause: null, problems: [],
  };
  const page = String(aiHtml(data, {}));
  assert.match(page, /data-slot="design-tools"/);
  assert.match(page, /id="ai-design-tools-sw"[^>]*aria-checked="true"|aria-checked="true"[^>]*id="ai-design-tools-sw"/);
  assert.match(String(aiHtml(data, { readOnly: true })), /id="ai-design-tools-sw"[^>]*aria-disabled="true"|aria-disabled="true"[^>]*id="ai-design-tools-sw"/);
});
