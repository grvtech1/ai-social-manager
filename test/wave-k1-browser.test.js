// Wave K-1 browser tests: Aur dropdown behaviour at 390 px, and #/learning redirect.
// Uses the real CDP browser (Chrome DevTools Protocol) via src/media/cdp.js — same pattern as
// test/studio-editor-entry.test.js.  Skipped automatically on machines without a browser.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { createContentItem, addVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { createRouter, ok, fail, serveFile, send } from '../src/web/http.js';
import { registerContent } from '../src/web/api-content.js';
import { registerTakes } from '../src/web/api-takes.js';
import { paths } from '../src/config.js';
import { launchBrowser, locateBrowser } from '../src/media/cdp.js';

// Minimal HTML: loads app CSS + a module fixture we serve per test.
const PAGE = '<!doctype html><html><head>'
  + '<meta name="csrf-token" content="fixture">'
  + '<meta name="viewport" content="width=device-width, initial-scale=1">'
  + '<link rel="stylesheet" href="/css/app.css">'
  + '<link rel="stylesheet" href="/css/studio.css">'
  + '</head><body><main id="view"></main><div id="toasts"></div>'
  + '<script type="module" src="/fixture.js"></script></body></html>';

// Fixture: directly renders the studio view (no app.js routing).
// Embeds ITEM_ID as a string literal at server time.
// Exposes window.rerender() for re-render tests (used by listener-count assertion).
function makeStudioFixture(itemId) {
  return "import {render} from '/js/views/studio.js';"
    + "import {state,api} from '/js/lib.js';"
    + "async function doRender(){"
    + "const s=await api('GET','/api/settings');"
    + "state.settings=s.settings;"
    + "state.tz=s.settings.publishing.timezone;"
    + "await render(document.getElementById('view'),['" + itemId + "']);"
    + "window.studioReady=true;}"
    + "window.rerender=async()=>{"
    + "window.studioReady=false;"
    + "await render(document.getElementById('view'),['" + itemId + "']);"
    + "window.studioReady=true;};"
    + "doRender().catch(err=>{window.studioError=String(err.message);console.error(err);});";
}

test(
  'Wave K-1 More dropdown: ≤4 tabs, open/close, overflow tab selection, More button reflects active tab',
  { skip: !locateBrowser(), timeout: 90_000 },
  async (t) => {
    // ── Seed ──────────────────────────────────────────────────────────────────
    const db = freshDb('wave-k1-aur');
    const settings = settingsFor(db, { production: { voice: { provider: 'sapi' } } });
    const item = createContentItem(db, { title: 'Aur test video', series: 'ai-in-30', pillar: 'tutorial' });
    const source = packageFromIdea(getIdea('token-basics'), settings);
    const scenes = ['hook', 'context', 'explanation', 'takeaway', 'cta'].map((role, i) => ({
      ...source.scenes[0],
      id: `p${i + 1}`,
      role,
      narration: `Point ${i + 1} of the test script.`,
      claimIds: [],
      delivery: undefined,
    }));
    addVersion(db, item.id, { ...source, scenes, claims: [], presenter: { mode: 'none', assetId: null, focusY: 0.4 } }, { createdBy: 'test' });

    // ── Server ────────────────────────────────────────────────────────────────
    const router = createRouter();
    registerContent(router, { db, getSettings: () => settings, secrets: null });
    registerTakes(router, { db, secrets: null, getSettings: () => settings });
    router.get('/api/settings', (req, res) => ok(res, { settings, ops: { emergencyStop: false } }));

    let fixture = '';
    const server = http.createServer(async (req, res) => {
      try {
        const url = new URL(req.url, 'http://127.0.0.1');
        const match = router.match(req.method, url.pathname);
        if (match) return await match.handler(req, res, match.params, url);
        if (url.pathname === '/') return send(res, 200, PAGE, { 'content-type': 'text/html; charset=utf-8' });
        if (url.pathname === '/fixture.js') return send(res, 200, fixture, { 'content-type': 'text/javascript; charset=utf-8' });
        const file = path.resolve(paths.public, `.${url.pathname}`);
        if (!file.startsWith(paths.public + path.sep)) return send(res, 404, 'not found');
        return serveFile(req, res, file, paths.public);
      } catch (err) { fail(res, err); }
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }));

    const base = `http://127.0.0.1:${server.address().port}`;

    // ── Browser ───────────────────────────────────────────────────────────────
    const browser = await launchBrowser({ width: 390, height: 844 });
    t.after(() => browser.close());
    const cdp = browser.cdp;
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });

    const evalJs = async (expression) => {
      const r = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId);
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ': ' + (r.exceptionDetails.exception?.description ?? ''));
      return r.result.value;
    };
    const wait = async (expression) => {
      for (let i = 0; i < 100; i++) {
        if (await evalJs(expression)) return;
        await new Promise((r) => setTimeout(r, 100));
      }
      const snap = await evalJs('document.body?.innerText?.slice(0,400)');
      throw new Error(`Timed out: ${expression}\nPage: ${snap}`);
    };

    // ── Render studio view at 390 px ──────────────────────────────────────────
    fixture = makeStudioFixture(item.id);
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true }, sessionId);
    await cdp.send('Page.enable', {}, sessionId);
    await cdp.send('Page.navigate', { url: base + '/' }, sessionId);
    await wait('window.studioReady');
    // Wait for the tab bar to be fully populated (Aur button is the signal).
    await wait('document.querySelector("[data-aur-btn]") !== null');

    // 1. At most 4 visible tab buttons (role="tab") + exactly one Aur button at 390 px.
    const tabCount = await evalJs(`document.querySelectorAll('#detail-tabs button[role="tab"]').length`);
    assert.ok(tabCount <= 4, `Expected ≤4 visible tabs at 390 px, got ${tabCount}`);
    assert.equal(await evalJs(`document.querySelectorAll('#detail-tabs [data-aur-btn]').length`), 1, 'Aur button must be present');

    // 2. Tapping Aur opens the dropdown.
    await evalJs(`document.querySelector('[data-aur-btn]').click()`);
    await wait(`!document.querySelector('.aur-dropdown').hidden`);
    assert.equal(await evalJs(`document.querySelector('[data-aur-btn]').getAttribute('aria-expanded')`), 'true', 'aria-expanded should be true when dropdown is open');
    assert.equal(await evalJs(`document.querySelector('.aur-dropdown').getAttribute('role')`), 'menu', 'dropdown should have role=menu');

    // 3. Esc closes the dropdown and returns focus to Aur.
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' }, sessionId);
    await wait(`document.querySelector('.aur-dropdown').hidden`);
    assert.equal(await evalJs(`document.querySelector('[data-aur-btn]').getAttribute('aria-expanded')`), 'false', 'aria-expanded should be false after Esc');
    // Focus should return to the Aur button (give it a moment to settle).
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(await evalJs(`document.activeElement === document.querySelector('[data-aur-btn]')`), true, 'Focus should return to Aur after Esc');

    // 4. Choosing an overflow tab: panel content appears and Aur button shows the tab name.
    await evalJs(`document.querySelector('[data-aur-btn]').click()`);
    await wait(`!document.querySelector('.aur-dropdown').hidden`);
    // Click the first overflow tab (fullai — Full AI).
    const firstOverflowKey = await evalJs(`document.querySelector('.aur-dropdown button[data-tab]')?.dataset?.tab`);
    const firstOverflowLabel = await evalJs(`document.querySelector('.aur-dropdown button[data-tab]')?.textContent`);
    await evalJs(`document.querySelector('.aur-dropdown button[data-tab]').click()`);
    await wait(`document.querySelector('.aur-dropdown').hidden`);
    // After selection: Aur button text should include the tab label.
    const aurText = await evalJs(`document.querySelector('[data-aur-btn]').textContent`);
    assert.ok(
      aurText.includes(firstOverflowLabel?.trim() ?? ''),
      `Aur button text should show the selected overflow tab name "${firstOverflowLabel}", got "${aurText}"`,
    );
    // Aur button should have active class.
    assert.equal(await evalJs(`document.querySelector('[data-aur-btn]').classList.contains('active')`), true, 'Aur button should have active class when overflow tab is selected');
    // Panel (detail-body) should have some content.
    const bodyHtml = await evalJs(`document.getElementById('detail-body')?.innerHTML?.length ?? 0`);
    assert.ok(bodyHtml > 0, `detail-body should have content after selecting tab "${firstOverflowKey}"`);

    // 5. Switching back to a visible tab: More button resets to "More ▾".
    await evalJs(`document.querySelector('#detail-tabs button[data-tab]').click()`);
    await new Promise((r) => setTimeout(r, 80));
    const aurTextReset = await evalJs(`document.querySelector('[data-aur-btn]').textContent`);
    assert.ok(aurTextReset.includes('More'), `After switching to visible tab, More button text should reset; got "${aurTextReset}"`);
    assert.equal(await evalJs(`document.querySelector('[data-aur-btn]').classList.contains('active')`), false, 'Aur button should not be active after visible tab is selected');

    // ── Fix 2: Arrow-key navigation (ARIA menu-button pattern) ────────────────
    // Helper: dispatch a KeyboardEvent on the currently focused element (bubbles to aurDropdown).
    const key = (k) => evalJs(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'${k}',bubbles:true,cancelable:true}))`);

    // 6. ArrowDown on the Aur button opens the menu and focuses the first item.
    await evalJs(`document.querySelector('[data-aur-btn]').focus()`);
    await key('ArrowDown');
    await wait(`!document.querySelector('.aur-dropdown').hidden`);
    assert.equal(
      await evalJs(`document.activeElement === document.querySelector('.aur-dropdown button[role="menuitem"]:first-child')`),
      true, 'ArrowDown on Aur button should open dropdown and focus first menuitem',
    );

    // 7. ArrowDown inside dropdown moves focus to next item.
    await key('ArrowDown');
    assert.equal(
      await evalJs(`document.activeElement === document.querySelectorAll('.aur-dropdown button[role="menuitem"]')[1]`),
      true, 'ArrowDown should move focus to second menuitem',
    );

    // 8. End key jumps to the last item.
    await key('End');
    assert.equal(
      await evalJs(`document.activeElement === document.querySelector('.aur-dropdown button[role="menuitem"]:last-child')`),
      true, 'End key should focus last menuitem',
    );

    // 9. ArrowDown on the last item wraps to the first.
    await key('ArrowDown');
    assert.equal(
      await evalJs(`document.activeElement === document.querySelector('.aur-dropdown button[role="menuitem"]:first-child')`),
      true, 'ArrowDown on last item should wrap to first menuitem',
    );

    // 10. Home key jumps to the first item from anywhere.
    await key('ArrowDown'); // move to second first
    await key('Home');
    assert.equal(
      await evalJs(`document.activeElement === document.querySelector('.aur-dropdown button[role="menuitem"]:first-child')`),
      true, 'Home key should focus first menuitem',
    );

    // 11. ArrowUp on the first item wraps to the last.
    await key('ArrowUp');
    assert.equal(
      await evalJs(`document.activeElement === document.querySelector('.aur-dropdown button[role="menuitem"]:last-child')`),
      true, 'ArrowUp on first item should wrap to last menuitem',
    );

    // 12. Enter activates the focused item (closes dropdown, selects tab).
    await key('Home'); // focus first overflow tab
    const enterTargetKey = await evalJs(`document.activeElement?.dataset?.tab`);
    await key('Enter');
    await wait(`document.querySelector('.aur-dropdown').hidden`);
    const aurAfterEnter = await evalJs(`document.querySelector('[data-aur-btn]').textContent`);
    assert.ok(
      !aurAfterEnter.startsWith('More ▾') || enterTargetKey === null,
      `Enter should activate the focused item and update More button; got "${aurAfterEnter}"`,
    );

    // 13. Tab closes the dropdown without preventing default Tab behaviour.
    await evalJs(`document.querySelector('[data-aur-btn]').click()`);
    await wait(`!document.querySelector('.aur-dropdown').hidden`);
    // Tab keydown on a focused item inside the dropdown.
    await key('Tab');
    await wait(`document.querySelector('.aur-dropdown').hidden`);
    assert.equal(await evalJs(`document.querySelector('.aur-dropdown').hidden`), true, 'Tab should close the More dropdown');

    // ── Fix 3: AbortController spy — re-renders must not pile up listeners ────
    // Spy on AbortController.prototype.abort before triggering re-renders.
    // Each drawTabs call aborts the previous controller; N renders → N-1 aborts.
    await evalJs(`
      window._abortCount = 0;
      const _origAbort = AbortController.prototype.abort;
      AbortController.prototype.abort = function(...a) {
        window._abortCount++;
        return _origAbort.apply(this, a);
      };
    `);
    // Trigger 2 more renders (total 3 including the initial one).
    await evalJs(`window.rerender()`);
    await wait(`window.studioReady`);
    await wait(`document.querySelector('[data-aur-btn]') !== null`);
    await evalJs(`window.rerender()`);
    await wait(`window.studioReady`);
    await wait(`document.querySelector('[data-aur-btn]') !== null`);
    // After 3 renders: expect exactly 2 aborts (renders 2 and 3 each abort the previous controller).
    const abortCount = await evalJs(`window._abortCount`);
    assert.ok(abortCount >= 2, `Expected ≥2 AbortController aborts after 3 renders (got ${abortCount}); listener pile-up if 0`);
  },
);

test(
  'Wave K-1 #/learning redirects to analytics with Learning tab active',
  { skip: !locateBrowser(), timeout: 90_000 },
  async (t) => {
    // ── Seed (same shape as above, kept isolated) ─────────────────────────────
    const db = freshDb('wave-k1-learning-redirect');
    const settings = settingsFor(db, { production: { voice: { provider: 'sapi' } } });

    // ── Server: serve real index.html + app.js + stubs ────────────────────────
    const router = createRouter();
    router.get('/api/settings', (req, res) => ok(res, { settings, ops: { emergencyStop: false } }));
    // Cosmetic badge endpoint: must not throw.
    router.get('/api/content', (req, res) => ok(res, []));
    // analytics/due is fetched by analytics.js — return empty to avoid blocking render.
    router.get('/api/analytics/due', (req, res) => ok(res, []));

    const server = http.createServer(async (req, res) => {
      try {
        const url = new URL(req.url, 'http://127.0.0.1');
        const match = router.match(req.method, url.pathname);
        if (match) return await match.handler(req, res, match.params, url);
        // Serve the real index.html and all static files (JS, CSS).
        const rawPath = url.pathname === '/' ? '/index.html' : url.pathname;
        const file = path.resolve(paths.public, `.${rawPath}`);
        if (!file.startsWith(paths.public + path.sep)) return send(res, 404, 'not found');
        return serveFile(req, res, file, paths.public);
      } catch (err) { fail(res, err); }
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }));

    const base = `http://127.0.0.1:${server.address().port}`;

    // ── Browser ───────────────────────────────────────────────────────────────
    const browser = await launchBrowser({ width: 1440, height: 1000 });
    t.after(() => browser.close());
    const cdp = browser.cdp;
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });

    const evalJs = async (expression) => {
      const r = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId);
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ': ' + (r.exceptionDetails.exception?.description ?? ''));
      return r.result.value;
    };
    const wait = async (expression) => {
      for (let i = 0; i < 100; i++) {
        if (await evalJs(expression)) return;
        await new Promise((r) => setTimeout(r, 100));
      }
      const snap = await evalJs('document.body?.innerText?.slice(0,400)');
      throw new Error(`Timed out: ${expression}\nPage: ${snap}`);
    };

    // Navigate to the app — app.js loads, calls /api/settings, then route().
    await cdp.send('Page.enable', {}, sessionId);
    await cdp.send('Page.navigate', { url: base + '/#/learning' }, sessionId);
    // Wait for app.js to have loaded settings and for the redirect to fire.
    await wait(`location.hash.startsWith('#/analytics')`);
    // The analytics view renders; wait for the outer tabs to appear.
    await wait(`document.getElementById('a-outer-tabs') !== null`);
    await wait(`document.querySelectorAll('#a-outer-tabs button').length >= 2`);

    // The Learning tab button should have the active class.
    const learningActive = await evalJs(
      `document.querySelector('#a-outer-tabs button[data-tab="learning"]')?.classList?.contains('active')`,
    );
    assert.equal(learningActive, true, '#/learning should redirect to analytics and activate the Learning outer tab');

    // The Numbers tab should NOT be active (Learning is shown instead).
    const numbersActive = await evalJs(
      `document.querySelector('#a-outer-tabs button[data-tab="numbers"]')?.classList?.contains('active')`,
    );
    assert.equal(numbersActive, false, 'Numbers tab should NOT be active when Learning is the initial tab');
  },
);
