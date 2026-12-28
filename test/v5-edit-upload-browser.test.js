// UI3: the Edit screen of a recording with no video yet, in a real browser (src/media/cdp.js) on a throw-away server started by the common helper: the
// shared part (features/add) stands there and takes his files. The video's answers and the upload's answers come from a small fake; the shell, the
// CSS and the screen's code are the real ones. No live database, no port 8787, no network: the upload never leaves the fake. Checks: where the
// videos go is said before the button and the tick stays its own; the key goes with the file; "a setting changed" keeps the file and reads the new
// note; what the server did (queued, waits, kept only, not sent) is said plainly; Start now; at 390 px nothing scrolls sideways and every button is
// 44 px or more; no style attribute, no CSP break.
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ensureDataDirs, paths } from '../src/config.js';
import { SESSION_COOKIE } from '../src/web/session.js';
import { openDatabase } from '../src/db/database.js';
import { launchBrowser, locateBrowser } from '../src/media/cdp.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const skip = !locateBrowser() ? 'no browser installed' : false;
const ID = 'cnt_edit_upload_01';
const TRUTH = (soundGoes, camera) => ({ soundGoes, rendersInCloud: false, voiceHeard: 'pc', voiceMakes: true, keys: { camera, voice: 'pc|false|true' }, why: soundGoes === 'nowhere' ? 'noSpeech' : null });
const DETAIL = (reason) => ({ item: { id: ID, title: 'Upload test video', language: 'en', state: 'scripted', state_reason: reason }, version: { id: 'ver_1', package: { language: 'en', generation: { method: 'manual', provider: 'recording' }, scenes: [] } }, versions: [] });
const ERR409 = { ok: false, error: { code: 'record_changed', message: 'What happens to this take has changed since the page was opened.' } };

describe('v5 Edit upload page in the browser', { skip }, () => {
  const teardown = []; let browser; let send; let base; let takeFile;
  let opened = 0;
  const errors = [];
  const uploads = [];
  const fake = {};
  const reset = () => Object.assign(fake, { truth: TRUTH('kaggle', 'kaggle|false'), truthReads: 0, upload: { status: 201, body: { id: 'ast_1' } }, takes: [], jobs: {}, reason: '', starts: 0, hears: 0 });

  const evalJs = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(`${r.exceptionDetails.text}: ${r.exceptionDetails.exception?.description ?? ''}`);
    return r.result.value;
  };
  const wait = async (expression, ms = 20_000) => {
    const end = Date.now() + ms;
    for (;;) {
      if (await evalJs(expression).catch(() => false)) return;
      if (Date.now() > end) throw new Error(`Timed out: ${expression}\nErrors: ${errors.join(' | ')}\nPage: ${await evalJs('document.body?.innerText?.slice(0, 500)').catch(() => '')}`);
      await sleep(120);
    }
  };
  const press = (selector) => evalJs(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const page = () => evalJs('document.querySelector("#e-state")?.textContent ?? ""');
  const says = (words) => wait(`document.querySelector("#e-state")?.textContent.includes(${JSON.stringify(words)})`);
  const open = async (width = 1440, height = 900) => {
    reset();
    uploads.length = 0;
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
    await send('Page.navigate', { url: 'about:blank' });
    opened += 1;
    await send('Page.navigate', { url: `${base}/?n=${opened}#/edit/${ID}` });
    await wait('document.querySelector("#add-sends") !== null');
  };
  const shot = async (name) => {
    if (!process.env.ASM_SHOTS_DIR) return;
    fs.mkdirSync(process.env.ASM_SHOTS_DIR, { recursive: true });
    const image = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(process.env.ASM_SHOTS_DIR, `${name}.png`), Buffer.from(image.data, 'base64'));
  };
  const choose = async () => {
    const { root } = await send('DOM.getDocument', {});
    const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector: '[data-add-field]' });
    await send('DOM.setFileInputFiles', { nodeId, files: [takeFile] });
  };
  const tick = async () => { await press('[name="consent"]'); await wait('document.querySelector("[name=consent]").checked'); };
  const save = () => press('[data-focus="go"]');
  const send1 = async () => { await choose(); await wait('document.querySelector(".add-row") !== null'); await tick(); await save(); };
  const cleanPage = async () => {
    assert.deepEqual(await evalJs('window.__csp'), [], 'no CSP violation');
    assert.deepEqual(errors, [], 'no script error');
    assert.equal(await evalJs('document.querySelectorAll("[style]").length'), 0, 'no style attribute');
  };

  before(async () => {
    assert.ok(process.env.ASM_TEST_RUN_DIR && process.env.ASM_DATA_DIR?.startsWith(process.env.ASM_TEST_RUN_DIR) && paths.data.startsWith(process.env.ASM_TEST_RUN_DIR), 'run this file with --import ./test/env.mjs (a throw-away data folder)');
    ensureDataDirs();
    openDatabase(path.join(paths.data, 'app.db')).close();
    takeFile = path.join(paths.data, 'edit-upload-take.mp4');
    fs.writeFileSync(takeFile, Buffer.from('not a real video: the upload never leaves the fake'));
    reset();
    const { startW32Server } = await import('./v5-w32-server-helper.mjs');
    const server = await startW32Server({ after: (fn) => teardown.push(fn) });
    base = server.base;
    browser = await launchBrowser({ width: 1440, height: 900 });
    const { cdp } = browser;
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    send = (m, p = {}) => cdp.send(m, p, sessionId);
    cdp.on('Runtime.exceptionThrown', (p) => errors.push(`exception: ${p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text}`));
    cdp.on('Fetch.requestPaused', async (p) => {
      const u = new URL(p.request.url);
      const reply = (status, body) => send('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: status, responseHeaders: [{ name: 'Content-Type', value: 'application/json' }, { name: 'Cache-Control', value: 'no-store' }], body: Buffer.from(JSON.stringify(body)).toString('base64') }).catch(() => {});
      const get = p.request.method === 'GET';
      if (get && u.pathname === `/api/content/${ID}`) return void await reply(200, { ok: true, data: DETAIL(fake.reason) });
      if (get && u.pathname === `/api/content/${ID}/editor`) return void await reply(200, { ok: true, data: { takes: fake.takes, rev: 0 } });
      if (get && u.pathname === `/api/content/${ID}/takes`) return void await reply(200, { ok: true, data: { takes: fake.takes.map((t) => ({ id: t.id, name: 'edit-upload-take.mp4', seconds: null })), total: fake.takes.length, jobs: fake.jobs, kaggle: fake.truth?.soundGoes === 'kaggle', reader: 'google', withoutWords: null } });
      if (u.pathname === `/api/content/${ID}/takes/transcribe`) { fake.hears += 1; fake.jobs = { transcribe: { status: 'running' } }; return void await reply(202, { ok: true, data: { id: 'job_1' } }); }
      if (u.pathname === `/api/content/${ID}/takes/start`) { fake.starts += 1; fake.jobs = { transcribe: { status: 'running', progress: { step: 'hear', where: 'kaggle', file: null, files: 1, minutes: null, late: false } } }; return void await reply(200, { ok: true, data: { started: true } }); }
      if (get && u.pathname === `/api/content/${ID}/record-truth`) { fake.truthReads += 1; return void await reply(fake.truth ? 200 : 500, fake.truth ? { ok: true, data: fake.truth } : { ok: false, error: { code: 'internal_error', message: 'down' } }); }
      if (p.request.method === 'POST' && u.pathname === '/api/assets') {
        uploads.push(Object.fromEntries(u.searchParams));
        if (fake.upload.status === 0) return void await send('Fetch.failRequest', { requestId: p.requestId, errorReason: 'ConnectionReset' }).catch(() => {});
        return void await reply(fake.upload.status, fake.upload.status < 300 ? { ok: true, data: fake.upload.body } : fake.upload.body);
      }
      await send('Fetch.continueRequest', { requestId: p.requestId }).catch(() => {});
    });
    await send('Page.enable');
    await send('Runtime.enable');
    await send('Page.addScriptToEvaluateOnNewDocument', { source: 'window.__csp = []; document.addEventListener("securitypolicyviolation", (e) => window.__csp.push(e.violatedDirective + " " + e.blockedURI));' });
    await send('Fetch.enable', { patterns: [`*/api/content/${ID}*`, '*/api/assets*'].map((urlPattern) => ({ urlPattern })) });
    await send('Network.setCookie', { name: SESSION_COOKIE, value: server.key, url: base, httpOnly: true, sameSite: 'Strict' });
    await send('Network.setCookie', { name: 'ui', value: '3', url: base, httpOnly: true, sameSite: 'Strict' });
  });
  after(async () => { await browser?.close().catch(() => {}); for (const end of teardown) await end(); });

  const text = (selector) => evalJs(`document.querySelector(${JSON.stringify(selector)})?.textContent.trim() ?? ''`);
  const checked = () => evalJs('document.querySelector("[name=consent]").checked');
  const queued = () => ({ transcribe: { status: 'queued', startsAt: new Date(Date.now() + 120_000).toISOString() } });

  it('his videos are added on this page: where they go is said before the button, with the tick on its own; at 390 px nothing scrolls sideways', async () => {
    await open();
    assert.match(await page(), /Add your videos to start your edit\./);
    assert.match(await text('#add-sends'), /Your videos are saved with this video on this laptop\..*only the sound goes to Kaggle to find the words\./);
    assert.equal(await evalJs('document.getElementById("add-sends").compareDocumentPosition(document.querySelector("[data-focus=go]")) & Node.DOCUMENT_POSITION_FOLLOWING'), 4, 'said before the button');
    await shot('edit-add-1440');
    await choose();
    await wait('document.querySelector(".add-row") !== null');
    await save();
    await wait('document.querySelector(".add-beside.bad")?.textContent === "Tick the box first."');
    await tick();
    assert.equal(uploads.length, 0, 'nothing is sent before the button, or without his tick');
    await open(390, 844);
    await shot('edit-add-390');
    assert.equal(await evalJs('document.documentElement.scrollWidth <= window.innerWidth'), true);
    assert.deepEqual(await evalJs('[...document.querySelectorAll("#e-state .btn")].filter((b) => b.getBoundingClientRect().height < 44).map((b) => b.textContent.trim())'), []);
    await cleanPage();
  });

  it('the key of what it said goes with the file; then the page says when the app starts, and Start now starts it', async () => {
    await open();
    fake.upload = { status: 201, body: { id: 'ast_1', aiEditStarts: new Date(Date.now() + 120_000).toISOString() } };
    fake.takes = [{ id: 'ast_1', words: [] }];
    fake.jobs = queued();
    await send1();
    await says('Finding your words starts in about');
    assert.deepEqual([uploads.length, uploads[0].truth_key, uploads[0].voice_consent, uploads[0].kind], [1, 'kaggle|false', '1', 'take_video']);
    assert.doesNotMatch(await page(), /Finding your words on/, 'it does not claim to work before it starts');
    await shot('edit-waiting-1440');
    await press('[data-start]');
    await says('Finding your words on Kaggle');
    await says('You can close this page. Home says when it is ready.');
    assert.doesNotMatch(await page(), /min left/, 'no minutes are made up for Kaggle');
    assert.deepEqual([fake.starts, await evalJs('document.querySelector("[data-start]")')], [1, null]);
    await cleanPage();
  });

  it('a setting changed before the press: the file is kept, the new note is read, he presses again with the new key', async () => {
    await open();
    fake.upload = { status: 409, body: ERR409 };
    fake.truth = TRUTH('pc', 'pc|false'); // the setting changed in another tab: the page still holds kaggle|false
    const reads = fake.truthReads;
    await send1();
    await says('A setting changed, so nothing more was sent.');
    assert.equal(uploads[0].truth_key, 'kaggle|false', 'the key the page had shown');
    assert.ok(fake.truthReads > reads, 'the new note is read');
    assert.match(await text('#add-sends'), /heard on this laptop/, 'and said before the button');
    assert.deepEqual([await checked(), await evalJs('document.querySelectorAll(".add-row").length')], [false, 1], 'his tick was for the old note');
    await shot('edit-add-changed-1440');
    fake.upload = { status: 201, body: { id: 'ast_1', aiEditStarts: new Date(Date.now() + 120_000).toISOString() } };
    fake.takes = [{ id: 'ast_1', words: [] }];
    fake.jobs = queued();
    await tick();
    await save();
    await says('Finding your words starts in about');
    assert.deepEqual([uploads.length, uploads[1].truth_key], [2, 'pc|false'], 'the same file, with the new key');
    await cleanPage();
  });

  it('a setting changed during the upload: it says saved, not sent anywhere, and where it would go now', async () => {
    await open();
    const reason = 'A setting changed after you chose this recording, so nothing was sent. Check where it goes now in Settings, then press Transcribe.';
    fake.upload = { status: 201, body: { id: 'ast_1', promiseBroken: true } };
    fake.takes = [{ id: 'ast_1', words: [] }];
    fake.reason = reason;
    await send1();
    await says('Saved. Not sent anywhere');
    assert.match(await page(), /a setting changed while it was uploading/);
    assert.ok((await page()).includes(reason.replace('Transcribe', 'Find my words')), 'the waiting page says why, and names its own button');
    assert.doesNotMatch(await page(), /Finding your words|You can close this page|goes to Kaggle in about/);
    assert.match(await text('.estate-wait .rec-sends'), /The sound goes to Kaggle to find your words\..*as text only/s, 'where it goes now is on the page it asks him to read');
    await press('[data-find]');
    await says('You can close this page. Home says when it is ready.');
    assert.deepEqual([fake.hears, await evalJs('document.querySelector("[data-find]")')], [1, null], 'the button did what the sentence says');
    await shot('edit-add-held-1440');
    await cleanPage();
  });

  it('what the server did: waits for him (why), kept only (finished video); never "transcribing"', async () => {
    await open();
    fake.upload = { status: 201, body: { id: 'ast_1', aiEditWaits: 'Turn on Kaggle in Setup to transcribe your recording.' } };
    fake.takes = [{ id: 'ast_1', words: [] }];
    await send1();
    await says('Saved, but not started.');
    assert.match(await page(), /Turn on Kaggle in Settings to transcribe your recording\. Nothing was sent\./);
    assert.doesNotMatch(await page(), /Finding your words/);
    await open();
    fake.upload = { status: 201, body: { id: 'ast_1', notApplied: 'Saved, not applied. This is a finished video, so your recording is only kept' } };
    await send1();
    await says('Saved, not applied. This is a finished video, so your recording is only kept.');
    await cleanPage();
  });

  it('a lost reply: the app is asked what it has, and what it has is never sent twice', async () => {
    await open();
    fake.upload = { status: 0 };
    fake.takes = [{ id: 'ast_1', words: [] }];
    fake.jobs = queued();
    await send1();
    await says('Finding your words starts in about');
    assert.equal(uploads.length, 1);
  });

  it('a lost reply of an app that does not have it: the row says what to do, and Try again sends it', async () => {
    await open();
    fake.upload = { status: 0 };
    await send1();
    await says('Not saved: the app did not answer.');
    fake.upload = { status: 201, body: { id: 'ast_1' } };
    await press('[data-add="again"]');
    for (let i = 0; i < 100 && uploads.length < 2; i += 1) await new Promise((r) => setTimeout(r, 100)); // the app is asked first whether it has it
    assert.equal(uploads.length, 2);
    await wait('document.querySelector(".add-why") === null');
  });

  it('the answer cannot be read: the page says so, nothing is sent, Check again reads it', async () => {
    reset();
    uploads.length = 0;
    fake.truth = null;
    await send('Page.navigate', { url: 'about:blank' });
    opened += 1;
    await send('Page.navigate', { url: `${base}/?n=${opened}#/edit/${ID}` });
    await wait('document.querySelector("[data-add=check]") !== null');
    assert.match(await text('#add-sends'), /could not check where your videos would go, so nothing is sent yet/);
    await send1();
    await says('Press Check again.');
    assert.equal(uploads.length, 0);
    fake.truth = TRUTH('nowhere', 'nowhere|false');
    await press('[data-add="check"]');
    await wait('document.querySelector("[data-add=check]") === null');
    assert.match(await text('#add-sends'), /Nothing is sent anywhere\./);
  });
});
