// One headless-browser session for 3D moves: the app's own launcher (src/media/cdp.js: a throw-away profile, a private
// pipe, closed with the app), a transparent private page, and a gate that answers only allow-listed requests.
//
// Safety:
//   - every request the page makes passes the gate (installRequestGate): allow-listed files are answered from disk,
//     anything else is refused. Nothing is ever continued to the network.
//   - the scene goes in as a JSON value argument (Runtime.callFunctionOn arguments), never inside code text.
//   - close() ends the browser and deletes its profile; the engine always calls it in a finally.
import { launchBrowser } from '../../media/cdp.js';
import { AppError } from '../../core/errors.js';
import { ORIGIN, resolveAsset, readAsset, fontJson } from './assets.js';

/**
 * Extra browser flags for THIS launch only. The request gate below answers what goes through DevTools' Fetch domain
 * (pages, scripts, fetch, XHR); it never sees a WebSocket or a WebRTC connection, so a page could still talk to this PC
 * (127.0.0.1) or the network. These two close that:
 *   - no name lookup at all: every host maps to "not found". The page's own address (asm-moves.invalid) is answered by
 *     the gate before any lookup, so it still loads; a WebSocket to a host name or an IP address cannot connect.
 *   - WebRTC may not send UDP except through a proxy (there is none), so it cannot open a direct connection.
 */
export const HTML_BROWSER_ARGS = Object.freeze([
  '--host-resolver-rules=MAP * ~NOTFOUND',
  '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
]);

/** How long the page may take to fire its load event. */
export const PAGE_LOAD_TIMEOUT_MS = 30_000;
const KEEP_BLOCKED = 50;
const KEEP_URL = 200;

/**
 * Answer every request of one page: allow-listed files from disk, everything else refused.
 * `net` collects { served, blockedCount, blocked: first 50 refused addresses, cut to 200 characters }.
 * @returns {() => void} stops listening
 */
export function installRequestGate(cdp, sessionId, net) {
  return cdp.on('Fetch.requestPaused', (p, sid) => {
    if (sid !== sessionId) return;
    const url = String(p.request?.url ?? '');
    let call;
    try {
      const route = resolveAsset(url);
      if (!route) throw new Error('not on the list');
      const body = readAsset(route);
      net.served = (net.served ?? 0) + 1;
      call = cdp.send('Fetch.fulfillRequest', {
        requestId: p.requestId,
        responseCode: 200,
        responseHeaders: [{ name: 'Content-Type', value: route.type }, { name: 'Cache-Control', value: 'no-store' }],
        body,
      }, sessionId);
    } catch {
      net.blockedCount = (net.blockedCount ?? 0) + 1;
      if (net.blocked.length < KEEP_BLOCKED) net.blocked.push(url.slice(0, KEEP_URL));
      call = cdp.send('Fetch.failRequest', { requestId: p.requestId, errorReason: 'BlockedByClient' }, sessionId);
    }
    call.catch(() => {});
  });
}

/** A copy of the counters: what a caller does with it never reaches the live accumulator the gate writes to. */
const snapshotNet = (net) => ({ ...net, blocked: [...net.blocked] });

// Fixed function text for the diagnostics; the only varying part is the argument, passed as a JSON value.
const PROBE_FETCH = 'function(u){return fetch(u).then(function(){return "ALLOWED"},function(){return "BLOCKED"})}';
const PROBE_SOCKET = 'function(u){return new Promise(function(done){var ws;try{ws=new WebSocket(u)}catch(e){done("BLOCKED");return}var t=setTimeout(function(){try{ws.close()}catch(e){}done("BLOCKED")},2500);ws.onopen=function(){clearTimeout(t);try{ws.close()}catch(e){}done("OPEN")};ws.onerror=function(){clearTimeout(t);done("BLOCKED")}})}';

/** Call a function on a page object with ONE JSON value argument; an error in the page becomes a clear AppError. */
function pageCaller(send) {
  return async (objectId, declaration, arg) => {
    const r = await send('Runtime.callFunctionOn', { objectId, functionDeclaration: declaration, arguments: [{ value: arg }], returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) {
      const why = r.exceptionDetails.exception?.description ?? r.exceptionDetails.text ?? 'unknown error';
      throw new AppError('html_page_failed', `The 3D page failed: ${String(why).slice(0, 300)}`, { status: 502 });
    }
    return r.result?.value;
  };
}

/** What a 3D tab needs before it opens its page: the request gate on, the picture size, a transparent background. */
async function configureTab(send, { width, height }) {
  await send('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  await send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } });
}

/** Open the stage page (answered by the gate) and wait for it to load; resolves with its `__stage` and `window` objects. */
async function loadStage(cdp, send, sessionId, net) {
  const loaded = cdp.once('Page.loadEventFired', { sessionId, timeoutMs: PAGE_LOAD_TIMEOUT_MS });
  loaded.catch(() => {}); // when navigation throws first, the load timeout must not become an unhandled rejection
  try {
    const nav = await send('Page.navigate', { url: `${ORIGIN}/stage.html` });
    if (nav.errorText) throw new AppError('html_page_failed', `The 3D page did not load (${nav.errorText})`, { status: 502 });
    await loaded;
    const stage = (await send('Runtime.evaluate', { expression: 'window.__stage', returnByValue: false })).result;
    if (!stage?.objectId) throw new AppError('html_page_failed', 'The 3D page did not start (its script did not load)', { status: 502, details: { blocked: [...net.blocked] } });
    const win = (await send('Runtime.evaluate', { expression: 'window', returnByValue: false })).result;
    return { stage, win };
  } catch (err) {
    loaded.cancel?.(); // navigation failed first: the 30 s load wait must not keep a timer and a listener alive
    throw err;
  }
}

async function openTab(browser, { width, height }) {
  const { cdp } = browser;
  const net = { served: 0, blocked: [], blockedCount: 0 };
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, params = {}) => cdp.send(method, params, sessionId);
  const off = installRequestGate(cdp, sessionId, net);
  const offDialog = cdp.on('Page.javascriptDialogOpening', (_p, sid) => {
    if (sid === sessionId) send('Page.handleJavaScriptDialog', { accept: false }).catch(() => {});
  });
  const stop = () => { off(); offDialog(); };
  try {
    await configureTab(send, { width, height });
    const { stage, win } = await loadStage(cdp, send, sessionId, net);
    const call = pageCaller(send);
    const info = await call(stage.objectId, 'function(a){return this.init(a)}', { width, height, fontJson: fontJson() });
    return {
      info,
      /** The request counters as they are now (a copy; ask again for newer numbers). */
      get net() { return snapshotNet(net); },
      /** Draw one scene description; resolves with the PNG bytes. */
      async render(desc) {
        const b64 = await call(stage.objectId, 'function(a){return this.frame(a)}', desc);
        if (typeof b64 !== 'string' || !b64) throw new AppError('html_bad_frame', 'The 3D page returned no picture', { status: 502 });
        return Buffer.from(b64, 'base64');
      },
      /** Diagnostic: try to open a WebSocket to `url` from inside the page. 'BLOCKED' is the expected answer. */
      probeSocket: (url) => call(win.objectId, PROBE_SOCKET, String(url)),
      /** Diagnostic: try to load `url` from inside the page. 'BLOCKED' is the expected answer for anything off the list. */
      probe: (url) => call(win.objectId, PROBE_FETCH, String(url)),
      async close() {
        stop();
        await cdp.send('Target.closeTarget', { targetId }).catch(() => {});
      },
    };
  } catch (err) {
    stop();
    throw err;
  }
}

/**
 * Start the browser and return { browser, openTab(), close() }.
 * @param {{ launch?: Function, width: number, height: number }} opts `launch` defaults to the app's launchBrowser
 */
export async function openHtmlBrowser({ launch = launchBrowser, width, height }) {
  const browser = await launch({ width, height, extraArgs: HTML_BROWSER_ARGS });
  let closed = false;
  return {
    browser,
    openTab: () => openTab(browser, { width, height }),
    async close() {
      if (closed) return;
      closed = true;
      await browser.close();
    },
  };
}
