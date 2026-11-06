// R4-V2 P3-B2: shared start-up for the two widget browser tests (not a test itself: the npm script runs test/*.test.js only).
// Boots the real server on a throw-away data folder, one Chrome through the CDP wrapper of the other browser tests, and gives the tests:
// evalJs, run(fn, arg) (runs a function IN THE PAGE), wait, open(hash, { width }), press(key, { shift }), click(x, y), reduceMotion(on), close.
// Keys and the mouse go through the browser's input pipeline, so Tab, Esc, the native <dialog> and range-input behaviour are the real ones.
// INTEGRATION WORKTREE ONLY: needs F1's ui switch and the P3 shell wiring in public/v2/app.js (the tests skip themselves without them).
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ensureDataDirs, paths } from '../src/config.js';
import { openDatabase } from '../src/db/database.js';
import { createContentItem } from '../src/content/store.js';
import { SESSION_COOKIE } from '../src/web/session.js';
import { launchBrowser, locateBrowser } from '../src/media/cdp.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const BOOT_TRIES = 80; // 80 x 300 ms: the server must answer within 24 s
const WAIT_STEP_MS = 150;

const wired = () => fs.existsSync(path.join(root, 'public/v2/app.js')) && fs.readFileSync(path.join(root, 'public/v2/app.js'), 'utf8').includes('ui/shell/page-bar.js');

/** The reason these tests cannot run here, or undefined. */
export const widgetsSkip = !locateBrowser() ? 'no browser installed'
  : !fs.existsSync(path.join(root, 'src/web/ui-switch.js')) ? 'needs F1 merged (src/web/ui-switch.js)'
    : !wired() ? 'needs public/v2/app.js wired to the P3 shell parts' : undefined;

// key -> [windowsVirtualKeyCode, code, text]; text makes Enter and Space click a focused button, as a real keyboard does
const KEYS = {
  Tab: [9, 'Tab'], Escape: [27, 'Escape'], Enter: [13, 'Enter', '\r'], ' ': [32, 'Space', ' '],
  ArrowLeft: [37, 'ArrowLeft'], ArrowUp: [38, 'ArrowUp'], ArrowRight: [39, 'ArrowRight'], ArrowDown: [40, 'ArrowDown'], Home: [36, 'Home'], End: [35, 'End'],
};

export async function bootWidgets() {
  ensureDataDirs();
  const db = openDatabase(path.join(paths.data, 'app.db'));
  const item = createContentItem(db, { title: 'Widgets test video', series: 'ai-in-30', pillar: 'tutorial' });
  db.close();

  const port = 23000 + Math.floor(Math.random() * 400) * 2;
  const base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/server.js'], {
    cwd: root, stdio: 'ignore',
    env: { ...process.env, ASM_PORT: String(port), ASM_SHARE_PORT: String(port + 1), ASM_DATA_DIR: paths.data, ASM_NO_WORKER: '1', ASM_DISABLE_WHISPER: '1', ASM_NO_MODEL_DOWNLOADS: '1' },
  });
  for (let i = 0; i < BOOT_TRIES; i += 1) {
    try { if ((await fetch(`${base}/api/health`)).ok) break; } catch { /* starting */ }
    await sleep(300);
  }
  const key = fs.readFileSync(path.join(paths.data, 'session.key'), 'utf8').trim();

  const browser = await launchBrowser({ width: 1440, height: 900 });
  const { cdp } = browser;
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (m, p = {}) => cdp.send(m, p, sessionId);
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Network.enable');
  await send('Network.setCookie', { name: SESSION_COOKIE, value: key, url: base, httpOnly: true, sameSite: 'Strict' });
  await send('Network.setCookie', { name: 'ui', value: '2', url: base, httpOnly: true, sameSite: 'Strict' });

  const evalJs = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(`${r.exceptionDetails.text}: ${r.exceptionDetails.exception?.description ?? ''}`);
    return r.result.value;
  };
  /** Runs `fn(arg)` in the page (fn must not use anything from this file; arg goes through JSON). */
  const run = (fn, arg = null) => evalJs(`(${fn.toString()})(${JSON.stringify(arg)})`);
  const wait = async (expression, ms = 20_000) => {
    const end = Date.now() + ms;
    for (;;) {
      if (await evalJs(expression).catch(() => false)) return;
      if (Date.now() > end) throw new Error(`Timed out: ${expression}\nPage: ${await evalJs('document.body?.innerText?.slice(0, 300)').catch(() => '')}`);
      await sleep(WAIT_STEP_MS);
    }
  };
  let nav = 0;
  const open = async (hash, { width = 1440 } = {}) => {
    await send('Emulation.setDeviceMetricsOverride', { width, height: width < 600 ? 844 : 900, deviceScaleFactor: 1, mobile: width < 600 });
    nav += 1;
    await send('Page.navigate', { url: `${base}/?n=${nav}${hash}` });
    await wait('document.readyState === "complete" && document.querySelectorAll("#tab-nav a").length > 0');
    await wait('document.getElementById("view") && !document.getElementById("view").hasAttribute("aria-busy")');
  };
  const press = async (name, { shift = false } = {}) => {
    const [vk, code, text] = KEYS[name] ?? [name.toUpperCase().charCodeAt(0), `Key${name.toUpperCase()}`, name];
    const common = { key: name, code, windowsVirtualKeyCode: vk, modifiers: shift ? 8 : 0 };
    await send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', ...common, ...(text ? { text } : {}) });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...common });
  };
  const click = async (x, y) => {
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
  };
  const reduceMotion = (on) => send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: on ? 'reduce' : 'no-preference' }] });
  return {
    item, evalJs, run, wait, open, press, click, reduceMotion, sleep,
    close: async () => {
      await browser.close().catch(() => {});
      child.kill();
      await sleep(800);
    },
  };
}
