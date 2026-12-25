// W3.2 R3: one real browser page (src/media/cdp.js) on the scratch server, shared by the Review and Approve browser tests.
// Every request is recorded at the browser's network layer (CDP Network.requestWillBeSent), with its method, URL and body.
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { launchBrowser } from '../src/media/cdp.js';
import { SESSION_COOKIE } from '../src/web/session.js';

const SPY = `window.__csp = [];
document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(e.violatedDirective));`;

export async function openBrowser(t, server) {
  const browser = await launchBrowser({ width: 1440, height: 900 });
  t.after(() => browser.close().catch(() => {}));
  const { cdp } = browser;
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, params = {}) => cdp.send(method, params, sessionId);
  const errors = [];
  cdp.on('Runtime.exceptionThrown', (p) => errors.push(p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text));
  cdp.on('Runtime.consoleAPICalled', (p) => { if (p.type === 'error') errors.push(p.args?.map((a) => a.value ?? a.description).join(' ')); });
  const calls = [];
  cdp.on('Network.requestWillBeSent', (p) => calls.push([p.request.method, p.request.url, p.request.postData ?? null]));
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Network.enable');
  await send('Network.setCookie', { name: SESSION_COOKIE, value: server.key, url: server.base });
  await send('Page.addScriptToEvaluateOnNewDocument', { source: SPY });
  const evalJs = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  const wait = async (expression, ms = 20_000) => {
    const end = Date.now() + ms;
    for (;;) {
      if (await evalJs(expression).catch(() => false)) return;
      if (Date.now() > end) throw new Error(`Timed out: ${expression}\nPage: ${await evalJs('document.body?.innerText?.slice(0, 400)').catch(() => '')}`);
      await sleep(100);
    }
  };
  const size = (width) => send('Emulation.setDeviceMetricsOverride', { width, height: width < 600 ? 844 : 900, deviceScaleFactor: 1, mobile: width < 600 });
  const go = async (hash, ready) => {
    await send('Page.navigate', { url: 'about:blank' });
    await send('Page.navigate', { url: `${server.base}/?ui=3${hash}` });
    await wait(ready);
  };
  const key = async (k, code, keyCode, shift = false) => {
    // Enter and Space must carry their text to press a button or tick a box, as a real key press does.
    const typed = { Enter: '\r', ' ': ' ' }[k];
    const text = typed ? { text: typed } : {};
    for (const type of [typed ? 'keyDown' : 'rawKeyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: k, code, windowsVirtualKeyCode: keyCode, modifiers: shift ? 8 : 0, ...(type === 'keyUp' ? {} : text) });
  };
  const guards = async (width) => {
    assert.deepEqual(await evalJs('window.__csp'), [], 'no CSP violation');
    assert.deepEqual(errors, [], 'no console error');
    // the one exception: Review's box keeps its height while its video is the strip at the top (features/review/dock.js, set by script);
    // the empty attribute the browser leaves behind when that height is taken away again says nothing
    assert.deepEqual(await evalJs(`[...document.querySelectorAll('#view [style]:not([style=""]):not(.rv-watch.is-docked)')].map((e) => e.cloneNode().outerHTML)`), [], 'no style attribute');
    assert.ok(await evalJs('document.documentElement.scrollWidth') <= width, 'no sideways scroll');
  };
  const writes = () => calls.filter(([m]) => m !== 'GET' && m !== 'HEAD');
  const on = (event, fn) => cdp.on(event, fn);
  return { send, on, evalJs, wait, size, go, key, guards, writes, calls };
}
