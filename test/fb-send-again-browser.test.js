// "Send to Facebook again" end to end in a real browser, on both post pages: a real app process (worker paused, so
// nothing is ever sent), the confirm step, cancel queues nothing, confirm queues exactly one job with the permission.
// Run from PowerShell: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/fb-send-again-browser.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { addApprovedPost, connectFacebook } from './fb-post-helpers.js';
import { settingsFor } from './helpers.js';
import { ensureDataDirs, paths } from '../src/config.js';
import { openDatabase } from '../src/db/database.js';
import { updateOps } from '../src/core/settings.js';
import { setFbState } from '../src/imageposts/store.js';
import { listJobs } from '../src/jobs/queue.js';
import { launchBrowser, locateBrowser } from '../src/media/cdp.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = 19800 + Math.floor(Math.random() * 90) * 2;
const base = `http://127.0.0.1:${port}`;
const FIRST = '2026-11-25T08:00:00.000Z';
const skip = !locateBrowser() ? 'no browser installed' : false;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, what, ms = 30000) {
  const end = Date.now() + ms;
  for (;;) {
    const result = await fn();
    if (result) return result;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(200);
  }
}

let child;
let db;
let post;
let browser;
let evalJs;
let go;

test.before(async () => {
  if (skip) return;
  ensureDataDirs();
  db = openDatabase(paths.db);
  updateOps(db, { paused: { scheduler: true, worker: true } }, 'test');
  settingsFor(db, { publishing: { mode: 'publish_approved' } });
  connectFacebook(db);
  post = await addApprovedPost(db);
  setFbState(db, post.id, { photoIds: ['1', '2', '3', '4'], postSent: true, sentAt: FIRST });
  child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/server.js'], { cwd: root, env: { ...process.env, ASM_PORT: String(port), ASM_SHARE_PORT: String(port + 1), ASM_TEST_FB_GRAPH: 'http://127.0.0.1:9' }, stdio: 'ignore' });
  await waitFor(() => fetch(`${base}/api/health`).then((response) => response.ok, () => false), 'the app');
  browser = await launchBrowser({ width: 1440, height: 900 });
  const { cdp } = browser;
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (m, p = {}) => cdp.send(m, p, sessionId);
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Network.enable');
  await send('Network.setCookie', { name: 'asm_session', value: fs.readFileSync(path.join(paths.data, 'session.key'), 'utf8').trim(), url: base });
  evalJs = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(`${r.exceptionDetails.text}: ${r.exceptionDetails.exception?.description ?? ''}`);
    return r.result.value;
  };
  go = (url) => send('Page.navigate', { url });
});

test.after(async () => {
  await browser?.close().catch(() => {});
  if (child && child.exitCode === null) child.kill();
  db?.close();
});

const has = (selector) => evalJs(`Boolean(document.querySelector(${JSON.stringify(selector)}))`);
const click = (selector) => evalJs(`document.querySelector(${JSON.stringify(selector)}).click()`);
// The text of the dialog that holds the confirm button (the new frame keeps other dialogs in the page).
const dialogText = (confirm) => evalJs(`document.querySelector(${JSON.stringify(confirm)})?.closest("[role=dialog], [role=alertdialog], dialog")?.textContent ?? ""`);
const queued = () => listJobs(db).filter((j) => j.type === 'imagepost.publish_facebook' && j.status === 'queued');

const PAGES = [
  { ui: 1, button: '[data-send-fb-again]', confirm: '#modal-root form button[type=submit]', cancel: '#modal-root [data-close]' },
  { ui: 2, button: '[data-action="send-facebook-again"]', confirm: '[data-dialog-role="confirm"]', cancel: '[data-dialog-role="cancel"]' },
];

for (const page of PAGES) {
  test(`post page ${page.ui}: cancel sends nothing; confirm queues one job and the action goes away`, { skip, timeout: 120_000 }, async () => {
    db.run("UPDATE jobs SET status = 'cancelled' WHERE type = 'imagepost.publish_facebook'");
    await go(`${base}/?ui=${page.ui}`);
    await waitFor(() => evalJs('document.readyState === "complete" && location.pathname === "/"').catch(() => false), 'the dashboard');
    await evalJs(`location.hash = ${JSON.stringify(`#/posts/${post.id}`)}`);
    await waitFor(() => has(page.button).catch(() => false), 'the send again button');

    await click(page.button);
    await waitFor(() => has(page.confirm), 'the question');
    assert.match(await dialogText(page.confirm), /Check your Facebook Page first/);
    assert.match(await dialogText(page.confirm), /can create a second post/);
    await click(page.cancel);
    await sleep(500);
    assert.equal(queued().length, 0, 'cancel: nothing queued');

    await click(page.button);
    await waitFor(() => has(page.confirm), 'the question again');
    await click(page.confirm);
    await waitFor(() => queued().length > 0, 'the job');
    await waitFor(async () => !(await has(page.button)), 'the action to go away');
    assert.equal(queued().length, 1);
    assert.deepEqual(queued()[0].payload, { postId: post.id, sendAgain: { sentAt: FIRST } });
  });
}
