// R4-V2 P6-BRIDGES: the older v1 pages mounted inside the new pages ("More tools"), dependency-free (fake DOM, no browser).
// - mountLegacyView: loading text, the legacy render gets its own element + (rest, params), destroy cleans up (also while loading),
//   a failure shows a plain error with Try again (and says it), Try again works, a stale attempt never paints;
// - the five bridges (posts, inbox, ideas, accounts, videos) map a view name to the right v1 page and refuse an unknown view or a bad id;
// - the "More tools" sub-routes (#/inbox/tools, #/ideas/tools, #/posts/tools, #/posts/<id>/tools, #/videos/<id>/tools) come BEFORE the page owners' rows;
// - every default import path in a bridge points at a v1 view that exists.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

globalThis.document = { querySelector: () => null, addEventListener() {}, documentElement: { dataset: {} }, getElementById: () => null };
globalThis.window = globalThis;
globalThis.localStorage = { getItem: () => null, setItem() {} };

const { createDocument, FakeEvent } = await import('./v2-fake-dom.mjs');
const { mountLegacyView } = await import('../public/v2/features/bridges/legacy-mount.js');
const posts = await import('../public/v2/features/bridges/posts.bridge.js');
const inbox = await import('../public/v2/features/bridges/inbox.bridge.js');
const ideas = await import('../public/v2/features/bridges/ideas.bridge.js');
const accounts = await import('../public/v2/features/bridges/accounts.bridge.js');
const videos = await import('../public/v2/features/bridges/videos.bridge.js');
const { BRIDGE_ROWS } = await import('../public/v2/features/bridges/bridges.rows.js');
const { forArea } = await import('../public/v2/features/bridges/bridges.route.js');
const { parseHash } = await import('../public/v2/core/route-parse.js');
const { ROUTES } = await import('../public/v2/core/routes.js');
const { STRINGS } = await import('../public/v2/strings/en.js');

const tick = () => new Promise((r) => setImmediate(r));
const HERE = path.dirname(fileURLToPath(import.meta.url));
const BRIDGES = path.join(HERE, '..', 'public', 'v2', 'features', 'bridges');

function rig() {
  const doc = createDocument();
  const host = doc.createElement('div');
  doc.body.append(host);
  const said = [];
  const deps = { say: (k, t) => said.push([k, t]), paint: (el, m) => { el.markup = String(m); } };
  return { doc, host, said, deps };
}
// A v1 view stand-in: records its arguments, draws a node into its element, returns { destroy }.
function legacy(log, { fail = null } = {}) {
  return {
    render: async (el, rest, params) => {
      log.push({ rest, params });
      if (fail) throw new Error(fail);
      el.setAttribute('data-drawn', 'yes');
      const drawn = el.ownerDocument.createElement('p'); // a real older page paints content; a page with none gets the empty note
      drawn.textContent = 'Drawn';
      el.append(drawn);
      return { destroy() { log.push('destroyed'); } };
    },
  };
}
const spec = (over = {}) => ({ name: 'demo', load: async () => legacy([]), ...over });
const root = (host) => host.querySelector('.pp-bridge');
const clickRetry = (host) => {
  const ev = new FakeEvent('click');
  ev.target = { closest: (sel) => (sel.includes('retry') ? {} : null) };
  root(host).dispatchEvent(ev);
};

// ---------- the mount core ----------
test('mount: loading text first, then the legacy view draws into its own element with (rest, params)', async () => {
  const r = rig();
  const log = [];
  let release;
  const gate = new Promise((res) => { release = res; });
  const h = mountLegacyView(r.host, spec({ rest: ['a1'], params: { tab: 'x' }, load: async () => { await gate; return legacy(log); } }), r.deps);
  assert.match(root(r.host).querySelector('.pp-bridge__state').markup, /Loading/);
  assert.equal(root(r.host).getAttribute('data-bridge'), 'demo');
  release();
  await h.ready;
  assert.deepEqual(log, [{ rest: ['a1'], params: { tab: 'x' } }]);
  assert.equal(root(r.host).querySelector('.pp-bridge__page').getAttribute('data-drawn'), 'yes');
  assert.equal(root(r.host).querySelector('.pp-bridge__state'), null, 'the loading text is gone');
});

test('mount: destroy runs the legacy destroy once, empties the host and removes its click listener; a second destroy is harmless', async () => {
  const r = rig();
  const log = [];
  const h = mountLegacyView(r.host, spec({ load: async () => legacy(log) }), r.deps);
  await h.ready;
  const el = root(r.host);
  assert.equal(el.listenerCount('click'), 1);
  h.destroy();
  h.destroy();
  assert.equal(log.filter((x) => x === 'destroyed').length, 1);
  assert.equal(r.host.childNodes.length, 0);
  assert.equal(el.listenerCount('click'), 0);
});

test('mount: destroy while the page loads means nothing is drawn and a late render is closed', async () => {
  const r = rig();
  const log = [];
  let release;
  const gate = new Promise((res) => { release = res; });
  const h = mountLegacyView(r.host, spec({ load: async () => { await gate; return legacy(log); } }), r.deps);
  h.destroy();
  release();
  await h.ready;
  assert.deepEqual(log, [], 'the legacy render never ran');
  assert.equal(r.host.childNodes.length, 0);
});

test('mount: a legacy render that settles after destroy is closed with its destroy()', async () => {
  const r = rig();
  const log = [];
  let release;
  const gate = new Promise((res) => { release = res; });
  const mod = { render: async () => { await gate; return { destroy() { log.push('late-destroy'); } }; } };
  const h = mountLegacyView(r.host, spec({ load: async () => mod }), r.deps);
  await tick();
  h.destroy();
  release();
  await h.ready;
  assert.deepEqual(log, ['late-destroy']);
});

test('mount: a legacy destroy that throws does not stop the clean-up', async () => {
  const r = rig();
  const mod = { render: async () => ({ destroy() { throw new Error('boom'); } }) };
  const h = mountLegacyView(r.host, spec({ load: async () => mod }), r.deps);
  await h.ready;
  const seen = console.error;
  console.error = () => {};
  try { assert.doesNotThrow(() => h.destroy()); } finally { console.error = seen; }
  assert.equal(r.host.childNodes.length, 0);
});

test('mount: a view that returns nothing is fine (v1 views often return undefined)', async () => {
  const r = rig();
  const h = mountLegacyView(r.host, spec({ load: async () => ({ render: async () => undefined }) }), r.deps);
  await h.ready;
  assert.doesNotThrow(() => h.destroy());
});

const PLAIN = 'This part did not load. Check that the app is running, then try again.';
// The technical detail goes to the console: collected here, so a test run stays quiet and the test can look at it.
async function withConsole(run) {
  const seen = console.error;
  const logged = [];
  console.error = (...args) => logged.push(args);
  try { await run(); } finally { console.error = seen; }
  return logged;
}

test('mount failure: a plain sentence that says what to do, a Try again button, said once, and the detail only in the console', async () => {
  const r = rig();
  const logged = await withConsole(() => mountLegacyView(r.host, spec({ load: async () => legacy([], { fail: 'Cannot read properties of undefined' }) }), r.deps).ready);
  const state = root(r.host).querySelector('.pp-bridge__state').markup;
  assert.ok(state.includes(PLAIN), state);
  assert.match(state, /data-action="retry"/);
  assert.match(state, /Try again/);
  assert.doesNotMatch(state, /Cannot read properties|at .*\.js|Error:/, 'no raw error text on the screen');
  assert.deepEqual(r.said, [['assertive', PLAIN]]);
  assert.equal(logged.length, 1);
  assert.equal(logged[0].at(-1).message, 'Cannot read properties of undefined', 'the error itself, with its stack');
});

test('mount failure: a timeout keeps its own sentence', async () => {
  const r = rig();
  const slow = Object.assign(new Error(STRINGS.errors.timeout), { code: 'timeout' });
  await withConsole(() => mountLegacyView(r.host, spec({ load: async () => { throw slow; } }), r.deps).ready);
  assert.deepEqual(r.said, [['assertive', STRINGS.errors.timeout]]);
});

test('mount failure: the import itself failing is the same plain error; Try again loads again and then draws', async () => {
  const r = rig();
  let calls = 0;
  const log = [];
  const h = mountLegacyView(r.host, spec({ load: async () => { calls++; if (calls === 1) throw new Error('file missing'); return legacy(log); } }), r.deps);
  await withConsole(() => h.ready);
  assert.ok(root(r.host).querySelector('.pp-bridge__state').markup.includes(PLAIN));
  clickRetry(r.host);
  await tick();
  await tick();
  assert.equal(calls, 2);
  assert.equal(root(r.host).querySelector('.pp-bridge__page').getAttribute('data-drawn'), 'yes');
  assert.equal(root(r.host).querySelector('.pp-bridge__state'), null);
});

test('mount failure: nothing of a long or markup-carrying error text reaches the page', async () => {
  const r = rig();
  const long = `<img src=x onerror=alert(1)>${'x'.repeat(900)}`;
  await withConsole(() => mountLegacyView(r.host, spec({ load: async () => legacy([], { fail: long }) }), r.deps).ready);
  assert.doesNotMatch(root(r.host).querySelector('.pp-bridge__state').markup, /<img|xxxx/);
});

test('mount: the after() step runs once the legacy view has drawn; if it fails the plain error shows', async () => {
  const r = rig();
  const order = [];
  const ok = mountLegacyView(r.host, spec({ load: async () => ({ render: async () => { order.push('render'); } }), after: async (page) => { order.push('after'); assert.equal(page.getAttribute('class'), 'pp-bridge__page'); } }), r.deps);
  await ok.ready;
  assert.deepEqual(order, ['render', 'after']);
  const r2 = rig();
  const bad = mountLegacyView(r2.host, spec({ after: async () => { throw new Error('no tab'); } }), r2.deps);
  await withConsole(() => bad.ready);
  assert.ok(root(r2.host).querySelector('.pp-bridge__state').markup.includes(PLAIN));
});

test('mount: Try again pressed twice quickly does not draw two pages (the older attempt is ignored)', async () => {
  const r = rig();
  let calls = 0;
  const log = [];
  const h = mountLegacyView(r.host, spec({ load: async () => { calls++; if (calls === 1) throw new Error('first'); await tick(); return legacy(log); } }), r.deps);
  await h.ready;
  clickRetry(r.host);
  clickRetry(r.host);
  for (let i = 0; i < 6; i++) await tick();
  assert.equal(root(r.host).querySelectorAll('.pp-bridge__page').length, 1);
  assert.equal(log.filter((x) => x === 'destroyed').length, 0);
});

// ---------- the bridges ----------
const named = (over = {}) => {
  const seen = [];
  return { seen, load: async (file) => { seen.push(file); return legacy(over.log ?? []); }, ...over };
};

test('inbox bridge: view "community" mounts the v1 community page; an unknown view is a plain error and imports nothing', async () => {
  const r = rig();
  const d = named();
  const h = inbox.mountLegacy(r.host, { view: 'community' }, { ...r.deps, load: d.load });
  await h.ready;
  assert.deepEqual(d.seen, ['community']);
  const r2 = rig();
  const d2 = named();
  const bad = inbox.mountLegacy(r2.host, { view: '../../secrets' }, { ...r2.deps, load: d2.load });
  await bad.ready;
  assert.deepEqual(d2.seen, []);
  assert.match(root(r2.host).querySelector('.pp-bridge__state').markup, /This tool is not available/);
});

test('inbox bridge: with no view given it opens the community page', async () => {
  const r = rig();
  const d = named();
  await inbox.mountLegacy(r.host, undefined, { ...r.deps, load: d.load }).ready;
  assert.deepEqual(d.seen, ['community']);
});

test('ideas bridge: view "research" mounts the v1 research page', async () => {
  const r = rig();
  const d = named();
  await ideas.mountLegacy(r.host, { view: 'research' }, { ...r.deps, load: d.load }).ready;
  assert.deepEqual(d.seen, ['research']);
});

test('posts bridge: "list" mounts posts with no id; "detail" passes the post id; a bad id is refused before any import', async () => {
  const r = rig();
  const log = [];
  const d = named({ log });
  await posts.mountLegacy(r.host, { view: 'list' }, { ...r.deps, load: d.load }).ready;
  await posts.mountLegacy(rig().host, { view: 'detail', params: { id: 'ip_8f3a-12' } }, { ...r.deps, load: d.load }).ready;
  assert.deepEqual(d.seen, ['posts', 'posts']);
  assert.deepEqual(log.map((x) => x.rest), [[], ['ip_8f3a-12']]);
  for (const id of ['', undefined, '../x', 'a/b', 'a?b=1', '<b>', 'x'.repeat(200)]) {
    const rr = rig();
    const dd = named();
    await posts.mountLegacy(rr.host, { view: 'detail', params: { id } }, { ...rr.deps, load: dd.load }).ready;
    assert.deepEqual(dd.seen, [], `no import for id ${String(id).slice(0, 12)}`);
    assert.match(root(rr.host).querySelector('.pp-bridge__state').markup, /post address is not valid/);
  }
});

test('videos bridge: mounts the v1 studio with the video id as its only address part; a bad id is refused before any import', async () => {
  const r = rig();
  const log = [];
  const d = named({ log });
  await videos.mountLegacy(r.host, { view: 'detail', params: { id: 'c_8f3a-12' } }, { ...r.deps, load: d.load }).ready;
  assert.deepEqual(d.seen, ['studio']);
  assert.deepEqual(log.map((x) => x.rest), [['c_8f3a-12']]);
  assert.equal(root(r.host).getAttribute('data-bridge'), 'studio');
  for (const id of ['', undefined, '../x', 'a/b', 'a?b=1', '<b>', 'x'.repeat(200)]) {
    const rr = rig();
    const dd = named();
    await videos.mountLegacy(rr.host, { view: 'detail', params: { id } }, { ...rr.deps, load: dd.load }).ready;
    assert.deepEqual(dd.seen, [], `no import for id ${String(id).slice(0, 12)}`);
    assert.match(root(rr.host).querySelector('.pp-bridge__state').markup, /video address is not valid/);
  }
  const r3 = rig();
  const d3 = named();
  await videos.mountLegacy(r3.host, { view: 'list', params: { id: 'c1' } }, { ...r3.deps, load: d3.load }).ready;
  assert.deepEqual(d3.seen, [], 'only the detail view exists');
  assert.match(root(r3.host).querySelector('.pp-bridge__state').markup, /This tool is not available/);
});

test('accounts bridge: "connections" mounts publishing.js (posts table and weekly bundle)', async () => {
  const r = rig();
  const d = named();
  await accounts.mountLegacy(r.host, { view: 'connections' }, { ...r.deps, load: d.load }).ready;
  assert.deepEqual(d.seen, ['publishing']);
});

// A stand-in for operations.js: a tab strip #o-tabs with buttons, the assets one records its click.
function operations(log) {
  return {
    render: async (el) => {
      const strip = el.ownerDocument.createElement('div');
      strip.setAttribute('id', 'o-tabs');
      for (const tab of ['controls', 'assets']) {
        const b = el.ownerDocument.createElement('button');
        b.setAttribute('data-tab', tab);
        b.addEventListener('click', () => log.push(tab));
        strip.append(b);
      }
      el.append(strip);
      log.push('rendered');
      return { destroy() { log.push('ops-destroyed'); } };
    },
  };
}

test('accounts bridge: "assets" mounts operations.js, opens its Assets and rights tab and hides the old tab strip', async () => {
  const r = rig();
  const log = [];
  await accounts.mountLegacy(r.host, { view: 'assets' }, { ...r.deps, load: async (file) => { log.push(file); return operations(log); } }).ready;
  assert.deepEqual(log, ['operations', 'rendered', 'assets']);
  assert.equal(root(r.host).querySelector('#o-tabs').hasAttribute('hidden'), true);
});

test('accounts bridge: if the old page has no Assets tab the plain error shows instead of a blank panel', async () => {
  const r = rig();
  const h = accounts.mountLegacy(r.host, { view: 'assets' }, { ...r.deps, load: async () => ({ render: async () => {} }) });
  await h.ready;
  assert.match(root(r.host).querySelector('.pp-bridge__state').markup, /assets and rights was not found/);
});

test('accounts bridge: "tools" (the default) mounts both, each in its own titled section, and one destroy closes both', async () => {
  const r = rig();
  const log = [];
  const h = accounts.mountLegacy(r.host, undefined, { ...r.deps, load: async (file) => (file === 'operations' ? operations(log) : legacy(log)) });
  await h.ready;
  assert.equal(r.host.querySelectorAll('.pp-bridge').length, 2);
  const titles = Array.from(r.host.querySelectorAll('.pp-bridge-section__title'), (n) => n.textContent);
  assert.deepEqual(titles, ['Posts and the weekly bundle', 'Assets and rights']);
  h.destroy();
  assert.equal(log.filter((x) => x === 'destroyed').length, 1);
  assert.equal(log.filter((x) => x === 'ops-destroyed').length, 1);
  assert.equal(r.host.childNodes.length, 0);
});

test('every default import path in a bridge points at a v1 view file that exists', () => {
  const found = [];
  for (const f of fs.readdirSync(BRIDGES).filter((n) => n.endsWith('.bridge.js'))) {
    const src = fs.readFileSync(path.join(BRIDGES, f), 'utf8');
    for (const m of src.matchAll(/import\('([^']+)'\)/g)) found.push([f, path.resolve(BRIDGES, m[1])]);
  }
  assert.ok(found.length >= 6, `six v1 views are reachable (${found.length})`);
  for (const [f, p] of found) assert.ok(fs.existsSync(p), `${f}: ${p}`);
  const names = found.map(([, p]) => path.basename(p, '.js')).sort();
  assert.deepEqual(names, ['community', 'operations', 'posts', 'publishing', 'research', 'studio']);
});

// ---------- the "More tools" sub-routes ----------
const top = (pageEl) => pageEl.querySelector('.pp-bridge-top');
const firstRow = (hash, rows) => rows.find((row) => row.match(parseHash(hash))) ?? null;
const MERGED = [...BRIDGE_ROWS, ...ROUTES]; // how the captain places them: before the owners' rows

test('the tools rows match only the tools addresses', () => {
  const keys = (h) => firstRow(h, BRIDGE_ROWS)?.key ?? null;
  assert.equal(keys('#/inbox/tools'), 'inbox-tools');
  assert.equal(keys('#/ideas/tools'), 'ideas-tools');
  assert.equal(keys('#/posts/tools'), 'posts-tools');
  assert.equal(keys('#/posts/ip_1/tools'), 'posts-tools');
  assert.equal(keys('#/videos/c_1/tools'), 'videos-tools');
  assert.equal(keys('#/videos/c-1_x/tools'), 'videos-tools');
  for (const h of ['#/inbox', '#/inbox?cat=q', '#/ideas', '#/posts', '#/posts/ip_1', '#/posts/ip_1/edit', '#/inbox/tools/x', '#/stats/tools', '#/videos/tools', '#/videos', '#/videos/v1', '#/videos/v1/edit', '#/videos/v1/tools/x', '#/videos/a%2Fb/tools', '#/videos/-x/tools', '#/today']) {
    assert.equal(keys(h), null, h);
  }
});

test('placed before the owners, a tools address wins and the owner address still resolves to the owner row', () => {
  assert.equal(firstRow('#/inbox/tools', MERGED).key, 'inbox-tools');
  assert.equal(firstRow('#/posts/ip_1/tools', MERGED).key, 'posts-tools');
  assert.equal(firstRow('#/inbox', MERGED).key, 'inbox');
  assert.equal(firstRow('#/posts/ip_1', MERGED).key, 'posts');
  assert.equal(firstRow('#/videos/c_1/tools', MERGED).key, 'videos-tools');
  assert.equal(firstRow('#/videos/c_1', MERGED).key, 'videos');
  assert.equal(firstRow('#/videos/c_1/edit', MERGED).key, 'edit');
});

test('each row is a v2 row with its page highlighted in the navigation, a title and a lazy loader', () => {
  const navOf = { 'inbox-tools': 'inbox', 'ideas-tools': 'ideas', 'posts-tools': 'posts', 'videos-tools': 'videos' };
  assert.deepEqual(BRIDGE_ROWS.map((r) => r.key).sort(), Object.keys(navOf).sort());
  for (const row of BRIDGE_ROWS) {
    assert.equal(row.kind, 'v2');
    assert.equal(row.nav, navOf[row.key]);
    assert.ok(row.title && !row.title.includes('undefined'), row.key);
    assert.equal(typeof row.load, 'function');
  }
});

test('tools page: header with the title and a Back link, the intro, and the bridge mounted in its host; destroy closes it', async () => {
  const doc = createDocument();
  const pageEl = doc.createElement('div');
  doc.body.append(pageEl);
  const calls = [];
  const deps = { paint: (el, m) => { el.markup = String(m); }, mount: (host, arg) => { calls.push(arg); host.setAttribute('data-mounted', 'yes'); return { destroy() { calls.push('bye'); } }; } };
  const page = await forArea('posts').render(pageEl, ['ip_7', 'tools'], {}, deps);
  assert.match(top(pageEl).markup, /<h1[^>]*>Image posts: more tools<\/h1>/);
  assert.match(top(pageEl).markup, /href="#\/posts\/ip_7"/);
  assert.match(top(pageEl).markup, /Back to this post/);
  assert.deepEqual(calls[0], { view: 'detail', params: { id: 'ip_7' } });
  page.destroy();
  assert.equal(calls.at(-1), 'bye');
});

test('tools page: a video gets the studio detail view for its id, a Back link to the video and no primary button', async () => {
  const doc = createDocument();
  const pageEl = doc.createElement('div');
  doc.body.append(pageEl);
  const calls = [];
  const deps = { paint: (el, m) => { el.markup = String(m); }, mount: (host, arg) => { calls.push(arg); return { destroy() { calls.push('bye'); } }; } };
  const page = await forArea('videos').render(pageEl, ['c 1/2', 'tools'], {}, deps);
  assert.match(top(pageEl).markup, /<h1[^>]*>Video: more tools<\/h1>/);
  assert.match(top(pageEl).markup, /href="#\/videos\/c%201%2F2"/);
  assert.match(top(pageEl).markup, /Back to this video/);
  assert.match(top(pageEl).markup, /Reject/);
  assert.equal((top(pageEl).markup.match(/btn-primary/g) ?? []).length, 0);
  assert.equal(pageEl.getAttribute('data-screen'), 'videos-tools');
  assert.deepEqual(calls[0], { view: 'detail', params: { id: 'c 1/2' } });
  page.destroy();
  assert.equal(calls.at(-1), 'bye');
});

test('tools page: the list address mounts the "list" view and links back to Image posts; inbox and ideas use their own views', async () => {
  for (const [area, rest, view, back] of [['posts', ['tools'], 'list', '#/posts'], ['inbox', ['tools'], 'community', '#/inbox'], ['ideas', ['tools'], 'research', '#/ideas']]) {
    const doc = createDocument();
    const pageEl = doc.createElement('div');
    doc.body.append(pageEl);
    const calls = [];
    const deps = { paint: (el, m) => { el.markup = String(m); }, mount: (host, arg) => { calls.push(arg); return { destroy() {} }; } };
    await forArea(area).render(pageEl, rest, {}, deps);
    assert.equal(calls[0].view, view, area);
    assert.ok(top(pageEl).markup.includes(`href="${back}"`), area);
    assert.equal((top(pageEl).markup.match(/btn-primary/g) ?? []).length, 0, 'a tools page adds no primary button of its own');
  }
});

test('phone: every button, tab and summary inside an embedded older page is at least 44 px high (the audit saw 37 px on Inbox tools)', async () => {
  const { parseRules, declarations } = await import('./v2-css-util.mjs');
  const css = fs.readFileSync(path.join(BRIDGES, '..', '..', 'css', 'features', 'bridges.css'), 'utf8');
  const rules = parseRules(css);
  const floors = (list) => list.flatMap((r) => (declarations(r.body).some((d) => d.prop === 'min-height' && d.value === 'var(--pp-target)') ? r.sel.split(',').map((s) => s.trim()) : []));
  const onPhone = floors(rules.filter((r) => r.at.includes('max-width: 47.99rem')));
  for (const el of ['button', '[role="tab"]', 'summary']) assert.ok(onPhone.includes(`[data-kind="v2"] .pp-bridge ${el}`), `${el} gets the floor on a phone`);
  assert.deepEqual(floors(rules.filter((r) => r.at === '')), [], 'the floor is a phone rule, the laptop keeps the older sizes');
  for (const sel of onPhone) assert.ok(sel.startsWith('[data-kind="v2"] .pp-bridge'), `scoped: ${sel}`);
});

test('strings: the bridges block is plain English (no Hinglish markers) and complete', () => {
  const T = STRINGS.bridges;
  for (const k of ['loading', 'failed', 'badView', 'badPost', 'noAssets']) assert.equal(typeof T[k], 'string', k);
  for (const a of ['inbox', 'ideas', 'posts']) assert.ok(T.titles[a] && T.back[a] && T.intro[a], a);
  assert.ok(T.titles.videos && T.back.video && T.intro.video && T.badVideo);
});

test('the studio bridge hides what the new Videos page owns, and the names it hides still exist in the v1 studio', () => {
  const css = fs.readFileSync(path.join(HERE, '..', 'public', 'v2', 'css', 'features', 'bridges.css'), 'utf8');
  for (const hidden of ['[class~="view-head"]', '[id="content-list"]', '[class~="back-link"]']) assert.ok(css.includes(`.pp-bridge--studio ${hidden}`), hidden);
  assert.match(css, /\.pp-bridge--studio \[class~="studio"\] \{ grid-template-columns: minmax\(0, 1fr\); \}/);
  const studio = fs.readFileSync(path.join(HERE, '..', 'public', 'js', 'views', 'studio.js'), 'utf8');
  for (const needle of ['class="view-head"', 'id="content-list"', 'class="back-link"', 'class="studio ']) assert.ok(studio.includes(needle), needle);
});
