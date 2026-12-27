// App v5 (UI3 U1a): the Make screen side of "a blocked shot -> Settings -> Save -> back to the same shot". A sentence on the shot panel that
// says a Settings switch is off becomes a link to that field WITH the return value (where he came from: this video and this shot), and Make
// opens with the shot named in '?shot=' selected (only when the loaded video has it). Run on stand-ins: no browser, no network.
// What it cannot prove: the real click, real focus and scroll, the real server answer after the switch was turned on.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { STRINGS } from '../public/v5/strings/en.js';
import { linked } from '../public/v5/ui/text-links.js';
import { fromMake } from '../public/v5/features/make/make.data.js';
import { detailView } from '../public/v5/features/make/detail.view.js';
import { optionsView } from '../public/v5/features/make/options.view.js';
import { optionTiles, selectedLine, hintedSelection, defaultSelection } from '../public/v5/features/make/shot.model.js';
import { makeReturn, parseReturn } from '../public/v5/core/return-target.js';
import { looksAvailability } from '../src/looks/availability.js';

const FIX = JSON.parse(fs.readFileSync(new URL('./fixtures/v5-make.json', import.meta.url), 'utf8'));
const make = (change = (m) => m, opts = {}) => fromMake(change(structuredClone(FIX.make)), { estimates: structuredClone(FIX.estimates), preflight: FIX.preflight, ...opts });
const off = (m) => { m.shotPromotion = false; m.shots[3] = { ...m.shots[3], saved: { verdict: 'verified', reason: null } }; return m; };
const unesc = (s) => s.replaceAll('&amp;', '&').replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&lt;', '<').replaceAll('&gt;', '>');
const anchors = (markup) => [...String(markup).matchAll(/<a ([^>]*)>([^<]*)<\/a>/g)].map((m) => ({ attrs: m[1], href: unesc(/href="([^"]*)"/.exec(m[1])?.[1] ?? ''), label: m[2] }));
const BACK4 = makeReturn({ route: 'make', id: 'cnt_makefixture01', shot: 'l4', n: 4 });
const enc = encodeURIComponent;

// ---------- the link ----------
test('linked(): a sentence that names a Settings field gets the return value; an address of the older look never does', () => {
  const [a] = anchors(linked(STRINGS.make.full.off, { back: BACK4 }));
  assert.equal(a.href, `#/settings/reel-engine?field=engineReels.shotPromotion&back=${enc(BACK4)}`);
  assert.equal(a.label, 'Settings, under 3D and paper reels');
  assert.equal(String(linked(STRINGS.make.full.off, { back: BACK4 })).replace(/<[^>]+>/g, ''), STRINGS.make.full.off, 'the words are the same');
  const [check] = anchors(linked(STRINGS.make.notCheckedFix, { back: BACK4 }));
  assert.equal(check.href, `#/settings/reel-engine?field=engineReels.enabled&back=${enc(BACK4)}`);
  const [older] = anchors(linked('It still lives in the older app.', { back: BACK4 }));
  assert.equal(older.href, '/?ui=2', 'the older look has no return state');
  const [accounts] = anchors(linked(STRINGS.post.notConnected.replace('{name}', 'YouTube'), { back: BACK4 }));
  assert.equal(accounts.href, `#/settings/accounts?back=${enc(BACK4)}`, 'Accounts is a group of the new Settings');
});

test('linked(): without a return value, or with one that is not accepted, the links are exactly what they were', () => {
  const plain = anchors(linked(STRINGS.make.full.off))[0].href;
  assert.equal(plain, '#/settings/reel-engine?field=engineReels.shotPromotion');
  for (const bad of [undefined, null, '', 'https://evil.example/', '#/settings', 'javascript:alert(1)', '#/make/a?shot=%41', 42]) {
    assert.equal(anchors(linked(STRINGS.make.full.off, { back: bad }))[0].href, plain, String(bad));
  }
  assert.equal(String(linked('Nothing to do.', { back: BACK4 })), 'Nothing to do.');
});

test('the server\'s "Turn on 3D reels in Settings." becomes a link to the 3D reels switch', () => {
  const sentence = 'Turn on 3D reels in Settings.';
  const [a] = anchors(linked(sentence));
  assert.equal(a.href, '#/settings/reel-engine?field=engineReels.enabled');
  assert.equal(a.label, 'Turn on 3D reels in Settings');
  const [b] = anchors(linked(sentence, { back: BACK4 }));
  assert.equal(b.href, `#/settings/reel-engine?field=engineReels.enabled&back=${enc(BACK4)}`);
});

test('the link and the server say the same words: the server\'s own Fix line for a 3D look that is switched off is linked (a change of wording there would make this fail)', () => {
  const answer = looksAvailability({ checks: [], settings: { engineReels: { enabled: false } }, signals: {}, looks: ['3d'] })['3d'];
  assert.equal(answer.available, false);
  const [a] = anchors(linked(answer.fix));
  assert.ok(a, `the server's words ${JSON.stringify(answer.fix)} have no link`);
  assert.equal(a.href, '#/settings/reel-engine?field=engineReels.enabled');
});

// ---------- the shot panel ----------
test('the full-size 3D shot sentence on shot 4 links to its switch and remembers video + shot 4', () => {
  const state = make(off);
  const out = String(detailView(state, selectedLine(state, 'l4'), {}));
  const [a] = anchors(out).filter((x) => x.label === 'Settings, under 3D and paper reels');
  assert.ok(a, 'the link is there');
  assert.equal(a.href, `#/settings/reel-engine?field=engineReels.shotPromotion&back=${enc('#/make/cnt_makefixture01?shot=l4&n=4')}`);
  assert.match(a.attrs, /class="tlink"/);
  assert.doesNotMatch(a.attrs, /target=/, 'it opens in the same tab');
  assert.equal(parseReturn(decodeURIComponent(a.href.split('back=')[1])).shot, 'l4');
});

test('the return value follows the selected shot: the same sentence on another 3D shot names that shot', () => {
  const state = make((m) => { off(m); m.shots[1] = { ...m.shots[1], saved: { verdict: 'verified', reason: null } }; return m; }); // l2 is a 3D line too
  const out = String(detailView(state, selectedLine(state, 'l2'), {}));
  const [a] = anchors(out).filter((x) => x.label === 'Settings, under 3D and paper reels');
  assert.equal(a.href, `#/settings/reel-engine?field=engineReels.shotPromotion&back=${enc('#/make/cnt_makefixture01?shot=l2&n=2')}`);
});

test('a 3D look that is off on the server shows its Fix as a link to the 3D reels switch, with the return value', () => {
  const state = make((m) => { m.availability['3d'] = { available: false, reason: '3D reels are switched off.', fix: 'Turn on 3D reels in Settings.', waits: 'none' }; return m; });
  const out = String(detailView(state, selectedLine(state, 'l4'), {}));
  const mine = anchors(out).filter((x) => x.label === 'Turn on 3D reels in Settings');
  assert.equal(mine.length, 1);
  assert.equal(mine[0].href, `#/settings/reel-engine?field=engineReels.enabled&back=${enc(BACK4)}`);
  assert.match(out, /<b>Fix:<\/b> <a /, 'it stays a Fix line');
});

test('optionsView on its own (no return value given) keeps the plain Settings link', () => {
  const state = make((m) => { m.availability['3d'] = { available: false, reason: '3D reels are switched off.', fix: 'Turn on 3D reels in Settings.', waits: 'none' }; return m; });
  const tiles = optionTiles(state, selectedLine(state, 'l4'));
  const [a] = anchors(optionsView(tiles));
  assert.equal(a.href, '#/settings/reel-engine?field=engineReels.enabled');
});

test('a video that has no id (never happens in real answers) gives no return value, only the plain link', () => {
  const state = { ...make(off), id: '' };
  const out = String(detailView(state, selectedLine(state, 'l4'), {}));
  const [a] = anchors(out).filter((x) => x.label === 'Settings, under 3D and paper reels');
  assert.equal(a.href, '#/settings/reel-engine?field=engineReels.shotPromotion');
});

// ---------- which shot opens ----------
test('hintedSelection: the shot named in the address if the loaded video has it, else the first one', () => {
  const state = make();
  assert.equal(hintedSelection(state, 'l4'), 'l4');
  assert.equal(hintedSelection(state, 'l8'), 'l8');
  for (const bad of ['l99', '', 'L4', 'constructor', '__proto__', 'toString', 'l4 ', undefined, null, 4, {}, ['l4']]) {
    assert.equal(hintedSelection(state, bad), 'l1', String(bad));
  }
  assert.equal(defaultSelection(state), 'l1');
  assert.equal(hintedSelection({ lines: [] }, 'l4'), null, 'a video with no lines selects nothing');
});

// ---------- the screen opens on it (stand-in page, real mount) ----------
globalThis.document ??= { querySelector: () => null };
globalThis.document.addEventListener ??= () => {};
globalThis.window ??= { addEventListener() {}, location: { hash: '' } };
globalThis.CSS ??= { escape: (s) => String(s) };
const { mount } = await import('../public/v5/features/make/make.route.js');

const tick = () => new Promise((r) => setTimeout(r, 0));
const flush = async () => { for (let i = 0; i < 12; i += 1) await tick(); };

/** Mounts Make on a stand-in page that keeps what each slot was given. `answers` = what the server says (changed between visits). */
async function open({ params = {}, answers = () => FIX.make } = {}) {
  const slots = new Map();
  const slot = (sel) => { if (!slots.has(sel)) slots.set(sel, { innerHTML: '', contains: () => false, querySelector: () => null }); return slots.get(sel); };
  let shell = false;
  const view = {
    get innerHTML() { return ''; },
    set innerHTML(v) { shell = String(v).includes('make-page'); },
    removeAttribute() {}, setAttribute() {}, addEventListener() {},
    querySelector(sel) { if (!shell) return null; if (sel === '.make-page') return {}; return /^#mk-/.test(sel) ? slot(sel) : null; },
  };
  const calls = [];
  const api = async (method, path) => {
    calls.push(`${method} ${path}`);
    if (path.endsWith('/make')) return structuredClone(answers());
    if (path.endsWith('/looks/estimates')) return structuredClone(FIX.estimates);
    if (path === '/api/preflight') return structuredClone(FIX.preflight);
    if (path.startsWith('/api/assets/') || path.includes('waveform')) return structuredClone(FIX.waveform);
    throw Object.assign(new Error('nothing here'), { status: 404 });
  };
  const cleanup = await mount(view, { name: 'make', rest: ['cnt_makefixture01'], params }, { api });
  await flush();
  const panel = () => slot('#mk-sel').innerHTML;
  return { panel, head: () => slot('#mk-head').innerHTML, calls, close: () => cleanup() };
}

test('Make opens on the shot named in ?shot= (the panel shows that shot)', async () => {
  const s = await open({ params: { shot: 'l4' } });
  assert.match(s.panel(), /<h3 id="mk-sel-h">Shot 4 /);
  s.close();
  const t = await open({ params: { shot: 'l2' } });
  assert.match(t.panel(), /<h3 id="mk-sel-h">Shot 2 /);
  t.close();
});

test('Make with no hint, or a hint the video does not have, opens on the first shot as before', async () => {
  for (const params of [{}, { shot: 'l99' }, { shot: '__proto__' }, { shot: '' }]) {
    const s = await open({ params });
    assert.match(s.panel(), /<h3 id="mk-sel-h">Shot 1 /, JSON.stringify(params));
    s.close();
  }
});

test('coming back reads the screen again: with the switch on, the block sentence is gone', async () => {
  let promotion = false;
  const answers = () => { const m = off(structuredClone(FIX.make)); m.shotPromotion = promotion; return m; };
  const before = await open({ params: { shot: 'l4' }, answers });
  assert.match(before.panel(), /mk-full-off/, 'with the switch off the sentence is there');
  assert.match(before.panel(), /Settings, under 3D and paper reels/);
  before.close();
  promotion = true; // he turned it on in Settings and saved
  const after = await open({ params: { shot: 'l4' }, answers });
  assert.doesNotMatch(after.panel(), /mk-full-off/, 'a fresh mount: the sentence is gone');
  assert.doesNotMatch(after.panel(), /Saving 3D shots is switched off/);
  assert.match(after.panel(), /<h3 id="mk-sel-h">Shot 4 /, 'and it is still the same shot');
  assert.ok(after.calls.some((c) => c.endsWith('/make')), 'the server was asked again');
  after.close();
});

test('the route reads the hint from its own address parts (a source pin: the click and scroll are browser-only)', () => {
  const src = fs.readFileSync(new URL('../public/v5/features/make/make.route.js', import.meta.url), 'utf8');
  assert.match(src, /route\.params\?\.shot/);
  assert.match(src, /hintedSelection/);
});
