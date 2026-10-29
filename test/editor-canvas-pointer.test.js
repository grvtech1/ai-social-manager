// Slice 3 (M2): browser CDP test for on-canvas pointer handlers.
// Verifies: no command during pointermove, exactly one caption.position on pointerup,
// clamped to safe area, arrow-key nudge, numeric scale input, and 0 render jobs queued.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { createContentItem, addVersion, currentVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { createRouter, ok, fail, serveFile, send } from '../src/web/http.js';
import { registerEditor } from '../src/web/api-editor.js';
import { registerEditorResources } from '../src/web/api-editor-resources.js';
import { paths } from '../src/config.js';
import { launchBrowser, locateBrowser } from '../src/media/cdp.js';
import { SAFE_MIN, SAFE_MAX } from '../public/js/views/editor-canvas-overlay.js';

const PAGE = '<!doctype html><html><head><meta name="csrf-token" content="fixture"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/css/app.css"><link rel="stylesheet" href="/css/editor.css"><link rel="stylesheet" href="/css/editor-workspace.css"></head><body><main id="view"></main><div id="toasts"></div><script type="module" src="/fixture.js"></script></body></html>';

// The fixture mounts the canvas overlay directly over a test container so we don't need a real
// rendered video. The container has explicit CSS dimensions so v.offsetWidth > 0 and paint() runs.
// onCommand pushes each command to window.overlayCommands so the test can count and inspect them.
const FIXTURE = `
import { mountCanvasOverlay } from '/js/views/editor-canvas-overlay.js';

const container = document.createElement('div');
container.id = 'ov-container';
container.style.cssText = 'position:relative;width:300px;height:534px;margin:50px auto;background:#111;';
document.getElementById('view').appendChild(container);

const video = document.createElement('video');
// Explicit size so offsetWidth > 0 — paint() requires this to position handles.
video.style.cssText = 'display:block;width:300px;height:534px;';
container.appendChild(video);

window.overlayCommands = [];
window.fakeDraft = { project: { package: { editSettings: { captions: { position: { x: 0.5, y: 0.76, scale: 1 } } } } } };

mountCanvasOverlay(container, {
  getDraft: () => window.fakeDraft,
  getSceneId: () => null,
  onCommand: (cmd) => window.overlayCommands.push(cmd),
});
window.fixtureReady = true;
`;

test('browser: canvas overlay pointer drag — 0 commands on move, 1 on up, clamped, nudge, scale, no renders', { skip: !locateBrowser(), timeout: 90_000 }, async (t) => {
  const db = freshDb('canvas-overlay-pointer');
  const settings = settingsFor(db, { production: { voice: { provider: 'sapi' } } });
  const item = createContentItem(db, { title: 'Overlay pointer test', series: 'ai-in-30', pillar: 'tutorial' });
  const source = packageFromIdea(getIdea('token-basics'), settings);
  const scenes = ['hook', 'context', 'explanation', 'takeaway', 'cta'].map((role, i) => ({
    ...source.scenes[0], id: `p${i + 1}`, role, narration: `Point ${i + 1}.`, claimIds: [], delivery: undefined,
  }));
  addVersion(db, item.id, { ...source, scenes }, { createdBy: 'test' });

  const router = createRouter();
  registerEditor(router, { db, getSettings: () => settings });
  registerEditorResources(router, { db });

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      const match = router.match(req.method, url.pathname);
      if (match) return await match.handler(req, res, match.params, url);
      if (url.pathname === '/') return send(res, 200, PAGE, { 'content-type': 'text/html; charset=utf-8' });
      if (url.pathname === '/fixture.js') return send(res, 200, FIXTURE, { 'content-type': 'text/javascript; charset=utf-8' });
      const file = path.resolve(paths.public, `.${url.pathname}`);
      if (!file.startsWith(paths.public + path.sep)) return send(res, 404, 'not found');
      return serveFile(req, res, file, paths.public);
    } catch (err) { fail(res, err); }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }));

  const browser = await launchBrowser({ width: 1440, height: 900 });
  t.after(() => browser.close());
  const cdp = browser.cdp;
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const evalJs = async (expression) => {
    const r = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ': ' + r.exceptionDetails.exception?.description);
    return r.result.value;
  };
  const wait = async (expression) => {
    for (let i = 0; i < 100; i++) {
      if (await evalJs(expression)) return;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(`Browser condition timed out: ${expression}; page: ${await evalJs('document.body.innerText.slice(0,400)')}`);
  };
  await cdp.send('Page.enable', {}, sessionId);
  await cdp.send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/` }, sessionId);
  await wait('window.fixtureReady');

  // 1. The caption handle must exist and carry the Hinglish aria-label.
  const label = await evalJs(`document.querySelector('.eco-caption')?.getAttribute('aria-label')`);
  assert.equal(label, 'Caption ki jagah', 'caption handle must have Hinglish aria-label');

  // 2. Pointer drag: pointerdown + 3 pointermove → NO command; pointerup → exactly 1 command.
  const rectJson = await evalJs(`JSON.stringify(document.querySelector('.eco-caption').getBoundingClientRect())`);
  const rect = JSON.parse(rectJson);
  // Skip test if the handle has zero area (paint() returned early — overlay not mounted).
  if (!rect.width || !rect.height) {
    // This should never happen in a real browser with the 300 px container. Report clearly.
    assert.fail(`Caption handle has zero dimensions — overlay paint() did not run; rect=${JSON.stringify(rect)}`);
  }
  const cx = Math.round(rect.left + rect.width / 2);
  const cy = Math.round(rect.top + rect.height / 2);

  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: cx, y: cy, button: 'left', clickCount: 1, buttons: 1 }, sessionId);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: cx + 5, y: cy + 5, button: 'left', buttons: 1 }, sessionId);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: cx + 10, y: cy + 10, button: 'left', buttons: 1 }, sessionId);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: cx + 15, y: cy + 15, button: 'left', buttons: 1 }, sessionId);

  // After 3 moves: no command must have been queued (commands are synchronous in the overlay).
  const afterMoves = await evalJs('window.overlayCommands.length');
  assert.equal(afterMoves, 0, '0 commands during pointermove (spec guardrail 4)');

  // Release the pointer — must produce exactly one caption.position command.
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: cx + 15, y: cy + 15, button: 'left', clickCount: 1, buttons: 0 }, sessionId);
  await wait('window.overlayCommands.length === 1');

  const cmd = JSON.parse(await evalJs('JSON.stringify(window.overlayCommands[0])'));
  assert.equal(cmd.type, 'caption.position', 'command type must be caption.position');
  assert.ok(cmd.x >= SAFE_MIN && cmd.x <= SAFE_MAX, `x=${cmd.x} must be in safe area [${SAFE_MIN},${SAFE_MAX}]`);
  assert.ok(cmd.y >= SAFE_MIN && cmd.y <= SAFE_MAX, `y=${cmd.y} must be in safe area [${SAFE_MIN},${SAFE_MAX}]`);
  assert.ok(typeof cmd.scale === 'number', 'command must include scale');

  // 3. Arrow-key nudge: focus the handle, press ArrowRight → exactly one more command.
  await evalJs(`document.querySelector('.eco-caption').focus()`);
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 }, sessionId);
  await wait('window.overlayCommands.length === 2');
  const nudgeCmd = JSON.parse(await evalJs('JSON.stringify(window.overlayCommands[1])'));
  assert.equal(nudgeCmd.type, 'caption.position', 'nudge must send caption.position');
  assert.ok(nudgeCmd.x > cmd.x || nudgeCmd.y !== cmd.y || nudgeCmd.x !== cmd.x, 'nudge must change a coordinate');

  // 4. Numeric scale input: change value and fire a change event → exactly one more command.
  await evalJs(`
    const inp = document.querySelector('.eco-cap-scale');
    inp.value = '1.2';
    inp.dispatchEvent(new Event('change', { bubbles: true }));
  `);
  await wait('window.overlayCommands.length === 3');
  const scaleCmd = JSON.parse(await evalJs('JSON.stringify(window.overlayCommands[2])'));
  assert.equal(scaleCmd.type, 'caption.position', 'scale input must send caption.position');
  assert.ok(Math.abs(scaleCmd.scale - 1.2) < 0.001, `scale must be ~1.2, got ${scaleCmd.scale}`);

  // 5. No render jobs must have been queued at any point (the overlay never triggers a render).
  const renderJobs = db.all("SELECT type FROM jobs WHERE type IN ('content.render','content.preview')");
  assert.equal(renderJobs.length, 0, '0 render jobs queued during the entire gesture sequence');
});
