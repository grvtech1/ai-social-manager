// session.mjs - one browser at a time: render lock + disk check + static server + chrome-headless-shell + the engine page, with cleanup in finally.
//   await withSession(S, { gpu, hide, motionOff, dsf, mouthFile }, async (s) => { await s.seek(t); const png = await s.shot(); ... })
// F4: Chrome runs sandboxed with a throw-away profile folder (deleted in finally; folders of dead sessions are swept at start); a console message about the page's Content Security Policy
// ("Connecting to '<url>' violates the following Content Security Policy directive ..." in this Chrome; the spec said "Refused to ...", which only the Fetch line says) fails the session with page_network_blocked. F8: the WebGL renderer is read after launch and a d3d11 launch whose
// renderer (or GPU driver version, CDP SystemInfo.getInfo) differs from the verdict is relaunched on SwiftShader. Round 2 (Opus M3): everything except the engine's own server goes to a
// dead proxy (lib/browserflags.mjs: the bypass flag carries the engine port, added at launch), and a popup or a navigation of the engine page fails the render like a blocked request.
import fs from 'node:fs';
import path from 'node:path';
import { CHROME, PROFILE_ROOT, puppeteer, requireBrowserTools, requireFreeSpace } from './paths.mjs';
import { pageSpec } from './spec.mjs';
import { ensureAssets } from './assets.mjs';
import { startServer } from './server.mjs';
import { takeLock, freeLock } from './lock.mjs';
import { GPU_FLAGS, GPU_CHOICE_FILE, GPU_RULE, SOFTWARE_RENDERER, deriveChoice, gpuIdentity, resolveGpu, resolveGpuInfo, checkRenderer, launchArgs } from './gpu.mjs';
import { noSandboxRequested } from './browserflags.mjs';
import { EngineError } from './result.mjs';

export { GPU_FLAGS, GPU_CHOICE_FILE, GPU_RULE, deriveChoice, gpuIdentity, resolveGpu };   // moved to lib/gpu.mjs in the p0 freeze; same names

/**
 * Launch with the GPU of `info` ({ name, verified, reason, renderer? }; renderer = the one stored in the verdict), read the renderer string, and fall back to SwiftShader
 * when d3d11 does not show the renderer the verdict was made with. `launch(name)` -> browser, `check(browser)` -> { renderer }. -> { browser, name, renderer, slowPath, warnings }
 */
export async function launchChecked({ info, explicit, launch, check, warn = console.error }) {
  const warnings = [], say = (code, msg) => { warn(`WARNING: ${msg}`); warnings.push({ code, msg }); };
  let name = info.name, browser = await launch(name), renderer = null, chromeVersion = null, driverVersion = null;
  try {
    const seen = await check(browser, info);                                   // the verdict is handed over explicitly, not looked up in a module global
    renderer = seen.renderer ?? null; chromeVersion = seen.chromeVersion ?? null; driverVersion = seen.driverVersion ?? null;
    if (name === 'd3d11') {
      // the verdict no longer holds: another renderer string, or whatever checkRenderer(match:false) found (e.g. a new Chrome version behind the same path)
      const changed = !info.verified ? null : info.renderer && renderer && renderer !== info.renderer
        ? `the GPU renderer changed since the last gpu-test (was "${info.renderer}", now "${renderer}")` : seen.match === false ? seen.reason : null;
      if (changed) {
        say('gpu_renderer_mismatch', `${changed}: rendering on the slow CPU path (SwiftShader, about 3x slower); run node gpu-test.mjs <spec>`);
        await browser.close().catch(() => {});
        name = 'swiftshader'; browser = await launch(name); renderer = null; chromeVersion = null; driverVersion = null;
      } else if (renderer && SOFTWARE_RENDERER.test(renderer)) {
        say('gpu_fallback', `Chrome fell back to a software renderer (${renderer}) although d3d11 was ${explicit ? 'requested' : 'chosen'}`);
      }
    }
  } catch (e) { await browser.close().catch(() => {}); throw e; }
  return { browser, name, renderer, chromeVersion, driverVersion, slowPath: name === 'swiftshader', warnings };
}

const RM = { recursive: true, force: true, maxRetries: 10, retryDelay: 100 };
const pidAlive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

/** delete the throw-away Chrome profile folders (<pid>-<ms>) whose process is dead (a taskkill /F leaves them behind); -> the names removed */
export function cleanStaleProfiles(root = PROFILE_ROOT, alive = pidAlive) {
  let names;
  try { names = fs.readdirSync(root); } catch { return []; }
  const gone = [];
  for (const n of names) {
    const m = /^(\d+)-\d+$/.exec(n);
    if (!m || alive(Number(m[1]))) continue;
    try { fs.rmSync(path.join(root, n), RM); gone.push(n); } catch { /* still locked: the next session tries again */ }
  }
  return gone;
}

/** a fresh throw-away Chrome profile folder under PROFILE_ROOT (the folders of dead processes are swept first); dropProfile() removes it */
export function makeProfile() {
  cleanStaleProfiles();
  const profile = path.join(PROFILE_ROOT, `${process.pid}-${Date.now()}`);
  fs.mkdirSync(profile, { recursive: true });
  return profile;
}
export function dropProfile(profile) {
  try { fs.rmSync(profile, RM); } catch (e) { console.error(`WARNING: could not delete the Chrome profile ${profile} (${e.code || e.message}); the next session sweeps it`); }
}

// What a scene (or the engine page) throws is the author's error, not a failure of the renderer: page_error (fix round 1, Sonnet M2). puppeteer reports an exception thrown inside
// page.evaluate as "Evaluation failed: <the page's own message>"; a lost browser ("Target closed", a protocol error) is NOT a page error and stays a plain error.
const EVAL_FAILED = /^Evaluation failed:\s*/;
/** EngineError page_error from the text the page gave (first line only) */
export const pageError = (text) => new EngineError('page_error', `a scene or the engine page threw an error: ${String(text).split(/\r?\n/)[0].trim()}`);
/** page.evaluate(expr) where an exception of the page becomes page_error */
export async function evalPage(page, expr) {
  try { return await page.evaluate(expr); } catch (e) {
    if (EVAL_FAILED.test(e?.message ?? '')) throw pageError(e.message.replace(EVAL_FAILED, ''));
    throw e;
  }
}

const CSP_MESSAGE = /Content Security Policy/i;
const urlOf = (text) => (/'([^']+)'/.exec(text) || [])[1];

/**
 * the error for "the page tried to leave": `blocked` = console messages about the CSP, `strays` = [{ kind: 'popup' | 'navigation', url }] (window.open, location, <meta refresh> ...: the CSP does
 * not govern them, the dead proxy of lib/browserflags.mjs stops their traffic, and this makes them loud). null when there is nothing to report.
 */
export function networkBlockedError(blocked, strays) {
  if (!blocked.length && !strays.length) return null;
  const urls = [...new Set([...blocked.map(urlOf).filter(Boolean), ...strays.map((s) => s.url)])];
  if (!urls.length) urls.push(blocked[0].slice(0, 160));
  const why = [blocked.length ? 'the Content-Security-Policy blocked a request' : null,
    ...['popup', 'navigation'].filter((k) => strays.some((s) => s.kind === k)).map((k) => (k === 'popup' ? 'the page opened a popup window' : 'the page navigated away from the engine page'))].filter(Boolean).join('; ');
  return new EngineError('page_network_blocked', `the page tried to reach the network (${why}): ${urls.join(', ')}`, { urls });
}

export async function withSession(S, opts, fn) {
  const { gpu = 'auto', hide = '', motionOff = false, dsf = 1, mouthFile = null, lock = true, owner = 'reel engine runner', space = true, fxLock = true, maxWaitMs } = opts || {};          // maxWaitMs undefined = the default wait of lib/queue.mjs (REEL_LOCK_WAIT_MIN, else 40 min)
  if (space) requireFreeSpace();
  if (lock) await takeLock(owner, { ignoreFx: !fxLock, maxWaitMs });
  let srv, browser, profile;
  try {
    const cache = ensureAssets();
    srv = await startServer({ S, pageSpec: pageSpec(S), cache, mouthFile });
    profile = makeProfile();
    requireBrowserTools();
    const info = resolveGpuInfo(gpu), pp = puppeteer();
    const launch = async (name) => {
      if (!CHROME || !fs.existsSync(CHROME)) throw new EngineError('tool_missing', `chrome-headless-shell not found (${CHROME || 'nothing under the home folder'}); set REEL_CHROME or "chrome" in the settings file (node doctor.mjs shows what is resolved)`);
      try { return await pp.launch({ executablePath: CHROME, headless: 'shell', userDataDir: profile, args: launchArgs(name, { enginePort: srv.port }) }); } catch (e) {
        const why = String(e.message).split('\n')[0];
        throw new EngineError('browser_launch_failed', `Chrome did not start: ${why}. If the sandbox is the cause, REEL_CHROME_NO_SANDBOX=1 puts --no-sandbox back (with a warning)`, { cause: why });
      }
    };
    const launched = await launchChecked({ info, explicit: gpu !== 'auto', check: checkRenderer, launch });
    browser = launched.browser;
    const warnings = [...launched.warnings];
    if (noSandboxRequested()) {
      const msg = 'Chrome runs WITHOUT its sandbox (REEL_CHROME_NO_SANDBOX=1): scene code is only as contained as the page CSP and the network flags';
      console.error(`WARNING: ${msg}`); warnings.push({ code: 'chrome_no_sandbox', msg });
    }
    const page = await browser.newPage();
    const [w, h] = S.raw.size || [1080, 1920];
    await page.setViewport({ width: w, height: h, deviceScaleFactor: dsf });
    const logs = [], blocked = [], strays = [];
    page.on('console', (m) => { const t = m.text(); if (logs.length < 40) logs.push(t); if (CSP_MESSAGE.test(t)) blocked.push(t); });
    page.on('pageerror', (e) => logs.push('PAGEERROR ' + e.message));
    page.on('response', (r) => { if (r.status() >= 400 && logs.length < 40) logs.push(`HTTP ${r.status()} ${r.url().replace(/^http:\/\/127\.0\.0\.1:\d+/, '')}`); });
    // popups and navigation of the engine page are not covered by the CSP: record them (the dead proxy already stops the traffic) so they fail the render like a blocked request
    const engineUrl = `http://127.0.0.1:${srv.port}/`, pageTarget = page.target(), popups = new Map();       // popup target -> its entry in strays (the url is the one it was sent to, not the error page that replaces it)
    // opener() = opened BY a page (window.open); a page the runner opens itself (gpu-test's renderer check after its timing) has none
    browser.on('targetcreated', (tg) => { if (tg !== pageTarget && tg.type() === 'page' && tg.opener()) { const e = { kind: 'popup', url: tg.url() || 'about:blank' }; popups.set(tg, e); strays.push(e); } });
    browser.on('targetchanged', (tg) => { const e = popups.get(tg), u = tg.url(); if (e && u && !/^(about:blank|chrome-error:)/.test(u)) e.url = u; });
    page.on('request', (r) => { if (r.isNavigationRequest() && r.frame() === page.mainFrame() && !r.url().startsWith(engineUrl) && !strays.some((s) => s.url === r.url())) strays.push({ kind: 'navigation', url: r.url() }); });
    // a blocked request is never silent: the scene tried to reach something it must not, and reaching a network is not deterministic
    const checkNetwork = () => { const e = networkBlockedError(blocked, strays); if (e) throw e; };
    const guarded = async (f) => { try { return await f(); } catch (e) { checkNetwork(); throw e; } };         // a page that navigated away fails its next call: say WHY (the stray) instead of "__seek is not a function"
    const qs = [hide ? `hide=${hide}` : '', motionOff ? 'motion=off' : ''].filter(Boolean).join('&');
    await page.goto(`http://127.0.0.1:${srv.port}/${qs ? '?' + qs : ''}`, { waitUntil: 'load' });
    await page.waitForFunction('window.__ready === true', { timeout: 90000 });
    const err = await evalPage(page, 'window.__error || null');
    if (err) throw pageError(err);
    checkNetwork();
    await page.screenshot({ type: 'jpeg', quality: 20 });                       // paint the font warm-up once, then drop it
    await page.evaluate('window.__fontwarm.remove(); document.fonts.ready.then(() => true)');
    const sess = {
      page, logs, blocked, warnings, gpu: launched.name, chromeVersion: launched.chromeVersion, port: srv.port,
      gpuInfo: { requested: gpu, used: launched.name, verified: launched.name === info.name && !!info.verified, slowPath: launched.slowPath, renderer: launched.renderer, reason: info.reason },
      seek: (t) => guarded(async () => { const r = await evalPage(page, `window.__seek(${t})`); checkNetwork(); return r; }),
      report: () => guarded(() => evalPage(page, 'window.__report()')),
      shot: ({ type = 'png', quality = 92 } = {}) => page.screenshot({ type, ...(type === 'jpeg' ? { quality } : {}), optimizeForSpeed: true, captureBeyondViewport: false }),
    };
    const out = await fn(sess);
    checkNetwork();
    return out;
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (srv) srv.close();
    if (profile) dropProfile(profile);
    if (lock) freeLock();
  }
}
