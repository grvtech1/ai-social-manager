// Just enough of the Chrome DevTools Protocol to capture web pages: find a Chromium-family browser
// on this PC (Edge on Windows, else Chrome or Chromium), start it headless with a throw-away
// profile (no logins, no extensions, no history), talk to it over a private pipe (no DevTools port
// any other program could reach; the browser exits when the pipe closes, even if the app dies),
// call methods and hear events. Nothing to install. The profile is deleted when the browser closes.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { behind } from '../core/priority.js';
import { paths } from '../config.js';
import { AppError, MissingRequirementError } from '../core/errors.js';

/** The browser to run: ASM_BROWSER when set, else Edge, else Chrome/Chromium; null when there is none. */
export function locateBrowser(opts = {}) {
  return browserCandidates(opts)[0] ?? null;
}

/** Every installed browser, in the order to try: ASM_BROWSER when set, Edge, Chrome/Chromium (each once). */
export function browserCandidates({ env = process.env, platform = process.platform, exists = fs.existsSync } = {}) {
  const pf86 = env['ProgramFiles(x86)'];
  const pf = env.ProgramFiles;
  const local = env.LOCALAPPDATA;
  const candidates = platform === 'win32'
    ? [
      pf86 && path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      pf && path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      pf && path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      pf86 && path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      local && path.join(local, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    ]
    : platform === 'darwin'
      ? ['/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium']
      : ['/usr/bin/microsoft-edge', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium'];
  return [...new Set([env.ASM_BROWSER, ...candidates].filter((p) => p && exists(p)))];
}

// The browser that last started (29 Oct 2026: Edge 156.0.4314.50 closed as it started on his laptop; Chrome worked).
let lastWorking = null;

/**
 * DevTools over the browser's pipe (--remote-debugging-pipe): each message is JSON followed by a
 * NUL byte, written to the browser's fd 3 and read from its fd 4. Shaped like a WebSocket
 * (send, close, onmessage, onclose, onerror) so CdpClient works over either.
 */
export class PipeTransport {
  #parts = [];

  constructor(writable, readable) {
    this.out = writable;
    this.onmessage = null;
    this.onclose = null;
    this.onerror = null;
    writable.on('error', () => {}); // a closed pipe shows up as the reader's close
    readable.on('data', (chunk) => {
      let start = 0;
      for (let end = chunk.indexOf(0); end !== -1; end = chunk.indexOf(0, start)) {
        const piece = chunk.subarray(start, end);
        const message = this.#parts.length ? Buffer.concat([...this.#parts, piece]) : piece;
        this.#parts = [];
        this.onmessage?.({ data: message.toString('utf8') });
        start = end + 1;
      }
      if (start < chunk.length) this.#parts.push(chunk.subarray(start));
    });
    readable.on('error', () => this.onerror?.());
    readable.on('close', () => this.onclose?.());
  }

  send(text) {
    this.out.write(`${text}\0`);
  }

  close() {
    this.out.end();
  }
}

const closedError = () => new AppError('cdp_closed', 'The browser connection closed', { status: 502, retryable: true });

/** Calls and events over one DevTools connection (flattened sessions: a sessionId per page). */
export class CdpClient {
  constructor(ws, { timeoutMs = 30_000 } = {}) {
    this.ws = ws;
    this.timeoutMs = timeoutMs;
    this.next = 0;
    this.pending = new Map();
    this.listeners = new Map();
    this.closed = false;
    ws.onmessage = (ev) => this.#message(ev.data);
    ws.onclose = () => this.#fail(closedError());
    ws.onerror = () => {}; // the close that follows fails what is waiting
  }

  /** Call `method`; resolves with its result, rejects with its error or after the timeout. */
  send(method, params = {}, sessionId = undefined) {
    if (this.closed) return Promise.reject(closedError());
    this.next += 1;
    const id = this.next;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new AppError('cdp_timeout', `${method} timed out`, { status: 504, retryable: true }));
      }, this.timeoutMs);
      this.pending.set(id, { resolve, reject, timer, method });
      try {
        this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(new AppError('cdp_closed', `The browser connection failed: ${err.message}`, { status: 502 }));
      }
    });
  }

  /** Listen to an event; returns a function that stops listening. */
  on(event, fn) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event).add(fn);
    return () => this.listeners.get(event)?.delete(fn);
  }

  /**
   * The next `event` (for `sessionId`, when given), or a timeout error. The promise has a `cancel()`: a caller that no
   * longer cares (its navigation failed first) stops the listener and the timer, so nothing is left running.
   */
  once(event, { sessionId = null, timeoutMs = this.timeoutMs } = {}) {
    let cancel = () => {};
    const promise = new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        off();
        reject(new AppError('cdp_timeout', `${event} did not happen in ${Math.round(timeoutMs / 1000)}s`, { status: 504 }));
      }, timeoutMs);
      const off = this.on(event, (params, sid) => {
        if (sessionId && sid !== sessionId) return;
        clearTimeout(timer);
        off();
        resolve(params);
      });
      cancel = () => { clearTimeout(timer); off(); };
    });
    promise.cancel = () => cancel();
    return promise;
  }

  close() {
    try {
      this.ws.close();
    } catch {
      // already closed
    }
    this.#fail(closedError());
  }

  #message(data) {
    let msg;
    try {
      msg = JSON.parse(String(data));
    } catch {
      return;
    }
    if (msg.id) {
      const p = this.pending.get(msg.id);
      if (!p) return;
      clearTimeout(p.timer);
      this.pending.delete(msg.id);
      if (msg.error) p.reject(new AppError('cdp_error', `${p.method}: ${msg.error.message ?? 'failed'}`, { status: 502 }));
      else p.resolve(msg.result ?? {});
      return;
    }
    for (const fn of this.listeners.get(msg.method) ?? []) {
      try {
        fn(msg.params ?? {}, msg.sessionId);
      } catch {
        // a listener's mistake never breaks the connection
      }
    }
  }

  #fail(err) {
    this.closed = true;
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(err);
    }
    this.pending.clear();
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PROFILE_PREFIX = 'browser-';

/**
 * Profiles a browser left behind (the app stopped mid-capture): removed when the app starts, once
 * they are older than `olderThanMs`. Returns how many were removed.
 */
export function clearBrowserLeftovers({ dir = paths.tmp, olderThanMs = 10 * 60_000, now = Date.now() } = {}) {
  let removed = 0;
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return 0; // no tmp folder yet
  }
  for (const e of entries) {
    if (!e.isDirectory() || !e.name.startsWith(PROFILE_PREFIX)) continue;
    const full = path.join(dir, e.name);
    try {
      if (now - fs.statSync(full).mtimeMs < olderThanMs) continue;
      fs.rmSync(full, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
      removed += 1;
    } catch {
      // still in use: the next start removes it
    }
  }
  return removed;
}

/**
 * Start the browser headless (a fresh profile in data/tmp) and connect over its pipe. Returns
 * { cdp, close }. `proxyPort`: every connection the browser makes goes through the capture proxy
 * on 127.0.0.1 (capture-proxy.js), this PC's own addresses included; no direct UDP (WebRTC).
 * `close()` ends the browser and deletes the profile; always call it (in a finally).
 */
export async function launchBrowser({ bin = null, candidates = null, ...opts } = {}) {
  // One that closes as it starts (a broken update) is skipped: the next installed browser is tried, and the one that
  // worked is tried first next time.
  const found = bin ? [bin] : candidates ?? browserCandidates();
  const list = lastWorking && found.includes(lastWorking) ? [lastWorking, ...found.filter((b) => b !== lastWorking)] : found;
  if (!list.length) throw new MissingRequirementError('No browser to capture web pages with', 'Install Microsoft Edge or Google Chrome (or set ASM_BROWSER to the browser\'s path).');
  const failures = [];
  for (const b of list) {
    try {
      const browser = await launchOne(b, opts);
      lastWorking = b;
      return browser;
    } catch (err) {
      if (err.code !== 'browser_failed') throw err;
      failures.push(`${path.basename(b)}: ${err.message}`);
    }
  }
  throw new AppError('browser_failed', `No browser started (${list.length} browser${list.length > 1 ? 's' : ''} tried: ${failures.join('; ')})`, { status: 502 });
}

/**
 * The browser's command line. `extraArgs` (none by default, so every existing launch is unchanged) are added just
 * before the start page: one launch can lock the browser down further (the 3D moves do, src/moves/html/session.js).
 */
export function browserLaunchArgs({ profile, width = 900, height = 1000, proxyPort = null, extraArgs = [] }) {
  return [
    '--headless=new', '--remote-debugging-pipe', `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-sync', '--disable-background-networking',
    '--disable-component-update', '--disable-default-apps', '--disable-features=Translate,MediaRouter,OptimizationHints,AutofillServerCommunication',
    ...(proxyPort ? [`--proxy-server=http://127.0.0.1:${proxyPort}`, '--proxy-bypass-list=<-loopback>', '--force-webrtc-ip-handling-policy=disable_non_proxied_udp'] : []),
    '--mute-audio', '--hide-scrollbars', `--window-size=${width},${height}`, ...extraArgs, 'about:blank',
  ];
}

async function launchOne(bin, { width = 900, height = 1000, proxyPort = null, startTimeoutMs = 20_000, extraArgs = [] } = {}) {
  fs.mkdirSync(paths.tmp, { recursive: true });
  const profile = fs.mkdtempSync(path.join(paths.tmp, PROFILE_PREFIX));
  const args = browserLaunchArgs({ profile, width, height, proxyPort, extraArgs });
  const child = behind(spawn(bin, args, { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'], windowsHide: true }));
  let exited = false;
  child.on('exit', () => { exited = true; });
  child.on('error', () => { exited = true; });
  const cleanup = async () => {
    if (!exited) {
      child.kill();
      for (let i = 0; i < 30 && !exited; i += 1) await sleep(100);
      if (!exited) child.kill('SIGKILL');
    }
    try {
      fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch {
      // Windows can hold a file a little longer: the next app start removes the folder
    }
  };
  try {
    const cdp = new CdpClient(new PipeTransport(child.stdio[3], child.stdio[4]), { timeoutMs: startTimeoutMs });
    // The first answer on the pipe: the browser is up (or it closed as it started).
    await cdp.send('Browser.getVersion').catch((err) => {
      throw new AppError('browser_failed', exited ? 'The browser closed as it started' : `The browser did not answer (${err.message})`, { status: 502 });
    });
    cdp.timeoutMs = 30_000;
    return {
      cdp,
      bin,
      async close() {
        await cdp.send('Browser.close').catch(() => {});
        cdp.close();
        await cleanup();
      },
    };
  } catch (err) {
    await cleanup();
    throw err;
  }
}
