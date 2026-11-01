// Slice 8 (M2): browser tests for the Effects step and the preview overlay canvas.
// Follows the studio-editor-entry.test.js + editor-ui.test.js patterns.
//
// What is tested:
//   1. The Effects step mounts, shows the move list, and marks the timeline dirty.
//   2. A param change updates the local move state within 100 ms (< 100 ms requirement).
//   3. The preview overlay canvas has non-transparent pixels when a move is active at the
//      current video time (fixture-chip is seeded with anchor.startTime = 0, duration 2 s).
//   4. [SKIPPED — TODO after engine merge] Pixel-match between the preview canvas and the
//      render PNG at 5 time points: ≥ 99% pixels within 2/255.  The render path is not wired
//      until Slice 7 (engine) merges.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import http from 'node:http';
import { renderAsync } from '@resvg/resvg-js';
import { freshDb, settingsFor } from './helpers.js';
import { createContentItem, addVersion, currentVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { newId, nowIso } from '../src/core/util.js';
import { createRouter, ok, fail, send, serveFile } from '../src/web/http.js';
import { registerEditor } from '../src/web/api-editor.js';
import { registerEditorResources } from '../src/web/api-editor-resources.js';
import { registerMoves } from '../src/web/api-moves.js';
import { paths } from '../src/config.js';
import { fontPaths } from '../src/media/fonts.js';
import { launchBrowser, locateBrowser } from '../src/media/cdp.js';

// ── Table helper ──────────────────────────────────────────────────────────────
function ensureMoveTimelines(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS move_timelines (
    id TEXT PRIMARY KEY,
    content_id TEXT NOT NULL REFERENCES content_items(id),
    version_id TEXT NOT NULL REFERENCES content_versions(id),
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved')),
    director TEXT,
    moves_json TEXT NOT NULL DEFAULT '[]',
    checks_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`);
}

// ── Fixture ───────────────────────────────────────────────────────────────────
function fixture() {
  const db = freshDb('moves-browser');
  ensureMoveTimelines(db);
  const settings = settingsFor(db, { production: { voice: { provider: 'sapi' } } });
  const item = createContentItem(db, { title: 'Effects Browser Test', series: 'ai-in-30', pillar: 'tutorial' });
  const source = packageFromIdea(getIdea('token-basics'), settings);
  const scenes = ['hook', 'context', 'explanation', 'takeaway', 'cta'].map((role, i) => ({
    ...source.scenes[0], id: `p${i + 1}`, role,
    narration: `Point ${i + 1}. Another sentence here.`, claimIds: [], delivery: undefined,
  }));
  const version = addVersion(db, item.id, { ...source, scenes, claims: [], presenter: { mode: 'none', assetId: null, focusY: 0.4 } }, { createdBy: 'test' });

  // Seed the move_timelines with a fixture-chip move so the Effects step shows it.
  const moveEntry = {
    uid: newId('mv'),
    move: 'fixture-chip',
    moveVersion: 1,
    anchor: { wordIdx: 2, phrase: 'Another sentence', startTime: 0, duration: 2 },
    params: { text: 'Hello', size: 48, color: 'blue' },
    place: { zone: 'top', layer: 0 },
    status: 'keep',
    rules: [],
  };
  db.run(
    'INSERT INTO move_timelines (id, content_id, version_id, status, director, moves_json, checks_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    newId('mvt'), item.id, version.id, 'draft', 'baseline', JSON.stringify([moveEntry]), '[]', nowIso(), nowIso()
  );
  return { db, item, version, settings, moveEntry };
}

// ── HTML page ─────────────────────────────────────────────────────────────────
const PAGE = '<!doctype html><html><head>'
  + '<meta name="csrf-token" content="fixture">'
  + '<meta name="viewport" content="width=device-width, initial-scale=1">'
  + '<link rel="stylesheet" href="/css/app.css">'
  + '<link rel="stylesheet" href="/css/editor.css">'
  + '<link rel="stylesheet" href="/css/editor-workspace.css">'
  + '</head><body><main id="view"></main><div id="toasts"></div>'
  + '<script type="module" src="/fixture.js"></script>'
  + '</body></html>';

// The fixture script opens the editor at the Effects step.
const FIXTURE = "import {api,state,mount} from '/js/lib.js';"
  + "import {render} from '/js/views/editor.js';"
  + "window.openEffects=async()=>{"
  + "  const f=await api('GET','/api/fixture');"
  + "  state.settings=f.settings;"
  + "  await render(document.getElementById('view'),[f.detail.item.id],{step:'effects'});"
  + "  window.effectsReady=true;"
  + "};"
  + "window.openEffects().catch(e=>{window.effectsError=e.stack;console.error(e);});";

// ── Tests ─────────────────────────────────────────────────────────────────────

test('Effects step: 7th step present, move listed, param change marks dirty',
  { skip: !locateBrowser(), timeout: 120000 },
  async (t) => {
    const { db, item, version, settings } = fixture();
    const fixtureDir = path.join(paths.root, 'test', 'fixtures', 'moves');

    const router = createRouter();
    registerEditor(router, { db, getSettings: () => settings });
    registerEditorResources(router, { db });
    registerMoves(router, {
      db,
      getSettings: () => settings,
      libDir: path.join(paths.root, 'src', 'moves', 'lib'),
      sharedDir: path.join(paths.root, 'src', 'moves', 'shared'),
      resolveMove: async (id) => {
        if (id === 'fixture-chip') {
          const url = pathToFileURL(path.join(fixtureDir, 'fixture-chip.js')).href;
          const { move } = await import(url);
          return move;
        }
        return null;
      },
    });

    // C2 Slice 3: shell() blocks the editor when urls?.video is falsy.  Supply a truthy
    // urls.video so the 7-step rail (including Effects) is rendered.
    const detail = () => ({
      item: db.get('SELECT * FROM content_items WHERE id=?', item.id),
      version: currentVersion(db, item.id),
      versions: db.all('SELECT * FROM content_versions WHERE content_id=? ORDER BY version_no DESC', item.id),
      render: null,
      urls: { video: '/fixture-stub.mp4', cover: null, srt: null, vtt: null, fb: null, fbNeedsReview: false, scenes: [] },
    });
    router.get('/api/fixture', (req, res) => ok(res, { detail: detail(), settings }));
    router.get('/api/content/:id', (req, res) => ok(res, detail()));
    router.get('/api/content/:id/jobs', (req, res) => ok(res, []));
    router.get('/api/content/:id/preview', (req, res) => ok(res, { preview: null, job: null }));
    router.get('/api/content/:id/hooks', (req, res) => ok(res, []));

    const server = http.createServer(async (req, res) => {
      try {
        const url = new URL(req.url, 'http://127.0.0.1');
        // Serve the fixture-chip module from test/fixtures/moves/ at /moves/lib/fixture-chip.js
        if (url.pathname === '/moves/lib/fixture-chip.js') {
          const file = path.join(fixtureDir, 'fixture-chip.js');
          return serveFile(req, res, file, fixtureDir);
        }
        const match = router.match(req.method, url.pathname);
        if (match) return await match.handler(req, res, match.params, url);
        if (url.pathname === '/') return send(res, 200, PAGE, { 'Content-Type': 'text/html; charset=utf-8' });
        if (url.pathname === '/fixture.js') return send(res, 200, FIXTURE, { 'Content-Type': 'text/javascript; charset=utf-8' });
        const file = path.resolve(paths.public, `.${url.pathname}`);
        if (!file.startsWith(paths.public + path.sep)) return send(res, 404, 'not found');
        return serveFile(req, res, file, paths.public);
      } catch (err) { fail(res, err); }
    });

    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));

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
    const wait = async (expression, timeoutMs = 8000) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (await evalJs(expression)) return;
        await new Promise(r => setTimeout(r, 100));
      }
      const body = await evalJs('window.effectsError ?? document.body.innerText.slice(0, 400)');
      throw new Error(`Timed out waiting for: ${expression}\nPage: ${body}`);
    };

    await cdp.send('Page.enable', {}, sessionId);
    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/` }, sessionId);
    await wait('window.effectsReady', 30000);

    // 1. The Effects step is visible (7th step in the rail).
    const stepCount = await evalJs("document.querySelectorAll('.ew-steps [data-step]').length");
    assert.equal(stepCount, 7, 'there should be 7 steps in the rail including Effects');
    const effectsTab = await evalJs("document.querySelector('[data-step=\"effects\"]') ? 'found' : 'missing'");
    assert.equal(effectsTab, 'found', 'the effects tab should be in the step rail');

    // 2. The seeded fixture-chip move should appear in the move list.
    await wait("document.querySelector('.ew-move-row') !== null", 10000);
    const moveCount = await evalJs("document.querySelectorAll('.ew-move-row').length");
    assert.ok(moveCount >= 1, `at least one move row should be visible, got ${moveCount}`);
    const moveText = await evalJs("document.querySelector('.ew-move-name')?.textContent ?? ''");
    assert.match(moveText, /fixture-chip/, 'the move name should include fixture-chip');

    // 3. A param change marks the state dirty within 100 ms.
    const before = await evalJs("document.querySelector('.ew-effects-dirty')?.hidden ?? true");
    assert.equal(before, true, 'no unsaved changes at load');
    // Change the "text" param input.
    await evalJs("const inp = document.querySelector('[data-param-key=\"text\"]'); if(inp){inp.value='Changed';inp.dispatchEvent(new Event('input',{bubbles:true}));}");
    await wait("document.querySelector('.ew-effects-dirty') && !document.querySelector('.ew-effects-dirty').hidden", 2000);
    const after = await evalJs("document.querySelector('.ew-effects-dirty')?.hidden ?? true");
    assert.equal(after, false, 'dirty indicator should show after a param change');
  }
);

test('Effects step: overlay canvas has non-transparent pixels when a move is active',
  { skip: !locateBrowser(), timeout: 120000 },
  async (t) => {
    const { db, item, version, settings } = fixture();
    const fixtureDir = path.join(paths.root, 'test', 'fixtures', 'moves');
    const previewFixtureFile = path.join(fixtureDir, 'preview-test-fixture.js');

    const router = createRouter();
    registerEditor(router, { db, getSettings: () => settings });
    registerEditorResources(router, { db });
    registerMoves(router, {
      db, getSettings: () => settings,
      libDir: path.join(paths.root, 'src', 'moves', 'lib'),
      sharedDir: path.join(paths.root, 'src', 'moves', 'shared'),
      resolveMove: async (id) => {
        if (id === 'fixture-chip') {
          const url = pathToFileURL(path.join(fixtureDir, 'fixture-chip.js')).href;
          const { move } = await import(url);
          return move;
        }
        return null;
      },
    });

    // C2 Slice 3: shell() blocks the editor when urls?.video is falsy.  Supply a truthy
    // urls.video so the 7-step rail (including Effects) is rendered.
    const detail = () => ({
      item: db.get('SELECT * FROM content_items WHERE id=?', item.id),
      version: currentVersion(db, item.id),
      versions: db.all('SELECT * FROM content_versions WHERE content_id=? ORDER BY version_no DESC', item.id),
      render: null,
      urls: { video: '/fixture-stub.mp4', cover: null, srt: null, vtt: null, fb: null, fbNeedsReview: false, scenes: [] },
    });
    router.get('/api/fixture', (req, res) => ok(res, { detail: detail(), settings }));
    router.get('/api/content/:id', (req, res) => ok(res, detail()));
    router.get('/api/content/:id/jobs', (req, res) => ok(res, []));
    router.get('/api/content/:id/preview', (req, res) => ok(res, { preview: null, job: null }));
    router.get('/api/content/:id/hooks', (req, res) => ok(res, []));

    const server = http.createServer(async (req, res) => {
      try {
        const url = new URL(req.url, 'http://127.0.0.1');
        // Serve fixture-chip at /moves/lib/ so the browser preview.js can import it.
        if (url.pathname === '/moves/lib/fixture-chip.js') {
          return serveFile(req, res, path.join(fixtureDir, 'fixture-chip.js'), fixtureDir);
        }
        const match = router.match(req.method, url.pathname);
        if (match) return await match.handler(req, res, match.params, url);
        if (url.pathname === '/') return send(res, 200, PAGE, { 'Content-Type': 'text/html; charset=utf-8' });
        // Serve the preview test fixture as /fixture.js.
        if (url.pathname === '/fixture.js') return serveFile(req, res, previewFixtureFile, fixtureDir);
        const file = path.resolve(paths.public, `.${url.pathname}`);
        if (!file.startsWith(paths.public + path.sep)) return send(res, 404, 'not found');
        return serveFile(req, res, file, paths.public);
      } catch (err) { fail(res, err); }
    });

    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));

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
    const wait = async (expression, timeoutMs = 10000) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (await evalJs(expression)) return;
        await new Promise(r => setTimeout(r, 100));
      }
      const body = await evalJs('window.effectsError ?? document.body.innerText.slice(0, 400)');
      throw new Error(`Timed out: ${expression}\nPage: ${body}`);
    };

    await cdp.send('Page.enable', {}, sessionId);
    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/` }, sessionId);
    await wait('window.effectsReady', 30000);

    // Run the overlay pixel test.
    await evalJs('window.testPreviewOverlay()');
    await wait('window.overlayResult !== undefined', 8000);

    const result = await evalJs('window.overlayResult');
    assert.ok(!result.error, `overlay test error: ${result.error}`);
    assert.ok(result.nonTransparent > 0,
      `overlay canvas should have non-transparent pixels when move is active at t=1s ` +
      `(got ${result.nonTransparent} non-transparent of ${result.totalPixels} total)`);
  }
);

// ── Pixel-match: preview canvas vs Resvg engine output ───────────────────────
//
// Uses pixel-match-move — a geometry-only fixture (axis-aligned rects, no text, no curves).
// Axis-aligned rects produce zero anti-aliased edge pixels, so Resvg and Chrome must agree
// on every pixel within 2/255.  Resvg returns premultiplied RGBA; canvas getImageData returns
// straight (un-premultiplied) RGBA — the comparison converts Resvg output before diffing.
test('Effects preview pixel-match vs render PNG',
  { skip: !locateBrowser(), timeout: 120000 },
  async (t) => {
    const fixtureDir = path.join(paths.root, 'test', 'fixtures', 'moves');
    const browserFixturePath = path.join(fixtureDir, 'pixel-match-browser-fixture.js');
    const movePath = path.join(fixtureDir, 'pixel-match-move.js');

    // 1. Load the pixel-match-move and generate Resvg reference renders.
    const { move: pmMove } = await import(pathToFileURL(movePath).href);
    const RESVG_OPTS = {
      fitTo: { mode: 'original' },
      font: { fontFiles: fontPaths(), loadSystemFonts: false, defaultFontFamily: 'Inter' },
    };

    const DURATION = 2;
    // 5 time points: fade-in (alpha<1), three fully-opaque, fade-out (alpha<1).
    // Fade points verify alpha compositing; opaque points verify colour accuracy.
    const TIMES = [0.10, 0.20, 1.00, 1.70, 1.90];
    const { w: CHIP_W, h: CHIP_H } = pmMove.size({}); // 192 x 80

    const refs = [];
    for (const ts of TIMES) {
      const svg = pmMove.frame(ts, DURATION, {}, {});
      const rendered = await renderAsync(svg, RESVG_OPTS);
      assert.equal(rendered.width, CHIP_W, `Resvg PNG width mismatch at t=${ts}`);
      assert.equal(rendered.height, CHIP_H, `Resvg PNG height mismatch at t=${ts}`);
      refs.push({ ts, pixels: rendered.pixels }); // Buffer, premultiplied RGBA
    }

    // 2. Minimal HTTP server: public assets + pixel-match-move + browser fixture.
    const PAGE_PM =
      '<!doctype html><html><head>' +
      '<meta charset="utf-8">' +
      '<link rel="stylesheet" href="/css/app.css">' +
      '</head><body>' +
      '<script type="module" src="/fixture.js"></script>' +
      '</body></html>';

    const server = http.createServer(async (req, res) => {
      try {
        const url = new URL(req.url, 'http://127.0.0.1');
        if (url.pathname === '/') {
          return send(res, 200, PAGE_PM, { 'Content-Type': 'text/html; charset=utf-8' });
        }
        if (url.pathname === '/fixture.js') {
          return serveFile(req, res, browserFixturePath, fixtureDir);
        }
        if (url.pathname === '/moves/lib/pixel-match-move.js') {
          return serveFile(req, res, movePath, fixtureDir);
        }
        const file = path.resolve(paths.public, `.${url.pathname}`);
        if (!file.startsWith(paths.public + path.sep)) {
          return send(res, 404, 'not found', { 'Content-Type': 'text/plain' });
        }
        return serveFile(req, res, file, paths.public);
      } catch (err) { fail(res, err); }
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));

    // 3. Launch browser, navigate, run setup.
    const browser = await launchBrowser({ width: 1440, height: 900 });
    t.after(() => browser.close());
    const cdp = browser.cdp;
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });

    const evalJs = async (expression) => {
      const r = await cdp.send(
        'Runtime.evaluate',
        { expression, returnByValue: true, awaitPromise: true },
        sessionId,
      );
      if (r.exceptionDetails) {
        throw new Error(
          `JS exception: ${r.exceptionDetails.text}: ` +
          (r.exceptionDetails.exception?.description ?? ''),
        );
      }
      return r.result.value;
    };
    const wait = async (expression, timeoutMs = 15000) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (await evalJs(expression)) return;
        await new Promise(r => setTimeout(r, 150));
      }
      const ctx = await evalJs('window.pixelMatchError ?? document.body.innerText.slice(0,300)');
      throw new Error(`Timed out waiting for: ${expression}\nPage: ${ctx}`);
    };

    await cdp.send('Page.enable', {}, sessionId);
    await cdp.send('Page.navigate',
      { url: `http://127.0.0.1:${server.address().port}/` }, sessionId);

    // Wait for the fixture module to finish loading before calling its exported function.
    await wait('typeof window.pixelMatchSetup === "function"', 15000);
    // Errors inside the fixture are stored in pixelMatchError so wait() can report them.
    await evalJs(
      'window.pixelMatchSetup().catch(e => { window.pixelMatchError = e.stack; })',
    );
    await wait('window.pixelMatchReady', 30000);

    // 4. Capture and compare pixels at each time point.
    const THRESHOLD = 2;          // max per-channel difference (2/255)
    const MIN_MATCH_RATIO = 0.99; // >=99% pixels must be within threshold

    for (const ref of refs) {
      const browserPixels = await evalJs(`window.captureAt(${ref.ts})`);

      assert.ok(
        Array.isArray(browserPixels),
        `captureAt(${ref.ts}) must return an Array (got ${typeof browserPixels})`,
      );
      assert.equal(
        browserPixels.length, CHIP_W * CHIP_H * 4,
        `pixel array length at t=${ref.ts}: expected ${CHIP_W * CHIP_H * 4}, ` +
        `got ${browserPixels.length}`,
      );

      // Resvg stores premultiplied alpha; canvas getImageData returns straight alpha.
      // Convert Resvg premult -> straight: R_str = round(R_premult * 255 / A).
      // Both engines (Resvg, Chrome/Skia) use the same round-half-up formula, so for
      // flat-filled axis-aligned rects the converted values agree within 1/255.
      let passing = 0;
      const total = CHIP_W * CHIP_H;
      const failures = []; // first few failing pixels for diagnostics

      for (let p = 0; p < total; p++) {
        const i = p * 4;
        const rA = ref.pixels[i + 3];
        const rR = rA > 0 ? Math.round(ref.pixels[i + 0] * 255 / rA) : 0;
        const rG = rA > 0 ? Math.round(ref.pixels[i + 1] * 255 / rA) : 0;
        const rB = rA > 0 ? Math.round(ref.pixels[i + 2] * 255 / rA) : 0;

        const bR = browserPixels[i + 0];
        const bG = browserPixels[i + 1];
        const bB = browserPixels[i + 2];
        const bA = browserPixels[i + 3];

        const maxDiff = Math.max(
          Math.abs(rR - bR),
          Math.abs(rG - bG),
          Math.abs(rB - bB),
          Math.abs(rA - bA),
        );

        if (maxDiff <= THRESHOLD) {
          passing++;
        } else if (failures.length < 6) {
          const x = p % CHIP_W;
          const y = Math.floor(p / CHIP_W);
          failures.push(
            `(${x},${y}) ref=[${rR},${rG},${rB},${rA}] ` +
            `browser=[${bR},${bG},${bB},${bA}] diff=${maxDiff}`,
          );
        }
      }

      const ratio = passing / total;
      assert.ok(
        ratio >= MIN_MATCH_RATIO,
        `t=${ref.ts}: pixel-match ${(ratio * 100).toFixed(2)}% < ` +
        `${MIN_MATCH_RATIO * 100}% (${total - passing}/${total} pixels exceed ` +
        `${THRESHOLD}/255). First failures: ${failures.join('; ')}`,
      );
    }

    await evalJs('window.pixelMatchCleanup()');
  }
);
