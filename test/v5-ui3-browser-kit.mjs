// Shared by the UI3 browser tests (steps 2 to 4): the seeded throw-away server, one real browser page (src/media/cdp.js), a real mouse click,
// requests held or answered at the browser's network layer, and PNG screenshots that are saved only when ASM_SHOTS_DIR is set.
// All data is synthetic (test/v5-w32-seed.mjs plus what a test adds in `prepare`); the server listens on a free port, never 8787.
// Not a test file. Run a test that uses it from the worktree with: node --import ./test/env.mjs --test --test-concurrency=1 test/<name>.test.js
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { locateBrowser } from '../src/media/cdp.js';
import { openDatabase } from '../src/db/database.js';
import { paths } from '../src/config.js';
import { openBrowser } from './v5-cdp-page.mjs';
import { WAIT_MS } from '../public/v5/core/press-guard.js';

export { sleep };
export const skip = !locateBrowser() ? 'no browser installed' : false;

/** Seeds the empty test data folder, lets `prepare(db, seed)` add what the test needs (before the server starts), starts the server and a page. */
export async function startKit(t, { prepare = null } = {}) {
  const { startW32Server } = await import('./v5-w32-server-helper.mjs');
  const { seedW32 } = await import('./v5-w32-seed.mjs');
  let seed = await seedW32();
  if (prepare) {
    const db = openDatabase(paths.db);
    try { seed = { ...seed, ...(await prepare(db, seed)) }; } finally { db.close(); }
  }
  const server = await startW32Server(t);
  assert.notEqual(new URL(server.base).port, '8787', 'never the live app');
  const page = await openBrowser(t, server);
  return { seed, server, page, shot: shooter(page), db: (sql, ...args) => withDb((db) => db.all(sql, ...args)) };
}

function withDb(fn) {
  const db = openDatabase(paths.db);
  try { return fn(db); } finally { db.close(); }
}

/** shot('review-change-open-390') saves <ASM_SHOTS_DIR>/review-change-open-390.png (the whole page); nothing is saved without the variable. */
export function shooter(page) {
  return async (name) => {
    const dir = process.env.ASM_SHOTS_DIR;
    if (!dir) return;
    fs.mkdirSync(dir, { recursive: true });
    const image = await page.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
    fs.writeFileSync(path.join(dir, `${name}.png`), Buffer.from(image.data, 'base64'));
  };
}

const q = (selector) => JSON.stringify(selector);

/**
 * The middle of the element, scrolled into view, once it stands still: { x, y } (or null when there is none). An answer that arrives or a picture
 * that loads moves the page for a moment; a hand waits for that by itself.
 */
const centre = (page, selector) => page.evalJs(`(async () => {
  const place = () => { const e = document.querySelector(${q(selector)}); if (!e) return null; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };
  const twoFrames = () => new Promise((done) => { requestAnimationFrame(() => requestAnimationFrame(done)); });
  let at = place();
  for (let i = 0; at && i < 30; i += 1) {
    await twoFrames();
    const now = place();
    if (now && Math.hypot(now.x - at.x, now.y - at.y) < 0.5) return now;
    at = now;
  }
  return at;
})()`);

/** A real mouse click (the same press and release a person makes). It fails when something else covers the element's middle. */
export async function click(page, selector, { modifiers = 0 } = {}) {
  await page.wait(`(() => { const e = document.querySelector(${q(selector)}); return !!e && !e.disabled && e.getClientRects().length > 0; })()`);
  const at = await centre(page, selector);
  assert.ok(at, `no element ${selector}`);
  const hit = await page.evalJs(`(() => { const t = document.elementFromPoint(${at.x}, ${at.y}); const e = document.querySelector(${q(selector)}); return t && (e === t || e.contains(t)) ? 'ok' : (t ? t.tagName + '.' + t.className : 'nothing') + ' covers it'; })()`);
  assert.equal(hit, 'ok', `${selector} is not what the mouse hits`);
  for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: 'left', clickCount: 1, modifiers });
}

/** Answers a question that has just opened: a person reads it first, and the app drops a press that comes right after the one before (press-guard.js). */
export async function answer(page, selector) {
  await sleep(WAIT_MS + 100);
  await click(page, selector);
}

/** Types text into the focused box the way the keyboard does (one insertText, so the input event fires). */
export const type = (page, text) => page.send('Input.insertText', { text });

/** The focused element as a short description: tag#id.class[data-...]. */
export const focused = (page) => page.evalJs(`(() => { const e = document.activeElement; if (!e || e === document.body) return 'body'; const data = Object.entries(e.dataset).map(([k, v]) => '[data-' + k + (v ? '=' + v : '') + ']').join(''); return e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + data; })()`);

/**
 * Holds, answers or lets through the requests to the server that match urlPattern. decide(request) returns 'hold' (kept until release()),
 * { status, json } (answered at once), or anything else (let through). Returns { release, held, off }.
 */
export async function intercept(page, urlPattern, decide) {
  const held = [];
  await page.send('Fetch.enable', { patterns: [{ urlPattern, requestStage: 'Request' }] });
  const answer = (id, { status = 200, json }) => page.send('Fetch.fulfillRequest', { requestId: id, responseCode: status, responseHeaders: [{ name: 'Content-Type', value: 'application/json' }], body: Buffer.from(JSON.stringify(json)).toString('base64') }).catch(() => {});
  const pass = (id) => page.send('Fetch.continueRequest', { requestId: id }).catch(() => {});
  const stop = page.on('Fetch.requestPaused', (p) => {
    const verdict = decide(p.request);
    if (verdict === 'hold') held.push(p.requestId);
    else if (verdict && typeof verdict === 'object') answer(p.requestId, verdict);
    else pass(p.requestId);
  });
  return {
    held,
    async release(verdict = null) {
      for (const id of held.splice(0)) await (verdict ? answer(id, verdict) : pass(id));
    },
    async off() { await this.release(); stop(); await page.send('Fetch.disable').catch(() => {}); },
  };
}

/** A plain server answer in the app's envelope. */
export const okJson = (data) => ({ status: 200, json: { ok: true, data, error: null } });
export const errorJson = (status, code, message) => ({ status, json: { ok: false, data: null, error: { code, message } } });

/** The text of an element (innerText), or '' when there is none. */
export const textOf = (page, selector) => page.evalJs(`document.querySelector(${q(selector)})?.innerText ?? ''`);
export const count = (page, selector) => page.evalJs(`document.querySelectorAll(${q(selector)}).length`);
export const rectOf = (page, selector) => page.evalJs(`(() => { const e = document.querySelector(${q(selector)}); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`);

/** Changes the JSON answer of the server for the requests that match urlPattern: fn(data) returns the new data. Returns { off }. */
export async function rewrite(page, urlPattern, fn) {
  await page.send('Fetch.enable', { patterns: [{ urlPattern, requestStage: 'Response' }] });
  const stop = page.on('Fetch.requestPaused', async (p) => {
    try {
      const { body, base64Encoded } = await page.send('Fetch.getResponseBody', { requestId: p.requestId });
      const json = JSON.parse(base64Encoded ? Buffer.from(body, 'base64').toString('utf8') : body);
      const out = Buffer.from(JSON.stringify({ ...json, data: fn(json.data) })).toString('base64');
      await page.send('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: p.responseStatusCode, responseHeaders: [{ name: 'Content-Type', value: 'application/json' }], body: out });
    } catch {
      await page.send('Fetch.continueRequest', { requestId: p.requestId }).catch(() => {});
    }
  });
  return { async off() { stop(); await page.send('Fetch.disable').catch(() => {}); } };
}
