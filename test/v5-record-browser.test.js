// UI3 step 6: the v5 Record screen in a real browser (src/media/cdp.js) on a throw-away server. The video's answer and the upload come from a
// small fake; the shell, the CSS and the screen's code are the real ones. The camera and microphone are the browser's own SYNTHETIC test
// devices (--use-fake-device-for-media-stream): no real person, no real device. No live database, no port 8787.
// Checks: the line view (counter, marks, keys, size, place kept after a reload); the prompter (scrolls, pauses, mirror, less motion);
// recording voice and camera, the count, Stop, listen, Use this take (the upload query), Record again; permission refused; an upload that
// fails keeps the take; leaving with an unsaved take asks; 390 px: no sideways scroll, every button 44 px or more, no style attribute, no CSP break.
// A tab that dies with a take in it: the take is offered again, "Keep it" gives one that plays, and the pieces the browser really wrote go
// through the app's own reading of a take (whole, and with the end cut off).
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ensureDataDirs, paths } from '../src/config.js';
import { SESSION_COOKIE } from '../src/web/session.js';
import { openDatabase } from '../src/db/database.js';
import { launchBrowser, locateBrowser } from '../src/media/cdp.js';
import { locateFfmpeg, probe } from '../src/media/ffmpeg.js';
import { joinTakes } from '../src/media/assemble.js';
import { soundArgs } from '../src/cloud/asr-kaggle.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const skip = !locateBrowser() ? 'no browser installed' : false;
const ID = 'cnt_record_test_01';
const SCENES = ['Stop doing this now', 'Here is the second line.', 'Third line is short.', 'And the last one.'];
// What the server answers for GET /api/content/:id/record-truth (src/content/record-truth.js): the real shape, keys per kind.
const TRUTH = { soundGoes: 'kaggle', rendersInCloud: false, voiceHeard: 'pc', voiceMakes: true, keys: { camera: 'kaggle|false', voice: 'pc|false|true' }, why: null };
const DETAIL = { item: { id: ID, title: 'Record test video', language: 'hinglish' }, version: { package: { language: 'hinglish', scenes: SCENES.map((narration, i) => ({ narration, ...(i === 0 ? { delivery: { cue: 'Stop *doing* this / now', energy: 'high', pace: 'slow' } } : {}) })) } } };

describe('v5 Record in the browser', { skip }, () => {
  const teardown = []; let browser; let send; let base; let targetId; let attach;
  let opened = 0;
  const errors = [];
  const uploads = [];
  const fake = { uploadStatus: 200, truth: structuredClone(TRUTH), truthReads: 0, detail: DETAIL };
  const sentSize = () => evalJs('window.__sent.at(-1)?.size ?? 0'); // a File body gives CDP no postData: the page says how big it was
  const allEnded = () => evalJs('window.__streams.length > 0 && window.__streams.every((s) => s.getTracks().every((t) => t.readyState === "ended"))');

  const evalJs = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(`${r.exceptionDetails.text}: ${r.exceptionDetails.exception?.description ?? ''}`);
    return r.result.value;
  };
  const wait = async (expression, ms = 20_000) => {
    const end = Date.now() + ms;
    for (;;) {
      if (await evalJs(expression).catch(() => false)) return;
      if (Date.now() > end) throw new Error(`Timed out: ${expression}\nErrors: ${errors.join(' | ')}\nPage: ${await evalJs('document.body?.innerText?.slice(0, 400)').catch(() => '')}`);
      await sleep(120);
    }
  };
  const press = async (selector) => evalJs(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const key = async (k) => { for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: k, code: k === ' ' ? 'Space' : k, text: type === 'keyDown' && k.length === 1 ? k : undefined }); };
  const text = (selector) => evalJs(`document.querySelector(${JSON.stringify(selector)})?.textContent.trim() ?? null`);
  const open = async (width = 1440, height = 900, hash = `#/record/${ID}`) => {
    fake.uploadStatus = 200;
    fake.truth = structuredClone(TRUTH);
    fake.truthReads = 0;
    uploads.length = 0;
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await send('Page.navigate', { url: 'about:blank' });
    await send('Storage.clearDataForOrigin', { origin: base, storageTypes: 'indexeddb' }); // no take of an earlier case is offered in this one
    opened += 1;
    await send('Page.navigate', { url: `${base}/?n=${opened}${hash}` });
    await wait('document.readyState === "complete" && document.querySelector("#rec-side") !== null');
  };
  const go = async () => {
    opened += 1;
    await send('Page.navigate', { url: `${base}/?n=${opened}#/record/${ID}` });
    await wait('document.readyState === "complete" && document.querySelector("#rec-side") !== null');
  };
  /** The tab dies with what it holds (no question, no tidy-up) and a new tab opens the same page. */
  const dieAndReopen = async () => {
    await browser.cdp.send('Target.closeTarget', { targetId });
    await attach();
    await go();
  };
  /** A take of about `ms` that is stopped by nobody. */
  const recordAndLeaveRunning = async (ms) => {
    await press('[data-act="open"]');
    await wait('document.querySelector("[data-act=record]") !== null');
    await press('[data-act="record"]');
    await wait('document.querySelector("[data-act=stop]") !== null', 10_000);
    await sleep(ms);
  };
  /** The pieces in the browser's store, as one file (base64); `dropTail` cuts the last piece in half, as a write cut off would not. */
  const storedTake = (dropTail) => evalJs(`new Promise((resolve, reject) => {
    const open = indexedDB.open('asm-takes');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const all = open.result.transaction(['pieces']).objectStore('pieces').getAll();
      all.onsuccess = () => {
        const parts = [...all.result];
        if (${dropTail}) parts.push(parts.pop().slice(0, Math.floor(all.result.at(-1).size / 2)));
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result.slice(reader.result.indexOf(',') + 1));
        reader.readAsDataURL(new Blob(parts));
      };
    };
  })`);
  /** What the app's own steps find in a take: the header's length, the seconds of sound, the time of the last picture, a joined video. */
  const readAsTake = async (base64, name) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-dead-'));
    const file = path.join(dir, `${name}.webm`);
    fs.writeFileSync(file, Buffer.from(base64, 'base64'));
    const { ffmpeg, ffprobe } = locateFfmpeg();
    const wav = path.join(dir, 'sound.wav');
    assert.equal(spawnSync(ffmpeg, soundArgs(file, wav), { windowsHide: true }).status, 0);
    const times = String(spawnSync(ffprobe, ['-v', 'error', '-select_streams', 'v', '-show_entries', 'packet=pts_time', '-of', 'csv=p=0', file], { windowsHide: true, maxBuffer: 16e6 }).stdout).split(/\r?\n/).map(parseFloat).filter(Number.isFinite);
    const out = path.join(dir, 'joined.mp4');
    await joinTakes({ segments: [{ file, in: 0, out: 3 }], out });
    const read = { header: (await probe(file)).format.duration, sound: Number((await probe(wav)).format.duration), picture: times.at(-1) - times[0], joined: Number((await probe(out)).format.duration) };
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 });
    return read;
  };
  /** A picture for the eye check, only when ASM_SHOTS_DIR is set. */
  const shot = async (name) => {
    if (!process.env.ASM_SHOTS_DIR) return;
    fs.mkdirSync(process.env.ASM_SHOTS_DIR, { recursive: true });
    const image = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(process.env.ASM_SHOTS_DIR, `${name}.png`), Buffer.from(image.data, 'base64'));
  };
  const record = async () => {
    await press('[data-act="open"]');
    await wait('document.querySelector("[data-act=record]") !== null');
    await press('[data-act="record"]');
    await wait('document.querySelector("[data-act=stop]") !== null', 10_000);
    await sleep(1500);
    await press('[data-act="stop"]');
    await wait('document.querySelector("#rec-media") !== null');
  };
  const cleanPage = async () => {
    assert.deepEqual(await evalJs('window.__csp'), [], 'no CSP violation');
    assert.deepEqual(errors, [], 'no script error');
    assert.equal(await evalJs('document.querySelectorAll("[style]").length'), 0, 'no style attribute');
  };

  before(async () => {
    // Without test/env.mjs this would use the real data folder: never.
    assert.ok(process.env.ASM_TEST_RUN_DIR && process.env.ASM_DATA_DIR?.startsWith(process.env.ASM_TEST_RUN_DIR) && paths.data.startsWith(process.env.ASM_TEST_RUN_DIR), 'run this file with --import ./test/env.mjs (a throw-away data folder)');
    ensureDataDirs();
    openDatabase(path.join(paths.data, 'app.db')).close();
    const { startW32Server } = await import('./v5-w32-server-helper.mjs');
    const server = await startW32Server({ after: (fn) => teardown.push(fn) });
    base = server.base;
    browser = await launchBrowser({ width: 1440, height: 900, extraArgs: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
    const { cdp } = browser;
    cdp.on('Runtime.exceptionThrown', (p) => errors.push(`exception: ${p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text}`));
    cdp.on('Fetch.requestPaused', async (p, sid) => {
      const u = new URL(p.request.url);
      const answer = (m, q) => cdp.send(m, q, sid);
      const reply = (status, body) => answer('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: status, responseHeaders: [{ name: 'Content-Type', value: 'application/json' }, { name: 'Cache-Control', value: 'no-store' }], body: Buffer.from(JSON.stringify(body)).toString('base64') }).catch(() => {});
      if (p.request.method === 'GET' && u.pathname === `/api/content/${ID}`) { await reply(200, { ok: true, data: fake.detail }); return; }
      if (p.request.method === 'GET' && u.pathname === `/api/content/${ID}/record-truth`) { fake.truthReads += 1; await reply(200, { ok: true, data: fake.truth }); return; }
      if (p.request.method === 'POST' && u.pathname === '/api/assets') {
        uploads.push({ query: Object.fromEntries(u.searchParams), type: p.request.headers['Content-Type'] });
        const refused = fake.uploadStatus === 409 ? { ok: false, error: { code: 'record_changed', message: 'What happens to this take has changed since the page was opened.' } } : { ok: false, error: { code: 'missing_requirement', message: 'The disk is nearly full (0.1 GB free)' } };
        await reply(fake.uploadStatus, fake.uploadStatus === 200 ? { ok: true, data: { id: 'ast_fake' } } : refused);
        return;
      }
      await answer('Fetch.continueRequest', { requestId: p.requestId }).catch(() => {});
    });
    attach = async () => {
      ({ targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' }));
      const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
      send = (m, p = {}) => cdp.send(m, p, sessionId);
      await send('Page.enable');
      await send('Runtime.enable');
      await send('Page.addScriptToEvaluateOnNewDocument', { source: 'try { localStorage.removeItem("v5.record.source"); } catch {} window.__streams = []; window.__sent = []; if (navigator.mediaDevices) { const md = navigator.mediaDevices; const gum = md.getUserMedia.bind(md); md.getUserMedia = async (c) => { const st = await gum(c); window.__streams.push(st); return st; }; const f = window.fetch; window.fetch = (u, o) => { if (String(u).includes("/api/assets") && o?.body) window.__sent.push({ size: o.body.size ?? o.body.length ?? 0 }); return f(u, o); }; } window.__csp = []; document.addEventListener("securitypolicyviolation", (e) => window.__csp.push(e.violatedDirective + " " + e.blockedURI));' });
      await send('Fetch.enable', { patterns: [`*/api/content/${ID}*`, '*/api/assets*'].map((urlPattern) => ({ urlPattern })) });
      await send('Network.setCookie', { name: SESSION_COOKIE, value: server.key, url: base, httpOnly: true, sameSite: 'Strict' });
      await send('Network.setCookie', { name: 'ui', value: '3', url: base, httpOnly: true, sameSite: 'Strict' });
    };
    await attach();
  });
  after(async () => { await browser?.close().catch(() => {}); for (const end of teardown) await end(); });

  it('one line at a time: counter, marks, keys, text size, and the place survives a reload', async () => {
    await open();
    await shot('record-lines-1440');
    assert.equal(await text('#rec-count'), 'Line 1 of 4');
    assert.equal(await text('.rec-stress'), 'doing');
    assert.match(await text('.rec-cue'), /strong, slow/);
    const before = await evalJs('parseFloat(getComputedStyle(document.querySelector(".rec-line")).fontSize)');
    await key('+');
    await wait(`parseFloat(getComputedStyle(document.querySelector(".rec-line")).fontSize) > ${before}`);
    await key('ArrowRight');
    await wait('document.querySelector("#rec-count").textContent === "Line 2 of 4"');
    await key(' ');
    await wait('document.querySelector("#rec-count").textContent === "Line 3 of 4"');
    await key('ArrowLeft');
    await wait('document.querySelector("#rec-count").textContent === "Line 2 of 4"');
    await open();
    assert.equal(await text('#rec-count'), 'Line 2 of 4', 'the place is kept');
    await cleanPage();
  });

  it('the prompter scrolls by itself, pauses, mirrors; with less motion it does not scroll by itself', async () => {
    await open();
    await press('[data-act="mode"][data-mode="prompter"]');
    await shot('record-prompter-1440');
    await wait('document.querySelector("#rec-ptext") !== null');
    await press('[data-act="ptoggle"]');
    await sleep(1800);
    const moved = await evalJs('document.querySelector("#rec-ptext").scrollTop');
    assert.ok(moved > 5, `scrolled: ${moved}`);
    await press('[data-act="ptoggle"]');
    const at = await evalJs('document.querySelector("#rec-ptext").scrollTop');
    await sleep(500);
    assert.ok(Math.abs((await evalJs('document.querySelector("#rec-ptext").scrollTop')) - at) < 2, 'paused');
    await press('[data-act="pmirror"]');
    assert.equal(await evalJs('document.querySelector("#rec-ptext").classList.contains("is-mirrored")'), true);
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await open();
    await press('[data-act="mode"][data-mode="prompter"]');
    await wait('document.querySelector("[data-act=ptoggle]") !== null');
    assert.equal(await evalJs('document.querySelector("[data-act=ptoggle]").disabled'), true);
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
  });

  it('voice only: one take of the whole script, listen, Use this take sends one audio_narration; the way on is Make', async () => {
    await open();
    await record();
    assert.equal(await evalJs('document.querySelector("#rec-media").tagName'), 'AUDIO');
    await shot('record-voice-take-1440');
    assert.match(await text('.rec-sends'), /adds your voice to this video on this laptop/, 'said before he pressed');
    await press('[data-act="use"]');
    // The message beside his tick. (The page may hold other alerts: this fake video has no sheet to print.)
    assert.match(await text('.consent ~ [role=alert]'), /Tick the box/, 'no tick, nothing sent');
    assert.equal(uploads.length, 0);
    assert.equal(await evalJs('window.__sent.length'), 0, 'the page did not even start to send');
    await press('#rec-consent');
    await press('[data-act="use"]');
    await wait('document.body.innerText.includes("Saved with this video")');
    assert.equal(uploads.length, 1);
    assert.equal(uploads[0].query.kind, 'audio_narration');
    assert.equal(uploads[0].query.usage_rights, 'owned');
    assert.equal(uploads[0].query.content_id, ID);
    assert.equal(uploads[0].query.voice_consent, '1');
    assert.ok((await sentSize()) > 0, 'a real recording went up');
    assert.equal(uploads[0].query.truth_key, fake.truth.keys.voice, 'the key of what the page told him goes with the voice');
    assert.equal(await evalJs('document.querySelector("a[href=\\"#/make/' + ID + '\\"]") !== null'), true, 'the way on to Make');
  });

  it('camera and voice: the take is watched; two takes of the line can be picked between', async () => {
    await open();
    await press('input[data-source="camera"]');
    await record();
    assert.equal(await evalJs('document.querySelector("#rec-media").tagName'), 'VIDEO');
    await shot('record-camera-take-1440');
    assert.match(await text('.rec-sends'), /saves the take with this video on this laptop/);
    await press('[data-act="record"]');
    await wait('document.querySelector("[data-act=stop]") !== null', 10_000);
    await sleep(1200);
    await press('[data-act="stop"]');
    await wait('document.querySelectorAll(".rec-take").length === 2');
    await press('.rec-take [data-act="pick"]');
    assert.match(await text('.rec-take.on'), /Take 1/);
  });

  it('permission refused: one sentence, the next step, and a button', async () => {
    await open();
    await evalJs('navigator.mediaDevices.getUserMedia = () => Promise.reject(Object.assign(new Error("no"), { name: "NotAllowedError" }))');
    await press('[data-act="open"]');
    await wait('document.querySelector(".rec-problem") !== null');
    assert.match(await text('.rec-problem'), /did not let this page use your microphone/);
    assert.equal(await evalJs('document.querySelector(".rec-problem [data-act=fix]") !== null'), true);
  });

  it('an upload that fails keeps the take, says why, and offers a copy', async () => {
    await open();
    await record();
    fake.uploadStatus = 412;
    await press('#rec-consent');
    await press('[data-act="use"]');
    await wait('document.querySelector(".rec-problem") !== null');
    assert.match(await text('.rec-problem'), /no room left/);
    assert.equal(await evalJs('document.querySelector("#rec-media") !== null && document.querySelector(".rec-problem a[download]") !== null'), true);
    await shot('record-upload-failed-1440');
  });

  it('leaving with a take that is not saved asks first; Stay keeps it', async () => {
    await open();
    await record();
    await evalJs('location.hash = "#/videos"');
    await wait('document.querySelector(".rec-leave") !== null');
    assert.match(await text('.rec-leave'), /1 unsaved take will be lost/);
    await press('[data-act="leaveStay"]');
    await sleep(300);
    assert.match(await evalJs('location.hash'), /^#\/record\//);
    assert.equal(await evalJs('document.querySelector("#rec-media") !== null'), true);
  });

  it('a camera take is said and sent with the key of what the page told him', async () => {
    await open();
    await press('input[data-source="camera"]');
    await record();
    assert.match(await text('.rec-sends'), /sends only the sound to Kaggle/, 'the truth sentence is on screen before he presses');
    await press('#rec-consent');
    await press('[data-act="use"]');
    await wait('document.body.innerText.includes("Saved with this video")');
    assert.equal(uploads[0].query.kind, 'take_video');
    assert.equal(uploads[0].query.truth_key, fake.truth.keys.camera);
    assert.ok((await sentSize()) > 0);
  });

  it('a setting changed meanwhile: the server refuses with 409, the take is kept, the new sentence shows, his tick is cleared, and the next press sends the new key', async () => {
    await open();
    await record();
    await press('#rec-consent');
    const readsBefore = fake.truthReads;
    fake.truth = { ...structuredClone(TRUTH), voiceMakes: false, keys: { camera: 'x', voice: 'pc|false|false' } }; // changed in another tab
    fake.uploadStatus = 409;
    await press('[data-act="use"]');
    await wait('document.querySelector(".rec-problem") !== null');
    assert.match(await text('.rec-problem'), /setting changed while this page was open/);
    await wait('document.querySelector(".rec-sends")?.textContent.includes("not made again")');
    assert.ok(fake.truthReads > readsBefore, 'the page read the truth again');
    assert.equal(await evalJs('document.querySelector("#rec-media") !== null'), true, 'the take is kept');
    assert.equal(await evalJs('document.querySelector("#rec-consent").checked'), false, 'his tick was for the old note');
    assert.equal(uploads.length, 1);
    fake.uploadStatus = 200;
    await press('#rec-consent');
    await press('[data-act="use"]');
    await wait('document.body.innerText.includes("Saved with this video")');
    assert.equal(uploads.length, 2);
    assert.equal(uploads[1].query.truth_key, 'pc|false|false');
  });

  it('when the truth cannot be read nothing is sent: the take is kept, it says why, and Check again reads it', async () => {
    await open();
    await record();
    fake.truth = null; // the answer is not a whole answer
    await evalJs('document.dispatchEvent(new Event("visibilitychange"))');
    await sleep(300);
    await press('#rec-consent');
    await press('[data-act="use"]');
    await wait('document.querySelector(".rec-problem") !== null');
    assert.match(await text('.rec-problem'), /could not check what happens to this take/);
    assert.equal(uploads.length, 0, 'nothing was sent');
    assert.equal(await evalJs('document.querySelector("#rec-media") !== null'), true);
    fake.truth = structuredClone(TRUTH);
    await press('[data-act="recheck"]');
    await wait('document.querySelector(".rec-problem") === null');
    await press('#rec-consent');
    await press('[data-act="use"]');
    await wait('document.body.innerText.includes("Saved with this video")');
    assert.equal(uploads[0].query.truth_key, TRUTH.keys.voice);
  });

  it('the camera and microphone are off after Stop the camera, after leaving, after a failure and when the tab is hidden', async () => {
    await open();
    await press('input[data-source="camera"]');
    await press('[data-act="open"]');
    await wait('document.querySelector("[data-act=record]") !== null');
    await press('[data-act="release"]');
    await wait('document.querySelector("[data-act=open]") !== null');
    assert.equal(await allEnded(), true, 'Stop the camera');

    await open();
    await press('[data-act="open"]');
    await wait('document.querySelector("[data-act=record]") !== null');
    await evalJs('location.hash = "#/videos"');
    await wait('document.querySelector("#rec-side") === null');
    assert.equal(await allEnded(), true, 'leaving');

    await open();
    await record();
    await evalJs('location.hash = "#/videos"');
    await wait('document.querySelector(".rec-leave") !== null');
    await press('[data-act="leaveGo"]');
    await wait('document.querySelector("#rec-side") === null');
    assert.equal(await allEnded(), true, 'leaving with a take, after Leave');

    await open();
    await evalJs('MediaRecorder.prototype.start = () => { throw new Error("synthetic failure"); }');
    await press('[data-act="open"]');
    await wait('document.querySelector("[data-act=record]") !== null');
    await press('[data-act="record"]');
    await wait('document.querySelector(".rec-problem") !== null', 10_000);
    assert.equal(await allEnded(), true, 'a recorder that cannot start');

    await open();
    await press('[data-act="open"]');
    await wait('document.querySelector("[data-act=record]") !== null');
    await evalJs('Object.defineProperty(document, "hidden", { value: true, configurable: true }); document.dispatchEvent(new Event("visibilitychange"))');
    await wait('document.querySelector("[data-act=open]") !== null');
    assert.equal(await allEnded(), true, 'a hidden tab');
    await evalJs('delete document.hidden');
  });

  it('at 390 px: no sideways scroll and every button is 44 px or more', async () => {
    await open(390, 800);
    assert.equal(await evalJs('document.documentElement.scrollWidth <= innerWidth'), true);
    const small = await evalJs('[...document.querySelectorAll("#view button, #view .btn")].filter((e) => e.offsetParent && (e.offsetHeight < 44 || e.offsetWidth < 44)).map((e) => e.textContent.trim())');
    assert.deepEqual(small, []);
    await cleanPage();
    await shot('record-lines-390');
  });

  it('a tab that dies while recording: the take is offered again, Keep it gives one that plays, and it is saved like any take', async () => {
    await open();
    await press('input[data-source="camera"]');
    await recordAndLeaveRunning(4500);
    await dieAndReopen();
    await wait('document.querySelector(".rec-found-slip") !== null');
    assert.match(await text('.rec-found-say'), /^A take from \d\d:\d\d \(0:0[3-6]\) was not saved\.$/);
    assert.equal(uploads.length, 0, 'nothing was sent');
    await shot('record-found-1440');

    const whole = await readAsTake(await storedTake(false), 'whole');
    assert.equal(whole.header, undefined, 'the browser writes no length, stopped or not');
    assert.ok(whole.sound >= 3 && whole.picture >= 3, `sound ${whole.sound} s, picture ${whole.picture} s`);
    assert.ok(Math.abs(whole.joined - 3) < 0.25, `joined ${whole.joined} s`);
    const cut = await readAsTake(await storedTake(true), 'cut');
    assert.ok(cut.sound >= 3 && cut.picture >= 3, `cut: sound ${cut.sound} s, picture ${cut.picture} s`);

    await press('[data-found="keep"]');
    await wait('document.querySelector("#rec-media") !== null');
    assert.equal(await evalJs('document.querySelector("#rec-media").tagName'), 'VIDEO');
    assert.equal(await evalJs('document.querySelector(".rec-found-slip")'), null);
    await evalJs('(() => { const v = document.querySelector("#rec-media"); v.muted = true; return v.play(); })()');
    await wait('document.querySelector("#rec-media").currentTime >= 3', 30_000);
    await shot('record-found-kept-1440');
    await press('#rec-consent');
    await press('[data-act="use"]');
    await wait('document.body.innerText.includes("Saved with this video")');
    assert.equal(uploads.at(-1).query.kind, 'take_video');
    assert.ok((await sentSize()) > 0);
    await cleanPage();
    await dieAndReopen();
    await sleep(800);
    assert.equal(await evalJs('document.querySelector(".rec-found-slip")'), null, 'saved: the pieces are gone');
  });

  it('Throw it away asks once; after yes the take is gone for good', async () => {
    await open();
    await recordAndLeaveRunning(2000);
    await dieAndReopen();
    await wait('document.querySelector(".rec-found-slip") !== null');
    await press('[data-found="throw"]');
    await wait('document.querySelector(".rec-found-ask") !== null');
    assert.equal(await evalJs('document.activeElement.dataset.found'), 'throw-cancel', 'the safe answer has the focus');
    await shot('record-found-ask-1440');
    await press('[data-found="throw-cancel"]');
    await wait('document.querySelector(".rec-found-slip") !== null');
    await press('[data-found="throw"]');
    await wait('document.querySelector(".rec-found-ask") !== null');
    await press('[data-found="throw-yes"]');
    await wait('document.querySelector(".rec-found").children.length === 0');
    await dieAndReopen();
    await sleep(800);
    assert.equal(await evalJs('document.querySelector(".rec-found-slip")'), null);
  });

  it('a take that another tab is recording is not offered', async () => {
    await open();
    await recordAndLeaveRunning(2000);
    const first = { send, targetId };
    await attach();
    await go();
    await sleep(1500);
    assert.equal(await evalJs('document.querySelector(".rec-found-slip")'), null);
    await browser.cdp.send('Target.closeTarget', { targetId });
    ({ send, targetId } = first);
    await press('[data-act="stop"]');
    await wait('document.querySelector("#rec-media") !== null');
  });

  it('at 390 px the strip and its question fit, with buttons 48 px high', async () => {
    await open(390, 800);
    await recordAndLeaveRunning(1500);
    await browser.cdp.send('Target.closeTarget', { targetId });
    await attach();
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 800, deviceScaleFactor: 1, mobile: false });
    await go();
    await wait('document.querySelector(".rec-found-slip") !== null');
    const low = () => evalJs('[...document.querySelectorAll(".rec-found button")].filter((b) => b.offsetHeight < 48).map((b) => b.textContent)');
    assert.deepEqual(await low(), []);
    assert.equal(await evalJs('document.documentElement.scrollWidth <= innerWidth'), true);
    await shot('record-found-390');
    await press('[data-found="throw"]');
    await wait('document.querySelector(".rec-found-ask") !== null');
    assert.deepEqual(await low(), []);
    await shot('record-found-ask-390');
    await cleanPage();
  });

  it('a face video starts on Camera and voice; the one black button leads to recording, on a phone as a bar at the bottom', async () => {
    fake.detail = { ...DETAIL, version: { ...DETAIL.version, package: { ...DETAIL.version.package, presenter: { mode: 'camera' } } } };
    const black = () => evalJs('[...document.querySelectorAll("#view .btn.k, #view .btn.y")].filter((b) => !b.disabled && b.getClientRects().length).map((b) => b.dataset.act || b.textContent.trim())');
    const bar = async (label) => {
      const [height, under] = await evalJs('(() => { const r = document.querySelector(".rec-go .btn").getBoundingClientRect(); return [r.height, innerHeight - r.bottom]; })()');
      assert.ok(height >= 56 && under >= 0 && under <= 24, `${label}: a 56 px bar at the bottom (height ${height}, ${under} px under it)`);
      assert.ok(await evalJs('(() => { scrollTo(0, document.body.scrollHeight); const last = document.querySelector(".rec-page > :last-child").getBoundingClientRect().bottom; const top = document.querySelector(".rec-go").getBoundingClientRect().top; scrollTo(0, 0); return last <= top + 1; })()'), `${label}: the page ends above the bar`);
    };
    try {
      for (const [width, height] of [[390, 844], [1440, 900]]) {
        const phone = width < 600;
        await open(width, height);
        assert.equal(await evalJs('document.querySelector("input[name=rec-source]:checked").value'), 'camera');
        assert.equal(await evalJs('window.__streams.length'), 0, 'the camera waits for his press');
        assert.deepEqual(await black(), ['open']);
        if (phone) await bar('first open');
        await shot(`polish-record-first-${width}`);
        await press('[data-act="open"]');
        await wait('document.querySelector("[data-act=record]") !== null', 10_000);
        assert.deepEqual(await black(), ['record']);
        if (phone) await bar('get ready');
        await shot(`polish-record-ready-${width}`);
        await press('[data-act="record"]');
        await wait('document.querySelector("[data-act=stop]") !== null', 10_000);
        assert.deepEqual(await black(), ['stop']);
        if (phone) await bar('recording');
        await sleep(1200);
        await shot(`polish-record-recording-${width}`);
        await press('[data-act="stop"]');
        await wait('document.querySelector("#rec-media") !== null');
        assert.deepEqual(await black(), ['use']);
        await sleep(300);
        assert.ok(await evalJs('(() => { const r = document.querySelector(".rec-review").getBoundingClientRect(); return r.top < innerHeight && r.bottom > 0; })()'), 'the take he just stopped is in sight');
        assert.equal(await evalJs('document.documentElement.scrollWidth <= innerWidth'), true);
        await shot(`polish-record-stopped-${width}`);
        await press('[data-act="release"]');
      }
    } finally { fake.detail = DETAIL; }
    await cleanPage();
  });
});
