// R4-V2 F2 browser test (integration worktree only: it boots the real server and a browser, and needs F1's ui switch merged).
// Every v1 route renders inside the v2 shell (the legacy adapter, plan 2.5): the 12 v1 routes plus #/learning, in the shell
// with the ui=2 cookie; the previous page's destroy() runs on leave; toast() and modal() work; route focus lands on the view
// with no announcement; /?ui=1 still gives v1. The server runs with ASM_NO_WORKER=1 on a throw-away data folder with one video.
// Same CDP pattern as test/c2-studio-review-browser.test.js and scripts/smoke/screens.mjs. Skipped without a browser or without F1.
// Run (PowerShell, from the integration worktree): node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/v2-legacy-adapter-browser.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureDataDirs, paths } from '../src/config.js';
import { openDatabase } from '../src/db/database.js';
import { getSettings } from '../src/core/settings.js';
import { createContentItem, addVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { SESSION_COOKIE } from '../src/web/session.js';
import { launchBrowser, locateBrowser } from '../src/media/cdp.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const skip = !locateBrowser() ? 'no browser installed' : !fs.existsSync(path.join(root, 'src/web/ui-switch.js')) ? 'needs F1 merged (src/web/ui-switch.js): the server must serve public/v2/index.html for the ui=2 cookie' : false;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The server, the browser and one page, started on first use and ended once. */
let booting = null;
function boot() {
  booting ??= (async () => {
    // One video in a database the server then opens: #/studio/<id> and #/editor/<id> need something to show.
    ensureDataDirs();
    const db = openDatabase(path.join(paths.data, 'app.db'));
    const item = createContentItem(db, { title: 'Adapter test video', series: 'ai-in-30', pillar: 'tutorial' });
    addVersion(db, item.id, { ...packageFromIdea(getIdea('token-basics'), getSettings(db)), presenter: { mode: 'none', assetId: null, focusY: 0.4 } }, { createdBy: 'owner' });
    db.close();

    const port = 21000 + Math.floor(Math.random() * 400) * 2;
    const base = `http://127.0.0.1:${port}`;
    const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/server.js'], {
      cwd: root, stdio: 'ignore',
      env: { ...process.env, ASM_PORT: String(port), ASM_SHARE_PORT: String(port + 1), ASM_DATA_DIR: paths.data, ASM_NO_WORKER: '1', ASM_DISABLE_WHISPER: '1', ASM_NO_MODEL_DOWNLOADS: '1' },
    });
    for (let i = 0; i < 80; i += 1) {
      try { if ((await fetch(`${base}/api/health`)).ok) break; } catch { /* starting */ }
      await sleep(300);
    }
    const key = fs.readFileSync(path.join(paths.data, 'session.key'), 'utf8').trim();

    const browser = await launchBrowser({ width: 1440, height: 900 });
    const { cdp } = browser;
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    const send = (m, p = {}) => cdp.send(m, p, sessionId);
    cdp.on('Page.javascriptDialogOpening', (p, sid) => { if (sid === sessionId) send('Page.handleJavaScriptDialog', { accept: false }).catch(() => {}); });
    await send('Page.enable');
    await send('Runtime.enable');
    await send('Network.enable');
    await send('Network.setCookie', { name: SESSION_COOKIE, value: key, url: base, httpOnly: true, sameSite: 'Strict' });

    const evalJs = async (expression) => {
      const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error(`${r.exceptionDetails.text}: ${r.exceptionDetails.exception?.description ?? ''}`);
      return r.result.value;
    };
    const wait = async (expression, ms = 20_000) => {
      const end = Date.now() + ms;
      for (;;) {
        if (await evalJs(expression).catch(() => false)) return;
        if (Date.now() > end) throw new Error(`Timed out: ${expression}\nPage: ${await evalJs('document.body?.innerText?.slice(0, 400)').catch(() => '')}`);
        await sleep(150);
      }
    };
    let nav = 0;
    /** A fresh page load at `hash` (a new query each time, so the browser reloads), in the shell `ui` (1 or 2), at `width` px. */
    const open = async (hash, { ui = 2, width = 1440 } = {}) => {
      await send('Network.setCookie', { name: 'ui', value: String(ui), url: base, httpOnly: true, sameSite: 'Strict' });
      await send('Emulation.setDeviceMetricsOverride', { width, height: width < 600 ? 844 : 900, deviceScaleFactor: 1, mobile: width < 600 });
      nav += 1;
      await send('Page.navigate', { url: `${base}/?n=${nav}${hash}` });
      await wait('document.readyState === "complete"');
    };
    const drawn = '(() => { const v = document.getElementById("view"); return Boolean(v) && !v.hasAttribute("aria-busy") && v.children.length > 0 && !v.querySelector(".skeleton-view"); })()';
    return {
      item, evalJs, wait, open, drawn,
      close: async () => {
        await browser.close().catch(() => {});
        child.kill();
        await sleep(800);
      },
    };
  })();
  return booting;
}
test.after(async () => { if (booting) await (await booting).close(); });

const ID = '<id>';
// [v1 hash, the v2 hash it ends at, route key, page title, kind]: the 12 v1 views, #/studio/<id> and #/learning.
// Wave 2: kind is 'v2' for the pages that were rebuilt (Today, Videos, Ideas, Inbox, Stats, Image posts, Settings, Calendar, Automations); the editor and the Media library stay 'legacy'.
const ROUTES = [
  ['#/home', '#/today', 'today', 'Today', 'v2'],
  ['#/overview', '#/today', 'today', 'Today', 'v2'],
  ['#/studio', '#/videos', 'videos', 'Videos', 'v2'],
  [`#/studio/${ID}`, `#/videos/${ID}`, 'videos', 'Videos', 'v2'],
  [`#/editor/${ID}`, `#/videos/${ID}/edit`, 'edit', 'Edit video', 'legacy'],
  ['#/posts', '#/posts', 'posts', 'Image posts', 'v2'],
  ['#/calendar', '#/calendar', 'calendar', 'Calendar', 'v2'],
  ['#/media', '#/media', 'media', 'Media library', 'legacy'],
  ['#/research', '#/ideas', 'ideas', 'Ideas', 'v2'],
  ['#/publishing', '#/settings/accounts', 'settings', 'Settings', 'v2'],
  ['#/analytics', '#/stats', 'stats', 'Stats', 'v2'],
  ['#/learning', '#/stats?tab=learning', 'stats', 'Stats', 'v2'],
  ['#/community', '#/inbox', 'inbox', 'Inbox', 'v2'],
  ['#/operations', '#/settings/system', 'settings', 'Settings', 'v2'],
  ['#/setup', '#/settings', 'settings', 'Settings', 'v2'],
  ['#/setup?tab=production&section=voice', '#/settings/voice?section=voice', 'settings', 'Settings', 'v2'], // the link src/ops/health.js builds
  ['#/setup?tab=advanced', '#/settings/system?tab=advanced', 'settings', 'Settings', 'v2'],
];

test('each of the 12 v1 routes (and #/learning) renders inside the v2 shell', { skip, timeout: 300_000 }, async () => {
  const page = await boot();
  const failures = [];
  for (const [from, to, key, title, kind] of ROUTES) {
    const v1 = from.replace(ID, page.item.id);
    const v2 = to.replace(ID, page.item.id);
    await page.open(v1);
    try {
      await page.wait(page.drawn);
      const got = await page.evalJs(`({ hash: location.hash, route: document.documentElement.dataset.route, kind: document.getElementById('view').dataset.kind, title: document.title, error: Boolean(document.querySelector('[data-load-error]')), text: document.getElementById('view').innerText.trim().length, shell: Boolean(document.getElementById('tab-nav')) })`);
      assert.equal(got.shell, true, 'the v2 shell is what answered');
      assert.equal(got.hash, v2, 'the old address was replaced by the new one');
      assert.equal(got.route, key);
      assert.equal(got.kind, kind);
      assert.equal(got.title, `${title} · AI PopUp`);
      assert.equal(got.error, false, 'the router showed no load error');
      assert.ok(got.text > 0, 'the page drew something');
    } catch (err) {
      failures.push(`${from}: ${err.message.split('\n')[0]}`);
    }
  }
  assert.deepEqual(failures, [], `${ROUTES.length - failures.length} of ${ROUTES.length} routes rendered`);
});

test('leaving a page runs its destroy(); the router module loads in the browser', { skip, timeout: 120_000 }, async () => {
  const page = await boot();
  await page.open('#/today');
  await page.wait(page.drawn);
  const result = await page.evalJs(`(async () => {
    const { createRouter } = await import('/v2/core/router.js');
    const host = document.createElement('div');
    const log = [];
    // The editor and the Media library are the legacy routes left after wave 2 (view editor and view studio)
    const views = { editor: { render: () => ({ destroy: () => log.push('editor destroyed') }) }, studio: { render: () => { log.push('studio drawn'); return null; } } };
    const hash = { v: '#/videos/abc/edit' };
    const router = createRouter({ viewEl: host, getHash: () => hash.v, replaceHash() {}, loadLegacy: async (v) => views[v], focus() {}, scrollTop() {} });
    await router.route();
    hash.v = '#/media';
    await router.route();
    return log;
  })()`);
  assert.deepEqual(result, ['editor destroyed', 'studio drawn'], 'the old page is closed before the next one is drawn');
});

test('toast() and modal() of the v1 helpers work in the shell, and a legacy page has its polite toast region', { skip, timeout: 120_000 }, async () => {
  const page = await boot();
  await page.open('#/media'); // a legacy route (Ideas and Calendar are v2 pages since wave 2)
  await page.wait(page.drawn);
  const got = await page.evalJs(`(async () => {
    const lib = await import('/js/lib.js');
    lib.toast('Saved for the test');
    lib.toast('Broke for the test', 'bad');
    lib.modal('A test dialog', '<p>Body</p>');
    const toasts = document.getElementById('toasts');
    return {
      toast: toasts.innerText.includes('Saved for the test'),
      region: toasts.getAttribute('role') + '/' + toasts.getAttribute('aria-live'),
      alert: document.getElementById('alert-region').textContent,
      dialog: Boolean(document.querySelector('#modal-root [role=dialog]')),
    };
  })()`);
  assert.equal(got.toast, true, '#toasts exists and receives the toast');
  assert.equal(got.region, 'status/polite', 'a legacy page keeps the polite status region v1 had');
  assert.equal(got.alert, 'Broke for the test', 'an error goes to #alert-region');
  assert.equal(got.dialog, true, '#modal-root receives the dialog');
});

test('the shell has exactly two live regions of its own and <main> is not one', { skip, timeout: 60_000 }, async () => {
  const page = await boot();
  await page.open('#/stats');
  await page.wait(page.drawn);
  const got = await page.evalJs(`({
    polite: document.getElementById('announce-polite').getAttribute('aria-live'),
    assertive: document.getElementById('alert-region').getAttribute('aria-live'),
    main: ['aria-live', 'role'].map((a) => document.getElementById('view').getAttribute(a)),
    ids: document.querySelectorAll('[id="alert-region"], [id="announce-polite"], [id="toasts"], [id="modal-root"]').length,
  })`);
  assert.deepEqual(got, { polite: 'polite', assertive: 'assertive', main: [null, null], ids: 4 });
});

test('route focus: nothing on first load; the view (a legacy page) after moving on; nothing announced; the skip link keeps the address', { skip, timeout: 120_000 }, async () => {
  const page = await boot();
  await page.open('#/today');
  await page.wait(page.drawn);
  assert.equal(await page.evalJs('document.activeElement === document.body'), true, 'first load leaves focus where it is');
  await page.evalJs(`location.hash = '#/media'`); // a legacy page: focus goes to the view itself (a v2 page puts it on its heading)
  await page.wait(`location.hash === '#/media' && ${page.drawn} && document.activeElement === document.getElementById('view')`);
  assert.equal(await page.evalJs(`document.getElementById('announce-polite').textContent + document.getElementById('alert-region').textContent`), '', 'a route change announces nothing');
  await page.evalJs(`document.querySelector('.skip').click()`);
  assert.equal(await page.evalJs(`location.hash + '|' + (document.activeElement === document.getElementById('view'))`), '#/media|true', 'the skip link moves focus and leaves the route alone');
});

test('the tab bar, the gear and the system pill come from the table; on the phone More opens the sheet', { skip, timeout: 120_000 }, async () => {
  const page = await boot();
  await page.open('#/today');
  await page.wait(page.drawn);
  const bar = await page.evalJs(`({
    tabs: [...document.querySelectorAll('#tab-nav a')].map((a) => a.getAttribute('href')),
    current: document.querySelector('#tab-nav [aria-current=page]')?.getAttribute('href'),
    gear: document.querySelector('#pagebar .gear')?.getAttribute('href'),
    pill: document.querySelector('[data-sys]').getAttribute('href'),
    pillText: document.querySelector('[data-sys-text]').textContent,
    bottom: [...document.querySelectorAll('#bottom-nav > *')].map((a) => a.getAttribute('href') ?? a.dataset.shell),
  })`);
  assert.deepEqual(bar.tabs, ['#/today', '#/videos', '#/ideas', '#/inbox', '#/calendar', '#/posts', '#/stats', '#/automations']);
  assert.equal(bar.current, '#/today');
  assert.equal(bar.gear, '#/settings');
  assert.equal(bar.pill, '#/automations');
  assert.match(bar.pillText, /^(Running|Paused|Stopped)$/);
  assert.deepEqual(bar.bottom, ['#/today', '#/videos', '#/ideas', '#/inbox', 'more']);

  await page.open('#/today', { width: 390 });
  await page.wait(page.drawn);
  await page.evalJs(`document.querySelector('#bottom-nav [data-shell=more]').click()`);
  await page.wait(`document.querySelectorAll('[data-more-sheet] a').length > 0`);
  assert.deepEqual(await page.evalJs(`[...document.querySelectorAll('[data-more-sheet] a')].map((a) => a.getAttribute('href'))`), ['#/calendar', '#/posts', '#/stats', '#/automations', '#/media', '#/settings']);
  await page.evalJs(`document.querySelector('[data-more-sheet] a[href="#/stats"]').click()`);
  await page.wait(`location.hash === '#/stats' && document.querySelector('[data-more-sheet]') === null`);
});

test('a first load on a plain fragment (/#top) starts at Today', { skip, timeout: 60_000 }, async () => {
  const page = await boot();
  await page.open('#top');
  await page.wait(page.drawn);
  assert.equal(await page.evalJs('location.hash'), '#/today');
});

test('/?ui=1 still gives the v1 app, with its own shell', { skip, timeout: 60_000 }, async () => {
  const page = await boot();
  await page.open('#/home', { ui: 1 });
  await page.wait('document.getElementById("view") && document.getElementById("view").children.length > 0');
  const got = await page.evalJs(`({ v1: Boolean(document.querySelector('script[src="/js/app.js"]')), v2: Boolean(document.getElementById('tab-nav')), hash: location.hash })`);
  assert.deepEqual(got, { v1: true, v2: false, hash: '#/home' });
});

// Real-data preview of wave 4 (Videos > More tools at 390): the open tab "Checks" sat under the fade at the right end of the tab row and read "Check|s", and the version badge said
// "v43 · owner". The tab row keeps room at its right end (scroll-padding), the old second fade (a bar painted on top) is off, and the badge says "you".
test('Videos > More tools on a phone: the open tab is never under the right-edge fade, no stray fade bar is painted, and the version badge says "you", not "owner"', { skip, timeout: 180_000 }, async () => {
  const page = await boot();
  await page.open(`#/videos/${page.item.id}/tools`, { width: 390 });
  await page.wait('Boolean(document.querySelector("#detail-tabs button"))');
  const count = await page.evalJs('document.querySelectorAll("#detail-tabs button").length');
  assert.ok(count >= 4, `the studio has its tabs (${count})`);
  const shortest = await page.evalJs('Math.min(...[...document.querySelectorAll("#detail-tabs button")].map((b) => Math.round(b.getBoundingClientRect().height)).filter((h) => h > 0))');
  assert.ok(shortest >= 44, `every tab of an older page in the bridge is a 44 px target on a phone (the shortest is ${shortest} px)`);
  // No bar painted over the row: either the rule hides it (a row that scrolls has the has-more class) or there is no ::after at all (13 Nov: the
  // video's tabs now wrap instead of scrolling, so the row has no has-more class and no pseudo-element, whose computed display reads 'block').
  assert.equal(await page.evalJs('(() => { const s = getComputedStyle(document.querySelector("#detail-tabs"), "::after"); return s.display === "none" || ["none", "normal", ""].includes(s.content); })()'), true, 'the second fade (a bar painted over the row) is off');
  const clear = [];
  for (let i = 0; i < count; i += 1) {
    await page.evalJs(`(() => { const b = document.querySelectorAll('#detail-tabs button')[${i}]; b.focus(); b.click(); })()`);
    await new Promise((r) => setTimeout(r, 350));
    const got = JSON.parse(await page.evalJs(`JSON.stringify((() => { const row = document.querySelector('#detail-tabs'); const b = row.querySelector('button.active') ?? row.querySelectorAll('button')[${i}]; const r = b.getBoundingClientRect(); const s = row.getBoundingClientRect(); return { name: b.textContent.trim(), under: Math.round(s.right - r.right), more: row.classList.contains('has-more'), left: Math.round(r.left - s.left) }; })())`));
    if (got.more && got.under < 36) clear.push(`${got.name}: ${got.under} px from the right end while more tabs wait beyond it`);
    if (got.left < 0) clear.push(`${got.name}: cut off on the left (${got.left} px)`);
  }
  assert.deepEqual(clear, [], 'every tab, once open, is whole and clear of the fade');
  const badge = await page.evalJs('[...document.querySelectorAll("#view .detail-meta .badge")].map((b) => b.textContent.trim()).join(" | ")');
  assert.doesNotMatch(badge, /\bowner\b/i, `the version badge (${badge})`);
});
