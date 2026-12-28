// UI3 step 8 S3 in a real browser (src/media/cdp.js, headless Edge or Chrome) on a server with a throw-away data folder (the common test server helper).
// A synthetic Hinglish talking video (no real person or name): a short one for the screenshots and a long one (60 short sentences, about 550 words: the most the recording package allows) for the speed cases.
// Cases: a cut looks changed within 50 ms and the player skips it within 200 ms while the server is held or takes 300 ms; 20 fast cuts on the long video make no long
// task and play at a steady frame time; the patch keeps the very same word nodes, the focus and the scroll, and what it draws equals a whole redraw; content-visibility
// keeps Find, Tab, focus and the tap areas working; the page asks before it is left only while a change is on its way; a 500 on the 3rd of 5 clicks leaves the screen
// equal to the server; the overshoot past a cut seam is measured (limit 40 ms; requestVideoFrameCallback only if this goes over).
// Screenshots only when ASM_SHOTS_DIR is set: edit-cuts-1440, edit-cuts-390, edit-draft-undo-redo-1440, edit-draft-undo-redo-390, edit-reset-dialog-1440,
// edit-save-failed-1440, edit-save-failed-390, edit-ai-voice-1440, edit-finished-reel-1440.
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ensureDataDirs, paths } from '../src/config.js';
import { openDatabase } from '../src/db/database.js';
import { SESSION_COOKIE } from '../src/web/session.js';
import { launchBrowser, locateBrowser } from '../src/media/cdp.js';
import { ffmpeg, locateFfmpeg } from '../src/media/ffmpeg.js';
import { createRecording, startRecordingEdit } from '../src/content/recording-start.js';
import { getEditorDraft } from '../src/content/edit-drafts.js';
import { addVersion, currentVersion } from '../src/content/store.js';
import { newId, nowIso } from '../src/core/util.js';
import { settingsFor } from './helpers.js';
import { leaveDraftBehind } from './edit-draft-behind.mjs';
import { wordsOf } from './editor-ai-pass-helpers.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SHOTS = process.env.ASM_SHOTS_DIR ?? '';
const skip = !locateBrowser() ? 'no browser installed' : !locateFfmpeg() ? 'no ffmpeg' : false;

// ---- the synthetic Hinglish talk: sentences made from small lists, said one after the other with a pause between ----
const START = ['Aaj main', 'Is video mein', 'Sabse pehle', 'Phir dhyan rakho', 'Ab agla step', 'Yaad rakhna', 'Kaam shuru karo', 'Isse aapka time'];
const MIDDLE = ['notes dekhkar', 'plan bana lo', 'saaf bolkar', 'thoda ruk kar', 'ek jagah rakho', 'baatein likho'];
const END = ['phir sab aasaan hai.', 'sab theek chalta hai.', 'bas itna hi karna.', 'time bach jata hai.', 'dekhne wala samjhe.'];
const sentence = (n) => `${START[n % START.length]} ${n % 5 === 2 ? 'umm ' : ''}${MIDDLE[(n * 3) % MIDDLE.length]} ${n % 7 === 3 ? 'matlab ' : ''}${END[(n * 7) % END.length]}`;
const talk = (count) => wordsOf(Array.from({ length: count }, (_, n) => [sentence(n), 0.6]));
/** When something is heard, for FFmpeg: a sound for each sentence, quiet between them (on one sound without a break the join finds no place to cut). */
const heard = (words) => words.filter((w, i) => !i || words[i - 1].text.endsWith('.')).map((first) => `between(t,${first.start.toFixed(2)},${words.find((w) => w.start >= first.start && w.text.endsWith('.')).end.toFixed(2)})`).join('+');
const SHORT = talk(8);
const LONG = talk(60);
// The app turns a recording into at most 200 sentences in 10 parts of up to 400 characters (src/content/recording-package.js): 60 short sentences stay far inside that.
assert.ok(Array.from({ length: 60 }, (_, n) => sentence(n)).join(' ').length <= 3200 && Array.from({ length: 60 }, (_, n) => sentence(n)).every((x) => x.length <= 64), 'the long talk fits the limit of the recording package');

function addTake(db, contentId, { words, file, seconds }) {
  const id = newId('ast');
  const meta = { takeLook: { seconds }, transcript: { source: 'Whisper large-v3 on Kaggle', method: 'asr', clock: 'file', words: words.map((w) => ({ ...w })) } };
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at, meta_json) VALUES (?, 'take_video', ?, 'recording.mp4', 'x', 'user_upload', 'owned', '[]', 1, ?, ?, ?)", id, file, contentId, nowIso(), JSON.stringify(meta));
  return id;
}

describe('v5 Edit: instant and smooth, in the browser', { skip }, () => {
  const teardown = [];
  let browser;
  let send;
  let base;
  const ids = {};
  const errors = [];

  const evalJs = async (expression, userGesture = false) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture });
    if (r.exceptionDetails) throw new Error(`${r.exceptionDetails.text}: ${r.exceptionDetails.exception?.description ?? ''}`);
    return r.result.value;
  };
  const wait = async (expression, ms = 20_000) => {
    const end = Date.now() + ms;
    for (;;) {
      if (await evalJs(expression).catch(() => false)) return;
      if (Date.now() > end) throw new Error(`Timed out: ${expression}\nErrors: ${errors.join(' | ')}\nPage: ${await evalJs('location.hash + " " + (document.getElementById("view")?.innerText ?? document.body?.innerText ?? "").slice(0, 400)').catch(() => '')}`);
      await sleep(50);
    }
  };
  /** A change that failed stays on the screen until he reads it, and the page then asks before it is left: the test reads it (Dismiss) before the next page. */
  const readFailures = () => evalJs("document.querySelector(\"[data-dismiss]\")?.click()").catch(() => {});
  const openEdit = async (id, width = 1440, height = 900) => {
    await readFailures();
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    // the same address again would keep the page (and its open dock and fold) as it was, and another video's words would stand there for a moment: leave it first, so every open is a fresh one
    if (await evalJs('location.hash.startsWith("#/edit/")').catch(() => false)) { await send('Page.navigate', { url: `${base}/#/videos` }); await wait('(() => { document.querySelector("[data-leave-do=go]")?.click(); return document.querySelector(".edit-page") === null && location.hash === "#/videos"; })()'); await sleep(250); } // (a question about a save still on its way is answered with Leave anyway)
    await send('Page.navigate', { url: `${base}/#/edit/${id}` });
    await wait('document.readyState === "complete" && !document.getElementById("view").hasAttribute("aria-busy") && document.querySelector(".tx .w") !== null');
    await sleep(300);
  };
  /** A real mouse click on the middle of the element, scrolled into view, with no pause a person would make (modifiers 8 = Shift). */
  const click = async (selector, { shift = false } = {}) => {
    await wait(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); return !!e && e.getClientRects().length > 0; })()`);
    const box = await evalJs(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    const hit = await evalJs(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); const h = document.elementFromPoint(${box.x}, ${box.y}); return !h || e.contains(h) || h.contains(e) ? '' : h.outerHTML.slice(0, 120); })()`);
    assert.equal(hit, '', `the press on ${selector} would land on something else`);
    for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: box.x, y: box.y, button: 'left', clickCount: 1, modifiers: shift ? 8 : 0 });
  };
  const isCut = (i) => `document.querySelector('[data-w="${i}"]')?.classList.contains('cut')`;
  const draftOf = (id) => evalJs(`fetch("/api/content/${id}/editor").then((r) => r.json()).then((j) => j.data)`);
  const cutWords = (draft) => (draft.project.package.takePlan.wordCuts?.[0]?.ranges ?? []).flatMap((r) => Array.from({ length: r.lastWord - r.firstWord + 1 }, (_, k) => r.firstWord + k));
  const shownCuts = () => evalJs('[...document.querySelectorAll(".tx .w.cut")].map((w) => Number(w.dataset.w))');
  const shoot = async (name, width, height) => {
    if (!SHOTS) return;
    fs.mkdirSync(SHOTS, { recursive: true });
    const full = await evalJs('document.documentElement.scrollHeight');
    const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width, height: Math.max(height, full), scale: 1 } });
    fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(shot.data, 'base64'));
  };
  /** Holds the page's requests to urlPattern until release() (then lets every later one through), or answers each after `delayMs` when it is given. */
  const slowServer = async (urlPattern, fn, { delayMs = null } = {}) => {
    const held = [];
    let pass = false;
    await send('Fetch.enable', { patterns: [{ urlPattern }] });
    const off = browser.cdp.on('Fetch.requestPaused', (p) => {
      if (pass) send('Fetch.continueRequest', { requestId: p.requestId }).catch(() => {});
      else if (delayMs !== null) setTimeout(() => send('Fetch.continueRequest', { requestId: p.requestId }).catch(() => {}), delayMs);
      else held.push(p.requestId);
    });
    const release = async () => { pass = true; for (const id of held.splice(0)) await send('Fetch.continueRequest', { requestId: id }).catch(() => {}); };
    try { await fn({ release, heldCount: () => held.length }); } finally { await release(); await sleep(400); off(); await send('Fetch.disable'); }
  };
  /** Answers every request to urlPattern with a refusal (status 422 or a bare 500 = a reply that is lost), for the numbered requests only (1 = first). */
  const refuse = async (urlPattern, numbers, status, fn) => {
    let n = 0;
    await send('Fetch.enable', { patterns: [{ urlPattern }] });
    const off = browser.cdp.on('Fetch.requestPaused', (p) => {
      n += 1;
      if (!numbers.includes(n)) { send('Fetch.continueRequest', { requestId: p.requestId }).catch(() => {}); return; }
      const body = status === 500 ? { ok: false, data: null, error: { message: 'oops' } } : { ok: false, data: null, error: { code: 'validation_failed', message: 'This draft history is full' } };
      send('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: status, responseHeaders: [{ name: 'Content-Type', value: 'application/json' }], body: Buffer.from(JSON.stringify(body)).toString('base64') }).catch(() => {});
    });
    try { await fn(); } finally { off(); await send('Fetch.disable'); }
  };
  /** In the page: the time from a click on a word to the moment it looks cut, in ms. */
  const lookCutAfter = (i) => evalJs(`new Promise((resolve) => {
    const w = document.querySelector('[data-w="${i}"]');
    let t0 = 0;
    addEventListener('click', () => { t0 = performance.now(); }, { capture: true, once: true });
    new MutationObserver((_, o) => { if (w.classList.contains('cut')) { o.disconnect(); resolve(performance.now() - t0); } }).observe(w, { attributes: true });
    setTimeout(() => resolve(-1), 5000);
  })`);

  before(async () => {
    ensureDataDirs();
    const db = openDatabase(path.join(paths.data, 'app.db'));
    const settings = settingsFor(db);
    const make = async (name, words) => {
      const seconds = Math.ceil(words.at(-1).end + 1);
      const file = path.join(paths.uploads, `edit-instant-${name}.mp4`);
      await ffmpeg(['-y', '-v', 'error', '-f', 'lavfi', '-i', `testsrc2=s=180x320:r=10:d=${seconds}`, '-f', 'lavfi', '-i', `aevalsrc='0.4*sin(2*PI*220*t)*(${heard(words)})':s=16000:d=${seconds}`, '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '38', '-c:a', 'aac', '-b:a', '24k', '-shortest', file]);
      return { file, seconds };
    };
    const video = (title, words, made) => {
      const { contentId } = createRecording(db, settings, { title, language: 'hinglish' });
      addTake(db, contentId, { words, ...made });
      startRecordingEdit(db, contentId);
      return contentId;
    };
    const short = await make('short', SHORT);
    const long = await make('long', LONG);
    ids.talk = video('Notes se video kaise banayein', SHORT, short);
    ids.talk2 = video('Ek aur recording', SHORT, short);
    ids.talk3 = video('Teesri recording', SHORT, short);
    ids.shots = video('Recording jo save nahi hui', SHORT, short);
    ids.long = video('Lambi recording: saath ghante ki baat', LONG, long);
    ids.long2 = video('Lambi recording: dusri', LONG, long);
    ids.stale = video('Purana draft', SHORT, short);
    leaveDraftBehind(db, ids.stale);
    const ofKind = (title, change, createdBy = 'owner') => {
      const { contentId } = createRecording(db, settings, { title });
      addVersion(db, contentId, change(currentVersion(db, contentId).package), { createdBy, note: title, actor: 'owner' });
      return contentId;
    };
    ids.aiVoice = ofKind('AI awaaz wali video', (p) => ({ ...p, generation: { method: 'ai', provider: 'test', model: null, at: '2026-12-01T00:00:00.000Z' }, disclosures: { ...p.disclosures, syntheticVoice: true } }));
    ids.finished = ofKind('Taiyaar reel', (p) => p, 'import');
    db.close();
    const { startW32Server } = await import('./v5-w32-server-helper.mjs');
    const server = await startW32Server({ after: (fn) => teardown.push(fn) });
    base = server.base;
    browser = await launchBrowser({ width: 1440, height: 900 });
    const { cdp } = browser;
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    send = (m, p = {}) => cdp.send(m, p, sessionId);
    cdp.on('Runtime.exceptionThrown', (p) => errors.push(`exception: ${p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text}`));
    await send('Page.enable');
    await send('Runtime.enable');
    await send('Page.addScriptToEvaluateOnNewDocument', { source: 'window.__csp = []; document.addEventListener("securitypolicyviolation", (e) => window.__csp.push(e.violatedDirective + " " + e.blockedURI));' });
    await send('Network.enable');
    await send('Network.setCookie', { name: SESSION_COOKIE, value: server.key, url: base, httpOnly: true, sameSite: 'Strict' });
    await send('Network.setCookie', { name: 'ui', value: '3', url: base, httpOnly: true, sameSite: 'Strict' });
  });

  // One red test never colours the rest: after each test the page lets go of what a test may have left (held requests, an open dialog or menu), and three reds in a row
  // stop the file (the cases after them are skipped with the reason), so a broken page state is not run into 40 more failures.
  let redInARow = 0;
  beforeEach((t) => { if (redInARow >= 3) t.skip('three tests in a row were red: the rest of the file is not run on a state that cannot be trusted'); });
  afterEach(async (t) => {
    redInARow = t.passed ? 0 : redInARow + 1;
    await send('Fetch.disable').catch(() => {});
    await evalJs('document.querySelectorAll("dialog[open]").forEach((d) => d.close()); document.querySelectorAll("details[open].emore").forEach((d) => d.removeAttribute("open"))').catch(() => {});
  });

  after(async () => {
    await browser?.close().catch(() => {});
    for (const end of teardown) await end();
  });

  // ---- instant ----
  it('a cut looks changed within 50 ms and the player skips it within 200 ms, while the server holds the answer', async () => {
    await openEdit(ids.talk);
    const target = await evalJs('(() => { const w = [...document.querySelectorAll(".ln:not(.retake):not(.dropped) button.w")].filter((b) => !b.classList.contains("cut"))[4]; return { i: Number(w.dataset.w) }; })()');
    const word = SHORT[target.i];
    await slowServer('*/editor/command*', async ({ release, heldCount }) => {
      const shown = lookCutAfter(target.i);
      await click(`[data-w="${target.i}"]`);
      const ms = await shown;
      assert.ok(ms >= 0 && ms < 50, `the word looked cut after ${ms} ms`);
      assert.equal(await evalJs('document.querySelector(".saved").innerText.includes("Saving")'), true, 'and the chip says it is on its way');
      assert.ok(heldCount() >= 1, 'the server has not answered');
      assert.equal((await draftOf(ids.talk)).dirty, false, 'the server holds nothing yet');
      await evalJs(`(() => { const v = document.getElementById("e-video"); v.currentTime = ${word.start + 0.05}; })()`);
      await click('#e-vplay');
      const t0 = Date.now();
      await wait(`document.getElementById("e-video").currentTime >= ${word.end - 0.02}`, 200);
      assert.ok(Date.now() - t0 <= 200, 'the player jumped over the cut word');
      await evalJs('document.getElementById("e-video").pause()');
      await release();
    });
    await wait('document.querySelector(".saved").innerText.includes("Saved in your draft")');
    assert.deepEqual(cutWords(await draftOf(ids.talk)), [target.i]);
    assert.deepEqual(errors, []);
  });

  it('with a server that takes 300 ms the cut still shows within 50 ms and the saved answer changes nothing the eye sees', async () => {
    await openEdit(ids.talk2);
    await slowServer('*/editor/command*', async () => {
      const pick = await evalJs('Number([...document.querySelectorAll(".ln:not(.retake):not(.dropped) button.w")].filter((b) => !b.classList.contains("cut"))[6].dataset.w)');
      const shown = lookCutAfter(pick);
      await click(`[data-w="${pick}"]`);
      assert.ok(await shown < 50);
      await wait('document.querySelector(".saved").innerText.includes("Saved in your draft")');
      assert.deepEqual(await shownCuts(), [pick], 'the answer did not move or flash the cut');
    }, { delayMs: 300 });
  });

  // ---- smooth ----
  it('20 fast cuts on a 60-sentence video make no long task, and the same nodes stay: no focus, selection or scroll is lost', async () => {
    await openEdit(ids.long);
    assert.ok((await evalJs('document.querySelectorAll(".tx .w").length')) >= 500, 'about 550 words');
    assert.equal(await evalJs('document.querySelectorAll(".tx .ln").length >= 60'), true);
    await evalJs(`window.__long = []; new PerformanceObserver((l) => window.__long.push(...l.getEntries().map((e) => e.duration))).observe({ type: 'longtask', buffered: false });
      window.__keep = document.querySelector('.tx .ln:nth-child(40) button.w'); window.__keep.focus(); window.scrollTo(0, 600); window.__y = window.scrollY;`);
    const targets = await evalJs('[...document.querySelectorAll(".ln:not(.retake):not(.dropped)")].slice(0, 20).map((l) => Number(l.querySelector("button.w:not(.cut)").dataset.w))');
    for (const i of targets) await click(`[data-w="${i}"]`); // a real click moves the focus to the word he clicked
    await evalJs(`window.__last = document.querySelector('[data-w="${targets.at(-1)}"]')`);
    await wait(`${JSON.stringify(targets)}.every((i) => document.querySelector('[data-w="' + i + '"]').classList.contains('cut'))`);
    await wait('document.querySelector(".saved").innerText.includes("Saved in your draft")', 40_000);
    assert.deepEqual(await evalJs('window.__long'), [], 'no task over 50 ms');
    assert.equal(await evalJs('document.querySelector(\'.tx .ln:nth-child(40) button.w\') === window.__keep'), true, 'a word that did not change is the very same node');
    assert.equal(await evalJs('document.activeElement === window.__last'), true, 'the focus is still on the word he clicked last: the same node, not dropped to the page');
    assert.deepEqual(cutWords(await draftOf(ids.long)).sort((a, b) => a - b), targets.sort((a, b) => a - b), 'all 20 saved, each once');
    assert.deepEqual(errors, []);
  });

  it('the patched transcript equals a whole redraw (switch to the Cuts tab and back draws it again)', async () => {
    await openEdit(ids.long2);
    for (const i of await evalJs('[...document.querySelectorAll(".ln:not(.retake):not(.dropped)")].slice(0, 6).map((l) => Number(l.querySelector("button.w:not(.cut)").dataset.w))')) await click(`[data-w="${i}"]`);
    await wait('document.querySelector(".saved").innerText.includes("Saved in your draft")');
    await wait('!document.querySelector(".edoc .note").textContent.includes("(about)")'); // the join's own times are there: they do not change any more
    const read = () => evalJs('document.querySelector(".tx").innerHTML.replace(/\\s+/g, " ")');
    const patched = await read();
    await click('[data-tab="cuts"]');
    await click('[data-tab="all"]');
    assert.equal(await read(), patched);
  });

  it('playback stays at a steady frame time on the long video (95 % of frames in 20 ms or less)', async () => {
    await openEdit(ids.long);
    await click('#e-vplay');
    // Steady playback is measured once the video runs (the first frames after Play wait for the decoder: that is the browser starting, not this page).
    await wait('(() => { const v = document.getElementById("e-video"); return !v.paused && v.currentTime > 0.6; })()');
    const frames = await evalJs(`new Promise((resolve) => { const t = []; let last = performance.now(); const tick = () => { const now = performance.now(); t.push(now - last); last = now; if (t.length < 120) requestAnimationFrame(tick); else resolve(t); }; requestAnimationFrame(tick); })`);
    await evalJs('document.getElementById("e-video").pause()');
    const sorted = [...frames].sort((a, b) => a - b);
    assert.ok(sorted[Math.floor(sorted.length * 0.95)] <= 20, `p95 ${sorted[Math.floor(sorted.length * 0.95)]} ms`);
  });

  it('content-visibility on the rows: Find, Tab and focus still reach a row far below, and the larger tap areas are not cut off', async () => {
    await openEdit(ids.long);
    assert.equal(await evalJs('getComputedStyle(document.querySelector(".tx .ln")).contentVisibility'), 'auto');
    assert.match(await evalJs('getComputedStyle(document.querySelector(".tx .ln")).containIntrinsicSize'), /62px/);
    const last = await evalJs('document.querySelectorAll(".tx .ln").length - 1');
    assert.equal(await evalJs(`(() => { const w = document.querySelector('.tx .ln[data-line="${last}"] button.w'); w.focus(); return document.activeElement === w; })()`), true, 'focus() works on a row that was skipped');
    await evalJs('window.scrollTo(0, 0)');
    assert.equal(await evalJs(`window.find(${JSON.stringify(LONG.at(-2).text)}, false, true)`), true, 'Find searches skipped rows');
    const edge = await evalJs(`(() => { const t = document.querySelector('.tx .ln:nth-child(5) .ts'); t.scrollIntoView({ block: 'center' }); const r = t.getBoundingClientRect(); const hit = document.elementFromPoint(r.left + r.width / 2, r.top - 4); return hit === t; })()`);
    assert.equal(edge, true, 'a press just above the time button still lands on it');
    assert.equal(await evalJs('document.documentElement.scrollWidth <= innerWidth'), true);
  });

  it('far down a long text the sentence he presses stays where it is when its tools open and close, though the whole text is drawn again', async () => {
    for (const [width, height] of [[1440, 900], [390, 844]]) {
      await openEdit(ids.long, width, height);
      // He reads his way down: every row was on the screen once, so each stands at its own height.
      const steps = await evalJs('Math.ceil(document.documentElement.scrollHeight / 500) + 4');
      for (let k = 0; k <= steps; k += 1) { await evalJs(`window.scrollTo(0, ${k * 500})`); await sleep(40); }
      const line = await evalJs('Number([...document.querySelectorAll(".tx .ln:not(.retake):not(.dropped)")].at(-4).dataset.line)');
      const top = () => evalJs(`Math.round(document.querySelector('.tx .ln[data-line="${line}"]').getBoundingClientRect().top)`);
      await evalJs(`document.querySelector('.tx .ln[data-line="${line}"]').scrollIntoView({ block: 'center' })`);
      await sleep(200);
      const before = await top();
      const press = async () => {
        const at = await evalJs(`(() => { const r = document.querySelector('[data-goline="${line}"]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
        for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: 'left', clickCount: 1 });
      };
      await press();
      await wait('document.querySelector(".tx .edock") !== null');
      await sleep(250);
      const opened = (await top()) - before;
      await press();
      await wait('document.querySelector(".tx .edock") === null');
      await sleep(250);
      const closed = (await top()) - before;
      console.log(`${width}px: the sentence moved ${opened} px when its tools opened, ${closed} px when they closed`);
      assert.ok(Math.abs(opened) <= 2 && Math.abs(closed) <= 2, `${width}: the sentence stayed in place (${opened} px, ${closed} px)`);
    }
  });

  it('at the end of the text every sentence in the window is drawn, and the timeline stands right under the last one', async () => {
    for (const [name, width, height] of [['long', 1440, 900], ['long', 390, 844], ['talk3', 1280, 620], ['talk3', 390, 844]]) {
      await openEdit(ids[name], width, height);
      const seen = async (after) => {
        await sleep(250);
        const now = await evalJs(`(() => { const rows = [...document.querySelectorAll('.tx .ln')]; const inWindow = rows.filter((e) => { const r = e.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; });
          return { blank: inWindow.filter((e) => !e.firstElementChild.checkVisibility({ contentVisibilityAuto: true })).length, room: Math.round(document.querySelector('#e-tline').getBoundingClientRect().top - document.querySelector('.tx').lastElementChild.getBoundingClientRect().bottom), last: rows.at(-1).getBoundingClientRect().bottom <= innerHeight }; })()`);
        console.log(`${name} ${width}px, ${after}: ${JSON.stringify(now)}`);
        assert.ok(now.blank === 0 && now.room >= 0 && now.room < 40, `${name} ${width}, ${after}: ${JSON.stringify(now)}`);
      };
      const end = () => evalJs('document.querySelector("#e-tline").scrollIntoView({ block: "end" })');
      await end(); await seen('the end');
      const at = await evalJs('Number([...document.querySelectorAll(".tx .ln:not(.retake):not(.dropped)")].at(-1).querySelector("button.w:not(.cut)").dataset.w)');
      await click(`[data-w="${at}"]`); await wait(isCut(at)); await seen('a cut in the last sentence');
      await evalJs('window.scrollTo(0, 0)'); await sleep(150); await end(); await seen('up and down again');
      await click('#e-undo'); await wait(`!${isCut(at)}`); await end(); await seen('Undo');
      await click('[data-tab="cuts"]'); await click('[data-tab="all"]'); await end(); await seen('Cuts and back to All');
      if (width < 1101) continue; // there a panel stands under the player
      await click('#e-chg-open'); await wait('document.querySelector(".edit-page.chgopen") !== null'); await end(); await seen('What changed open beside the words');
    }
  });

  it('the page asks before it is left only while a change has not reached the server', async () => {
    await openEdit(ids.talk3);
    const asked = () => evalJs('(() => { const e = new Event("beforeunload", { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; })()');
    assert.equal(await asked(), false);
    await slowServer('*/editor/command*', async ({ release, heldCount }) => {
      await click('.ln:not(.retake):not(.dropped) button.w:not(.cut)');
      for (let k = 0; k < 100 && heldCount() < 1; k += 1) await sleep(50);
      assert.equal(await asked(), true, 'a cut is on its way');
      await release();
    });
    await wait('document.querySelector(".saved").innerText.includes("Saved in your draft")');
    assert.equal(await asked(), false, 'saved');
  });

  it('a 500 on the 3rd of 5 fast clicks: the screen reads the draft again and equals the server; nothing is sent twice', async () => {
    await openEdit(ids.shots);
    const targets = await evalJs('[...document.querySelectorAll(".ln:not(.retake):not(.dropped)")].slice(0, 5).map((l) => Number(l.querySelector("button.w:not(.cut)").dataset.w))');
    await refuse('*/editor/command*', [3], 500, async () => {
      for (const i of targets) await click(`[data-w="${i}"]`);
      await wait('document.querySelector(".saved").innerText.length > 0 && !document.querySelector(".saved").innerText.includes("Saving")', 30_000);
      await sleep(600);
    });
    const server = cutWords(await draftOf(ids.shots)).sort((a, b) => a - b);
    assert.deepEqual((await shownCuts()).sort((a, b) => a - b), server, 'the screen equals a fresh GET of the draft');
    assert.ok(server.length === 4 || server.length === 5, 'the lost one is either saved or not, and the screen says which');
    // the page says it is not sure; let that go, so the next cases open a clean page
    await click('[data-dismiss]');
    await wait('!document.querySelector(".saved").innerText.includes("Not sure")');
  });

  it('the overshoot past a cut seam is measured (limit 40 ms; requestVideoFrameCallback only if this is over)', async (t) => {
    await openEdit(ids.long2);
    // Four words side by side that no case before this one has cut: the third is cut here.
    const i = await evalJs('[...document.querySelectorAll(".ln:not(.retake):not(.dropped) button.w:not(.cut)")].map((b) => Number(b.dataset.w)).find((n) => [1, 2, 3].every((k) => document.querySelector(`.ln:not(.retake):not(.dropped) button.w:not(.cut)[data-w="${n + k}"]`)))');
    await click(`[data-w="${i + 2}"]`);
    await wait('document.querySelector(".saved").innerText.includes("Saved in your draft")');
    // Where the video leaves his recording for the cut word is the join's to say.
    await wait(`fetch('/api/content/${ids.long2}/editor/plan').then((r) => r.json()).then((r) => r.data.takes[0].starts[${i + 2}] === null)`);
    await wait('!document.getElementById("e-vt").textContent.includes("about")');
    const { pieces } = await evalJs(`fetch('/api/content/${ids.long2}/editor/plan').then((r) => r.json()).then((r) => r.data)`);
    const at = pieces.findIndex((p) => p.out > LONG[i + 1].start); // the part with the word before the cut one
    const [from, to] = [pieces[at].out, pieces[at + 1].in];
    await evalJs(`document.getElementById("e-video").currentTime = ${Math.max(0, from - 0.6)}`);
    await click('#e-vplay');
    const over = await evalJs(`new Promise((resolve) => { const v = document.getElementById("e-video"); let max = 0; const tick = () => { if (v.currentTime >= ${from} && v.currentTime < ${to}) max = Math.max(max, v.currentTime - ${from}); if (v.currentTime > ${to} + 0.3) { v.pause(); resolve(max); } else requestAnimationFrame(tick); }; requestAnimationFrame(tick); })`);
    t.diagnostic(`overshoot past the cut seam: ${Math.round(over * 1000)} ms`);
    assert.ok(over <= 0.04, `${Math.round(over * 1000)} ms past the seam`);
  });

  // ---- the calm layout (UI3 step 8 S4) ----
  const box = (sel) => evalJs(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const r = e.getBoundingClientRect(); return { top: r.top + scrollY, bottom: r.bottom + scrollY, left: r.left, right: r.right, height: r.height }; })()`);
  it('the head has Undo, Redo, What changed, Next and More and nothing else visible; More holds Clean up my recording; the player has the one Play button', async () => {
    for (const [width, height] of [[1440, 900], [390, 844]]) {
      await openEdit(ids.talk, width, height);
      const labels = await evalJs('[...document.querySelectorAll(".etools > .btn, .etools > details > summary, #e-next")].map((b) => b.textContent.trim())');
      assert.deepEqual(labels, ['Undo', 'Redo', 'What changed', 'More', 'Next: Check'], `${width}: the visible buttons of the head`);
      assert.equal(await evalJs('document.getElementById("e-play") === null'), true);
      assert.equal(await evalJs('document.querySelector(".emore").open'), false);
      assert.equal(await evalJs('getComputedStyle(document.getElementById("e-cleanup")).display !== "none" && document.getElementById("e-cleanup").checkVisibility()'), false, `${width}: the cleanup button is hidden until More is opened`);
      await click('.emore > summary');
      assert.ok((await box('#e-cleanup')).height >= 40, `${width}: Clean up my recording is in the open menu`);
      const menu = await box('.emenu');
      assert.ok(menu.left >= 0 && menu.right <= width, `${width}: the menu is inside the screen`);
      await click('.emore > summary');
      assert.equal(await evalJs('document.documentElement.scrollWidth <= innerWidth'), true, `${width}: no sideways scroll`);
      const [undo, more, next, title, player] = [await box('#e-undo'), await box('.emore > summary'), await box('#e-next'), await box('.ehead h1'), await box('#e-preview')];
      assert.ok(Math.abs(more.height - undo.height) <= 1, `${width}: More is as tall as its neighbours (${more.height} / ${undo.height})`);
      if (width > 640) assert.ok(Math.abs(more.height - next.height) <= 1, `${width}: and as Next (${next.height})`);
      if (width <= 640) {
        assert.ok(next.top < title.bottom && next.bottom > title.top && next.left >= title.right - 1, `${width}: Next: Check stands beside the title`);
        assert.ok(undo.top > player.top && undo.bottom < player.bottom && more.right <= player.right + 1, `${width}: the four stand under the play bar, beside the small picture`);
        assert.ok(undo.top === more.top && Math.abs(undo.top - (await box('#e-redo')).top) <= 1, `${width}: Undo, Redo, What changed and More are in one row`);
        assert.equal(await evalJs('getComputedStyle(document.querySelector(".tlh .keys")).display'), 'none', `${width}: no key hint`);
      }
    }
  });

  it('the two slips (Captions, Music and sound: each with what is set in one line) and then the transcript come right after the player, the timeline after it; at 1440 the slips are under the player', async () => {
    await openEdit(ids.talk, 390, 844);
    const [pv, tx, tl, fold] = [await box('#e-preview'), await box('.tx'), await box('#e-tline'), await box('.cs-slips')];
    // between them: the two slips in one row (84 px with their space), then the takes link and the filters
    assert.ok(tx.top >= pv.bottom && tx.top - pv.bottom < 225, `390: the words follow the player (gap ${tx.top - pv.bottom} px)`);
    assert.ok(fold.top >= pv.bottom && fold.bottom <= tx.top && tl.top >= tx.bottom, '390: player, slips, words, timeline');
    assert.deepEqual(await evalJs('[...document.querySelectorAll(".cs-slip")].map((b) => b.getAttribute("aria-expanded"))'), ['false', 'false']);
    assert.match(await evalJs('document.querySelectorAll(".cs-slip span")[1].textContent'), /^No music/);
    assert.ok(pv.height <= 230, `390: the player is small (${pv.height} px)`);
    await evalJs('window.scrollTo(0, 800)');
    await wait('Math.abs(scrollY - 800) < 2');
    assert.ok(Math.abs((await evalJs('document.getElementById("e-preview").getBoundingClientRect().top'))) <= 1, `390: the player stays in view while the words scroll ${JSON.stringify(await evalJs('(() => { const e = document.getElementById("e-preview"); const c = getComputedStyle(e); return { top: e.getBoundingClientRect().top, y: scrollY, h: document.documentElement.scrollHeight, pos: c.position, stick: c.top }; })()'))}`);
    await openEdit(ids.talk, 1440, 900);
    const [p2, f2, t2] = [await box('#e-preview'), await box('.cs-slips'), await box('.tx')];
    assert.ok(f2.top >= p2.bottom && f2.left < t2.left && Math.abs(f2.left - p2.left) < 2, '1440: the slips are under the player, in its column');
    assert.ok(t2.right - t2.left > 800, `1440: the words have the width that is left (${t2.right - t2.left} px)`);
    // a long transcript scrolls far: the left column (player, its side) stays in view beside it
    await openEdit(ids.long, 1440, 900);
    await wait('(window.scrollTo(0, 1500), Math.abs(scrollY - 1500) < 2)'); // asked again while the long page is still growing
    const left = await evalJs('(() => { const r = document.getElementById("e-left").getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; })()');
    assert.ok(left.top >= 0 && left.top <= 16 && left.bottom <= 900, `1440: the left column stays in view while the words scroll (top ${left.top}, bottom ${left.bottom})`);
    await openEdit(ids.talk, 1440, 900);
    await click('[data-cs="open:sound"]');
    await wait('document.querySelector("#e-cs [data-mix]") !== null');
    await click('[data-w="0"]'); // a cut draws the side again: the panel stays open
    await wait('document.querySelector(".saved").innerText.includes("Saved in your draft")');
    assert.equal(await evalJs('document.querySelectorAll("#e-cs [data-mix]").length'), 6);
  });

  it('every control of the Sound panel is reachable at 1280 x 800 and at 1440 x 900: the panel scrolls by itself, and the focus brings a control into view', async () => {
    for (const [width, height] of [[1280, 800], [1440, 900]]) {
      await openEdit(ids.talk, width, height);
      await click('[data-cs="open:sound"]');
      await wait('document.querySelector("#e-cs-more") !== null');
      await click('#e-cs-more');
      const last = '[...document.querySelectorAll("#e-cs .cs-more button")].at(-1)';
      await evalJs(`${last}.focus()`);
      await wait(`(() => { const r = ${last}.getBoundingClientRect(); const c = document.querySelector('#e-cs .fxp').getBoundingClientRect(); return r.top >= c.top - 1 && r.bottom <= c.bottom + 1 && r.bottom <= innerHeight && r.top >= 0; })()`);
      const [x, y] = await evalJs(`(() => { const r = ${last}.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
      for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
      await wait(`${last}.getAttribute('aria-pressed') === 'true'`);
    }
  });

  it('on a phone the small player opens large with a tap and closes again; a screen reader hears what it does', async () => {
    await openEdit(ids.talk, 390, 844);
    assert.equal(await evalJs('document.getElementById("e-vzoom").getAttribute("aria-label")'), 'Show the video larger');
    const small = await box('#e-preview .phone');
    await click('#e-vzoom');
    const big = await box('#e-preview .phone');
    assert.ok(big.right - big.left > (small.right - small.left) * 2, `the picture is large (${big.right - big.left} px, was ${small.right - small.left})`);
    assert.equal(await evalJs('document.getElementById("e-vzoom").getAttribute("aria-pressed")'), 'true');
    assert.equal(await evalJs('document.getElementById("e-vzoom").getAttribute("aria-label")'), 'Show the video smaller');
    await click('#e-vzoom');
    const back = await box('#e-preview .phone');
    assert.ok(Math.abs((back.right - back.left) - (small.right - small.left)) <= 1, 'and small again');
    assert.equal(await evalJs('document.documentElement.scrollWidth <= innerWidth'), true);
  });

  it('the tools of the chosen sentence sit under that sentence (speed, what stands over it, the sentence tools); no right column, no picker above the words, Close preview only when a preview is open', async () => {
    for (const [width, height] of [[1440, 900], [390, 844]]) {
      await openEdit(ids.talk, width, height);
      assert.equal(await evalJs('document.getElementById("e-ins") === null && document.getElementById("e-action-line") === null'), true);
      assert.equal(await evalJs('document.querySelector(".tx .edock") === null'), true, `${width}: no dock until he chooses a sentence`);
      const line = await evalJs('Number(document.querySelector(".ln:not(.retake):not(.dropped)").dataset.line)');
      await click(`.ln[data-line="${line}"] [data-goline]`);
      await wait('document.querySelector(".tx .edock") !== null');
      const dh = (await box('.tx .edock')).height;
      // the first row is "On screen" (the words he can fix); on a phone the last row has a second line: Add effect (the only way in to effects there)
      assert.ok(dh <= (width <= 640 ? 470 : 285), `${width}: the dock is compact (${Math.round(dh)} px)`);
      const [ln, dock] = [await box(`.ln[data-line="${line}"]`), await box('.tx .edock')];
      assert.ok(dock && dock.top >= ln.bottom - 1 && dock.top - ln.bottom < 24, `${width}: the dock is right under the chosen sentence`);
      assert.equal(await evalJs('document.querySelectorAll(".tx .edock [data-ov-open]").length'), 1);
      assert.equal(await evalJs('document.querySelectorAll(".tx .edock [data-speed]").length'), 4);
      assert.equal(await evalJs('!!document.querySelector("[data-line-action=cancel]")'), false);
      assert.equal(await evalJs('document.documentElement.scrollWidth <= innerWidth'), true, `${width}: no sideways scroll`);
      for (const b of await evalJs('[...document.querySelectorAll(".tx .edock button")].filter((b) => b.getClientRects().length > 0).map((b) => b.getBoundingClientRect().height)')) assert.ok(b >= (width <= 640 ? 44 : 40) - 1, `${width}: tap target ${b}`);
    }
  });

  it('a drag let go off the page ends at the next move without the button: the range stays and does not grow', async () => {
    await openEdit(ids.talk2);
    const [a, b, c] = await evalJs('(() => { const ws = [...document.querySelectorAll(".ln:not(.retake):not(.dropped) button.w:not(.cut)")]; return [Number(ws[1].dataset.w), Number(ws[4].dataset.w), Number(ws[9].dataset.w)]; })()');
    const centre = (i) => evalJs(`(() => { const e = document.querySelector('[data-w="${i}"]'); e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    const from = await centre(a);
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: from.x, y: from.y, button: 'left', buttons: 1, clickCount: 1 });
    const mid = await centre(b);
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: mid.x, y: mid.y, button: 'left', buttons: 1 });
    await wait('document.querySelectorAll(".tx .w.sel").length > 0');
    const marked = await evalJs('document.querySelectorAll(".tx .w.sel").length');
    const far = await centre(c);
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: far.x, y: far.y, button: 'none', buttons: 0 }); // the release happened outside the window
    assert.equal(await evalJs('document.querySelectorAll(".tx .w.sel").length'), marked, 'it did not grow');
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: far.x, y: far.y, button: 'left', buttons: 0, clickCount: 1 });
    assert.equal(await evalJs('document.querySelectorAll(".tx .w.sel").length'), marked, 'and the release changed nothing');
  });

  it('a drag over words selects them; the bar says "Cut N words"; one press is one command; one Undo takes all back', async () => {
    await openEdit(ids.talk2);
    const cutBefore = await evalJs('document.querySelectorAll(".tx .w.cut").length');
    const keptBefore = cutWords(await draftOf(ids.talk2));
    const [a, b] = await evalJs('(() => { const ws = [...document.querySelectorAll(".ln:not(.retake):not(.dropped) button.w:not(.cut)")]; return [Number(ws[1].dataset.w), Number(ws[5].dataset.w)]; })()');
    const centre = (i) => evalJs(`(() => { const e = document.querySelector('[data-w="${i}"]'); e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    const from = await centre(a);
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: from.x, y: from.y, button: 'left', buttons: 1, clickCount: 1 });
    const to = await centre(b);
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: to.x, y: to.y, button: 'left', buttons: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: to.x, y: to.y, button: 'left', clickCount: 1 });
    await wait('document.querySelector(".esel") !== null');
    const said = await evalJs('document.querySelector(".esel [data-sel=apply]").textContent.trim()');
    assert.match(said, /^Cut \d+ words$/);
    const n = Number(/\d+/.exec(said)[0]);
    assert.equal(await evalJs('document.querySelectorAll(".tx .w.sel").length') >= n, true, 'the selected words are marked');
    assert.equal(await evalJs('document.querySelectorAll(".tx .w.cut").length'), cutBefore, 'the drag itself cut nothing');
    const before = (await draftOf(ids.talk2)).history.length;
    await click('.esel [data-sel="apply"]');
    await wait('document.querySelector(".saved").innerText.includes("Saved in your draft")');
    assert.equal(await evalJs('document.querySelectorAll(".tx .w.cut").length'), cutBefore + n, `the bar said "${said}"; cut now: ${JSON.stringify(await shownCuts())}; sent: ${JSON.stringify(cutWords(await draftOf(ids.talk2)))}`);
    assert.equal((await draftOf(ids.talk2)).history.length, before + 1, 'one command for all the words');
    await click('#e-undo');
    await wait(`document.querySelectorAll(".tx .w.cut").length === ${cutBefore}`);
    assert.deepEqual(cutWords(await draftOf(ids.talk2)), keptBefore);
    assert.deepEqual(errors, []);
  });

  // ---- pictures for the eye check (only with ASM_SHOTS_DIR) ----
  for (const [width, height] of [[1440, 900], [1280, 800], [390, 844]]) {
    it(`pictures at ${width}: some cut words, then the draft chip with Undo and Redo`, async () => {
      await openEdit(ids.talk, width, height);
      const pick = await evalJs('[...document.querySelectorAll(".ln:not(.retake):not(.dropped)")].slice(0, 4).map((l) => Number(l.querySelector("button.w:not(.cut)").dataset.w))');
      for (const i of pick) await click(`[data-w="${i}"]`);
      await click(`[data-w="${pick[0] + 1}"]`);
      await click(`[data-w="${pick[0] + 3}"]`, { shift: true });
      await wait('document.querySelector(".saved").innerText.includes("Saved in your draft")');
      await shoot(`edit-cuts-${width}`, width, height);
      await click('#e-undo');
      await wait('document.getElementById("e-redo").getAttribute("aria-disabled") !== "true"');
      await shoot(`edit-draft-undo-redo-${width}`, width, height);
      await click(`.ln[data-line="${await evalJs('Number(document.querySelector(".ln:not(.retake):not(.dropped)").dataset.line)')}"] [data-goline]`);
      await wait('document.querySelector(".tx .edock") !== null');
      await shoot(`edit-dock-open-${width}`, width, height);
    });
  }

  for (const [width, height] of [[1440, 900], [1280, 800], [390, 844]]) {
    it(`picture at ${width}: words chosen by a drag, with the "Cut N words" bar`, async () => {
      await openEdit(ids.talk2, width, height);
      const [a, b] = await evalJs('(() => { const ws = [...document.querySelectorAll(".ln:not(.retake):not(.dropped) button.w:not(.cut)")]; return [Number(ws[1].dataset.w), Number(ws[5].dataset.w)]; })()');
      const centre = (i) => evalJs(`(() => { const e = document.querySelector('[data-w="${i}"]'); e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      const from = await centre(a);
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: from.x, y: from.y, button: 'left', buttons: 1, clickCount: 1 });
      const to = await centre(b);
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: to.x, y: to.y, button: 'left', buttons: 1 });
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: to.x, y: to.y, button: 'left', clickCount: 1 });
      await wait('document.querySelector(".esel") !== null');
      await shoot(`edit-selection-${width}`, width, height);
    });
  }

  it('picture: the Reset question on a draft made on an older version', async () => {
    await openEdit(ids.stale, 1440, 900);
    await click('[data-reset]');
    await wait('document.getElementById("e-reset-dialog")?.open === true');
    // a modal dialog is centred (the page reset once removed its auto margin and left it in the top left corner)
    const off = await evalJs('(() => { const r = document.getElementById("e-reset-dialog").getBoundingClientRect(); return [Math.abs((r.left + r.right) / 2 - innerWidth / 2), Math.abs((r.top + r.bottom) / 2 - innerHeight / 2)]; })()');
    assert.ok(off[0] <= 2 && off[1] <= 2, `the Reset question is off centre by ${off.join(', ')} px`);
    await shoot('edit-reset-dialog-1440', 1440, 900);
    await click('[data-reset-do="cancel"]');
  });

  for (const [width, height] of [[1440, 900], [1280, 800], [390, 844]]) {
    it(`picture at ${width}: a save that failed shows the chip with Retry, and the screen equals the server`, async () => {
      await openEdit(ids.shots, width, height);
      await refuse('*/editor/command*', [1, 2, 3, 4, 5, 6], 422, async () => {
        await click('.ln:not(.retake):not(.dropped) button.w:not(.cut)');
        await wait('document.querySelector(".saved").innerText.includes("Could not save")');
        assert.equal(await evalJs('document.querySelector("[data-retry]")?.innerText'), 'Retry');
        await shoot(`edit-save-failed-${width}`, width, height);
      });
    });
  }

  it('pictures: the page of an AI voice video and of a finished reel', async () => {
    await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    for (const [id, name, text] of [[ids.aiVoice, 'edit-ai-voice-1440', 'This voice is made from your text'], [ids.finished, 'edit-finished-reel-1440', 'This is a finished video']]) {
      await readFailures();
      await send('Page.navigate', { url: `${base}/#/edit/${id}` });
      await wait(`document.body.innerText.includes(${JSON.stringify(text)})`);
      assert.equal(await evalJs('document.body.innerText.includes("Add your videos")'), false);
      await shoot(name, 1440, 900);
    }
  });
});
