// App v5 P1C (PR C4): the v5 Edit screen in a real browser (src/media/cdp.js, headless Edge/Chrome) on a server with a
// throw-away data folder. Seeded: recording-first videos made from the 60 s fixture (with "umm" and "aaa" said into it)
// over a real small take file, one with no take, one waiting for its transcription.
// Checks: cleanup waits for a click; no CSP violation or script error; no style attribute, no violet, no wrapped
// button at 1440 and 1280; one column and nothing past the edge at 390; click a word (cut, keep), Shift+click a range,
// "Leave out this sentence"; Undo clean up; keys (Up/Down, Ctrl+Z, Ctrl+Shift+Z, Space); Play; Next: Check applies and opens
// Check; the no-take, waiting and renders-paused states; Space on a focused word cuts it; a Shift+click while a save is on
// its way; a change from another window; a failed Reset; no AI pass after his Reset ("Clean up my recording"); Next on an approved
// video waits for the queue and asks; the upload needs his "This is me" tick; Preview this section (answers stubbed, no
// worker runs here). Screenshots only when V5_SHOTS_DIR is set:
// edit-1440.png, edit-1280.png, edit-390.png, edit-notake-1440.png, edit-notake-390.png.
// P10 E2 (pacing hints, settings.aiEdit.pacingHints, switched on for each case through PUT /api/settings and back off after it): the panel lists a
// hint at 320, 390 and 1440 px; no render of this version = the needsRender line and no chips; the phone answer (canWrite false, stubbed on the
// real answer: no phone host here) = chips off and one laptop line; "Always hide" survives a reload; switch off = no panel and no request;
// "Show me where" seeks the player. PNGs of the panel (e2-pacing-320.png, -390, -1440) only when REEL_SHOTS_DIR is set.
import { after, afterEach, before, beforeEach, describe, it as nodeIt } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ensureDataDirs, paths } from '../src/config.js';
import { openDatabase } from '../src/db/database.js';
import { SESSION_COOKIE } from '../src/web/session.js';
import { launchBrowser, locateBrowser } from '../src/media/cdp.js';
import { ffmpeg, locateFfmpeg } from '../src/media/ffmpeg.js';
import { createRecording, startRecordingEdit } from '../src/content/recording-start.js';
import { getEditorDraft, resetEditorDraft } from '../src/content/edit-drafts.js';
import { addVersion, currentVersion } from '../src/content/store.js';
import { newId, nowIso } from '../src/core/util.js';
import { settingsFor } from './helpers.js';
import { FILLED } from './editor-ai-pass-helpers.js';
import { buildDoc } from '../public/v5/features/edit/doc.model.js';
import { outputClock, pauseRules } from '../public/v5/features/edit/clock.model.js';
import { pace } from './v5-mouse-pace.mjs';
import { WAIT_MS } from '../public/v5/core/press-guard.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SHOTS = process.env.V5_SHOTS_DIR ?? '';
const PACE_SHOTS = process.env.REEL_SHOTS_DIR ?? '';
const skip = !locateBrowser() ? 'no browser installed' : !locateFfmpeg() ? 'no ffmpeg' : false;
const TAKE_SECONDS = Math.ceil(FILLED.at(-1).end + 1);
const WAIT_REASON = 'Turn on Kaggle in Setup to transcribe your recording.';
const VIOLET = '(() => { const hsl = (r, g, b) => { r /= 255; g /= 255; b /= 255; const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2; if (mx === mn) return [0, 0, l]; const d = mx - mn; const s = l > .5 ? d / (2 - mx - mn) : d / (mx + mn); const h = mx === r ? ((g - b) / d + (g < b ? 6 : 0)) * 60 : mx === g ? ((b - r) / d + 2) * 60 : ((r - g) / d + 4) * 60; return [h, s, l]; }; const bad = []; for (const e of document.querySelectorAll("#view *")) { const cs = getComputedStyle(e); for (const p of ["color", "background-color", "border-top-color", "outline-color", "fill", "stroke"]) { const m = cs[p] && cs[p].match(/rgba?\\((\\d+), (\\d+), (\\d+)(?:, ([\\d.]+))?\\)/); if (!m || (m[4] !== undefined && Number(m[4]) === 0)) continue; const [h, s, l] = hsl(+m[1], +m[2], +m[3]); if (h >= 250 && h <= 330 && s >= .3 && l > .1 && l < .8) bad.push(e.tagName + "." + e.className + " " + p + " " + cs[p]); } } return bad.slice(0, 10); })()';

function addTake(db, contentId, { words = null, file }) {
  const id = newId('ast');
  const meta = { takeLook: { seconds: TAKE_SECONDS }, ...(words ? { transcript: { source: 'Whisper large-v3 on Kaggle', method: 'asr', clock: 'file', words: words.map((w) => ({ ...w })) } } : {}) };
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at, meta_json) VALUES (?, 'take_video', ?, 'recording.mp4', 'x', 'user_upload', 'owned', '[]', 1, ?, ?, ?)", id, file, contentId, nowIso(), JSON.stringify(meta));
  return id;
}

const r2 = (n) => Math.round(n * 100) / 100;
/** Scene times on the Edit screen's OWN clock (buildDoc + outputClock, as edit.route.js builds them for a draft with no change): each scene from its first line's first kept word. */
function editClockScenes(pkg, words) {
  const doc = buildDoc({ pkg, take: { id: pkg.takePlan.lines[0].takeId, words }, rules: pauseRules() });
  const clock = outputClock(doc, { rules: pauseRules(), speed: 1 });
  const starts = pkg.scenes.map((s, i) => (i === 0 ? 0 : clock.starts[doc.lines.find((l) => l.id === `${s.id}:1`).words.find((w) => doc.words[w].kept)]));
  return pkg.scenes.map((s, i) => ({ sceneId: s.id, start: r2(starts[i]), end: r2(starts[i + 1] ?? clock.end) }));
}

/**
 * A finished render of the video's current version (synthetic rows, no file). By default each scene is as long as its lines' take pieces joined,
 * one after the other (no pause cut, no join gap); with `onEditClock` the scene times are the Edit screen's own clock.
 */
function addRender(db, contentId, { onEditClock = false } = {}) {
  const version = currentVersion(db, contentId);
  let at = 0;
  const scenes = onEditClock ? editClockScenes(version.package, FILLED) : version.package.scenes.map((s) => {
    const length = version.package.takePlan.lineChoices.filter((c) => c.lineId.split(':')[0] === s.id).reduce((n, c) => n + (c.end - c.start), 0);
    const row = { sceneId: s.id, start: r2(at), end: r2(at + length) };
    at += length;
    return row;
  });
  db.run("INSERT INTO renders (id, content_id, version_id, status, timings_json, created_at) VALUES (?, ?, ?, 'succeeded', ?, ?)", newId('rnd'), contentId, version.id, JSON.stringify({ scenes, cutTimes: [] }), nowIso());
  return scenes;
}

/** A recording-first video with his take transcribed and its lines made ("Your edit is ready"). */
function readyVideo(db, settings, file, title, words = FILLED) {
  const { contentId } = createRecording(db, settings, { title, language: 'hinglish' });
  addTake(db, contentId, { words, file });
  startRecordingEdit(db, contentId);
  return contentId;
}

// EDIT_FROM / EDIT_TO (case numbers, as the report lists them) run a piece of this long file; the other cases are skipped.
const FROM = Number(process.env.EDIT_FROM ?? 1);
const TO = Number(process.env.EDIT_TO ?? Number.MAX_SAFE_INTEGER);
let caseNo = 0;
const it = (name, fn) => { caseNo += 1; return caseNo >= FROM && caseNo <= TO ? nodeIt(name, fn) : nodeIt.skip(name, fn); };

describe('v5 Edit in the browser', { skip }, () => {
  let child;
  let browser;
  let send;
  let base;
  const ids = {};
  const errors = [];

  const evalJs = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(`${r.exceptionDetails.text}: ${r.exceptionDetails.exception?.description ?? ''}`);
    return r.result.value;
  };
  const wait = async (expression, ms = 20_000) => {
    const end = Date.now() + ms;
    for (;;) {
      if (await evalJs(expression).catch(() => false)) return;
      if (Date.now() > end) throw new Error(`Timed out: ${expression}\nPage: ${await evalJs('document.body?.innerText?.slice(0, 400)').catch(() => '')}`);
      await sleep(120);
    }
  };
  const CLEAN = 'document.querySelector("#e-cleanup")?.textContent.trim() === "Undo clean up"';
  const WORDS_IN = 'document.querySelector(".tx .w") !== null';
  const openEdit = async (id, width = 1440, height = 900, ready = WORDS_IN) => {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    // the same address again would keep the page (and an open dock or fold) as it was: leave it first, so every open is a fresh one
    if ((await evalJs('location.hash').catch(() => '')) === `#/edit/${id}`) { await send('Page.navigate', { url: `${base}/#/videos` }); await wait('(() => { document.querySelector("[data-leave-do=go]")?.click(); return document.querySelector(".edit-page") === null && location.hash === "#/videos"; })()'); await sleep(250); } // (a question about a save still on its way is answered with Leave anyway)
    await send('Page.navigate', { url: `${base}/#/edit/${id}` });
    await wait(`document.readyState === "complete" && !document.getElementById("view").hasAttribute("aria-busy") && (${ready})`);
    await sleep(300);
  };
  const press = async (key, code, vk, modifiers = 0) => {
    const common = { key, code, windowsVirtualKeyCode: vk, modifiers };
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...common });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...common });
  };
  /** A real mouse click in the middle of the element (scrolled into view); modifiers 8 = Shift. */
  const click = async (selector, modifiers = 0, { allowDisabled = false } = {}) => {
    const target = `document.querySelector(${JSON.stringify(selector)})`;
    // a control inside the closed More menu, or in the Captions or Sound panel, is pressed the way he does: it is opened first (More is closed again after the press)
    // (the summary itself is pressed as it is: pressing it is what opens or closes the fold-out)
    const inMore = await evalJs(`(() => { const e = ${target}; const d = e && !e.matches('summary') ? e.closest('.emore:not([open])') : null; if (d) d.open = true; return !!d; })()`);
    const panel = /data-place/.test(selector) ? 'captions' : /data-mix/.test(selector) ? 'sound' : null;
    if (panel) await evalJs(`(() => { const b = document.querySelector('[data-cs="open:${panel}"]'); if (b.getAttribute('aria-expanded') !== 'true') b.click(); })()`);
    const ready = `(() => { const e = ${target}; return !!e && (${allowDisabled} || !e.disabled) && e.getClientRects().length > 0; })()`;
    await wait(ready);
    await pace(evalJs, selector);
    // The panel may have been replaced during the wait. Measure the current button just before the press.
    await wait(ready);
    const box = await evalJs(`(() => { const e = ${target}; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: box.x, y: box.y, button: 'left', clickCount: 1, modifiers });
    if (inMore) await evalJs("document.querySelector('.emore')?.removeAttribute('open')");
  };
  /** A second press of one button within WAIT_MS is a double press and is dropped (core/write-guard.js): he needs longer to read what came back. */
  const readIt = () => sleep(WAIT_MS + 100);
  /** Stops the page's clock, so two presses are a double press however slow the laptop is. The answer starts the clock again. */
  const stopClock = async () => {
    await evalJs('(() => { const at = performance.now(); performance.now = () => at; })()');
    return () => evalJs('delete performance.now');
  };
  const IDLE = 'document.getElementById("e-saving")?.hidden !== false';
  const isCut = (i) => `document.querySelector('[data-w="${i}"]')?.classList.contains('cut')`;
  const draftOf = (id) => evalJs(`fetch("/api/content/${id}/editor").then((r) => r.json()).then((j) => j.data)`);
  const shoot = async (name, width, height) => {
    if (!SHOTS) return;
    fs.mkdirSync(SHOTS, { recursive: true });
    const full = await evalJs('document.documentElement.scrollHeight');
    const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width, height: Math.max(height, full), scale: 1 } });
    fs.writeFileSync(path.join(SHOTS, name), Buffer.from(shot.data, 'base64'));
  };
  const umm = FILLED.findIndex((w) => w.text === 'umm');
  const versionsOf = (id) => evalJs(`fetch("/api/content/${id}").then((r) => r.json()).then((j) => j.data.versions.length)`);
  /** Holds the page's requests to urlPattern until release() (then lets every later one through), so a test can act while a save is on its way. */
  const holding = async (urlPattern, fn) => {
    const held = [];
    let pass = false;
    await send('Fetch.enable', { patterns: [{ urlPattern }] });
    const off = browser.cdp.on('Fetch.requestPaused', (p) => { if (pass) send('Fetch.continueRequest', { requestId: p.requestId }).catch(() => {}); else held.push(p.requestId); });
    const release = async () => { pass = true; for (const id of held.splice(0)) await send('Fetch.continueRequest', { requestId: id }).catch(() => {}); };
    const heldOne = async () => { const end = Date.now() + 10_000; while (!held.length) { assert.ok(Date.now() < end, `no request was held (page: ${await evalJs('JSON.stringify({ saved: document.querySelector(".saved")?.innerText, cuts: document.querySelectorAll(".tx .w.cut").length, dialog: !!document.querySelector("dialog[open]"), hash: location.hash })').catch((e) => String(e))})`); await sleep(50); } };
    try { await fn({ release, heldOne }); } finally { await release(); await sleep(400); off(); await send('Fetch.disable'); }
  };
  /** Words of a kept, not left-out line whose words are all still kept (at least n). */
  const freshLine = (n) => evalJs(`[...document.querySelectorAll(".ln:not(.retake):not(.dropped)")].map((l) => [...l.querySelectorAll("button.w")]).filter((ws) => ws.length >= ${n} && ws.every((w) => !w.classList.contains("cut"))).map((ws) => ws.map((w) => Number(w.dataset.w)))[1] ?? null`);

  before(async () => {
    ensureDataDirs();
    const file = path.join(paths.uploads, 'edit-browser-take.mp4');
    await ffmpeg(['-y', '-v', 'error', '-f', 'lavfi', '-i', `testsrc2=s=180x320:r=15:d=${TAKE_SECONDS}`, '-f', 'lavfi', '-i', `sine=frequency=220:sample_rate=16000:d=${TAKE_SECONDS}`, '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '35', '-c:a', 'aac', '-b:a', '32k', '-shortest', file]);
    const db = openDatabase(path.join(paths.data, 'app.db'));
    const settings = settingsFor(db);
    ids.clean = readyVideo(db, settings, file, 'Already clean', FILLED.filter(w => !['umm', 'aaa'].includes(w.text)));
    ids.shots = readyVideo(db, settings, file, 'My recording');
    ids.main = readyVideo(db, settings, file, 'My recording: ChatGPT PDF fix');
    ids.controls = readyVideo(db, settings, file, 'Caption place and sound');
    ids.apply = readyVideo(db, settings, file, 'A recording to post');
    ids.noTake = createRecording(db, settings, { title: 'Nothing uploaded yet' }).contentId;
    ids.waiting = createRecording(db, settings, { title: 'Waiting for words' }).contentId;
    addTake(db, ids.waiting, { file });
    db.run('UPDATE content_items SET state_reason = ? WHERE id = ?', WAIT_REASON, ids.waiting);
    ids.upload = createRecording(db, settings, { title: 'Upload here' }).contentId;
    ids.uploadFail = createRecording(db, settings, { title: 'Upload refused' }).contentId;
    ids.other = readyVideo(db, settings, file, 'Changed in another window');
    // A draft made on an older version (the Reset band shows), and a draft he already reset (rev moved on, empty history).
    ids.stale = readyVideo(db, settings, file, 'Older version draft');
    getEditorDraft(db, ids.stale);
    addVersion(db, ids.stale, currentVersion(db, ids.stale).package, { createdBy: 'owner', note: 'Another version', actor: 'owner' });
    // UI3 step 8: a second older-version draft (the Reset question), a draft the server cannot read, and videos of the other kinds (no take).
    ids.stale2 = readyVideo(db, settings, file, 'Older version draft two');
    getEditorDraft(db, ids.stale2);
    addVersion(db, ids.stale2, currentVersion(db, ids.stale2).package, { createdBy: 'owner', note: 'Another version', actor: 'owner' });
    ids.stale3 = readyVideo(db, settings, file, 'Older version draft three');
    getEditorDraft(db, ids.stale3);
    addVersion(db, ids.stale3, currentVersion(db, ids.stale3).package, { createdBy: 'owner', note: 'Another version', actor: 'owner' });
    ids.unreadable = readyVideo(db, settings, file, 'Unreadable draft');
    getEditorDraft(db, ids.unreadable);
    db.run("UPDATE edit_drafts SET project_json = '{broken' WHERE content_id = ?", ids.unreadable);
    ids.undo = readyVideo(db, settings, file, 'Undo and redo buttons');
    ids.fail = readyVideo(db, settings, file, 'A save that fails');
    const ofKind = (title, change, createdBy = 'owner') => {
      const { contentId } = createRecording(db, settings, { title });
      addVersion(db, contentId, change(currentVersion(db, contentId).package), { createdBy, note: title, actor: 'owner' });
      return contentId;
    };
    ids.aiVoice = ofKind('A video with an AI voice', (p) => ({ ...p, generation: { method: 'ai', provider: 'test', model: null, at: '2026-12-01T00:00:00.000Z' }, disclosures: { ...p.disclosures, syntheticVoice: true } }));
    ids.finished = ofKind('A finished reel', (p) => p, 'import');
    ids.unknownKind = ofKind('A video of no known kind', (p) => ({ ...p, generation: { method: 'ai', provider: 'test', model: null, at: '2026-12-01T00:00:00.000Z' }, disclosures: { ...p.disclosures, syntheticVoice: false } }));
    ids.afterReset = readyVideo(db, settings, file, 'Reset by him');
    resetEditorDraft(db, ids.afterReset, getEditorDraft(db, ids.afterReset).rev);
    // An approved version of his own (no AI pass on open): a change then Next must ask for a new OK.
    ids.approved = readyVideo(db, settings, file, 'Approved already');
    const own = addVersion(db, ids.approved, currentVersion(db, ids.approved).package, { createdBy: 'owner', note: 'Editor draft applied', actor: 'owner' });
    db.run("INSERT INTO approvals (id, content_id, version_id, content_hash, decision, reviewer, created_at) VALUES (?, ?, ?, ?, 'approved', 'owner', ?)", newId('apr'), ids.approved, own.id, own.content_hash, nowIso());
    // P10 E2: videos with a finished render of their current version (the long stills), and one with no render at all.
    ids.pace = readyVideo(db, settings, file, 'Long stills video');
    ids.paceScenes = addRender(db, ids.pace);
    ids.paceHide = readyVideo(db, settings, file, 'Always hide video');
    addRender(db, ids.paceHide);
    ids.paceSync = readyVideo(db, settings, file, 'Seek video');
    ids.paceSyncScenes = addRender(db, ids.paceSync, { onEditClock: true });
    ids.paceNoRender = readyVideo(db, settings, file, 'No render video');
    ids.takeFile = file;
    db.close();
    const port = 23900 + Math.floor(Math.random() * 300) * 2;
    base = `http://127.0.0.1:${port}`;
    child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/server.js'], {
      cwd: root, stdio: 'ignore',
      env: { ...process.env, ASM_PORT: String(port), ASM_SHARE_PORT: String(port + 1), ASM_DATA_DIR: paths.data, ASM_NO_WORKER: '1', ASM_OFFLINE: '1', ASM_DISABLE_WHISPER: '1', ASM_NO_MODEL_DOWNLOADS: '1' },
    });
    for (let i = 0; i < 80; i += 1) {
      try { if ((await fetch(`${base}/api/health`)).ok) break; } catch { /* starting */ }
      await sleep(300);
    }
    const key = fs.readFileSync(path.join(paths.data, 'session.key'), 'utf8').trim();
    browser = await launchBrowser({ width: 1440, height: 900 });
    const { cdp } = browser;
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    send = (m, p = {}) => cdp.send(m, p, sessionId);
    cdp.on('Runtime.exceptionThrown', (p) => errors.push(`exception: ${p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text}`));
    cdp.on('Runtime.consoleAPICalled', p => { if (p.type === 'error') errors.push('console error'); });
    await send('Page.enable');
    await send('Runtime.enable');
    await send('Page.addScriptToEvaluateOnNewDocument', { source: 'window.__csp = []; document.addEventListener("securitypolicyviolation", (e) => window.__csp.push(e.violatedDirective + " " + e.blockedURI));' });
    await send('Network.enable');
    await send('Network.setCookie', { name: SESSION_COOKIE, value: key, url: base, httpOnly: true, sameSite: 'Strict' });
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
    child?.kill();
    await sleep(800);
  });

  it('no changes is a normal response without an undo step or a new revision', async () => {
    await openEdit(ids.clean, 390, 844);
    const before = await draftOf(ids.clean);
    await click('#e-cleanup');
    await wait('document.querySelector(".ehead .line").textContent.startsWith("Nothing to clean up.")');
    assert.equal(await evalJs('document.querySelector("#e-cleanup").textContent.trim()'), 'Clean up my recording');
    const after = await draftOf(ids.clean);
    assert.equal(after.rev, before.rev);
    assert.deepEqual(after.history, before.history);
    assert.deepEqual(errors, []);
    await shoot('cleanup-390-unchanged.png', 390, 844);
  });

  const clean = async () => {
    await wait('document.querySelector("#e-cleanup") !== null'); // the button arrives after the words
    await click('#e-cleanup');
    await wait(CLEAN + ' && !document.querySelector("#e-cleanup").disabled').catch(async (err) => {
      throw new Error(`${err.message.split('\n')[0]} (cleanup state: ${await evalJs('JSON.stringify({ text: document.getElementById("e-cleanup")?.textContent.trim(), off: document.getElementById("e-cleanup")?.disabled, why: document.getElementById("e-cleanup-why")?.textContent, say: document.querySelector(".ehead .line")?.textContent, err: document.querySelector(".ehead .say")?.textContent })').catch(() => '?')})`);
    });
  };
  for (const [width, height] of [[1440, 900], [390, 844]]) {
    it('explicit cleanup, exact undo and touch targets at ' + width, async () => {
      await openEdit(ids.shots, width, height);
      const before = await draftOf(ids.shots);
      assert.equal(before.dirty, false);
      const snap = async phase => {
        await evalJs('window.scrollTo(0,0)');
        await evalJs('document.querySelector(".emore").open = true'); // the cleanup button lives in More: measured with the menu open
        await wait('document.querySelector("#e-cleanup")?.checkVisibility()');
        const box = await evalJs('document.querySelector("#e-cleanup").getBoundingClientRect().toJSON()');
        assert.ok(box.width >= 44 && box.height >= 44 && box.top >= 0 && box.bottom <= height, JSON.stringify(box));
        assert.ok(await evalJs('document.documentElement.scrollWidth <= innerWidth'));
        assert.deepEqual(errors, []);
        await shoot('cleanup-' + width + '-' + phase + '.png', width, height);
        await evalJs('document.querySelector(".emore").open = false');
      };
      await snap('before');
      const startClock = await stopClock();
      await holding('*/editor/cleanup', async ({ heldOne, release }) => {
        await click('#e-cleanup');
        await heldOne();
        assert.equal(await evalJs('document.querySelector("#e-cleanup").disabled'), true);
        await release();
      });
      await wait(CLEAN);
      await click('#e-cleanup'); // the second tap of a double press lands on "Undo clean up": it must not take the clean up back
      await sleep(300);
      assert.equal(await evalJs(CLEAN), true, 'a double press cleans up once');
      assert.equal((await draftOf(ids.shots)).dirty, true);
      await startClock();
      await snap('after');
      await readIt();
      await click('#e-cleanup');
      await wait('document.querySelector("#e-cleanup")?.textContent.trim() === "Clean up my recording"');
      await snap('undo');
      assert.deepEqual((await draftOf(ids.shots)).project, before.project);
    });
  }

  for (const [width, height] of [[1440, 900], [1280, 800]]) {
    it(`at ${width}: cleanup is applied, two columns, the visible buttons, no CSP violation, no style attribute, no violet, no wrapped button`, async () => {
      await openEdit(ids.main, width, height);
      if (width === 1440) await clean();
      assert.deepEqual(await evalJs('window.__csp'), []);
      assert.deepEqual(errors, []);
      assert.equal(await evalJs('document.querySelector("h1").textContent'), 'Your edit is ready');
      assert.match(await evalJs('document.querySelector(".ehead .line").textContent'), /^Cut 2 words\. Pauses, sound and captions are already handled when the video is made\./);
      assert.equal(await evalJs(isCut(umm)), true, 'the AI cut "umm"');
      const HEAD = '.ehead .row > .btn, .ehead .row > details > summary';
      assert.deepEqual(await evalJs(`[...document.querySelectorAll('${HEAD}')].map((b) => b.textContent.trim())`), ['Undo', 'Redo', 'What changed', 'More', 'Next: Check']);
      assert.match(await evalJs('document.querySelector(".emenu #e-cleanup").textContent.trim()'), /^(Undo clean up|Clean up my recording)$/, 'the cleanup action lives in More');
      assert.match(await evalJs('document.getElementById("e-vplay").getAttribute("aria-label")'), /^Play your video$/, 'the one Play button is the player\'s');
      assert.equal(await evalJs(`new Set([...document.querySelectorAll('${HEAD}')].map((b) => Math.round(b.getBoundingClientRect().top))).size`), 1, 'the buttons in one row');
      assert.equal(await evalJs('new Set([".epv", ".edoc"].map((s) => Math.round(document.querySelector(s).getBoundingClientRect().top))).size'), 1, 'two columns in one row');
      assert.equal(await evalJs('document.querySelectorAll("[style]").length'), 0, 'no style attribute anywhere');
      assert.deepEqual(await evalJs(VIOLET), [], 'no violet');
      assert.equal(await evalJs('document.documentElement.scrollWidth <= innerWidth'), true, 'no sideways scroll');
      const wrapped = await evalJs('[...document.querySelectorAll("#view button, #view .btn, #view .chip, #view .tag, #view .seg button")].filter((e) => e.offsetParent && (e.scrollWidth > e.clientWidth + 1 || e.getClientRects().length > 1)).map((e) => e.textContent.trim())');
      assert.deepEqual(wrapped, [], 'no wrapped or cut button, chip or tag');
      assert.equal(await evalJs('document.querySelector(".edock")'), null, 'no dock until he chooses a sentence');
      assert.match(await evalJs('document.getElementById("e-video").getAttribute("poster")'), /^\/api\/takes\/[\w-]+\/frame\?t=/, 'a still of his take');
      assert.equal(await evalJs('document.querySelectorAll(".strip img").length'), 12, 'film strip: 12 stills');
      assert.equal(await evalJs('document.querySelector(".strip img").getAttribute("loading")'), 'lazy');
      assert.match(await evalJs('document.querySelector(".tx").textContent'), /retake, not used/, 'the false start');
      assert.match(await evalJs('document.querySelector(".edoc .note").textContent'), /Times are after cuts \(about\)/);
      assert.match(await evalJs('document.querySelector("#e-pmeta .chip.len").textContent'), /^1:0\d → 0:\d\d$/);
      await wait('document.querySelectorAll(".wave .bar").length > 50', 15_000);
      await shoot(`edit-${width}.png`, width, height);
    });
  }

  it('at 390 (phone): one column, no sideways scroll, nothing past the edge', async () => {
    await openEdit(ids.main, 390, 844);
    assert.equal(await evalJs('document.documentElement.scrollWidth <= 390'), true, `page is ${await evalJs('document.documentElement.scrollWidth')} px wide`);
    const past = await evalJs('[...document.querySelectorAll("#view *, #top *")].filter((e) => !e.closest("svg") && e.getClientRects().length && (e.getBoundingClientRect().right > 390.5 || e.getBoundingClientRect().left < -0.5)).map((e) => e.tagName + "." + e.className + ":" + e.textContent.trim().slice(0, 20))');
    assert.deepEqual(past, [], 'nothing sticks out of the screen');
    assert.equal(await evalJs('new Set([".epv", ".edoc", ".eside"].map((s) => Math.round(document.querySelector(s).getBoundingClientRect().left))).size'), 1, 'one column');
    const wrapped = await evalJs('[...document.querySelectorAll("#view .btn, #view .chip, #view .tag")].filter((e) => e.offsetParent && e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent.trim())');
    assert.deepEqual(wrapped, [], 'no cut button or chip');
    assert.deepEqual(errors, []);
    await shoot('edit-390.png', 390, 844);
  });

  it('click a word: it is cut (red, in the draft); click again: kept; Shift+click cuts a range', async () => {
    await openEdit(ids.main);
    const word = await evalJs('Number([...document.querySelectorAll(".ln:not(.retake) .w:not(.cut)")][8].dataset.w)');
    await click(`[data-w="${word}"]`);
    await wait(isCut(word));
    const draft = await draftOf(ids.main);
    assert.ok(draft.project.package.takePlan.wordCuts[0].ranges.some((r) => word >= r.firstWord && word <= r.lastWord), 'saved in the draft');
    await click(`[data-w="${word}"]`);
    await wait(`!${isCut(word)}`);
    await wait(IDLE); // a press on the same word while its last one is still being saved is the same press: the next one comes when it is saved
    await click(`[data-w="${word}"]`);
    await wait(isCut(word));
    await click(`[data-w="${word + 2}"]`, 8);
    await wait(`${isCut(word + 1)} && ${isCut(word + 2)}`);
    assert.deepEqual(errors, []);
  });

  it('editor 3a + 3b: the caption place is in the Captions panel, the sound levels in the Sound panel; a click saves; the value shows and the panel stays open', async () => {
    await openEdit(ids.controls);
    const shown = () => evalJs('document.querySelectorAll("[data-place], [data-mix]").length');
    assert.equal(await shown(), 0, 'closed: nothing of it takes room');
    await click('[data-cs="open:sound"]');
    await wait('document.querySelector("[data-mix]") !== null');
    assert.equal(await shown(), 6, '3 x (Quieter, Louder)');
    assert.equal(await evalJs('document.getElementById("e-mix-voice").textContent'), 'As made');
    assert.equal(await evalJs('document.querySelector("[data-mix=music-up]").disabled'), true, 'this video has no music');
    assert.match(await evalJs('document.querySelector(".emix").textContent'), /This video has no music\./);
    await click('[data-cs="open:captions"]');
    await wait('document.querySelector("[data-place]") !== null');
    assert.equal(await shown(), 4, 'one panel at a time');
    assert.deepEqual(await evalJs('[...document.querySelectorAll("[data-place]")].map((b) => b.textContent.trim())'), ['Auto', 'Top', 'Middle', 'Bottom']);
    assert.equal(await evalJs('document.querySelector("[data-place=auto]").getAttribute("aria-pressed")'), 'true', 'Auto by default');
    await click('[data-place="top"]');
    await wait('document.querySelector("[data-place=top]")?.getAttribute("aria-pressed") === "true"');
    assert.deepEqual((await draftOf(ids.controls)).project.package.editSettings.captions.position, { x: 0.5, y: 0.34, scale: 1 });
    await click('[data-mix="voice-up"]');
    await wait('document.getElementById("e-mix-voice")?.textContent === "1 step louder"');
    await click('[data-mix="sfx-down"]');
    await wait('document.getElementById("e-mix-sfx")?.textContent === "1 step quieter"');
    assert.deepEqual((await draftOf(ids.controls)).project.package.editSettings.mix, { voiceDb: 2, sfxDb: -3 });
    await click('[data-place="auto"]');
    await wait('document.querySelector("[data-place=auto]")?.getAttribute("aria-pressed") === "true"');
    assert.equal((await draftOf(ids.controls)).project.package.editSettings?.captions?.position, undefined);
    assert.equal(await evalJs('document.querySelectorAll("[style]").length'), 0, 'no style attribute');
    assert.deepEqual(await evalJs(VIOLET), [], 'no violet');
    assert.deepEqual(errors, []);
  });

  it('editor 3a + 3b: when Louder goes off at its limit the focus moves to Quieter, not to the page', async () => {
    await openEdit(ids.controls);
    await click('[data-cs="open:sound"]');
    await wait('document.querySelector("[data-mix]") !== null');
    for (let i = 0; i < 4 && !(await evalJs('document.querySelector("[data-mix=voice-up]").disabled')); i += 1) {
      const before = await evalJs('document.getElementById("e-mix-voice").textContent');
      await click('[data-mix="voice-up"]');
      await wait(`document.getElementById("e-mix-voice")?.textContent !== ${JSON.stringify(before)}`);
    }
    assert.equal(await evalJs('document.getElementById("e-mix-voice").textContent'), '3 steps louder');
    assert.equal(await evalJs('document.querySelector("[data-mix=voice-up]").disabled'), true);
    assert.equal(await evalJs('document.activeElement?.getAttribute("data-mix")'), 'voice-down', 'focus is on Quieter');
    assert.equal(await evalJs('document.getElementById("e-mix-voice").getAttribute("aria-live")'), 'polite');
    assert.equal(await evalJs('[...document.querySelectorAll(".mixval, .mixname")].every((e) => e.scrollWidth <= e.clientWidth + 1 && e.getBoundingClientRect().height < 20)'), true, 'the step words and names stay on one line');
    assert.deepEqual(errors, []);
  });

  it('keys: Down and Up move between sentences, Ctrl+Z undoes, Ctrl+Shift+Z redoes', async () => {
    await openEdit(ids.main);
    await evalJs('document.activeElement?.blur(); document.body.focus()');
    await press('ArrowDown', 'ArrowDown', 40);
    const first = await evalJs('Number(document.querySelector(".ln.focus")?.dataset.line)');
    await press('ArrowDown', 'ArrowDown', 40);
    await wait(`Number(document.querySelector(".ln.focus")?.dataset.line) > ${first}`);
    await press('ArrowUp', 'ArrowUp', 38);
    await wait(`Number(document.querySelector(".ln.focus")?.dataset.line) === ${first}`);
    const word = await evalJs('Number([...document.querySelectorAll(".ln:not(.retake) .w:not(.cut)")][20].dataset.w)');
    await click(`[data-w="${word}"]`);
    await wait(isCut(word));
    await evalJs('document.activeElement?.blur()');
    await press('z', 'KeyZ', 90, 2);
    await wait(`!${isCut(word)}`);
    await press('Z', 'KeyZ', 90, 2 | 8);
    await wait(isCut(word));
    assert.deepEqual(errors, []);
  });

  it('a range over a whole sentence offers "Leave out this sentence"; it is then left out; a click puts it back', async () => {
    await openEdit(ids.main);
    const words = await evalJs('[...document.querySelectorAll(".ln:not(.retake):not(.dropped)")].map((l) => [...l.querySelectorAll(".w")].map((w) => Number(w.dataset.w))).find((ws) => ws.length >= 3 && ws.every((i) => !document.querySelector(`[data-w="${i}"]`).classList.contains("cut")))');
    await click(`[data-w="${words[0]}"]`);
    await wait(isCut(words[0]));
    await click(`[data-w="${words.at(-1)}"]`, 8);
    await wait('document.querySelector("[data-offer=drop]") !== null');
    await click('[data-offer="drop"]');
    await wait(`document.querySelector('[data-w="${words[1]}"]')?.closest(".ln").classList.contains("dropped")`);
    await click(`[data-w="${words[1]}"]`);
    await wait(`!document.querySelector('[data-w="${words[1]}"]')?.closest(".ln").classList.contains("dropped")`);
    assert.deepEqual(errors, []);
  });

  it('an insert: choosing it opens the dock; a look changes it; No insert clears it', async () => {
    await openEdit(ids.main);
    const line = await evalJs('Number([...document.querySelectorAll(".ln:not(.retake):not(.dropped)")].find((l) => !l.querySelector(".ins") && l.querySelectorAll(".w:not(.cut)").length >= 4)?.dataset.line)');
    await click(`[data-goline="${line}"]`);
    await wait('document.querySelector(".tx .edock [data-look=\\"text\\"]") !== null');
    await click('.tx .edock [data-look="screen"]');
    await wait(`document.querySelector('.ln[data-line="${line}"] .ins.lk-screen') !== null`);
    assert.match(await evalJs('document.querySelector(".tx .edock").textContent'), /Waits for screen capture/);
    assert.equal(await evalJs('document.querySelector(".tx .edock [data-look=\\"screen\\"] .use")?.textContent'), 'In use', 'the look in use has its small tag');
    await click('.tx .edock [data-look="none"]');
    await wait(`document.querySelector('.ln[data-line="${line}"] .ins') === null`);
    assert.deepEqual(errors, []);
  });

  it('Speed of this part: 1.15x, 1.2x, 1.25x and Normal in view on a chosen sentence; 1.2x is saved, pressed and played at 1.2x; Normal takes it off', async () => {
    await openEdit(ids.main);
    const line = await evalJs('Number([...document.querySelectorAll(".ln:not(.retake):not(.dropped)")].find((l) => l.querySelectorAll(".w:not(.cut)").length >= 4)?.dataset.line)');
    await click(`[data-goline="${line}"]`);
    await wait('document.querySelector(".tx .edock [data-speed=\\"1.2\\"]") !== null');
    assert.deepEqual(await evalJs('[...document.querySelectorAll(".tx .edock [data-speed]")].map((b) => b.textContent.trim())'), ['1.15x', '1.2x', '1.25x', 'Normal']);
    assert.equal(await evalJs('[...document.querySelectorAll(".tx .edock [data-speed]")].every((b) => b.getClientRects().length > 0 && b.getBoundingClientRect().width > 20)'), true, 'visible buttons, never behind a menu');
    assert.match(await evalJs('document.querySelector(".tx .edock").textContent'), /Speed of this part/);
    await click('.tx .edock [data-speed="1.2"]');
    await wait('document.querySelector(".tx .edock [data-speed=\\"1.2\\"]")?.getAttribute("aria-pressed") === "true"');
    const saved = (await draftOf(ids.main)).project.package.takePlan.speedRanges;
    assert.equal(saved?.length, 1);
    assert.equal(saved[0].speed, 1.2, 'saved in the draft');
    // His preview plays that part at 1.2x with his own pitch: seek into it and play.
    const from = await evalJs(`Number(document.querySelector('.ln[data-line="${line}"] .w:not(.cut)')?.dataset.w)`);
    assert.ok(Number.isInteger(from));
    await evalJs(`document.getElementById("e-video").currentTime = ${FILLED[from].start + 0.05}; document.activeElement?.blur()`);
    await wait('!document.getElementById("e-video").seeking', 5_000);
    await press(' ', 'Space', 32);
    await wait(`(() => { const v = document.getElementById("e-video"); return !v.paused && v.playbackRate === 1.2 && v.preservesPitch === true; })()`, 12_000);
    await press(' ', 'Space', 32);
    await wait('document.getElementById("e-video").paused', 5_000);
    // the dock is still open on that sentence (a second press on the time would close it)
    await wait('document.querySelector(".tx .edock [data-speed=\\"normal\\"]") !== null');
    await click('.tx .edock [data-speed="normal"]');
    await wait('document.querySelector(".tx .edock [data-speed=\\"normal\\"]")?.getAttribute("aria-pressed") === "true"');
    assert.equal((await draftOf(ids.main)).project.package.takePlan.speedRanges, undefined);
    assert.deepEqual(errors, []);
  });

  it('on a phone the speed row sits right under the chosen sentence (in its dock, the only copy) and saves', async () => {
    await openEdit(ids.main, 390, 844);
    const line = await evalJs('Number([...document.querySelectorAll(".ln:not(.retake):not(.dropped)")].find((l) => l.querySelectorAll(".w:not(.cut)").length >= 4)?.dataset.line)');
    await click(`[data-goline="${line}"]`);
    const row = `.ln[data-line="${line}"] + .edock`;
    await wait(`document.querySelector('${row} [data-speed="1.2"]') !== null`);
    assert.equal(await evalJs('document.querySelectorAll(".tx .edock").length'), 1);
    assert.equal(await evalJs('document.querySelectorAll("[data-speed=\\"1.2\\"]").length'), 1, 'no second copy anywhere');
    assert.equal(await evalJs(`[...document.querySelectorAll('${row} [data-speed]')].every((b) => b.getBoundingClientRect().width > 20)`), true, 'four visible buttons');
    const gap = await evalJs(`document.querySelector('${row}').getBoundingClientRect().top - document.querySelector('.ln[data-line="${line}"]').getBoundingClientRect().bottom`);
    assert.ok(gap >= 0 && gap < 40, `right under the sentence (gap ${gap}px)`);
    assert.ok(await evalJs('document.documentElement.scrollWidth <= 390'), 'nothing wider than the screen');
    await click(`${row} [data-speed="1.2"]`);
    await wait(`document.querySelector('${row} [data-speed="1.2"]')?.getAttribute("aria-pressed") === "true"`);
    assert.equal((await draftOf(ids.main)).project.package.takePlan.speedRanges?.[0]?.speed, 1.2);
    await click(`${row} [data-speed="normal"]`);
    await wait(`document.querySelector('${row} [data-speed="normal"]')?.getAttribute("aria-pressed") === "true"`);
    assert.equal((await draftOf(ids.main)).project.package.takePlan.speedRanges, undefined);
    assert.deepEqual(errors, []);
  });

  it('exactly one speed row at every width (in the dock of the chosen sentence); a tab that hides that sentence hides its dock with it', async () => {
    const visible = 'Array.from(document.querySelectorAll("[data-speed=\\"1.2\\"]")).filter((b) => b.getClientRects().length > 0).length';
    for (const width of [1440, 900, 390]) {
      await openEdit(ids.main, width, 900);
      const line = await evalJs('Number([...document.querySelectorAll(".ln:not(.retake):not(.dropped)")].find((l) => !l.querySelector(".ins") && l.querySelectorAll(".w:not(.cut)").length >= 4)?.dataset.line)');
      assert.ok(Number.isInteger(line), 'a kept sentence with no insert');
      await click(`[data-goline="${line}"]`);
      await wait(`document.querySelector('.ln[data-line="${line}"].focus') !== null`);
      assert.equal(await evalJs(visible), 1, `${width}: all`);
      assert.equal(await evalJs(`document.querySelector('.ln[data-line="${line}"] + .edock')?.getClientRects().length > 0`), true, `${width}: under the sentence`);
      for (const tab of ['cuts', 'inserts']) {
        await click(`[data-tab="${tab}"]`);
        await wait(`document.querySelector('[data-tab="${tab}"]').getAttribute("aria-selected") === "true"`);
        if (tab === 'inserts') assert.equal(await evalJs(`document.querySelector('.ln[data-line="${line}"]') === null`), true, 'Inserts hides a sentence with no insert');
        assert.equal(await evalJs(visible), await evalJs(`document.querySelector('.ln[data-line="${line}"]') === null`) ? 0 : 1, `${width}: ${tab}`);
      }
      await click('[data-tab="all"]');
    }
    assert.deepEqual(errors, []);
  });

  it('Space plays the take from the first kept word and skips cuts; Space again pauses', async () => {
    await openEdit(ids.main);
    await evalJs('document.activeElement?.blur()');
    await press(' ', 'Space', 32);
    await wait('document.getElementById("e-vplay").getAttribute("aria-label") === "Pause"', 5_000);
    await wait('document.getElementById("e-video").currentTime >= 0.45', 8_000);
    await press(' ', 'Space', 32);
    await wait('document.getElementById("e-video").paused && document.getElementById("e-vplay").getAttribute("aria-label").startsWith("Play")', 5_000);
    assert.deepEqual(errors, []);
  });

  it('the cleanup undo cannot erase later edits', async () => {
    await openEdit(ids.main);
    assert.equal(await evalJs('document.querySelector("#e-cleanup").disabled'), true);
    assert.match(await evalJs('document.querySelector("#e-cleanup-why").textContent'), /later changes/);
    assert.deepEqual(errors, []);
  });

  it('Next: Check saves the edit as a new version and opens the Check screen (a changed video always needs a new look)', async () => {
    await openEdit(ids.apply);
    await clean();
    const before = await evalJs(`fetch("/api/content/${ids.apply}").then((r) => r.json()).then((j) => j.data.versions.length)`);
    await click('#e-next');
    await wait(`location.hash === "#/review/${ids.apply}"`);
    const versions = await evalJs(`fetch("/api/content/${ids.apply}").then((r) => r.json()).then((j) => j.data.versions)`);
    assert.equal(versions.length, before + 1);
    assert.equal(versions[0].change_note, 'Editor draft applied');
  });

  it('Tab to a word and Space cuts it: Space plays only when no button or link has focus', async () => {
    await openEdit(ids.main, 1440, 900, WORDS_IN);
    const word = await evalJs('Number([...document.querySelectorAll(".ln:not(.retake) .w:not(.cut)")][12].dataset.w)');
    await evalJs(`document.querySelector('[data-w="${word}"]').focus()`);
    await press(' ', 'Space', 32);
    await wait(isCut(word));
    assert.equal(await evalJs('document.getElementById("e-video").paused'), true, 'Space on a word did not play');
    assert.deepEqual(errors, []);
  });

  it('Shift+click while the first click is still being saved: the range gets the state he chose (cut)', async () => {
    await openEdit(ids.main, 1440, 900, WORDS_IN);
    const ws = await freshLine(5);
    assert.ok(ws, 'a line with 5 kept words');
    await holding('*/editor/command*', async ({ release, heldOne }) => {
      await click(`[data-w="${ws[1]}"]`);
      await heldOne();
      // since step 8 S3 the word is cut on the screen at once and its button stays usable while the save is on its way (it used to be switched off)
      assert.equal(await evalJs(isCut(ws[1])), true, 'the cut shows before the answer');
      assert.equal(await evalJs(`document.querySelector('[data-w="${ws[1]}"]').disabled`), false, 'the word stays usable');
      await click(`[data-w="${ws[1]}"]`, 0, { allowDisabled: true });
      await click(`[data-w="${ws[3]}"]`, 8);
      await sleep(200);
      await release();
    });
    await wait(`${isCut(ws[1])} && ${isCut(ws[2])} && ${isCut(ws[3])}`);
    assert.deepEqual(errors, []);
  });

  it('a change from another window: Undo clean up says so, and keeps the newer changes', async () => {
    await openEdit(ids.other);
    await clean();
    const status = await evalJs(`(async () => { const d = await fetch("/api/content/${ids.other}/editor").then((r) => r.json()).then((j) => j.data); const r = await fetch("/api/content/${ids.other}/editor/command", { method: "POST", headers: { "Content-Type": "application/json", "X-CSRF-Token": document.querySelector('meta[name="csrf-token"]').content }, body: JSON.stringify({ rev: d.rev, command: { type: "captions.set", highlightStyle: "none" } }) }); return r.status; })()`);
    assert.equal(status, 200);
    await readIt(); // he was busy in the other window before he presses Undo here
    await click('#e-cleanup');
    await wait('/changed in another window/.test(document.querySelector(".ehead").textContent)');
    await wait('document.getElementById("e-cleanup").disabled');
    assert.equal(await evalJs(isCut(umm)), true);
    assert.deepEqual(errors, []);
  });

  it('an edit made on an older version: words are plain text, Undo clean up and Next are off with the reason, Reset stays on', async () => {
    await openEdit(ids.stale, 1440, 900, 'document.querySelector("[data-reset]") !== null');
    assert.deepEqual(await evalJs('[document.querySelectorAll(".tx .w").length > 0, document.querySelectorAll(".tx button.w").length]'), [true, 0]);
    assert.deepEqual(await evalJs('[document.getElementById("e-next").disabled, document.getElementById("e-cleanup").disabled, document.querySelector("[data-reset]").disabled]'), [true, true, false]);
    assert.match(await evalJs('document.querySelector(".ehead").textContent'), /Reset the edit first: it was made on an older version\./);
    assert.deepEqual(errors, []);
  });

  it('Preview this section: a text button under his video; asks from the focused sentence; the last section stays while a new one is made', async () => {
    await openEdit(ids.main, 1440, 900, WORDS_IN);
    const SAY = 'document.querySelector("#e-win .ewin-say")?.textContent ?? ""';
    assert.equal(await evalJs('document.getElementById("e-winbtn")?.textContent'), 'Preview this section');
    assert.equal(await evalJs('document.getElementById("e-winbtn").getBoundingClientRect().top >= document.getElementById("e-video").getBoundingClientRect().bottom'), true, 'under his video');
    assert.match(await evalJs(SAY), /^Choose a sentence/);
    const asked = [];
    const jobs = new Map();
    const reply = (p, body) => send('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'application/json' }], body: Buffer.from(JSON.stringify({ ok: true, data: body, error: null })).toString('base64') }).catch(() => {});
    const section = (n, from, to) => ({ url: `/files/media/${ids.main}/window-preview/k${n}.mp4`, from, to, seconds: to - from, key: `k${n}`, approximate: n === 1 ? ['layout of the first point'] : [], reused: false, kind: 'window-preview' });
    await send('Fetch.enable', { patterns: [{ urlPattern: '*/editor/window-preview*' }, { urlPattern: '*/api/jobs/*' }] });
    const stopAnswering = browser.cdp.on('Fetch.requestPaused', (p) => {
      if (p.request.url.includes('/window-preview')) {
        asked.push(JSON.parse(p.request.postData));
        reply(p, { state: 'making', preview: null, job: { id: `job_w${asked.length}`, status: 'queued' } });
        return;
      }
      const jobId = p.request.url.split('/api/jobs/')[1];
      reply(p, { job: { id: jobId, status: jobs.get(jobId)?.status ?? 'running', result: jobs.get(jobId)?.result ?? null, error: 'C:/secret/place failed' }, events: [] });
    });
    const player = () => evalJs('document.querySelector("#e-preview .phone").offsetWidth');
    const wide = await player();
    try {
      await click('#e-winbtn');
      await wait('/^Making the section from \\d+:\\d\\d\\./.test(document.querySelector("#e-win .ewin-say")?.textContent ?? "")');
      // Busy, yet the same focusable button: aria-disabled (never disabled), the focus stays on it, a second click asks nothing.
      assert.deepEqual(await evalJs('(() => { const b = document.getElementById("e-winbtn"); return [b.disabled, b.getAttribute("aria-disabled"), b.getAttribute("aria-busy"), document.activeElement === b]; })()'), [false, 'true', 'true', true]);
      await evalJs('window.__winSay = document.getElementById("e-winsay"); window.__winBtn = document.getElementById("e-winbtn")');
      await click('#e-winbtn');
      jobs.set('job_w1', { status: 'succeeded', result: section(1, 0, 6) });
      await wait('document.getElementById("e-winvideo") !== null', 15_000);
      assert.equal(await evalJs('document.getElementById("e-winbtn").hasAttribute("aria-disabled")'), false, 'free again');
      await evalJs('window.__winVideo = document.getElementById("e-winvideo")');
      assert.equal(await evalJs('document.getElementById("e-winvideo").getAttribute("src")'), `/files/media/${ids.main}/window-preview/k1.mp4`);
      assert.equal(await evalJs(SAY), 'Section 0:00 to 0:06 is ready.');
      assert.equal(await player(), wide, 'the player keeps its size');
      assert.equal(await evalJs('(() => { const box = document.querySelector(".eleft"); box.scrollTo(0, 9999); const under = document.querySelector(".ewin-at").getBoundingClientRect().bottom - box.getBoundingClientRect().bottom; box.scrollTo(0, 0); return under <= 0; })()'), true, 'the column scrolls to the end of the section');
      assert.equal(await evalJs('document.querySelector("#e-win .ewin-note")?.textContent'), 'The layout of the first point may differ in the final video.');
      await evalJs('document.activeElement?.blur(); document.body.focus()');
      for (let i = 0; i < 3; i += 1) await press('ArrowDown', 'ArrowDown', 40);
      await click('#e-winbtn');
      await wait('/The last one stays here/.test(document.querySelector("#e-win .ewin-say")?.textContent ?? "")');
      assert.equal(await evalJs('document.getElementById("e-winvideo")?.getAttribute("src")'), `/files/media/${ids.main}/window-preview/k1.mp4`, 'the last good section stays');
      jobs.set('job_w2', { status: 'failed', result: null });
      await wait('document.querySelector("#e-win .ewin-say.bad") !== null', 15_000);
      assert.equal(await evalJs(SAY), 'Could not make this section. Try again.');
      assert.doesNotMatch(await evalJs('document.getElementById("e-win").textContent'), /secret/, 'a job error is never shown');
      assert.equal(await evalJs('document.getElementById("e-winvideo")?.getAttribute("src")'), `/files/media/${ids.main}/window-preview/k1.mp4`);
      assert.equal(await evalJs('document.getElementById("e-winvideo") === window.__winVideo'), true, 'the section video was never redrawn (a playing section is not restarted)');
      assert.equal(await evalJs('document.getElementById("e-winsay") === window.__winSay && document.getElementById("e-winbtn") === window.__winBtn'), true, 'one lasting status line and button');
    } finally {
      stopAnswering();
      await send('Fetch.disable');
    }
    const rev = (await draftOf(ids.main)).rev;
    assert.equal(asked.length, 2);
    assert.deepEqual(asked.map((a) => Object.keys(a).sort()), [['from', 'rev'], ['from', 'rev']]);
    assert.equal(asked[1].rev, rev, 'the newest rev');
    assert.ok(asked[1].from > asked[0].from, `the focused sentence moved on: ${asked[0].from} then ${asked[1].from}`);
    assert.equal(Math.round(asked[1].from * 10) / 10, asked[1].from, 'to 0.1 s');
    assert.equal(await evalJs('document.querySelectorAll("[style]").length'), 0, 'no style attribute');
    assert.deepEqual(await evalJs(VIOLET), [], 'no violet');
    assert.deepEqual(errors, []);
  });

  it('Preview this section on an edit made on an older version: nothing is asked, the head says Reset first', async () => {
    await openEdit(ids.stale, 1440, 900, 'document.querySelector("[data-reset]") !== null');
    await click('#e-winbtn');
    await sleep(400);
    assert.match(await evalJs('document.querySelector(".ehead").textContent'), /Reset the edit first: it was made on an older version\./);
    assert.match(await evalJs('document.querySelector("#e-win .ewin-say").textContent'), /^Choose a sentence/);
    assert.deepEqual(errors, []);
  });

  it('a failed Reset gives the button back ("Reset the edit", on); a Reset that works clears the band', async () => {
    await openEdit(ids.stale, 1440, 900, 'document.querySelector("[data-reset]") !== null');
    await send('Fetch.enable', { patterns: [{ urlPattern: '*/editor/reset*' }] });
    let asked = 0;
    const refuse = (p) => { asked += 1; return send('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: 409, responseHeaders: [{ name: 'Content-Type', value: 'application/json' }], body: Buffer.from(JSON.stringify({ ok: false, data: null, error: { message: 'The draft is busy.' } })).toString('base64') }).catch(() => {}); };
    const stopRefusing = browser.cdp.on('Fetch.requestPaused', refuse);
    const startClock = await stopClock();
    try {
      await click('[data-reset]');
      await wait('document.getElementById("e-reset-dialog")?.open === true'); // Reset asks first: nothing is sent yet
      assert.equal(asked, 0, 'the question comes before the request');
      await click('[data-reset-do="go"]');
      await wait('/The draft is busy/.test(document.querySelector(".edit-page").textContent)');
      await sleep(200);
      assert.equal(asked, 1, 'one Reset was asked');
      assert.deepEqual(await evalJs('[document.querySelector("[data-reset]").textContent, document.querySelector("[data-reset]").disabled]'), ['Reset the edit', false]);
    } finally {
      await startClock();
      stopRefusing();
      await send('Fetch.disable');
    }
    await readIt(); // he reads why it failed, then tries again
    await click('[data-reset]');
    await wait('document.getElementById("e-reset-dialog")?.open === true');
    await readIt();
    await click('[data-reset-do="go"]');
    await wait('document.querySelector("[data-reset]") === null');
    assert.deepEqual(errors, []);
  });

  // ---- UI3 step 8 S1: the trust bar (Undo and Redo, the status chip, the Reset question) ----
  const CHIP = 'document.querySelector(".etop .saved")?.innerText.trim() ?? ""'; // innerText: the hidden "Saving..." is not what he reads
  // since step 8 S3 a click shows its result at once and the chip reads "Saving..." until the answer comes: the chip is waited for, then read
  const chipIs = (re) => wait(`${re.toString()}.test(${CHIP})`);
  const DIALOG_OPEN = 'document.getElementById("e-reset-dialog")?.open === true';
  const DIALOG_GONE = 'document.getElementById("e-reset-dialog") === null';
  /** A finger on the middle of an element (touch emulation on for the tap). */
  const tap = async (selector) => {
    await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
    try {
      const box = await evalJs(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x, y: box.y }] });
      await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } finally {
      await send('Emulation.setTouchEmulationEnabled', { enabled: false });
    }
  };

  for (const [width, height] of [[1440, 900], [390, 844]]) {
    it(`Undo and Redo are buttons at ${width} (44 px or more), they take a cut back and put it again, and the chip says where the change is`, async () => {
      await openEdit(ids.undo, width, height);
      assert.equal(await evalJs('document.getElementById("e-undo").getAttribute("aria-disabled")'), 'true', 'nothing to undo yet (aria-disabled: the button keeps the focus)');
      assert.match(await evalJs(CHIP), /^Saved in your video\.$/);
      const ws = await freshLine(5);
      await click(`[data-w="${ws[1]}"]`);
      await wait(`${isCut(ws[1])} && document.getElementById("e-undo").getAttribute("aria-disabled") !== "true"`);
      await chipIs(/^Saved in your draft\. Not in your video yet\.$/);
      await chipIs(/^Saved in your draft\. Not in your video yet\.$/);
    assert.match(await evalJs(CHIP), /^Saved in your draft\. Not in your video yet\.$/);
      for (const selector of ['#e-undo', '#e-redo']) {
        const box = await evalJs(`document.querySelector("${selector}").getBoundingClientRect().toJSON()`);
        assert.ok(box.width >= 44 && box.height >= 44, `${selector} ${JSON.stringify(box)}`);
      }
      assert.equal(await evalJs('document.documentElement.scrollWidth <= innerWidth'), true, 'no sideways scroll');
      await readIt();
      await click('#e-undo');
      await wait(`!(${isCut(ws[1])}) && document.getElementById("e-redo").getAttribute("aria-disabled") !== "true"`);
      await chipIs(/^Saved in your video\.$/);
      assert.match(await evalJs(CHIP), /^Saved in your video\.$/, 'the draft is the video again');
      await readIt();
      await click('#e-redo');
      await wait(isCut(ws[1]));
      if (width === 390) {
        await readIt();
        await tap('#e-undo'); // a finger, not a mouse
        await wait(`!(${isCut(ws[1])})`);
      } else {
        await readIt();
        await click('#e-undo');
        await wait(`!(${isCut(ws[1])})`);
        assert.equal(await evalJs('document.activeElement?.id'), 'e-undo', 'after the last Undo the focus stays on Undo, not on the page');
      }
      assert.equal((await draftOf(ids.undo)).dirty, false, 'the draft ends as it began');
      assert.deepEqual(await evalJs('window.__csp'), []);
      assert.equal(await evalJs('document.querySelectorAll("[style]").length'), 0);
      assert.deepEqual(errors, []);
    });
  }

  it('a change the server refuses: "Could not save. Your last change is not kept." with Retry; the screen equals the server; Retry saves it', async () => {
    await openEdit(ids.fail);
    const before = await draftOf(ids.fail);
    const ws = await freshLine(5);
    await send('Fetch.enable', { patterns: [{ urlPattern: '*/editor/command*' }] });
    const refuse = (p) => send('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: 422, responseHeaders: [{ name: 'Content-Type', value: 'application/json' }], body: Buffer.from(JSON.stringify({ ok: false, data: null, error: { code: 'validation_failed', message: 'This draft history is full' } })).toString('base64') }).catch(() => {});
    const stopRefusing = browser.cdp.on('Fetch.requestPaused', refuse);
    try {
      await click(`[data-w="${ws[1]}"]`);
      await wait('/Could not save\\. Your last change is not kept\\./.test(document.querySelector(".etop .saved")?.innerText ?? "")');
      assert.equal(await evalJs(isCut(ws[1])), false, 'the word is not shown as cut: the screen equals the server');
      assert.equal((await draftOf(ids.fail)).rev, before.rev, 'nothing was saved');
      assert.equal(await evalJs('document.querySelector("[data-retry]")?.textContent.trim()'), 'Retry');
      const box = await evalJs('document.querySelector("[data-retry]").getBoundingClientRect().toJSON()');
      assert.ok(box.height >= 40, JSON.stringify(box));
    } finally {
      stopRefusing();
      await send('Fetch.disable');
    }
    await readIt();
    await click('[data-retry]');
    await wait(isCut(ws[1]));
    await chipIs(/^Saved in your draft\. Not in your video yet\.$/);
    assert.match(await evalJs(CHIP), /^Saved in your draft\. Not in your video yet\.$/);
    assert.equal(await evalJs('document.querySelector("[data-retry]")'), null);
    assert.equal((await draftOf(ids.fail)).rev, before.rev + 1, 'Retry saved the change once');
    assert.deepEqual(errors, []);
  });

  it('Reset asks first in a native dialog: Cancel has the focus; Esc and Cancel send nothing and give the focus back; the yes resets once', async () => {
    await openEdit(ids.stale2, 1440, 900, 'document.querySelector("[data-reset]") !== null');
    await send('Fetch.enable', { patterns: [{ urlPattern: '*/editor/reset*' }] });
    let asked = 0;
    const counting = browser.cdp.on('Fetch.requestPaused', (p) => { asked += 1; send('Fetch.continueRequest', { requestId: p.requestId }).catch(() => {}); });
    try {
      await click('[data-reset]');
      await wait(DIALOG_OPEN);
      assert.equal(await evalJs('document.activeElement?.dataset.resetDo'), 'cancel', 'Cancel is the default');
      assert.match(await evalJs('document.getElementById("e-reset-dialog").textContent'), /Reset this edit\?.*clears your undo history\..*Your recording and your saved video are not changed\./);
      assert.equal(await evalJs('document.getElementById("e-reset-dialog").matches(":modal")'), true, 'a modal dialog: the page behind it is inert');
      await press('Escape', 'Escape', 27);
      await wait(DIALOG_GONE);
      assert.equal(asked, 0, 'Esc sends nothing');
      assert.equal(await evalJs('document.activeElement?.hasAttribute("data-reset")'), true, 'the focus is back on Reset');
      await readIt();
      await click('[data-reset]');
      await wait(DIALOG_OPEN);
      await readIt();
      await click('[data-reset-do="cancel"]');
      await wait(DIALOG_GONE);
      assert.equal(asked, 0, 'Cancel sends nothing');
      await readIt();
      await click('[data-reset]');
      await wait(DIALOG_OPEN);
      await readIt();
      await click('[data-reset-do="go"]');
      await wait('document.querySelector("[data-reset]") === null');
      assert.equal(asked, 1, 'the yes resets once');
    } finally {
      counting();
      await send('Fetch.disable');
    }
    assert.deepEqual(await evalJs('window.__csp'), []);
    assert.deepEqual(errors, []);
  });

  it('the Reset question fits a phone: inside the screen, both buttons 44 px or more, no style attribute', async () => {
    await openEdit(ids.stale3, 390, 844, 'document.querySelector("[data-reset]") !== null');
    await click('[data-reset]');
    await wait(DIALOG_OPEN);
    const box = await evalJs('document.getElementById("e-reset-dialog").getBoundingClientRect().toJSON()');
    assert.ok(box.left >= 0 && box.right <= 390, JSON.stringify(box));
    for (const answer of ['cancel', 'go']) {
      const b = await evalJs(`document.querySelector('[data-reset-do="${answer}"]').getBoundingClientRect().toJSON()`);
      assert.ok(b.height >= 44 && b.width >= 44, `${answer} ${JSON.stringify(b)}`);
    }
    assert.equal(await evalJs('document.querySelectorAll("[style]").length'), 0);
    await shoot('edit-reset-390.png', 390, 844);
    await readIt();
    await click('[data-reset-do="cancel"]');
    await wait(DIALOG_GONE);
    assert.deepEqual(errors, []);
  });

  it('a draft the server cannot read shows a page with Reset behind the same question, never a dead end; the reset opens the edit', async () => {
    await openEdit(ids.unreadable, 1440, 900, 'document.querySelector("[data-reset]") !== null');
    assert.match(await evalJs('document.querySelector(".estate").textContent'), /This saved edit cannot be read\./);
    assert.equal(await evalJs('document.querySelector(".estate a[href=\\"#/videos\\"]") !== null'), true, 'the way back');
    await shoot('edit-unreadable-1440.png', 1440, 900);
    await click('[data-reset]');
    await wait(DIALOG_OPEN);
    assert.match(await evalJs('document.getElementById("e-reset-dialog").textContent'), /removes the changes saved in this edit\./);
    await readIt();
    await click('[data-reset-do="cancel"]');
    await wait(DIALOG_GONE);
    assert.equal(await evalJs('document.querySelector("[data-reset]") !== null'), true, 'Cancel changes nothing');
    await readIt();
    await click('[data-reset]');
    await wait(DIALOG_OPEN);
    await readIt();
    await click('[data-reset-do="go"]');
    await wait('document.querySelector(".tx .w") !== null');
    assert.equal((await draftOf(ids.unreadable)).history.length, 0, 'the draft is readable again');
    assert.deepEqual(await evalJs('window.__csp'), []);
    assert.deepEqual(errors, []);
  });

  // ---- UI3 step 8 S2: the right page for each kind of video ----
  const ESTATE = 'document.querySelector(".estate") !== null';
  const NOT_UPLOAD = 'document.getElementById("e-file") === null && document.getElementById("e-consent") === null && !document.body.innerText.includes("Upload your recording")';
  for (const [name, key, said, button, link] of [
    ['an AI voice video', 'aiVoice', /This voice is made from your text, so there are no recorded words to cut here\./, 'Open Script', '#/script/'],
    ['a finished reel', 'finished', /This is a finished video from Stage or 3D\./, 'Next: Check', '#/review/'],
  ]) {
    it(`${name}: its own reason and a button to the right place, never "Upload your recording"`, async () => {
      for (const [width, height] of [[1440, 900], [390, 844]]) {
        await openEdit(ids[key], width, height, ESTATE);
        assert.match(await evalJs('document.querySelector(".estate").textContent'), said);
        assert.equal(await evalJs(NOT_UPLOAD), true, `${width}: no upload box`);
        assert.equal(await evalJs('document.querySelector(".estate a.btn")?.textContent.trim()'), button);
        assert.equal(await evalJs('document.querySelector(".estate a.btn")?.getAttribute("href")'), `${link}${ids[key]}`);
        assert.equal(await evalJs('document.documentElement.scrollWidth <= innerWidth'), true, `${width}: no sideways scroll`);
        assert.equal(await evalJs('document.querySelectorAll("[style]").length'), 0);
      }
      await shoot(`edit-kind-${key}-390.png`, 390, 844);
      await click('.estate a.btn');
      await wait(`location.hash.startsWith(${JSON.stringify(link)})`);
      assert.deepEqual(await evalJs('window.__csp'), []);
      assert.deepEqual(errors, []);
    });
  }

  it('a video that cannot be told apart gets a plain page that says so, with the way back, and no upload box', async () => {
    await openEdit(ids.unknownKind, 1440, 900, ESTATE);
    assert.match(await evalJs('document.querySelector(".estate").textContent'), /We cannot tell what kind of video this is/);
    assert.equal(await evalJs(NOT_UPLOAD), true);
    assert.equal(await evalJs('document.querySelector(".estate a.btn")?.getAttribute("href")'), '#/videos');
    assert.deepEqual(errors, []);
  });

  it('after his Reset the AI pass does not run again on open; "Clean up my recording" runs it when he clicks', async () => {
    await openEdit(ids.afterReset, 1440, 900, 'document.querySelector(".ehead .line") !== null');
    await sleep(1500);
    assert.match(await evalJs('document.querySelector(".ehead .line").textContent'), /^(\d+ cuts?, [\d.]+ s shorter\.|Nothing is cut yet\.)/); // the head line says what is cut, truly (step 8 S4); it used to say "Your edit: N pauses and fillers cut"
    assert.equal((await draftOf(ids.afterReset)).history.length, 0, 'his Reset stands');
    await clean();
    assert.deepEqual(errors, []);
  });

  it('Next right after a click on an approved video waits for the click to be saved, then asks for a new OK', async () => {
    await openEdit(ids.approved, 1440, 900, 'document.querySelector(".tx .w") !== null');
    const before = await versionsOf(ids.approved);
    const ws = await freshLine(5);
    await holding('*/editor/command*', async ({ release, heldOne }) => {
      await click(`[data-w="${ws[2]}"]`);
      await heldOne();
      await click('#e-next');
      await sleep(300);
      await release();
    });
    await wait('document.querySelector("[data-next=confirm]") !== null');
    assert.match(await evalJs('document.querySelector(".confirm").textContent'), /Saving this edit needs a new OK\./);
    await click('[data-next="cancel"]');
    await sleep(300);
    assert.equal(await versionsOf(ids.approved), before, 'nothing saved without his OK');
    assert.equal(await evalJs('location.hash'), `#/edit/${ids.approved}`);
    assert.deepEqual(errors, []);
  });

  it('upload: off until he ticks "This is me"; then his file is sent with the key it showed and the page says what the server did (here: saved, not started, Kaggle is off)', async () => {
    await openEdit(ids.upload, 1440, 900, 'document.querySelector(".estate") !== null');
    assert.equal(await evalJs('document.getElementById("e-file").disabled'), true);
    await click('#e-consent');
    await wait('!document.getElementById("e-file").disabled');
    const { root: docRoot } = await send('DOM.getDocument', {});
    const { nodeId } = await send('DOM.querySelector', { nodeId: docRoot.nodeId, selector: '#e-file' });
    await send('DOM.setFileInputFiles', { nodeId, files: [ids.takeFile] });
    await wait('document.querySelector(".estate")?.textContent.includes("Saved, but not started.")', 30_000);
    assert.doesNotMatch(await evalJs('document.querySelector(".estate").textContent'), /Could not upload|is being transcribed/);
    assert.deepEqual(errors, []);
  });

  it('a refused upload clears his tick: the next file needs a fresh "This is me" (consent is per file)', async () => {
    await openEdit(ids.uploadFail, 1440, 900, 'document.querySelector(".estate") !== null');
    await click('#e-consent');
    await wait('!document.getElementById("e-file").disabled');
    await send('Fetch.enable', { patterns: [{ urlPattern: '*/api/assets?*' }] });
    const refuse = (p) => send('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: 422, responseHeaders: [{ name: 'Content-Type', value: 'application/json' }], body: Buffer.from(JSON.stringify({ ok: false, data: null, error: { message: 'This file is too big.' } })).toString('base64') }).catch(() => {});
    const stopRefusing = browser.cdp.on('Fetch.requestPaused', refuse);
    try {
      const { root: docRoot } = await send('DOM.getDocument', {});
      const { nodeId } = await send('DOM.querySelector', { nodeId: docRoot.nodeId, selector: '#e-file' });
      await send('DOM.setFileInputFiles', { nodeId, files: [ids.takeFile] });
      await wait('document.querySelector(".estate")?.textContent.includes("Could not upload your recording: This file is too big.")');
    } finally {
      stopRefusing();
      await send('Fetch.disable');
    }
    assert.deepEqual(await evalJs('[document.getElementById("e-consent").checked, document.getElementById("e-file").disabled]'), [false, true]);
    assert.deepEqual(errors, []);
  });

  it('the states: no take ("Upload your recording"), waiting (the server reason and Check again)', async () => {
    await openEdit(ids.noTake, 390, 844, 'document.querySelector(".estate") !== null');
    await shoot('edit-notake-390.png', 390, 844);
    await openEdit(ids.noTake, 1440, 900, 'document.querySelector(".estate") !== null');
    await shoot('edit-notake-1440.png', 1440, 900);
    assert.match(await evalJs('document.querySelector(".estate").textContent'), /Upload your recording/);
    assert.equal(await evalJs('document.querySelector("#e-file").type'), 'file');
    await openEdit(ids.waiting, 1440, 900, 'document.querySelector(".estate") !== null');
    assert.match(await evalJs('document.querySelector(".estate").textContent'), new RegExp(WAIT_REASON.replace('.', '\\.')));
    assert.equal(await evalJs('document.querySelector("[data-check]").textContent'), 'Check again');
    assert.equal(await evalJs('document.querySelectorAll("[style]").length'), 0);
    assert.deepEqual(errors, []);
  });

  it('renders paused (C: under 3 GB): the band says so and the edit still works', async () => {
    await send('Fetch.enable', { patterns: [{ urlPattern: '*/api/preflight*' }] });
    const answer = (p) => send('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'application/json' }], body: Buffer.from(JSON.stringify({ ok: true, data: { checks: [{ id: 'disk', ok: false, level: 'block', message: 'Only 1.9 GB is free on C:.', fix: '' }] }, error: null })).toString('base64') }).catch(() => {});
    const stopAnswering = browser.cdp.on('Fetch.requestPaused', answer);
    try {
      await openEdit(ids.main, 1440, 900, 'document.querySelector(".tx .w") !== null');
      await wait('document.querySelector(".eband")?.textContent.includes("Previews are paused: Only 1.9 GB is free on C:. You can still edit.")');
      const word = await evalJs('Number([...document.querySelectorAll(".ln:not(.retake) .w:not(.cut)")][30].dataset.w)');
      await click(`[data-w="${word}"]`);
      await wait(isCut(word));
    } finally {
      stopAnswering();
      await send('Fetch.disable');
    }
    assert.deepEqual(errors, []);
  });

  // ---- P10 E2: pacing hints ----
  const PACE_READY = 'document.querySelector("#e-pace .pace-row, #e-pace .line") !== null';
  const PACE_TEXT = 'document.getElementById("e-pace")?.textContent ?? ""';
  const ROW = /^Line \d+: the picture does not change for \d+ s \(\d+:\d\d to \d+:\d\d\)\. A closer crop here is one way to add variety\. Your call\.$/;
  /** The switch, through the app's own settings route (the page's CSRF token); the page must be an app page. */
  const setPacing = async (on) => {
    await send('Page.navigate', { url: `${base}/#/home` });
    await wait('document.readyState === "complete" && document.querySelector("meta[name=csrf-token]") !== null');
    const status = await evalJs(`fetch("/api/settings", { method: "PUT", headers: { "Content-Type": "application/json", "X-CSRF-Token": document.querySelector('meta[name="csrf-token"]').content }, body: JSON.stringify({ aiEdit: { pacingHints: ${on} } }) }).then((r) => r.status)`);
    assert.equal(status, 200);
  };
  /** Runs fn with the switch on, then puts it back off (the other cases in this file are today's screen). */
  const withPacing = async (fn) => {
    await setPacing(true);
    try { await fn(); } finally { await setPacing(false); }
  };
  /** The panel only, as a PNG, when REEL_SHOTS_DIR is set. */
  const shootPanel = async (name) => {
    if (!PACE_SHOTS) return;
    fs.mkdirSync(PACE_SHOTS, { recursive: true });
    const box = await evalJs('(() => { const r = document.getElementById("e-pace").getBoundingClientRect(); return { x: Math.max(0, r.left + scrollX), y: r.top + scrollY, width: r.width, height: r.height }; })()');
    const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { ...box, scale: 1 } });
    fs.writeFileSync(path.join(PACE_SHOTS, name), Buffer.from(shot.data, 'base64'));
  };
  /** Answers the page's pacing list as a phone would (canWrite false) on top of the REAL answer: there is no phone host in this test. */
  const asPhone = async (fn) => {
    await send('Fetch.enable', { patterns: [{ urlPattern: '*/editor/pacing', requestStage: 'Response' }] });
    const off = browser.cdp.on('Fetch.requestPaused', async (p) => {
      try {
        const got = await send('Fetch.getResponseBody', { requestId: p.requestId });
        const body = JSON.parse(got.base64Encoded ? Buffer.from(got.body, 'base64').toString('utf8') : got.body);
        const headers = p.responseHeaders.filter((h) => h.name.toLowerCase() !== 'content-length');
        await send('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: p.responseStatusCode, responseHeaders: headers, body: Buffer.from(JSON.stringify({ ...body, data: { ...body.data, canWrite: false } })).toString('base64') });
      } catch { send('Fetch.continueRequest', { requestId: p.requestId }).catch(() => {}); }
    });
    try { await fn(); } finally { off(); await send('Fetch.disable'); }
  };
  const paceApi = (id) => evalJs(`fetch("/api/content/${id}/editor/pacing").then((r) => r.json()).then((j) => j.data)`);

  for (const [width, height] of [[320, 700], [390, 844], [1440, 900]]) {
    it(`pacing hints on, a render of this version with a long still: the panel lists the hint at ${width} px`, async () => {
      await withPacing(async () => {
        await openEdit(ids.pace, width, height, PACE_READY);
        await wait('document.querySelector("#e-pace [data-pseek]:not([disabled])") !== null');
        assert.equal(await evalJs('document.getElementById("e-pace").previousElementSibling?.id'), 'e-bands', 'right under the notice bands');
        assert.equal(await evalJs('document.querySelector("#e-pace h2").textContent'), 'Pacing hints');
        const rows = await evalJs('[...document.querySelectorAll("#e-pace .pace-row .pace-text")].map((p) => p.textContent)');
        assert.ok(rows.length >= 1 && rows.length <= 3, `1 to 3 hints, got ${rows.length}`);
        for (const r of rows) assert.match(r, ROW);
        assert.deepEqual(await evalJs('[...document.querySelectorAll("#e-pace .pace-row:first-child [data-pdismiss]")].map((b) => b.textContent.trim())'), ['Not now (hide 3 days)', 'It is meant to be still (always hide)', 'People need time to read it (always hide)']);
        assert.equal(await evalJs('[...document.querySelectorAll("#e-pace .pace-row:first-child [data-pdismiss]")].every((b) => !b.disabled)'), true, 'the laptop can keep it as it is');
        assert.equal(await evalJs(`(${PACE_TEXT}).includes("Change this at the laptop")`), false, 'no phone line on the laptop');
        assert.equal(await evalJs('document.documentElement.scrollWidth <= innerWidth'), true, 'no sideways scroll');
        const past = await evalJs(`[...document.querySelectorAll("#e-pace, #e-pace *")].filter((e) => e.getClientRects().length && (e.getBoundingClientRect().right > ${width} + 0.5 || e.getBoundingClientRect().left < -0.5)).map((e) => e.tagName + "." + e.className)`);
        assert.deepEqual(past, [], 'nothing past the screen edge');
        const clipped = await evalJs('[...document.querySelectorAll("#e-pace button")].filter((b) => b.scrollWidth > b.clientWidth + 1).map((b) => b.textContent.trim())');
        assert.deepEqual(clipped, [], 'no cut button');
        const small = await evalJs('[...document.querySelectorAll("#e-pace button")].filter((b) => b.getBoundingClientRect().height < 44).map((b) => b.textContent.trim())');
        assert.deepEqual(small, [], 'every button at least 44 px tall');
        assert.equal(await evalJs('document.querySelectorAll("[style]").length'), 0, 'no style attribute');
        assert.deepEqual(await evalJs(VIOLET), [], 'no violet');
        assert.deepEqual(await evalJs('window.__csp'), []);
        await shootPanel(`e2-pacing-${width}.png`);
        assert.deepEqual(errors, []);
      });
    });
  }

  it('pacing hints on, no render of this version: the panel says to make the video; no hint, no chip', async () => {
    await withPacing(async () => {
      await openEdit(ids.paceNoRender, 1440, 900, PACE_READY);
      assert.equal(await evalJs('document.querySelector("#e-pace .line")?.textContent'), 'Make this version of the video to see pacing hints.');
      assert.equal(await evalJs('document.querySelectorAll("#e-pace .pace-row, #e-pace [data-pdismiss], #e-pace [data-pseek]").length'), 0);
      assert.equal(await evalJs(`(${PACE_TEXT}).includes("No pacing hints.")`), false, 'not the "nothing stays still" line');
      assert.equal((await paceApi(ids.paceNoRender)).needsRender, true);
      assert.deepEqual(errors, []);
    });
  });

  it('pacing hints on a phone (390): the chips are off, "Change this at the laptop" shows once, no toast and no second line', async () => {
    await withPacing(async () => {
      await asPhone(async () => {
        await openEdit(ids.pace, 390, 844, PACE_READY);
        await wait('document.querySelector("#e-pace [data-pseek]:not([disabled])") !== null');
        const chips = await evalJs('[...document.querySelectorAll("#e-pace [data-pdismiss]")].map((b) => b.disabled)');
        assert.ok(chips.length >= 3 && chips.every(Boolean), `every chip is off: ${JSON.stringify(chips)}`);
        assert.equal(await evalJs(`(${PACE_TEXT}).split("Change this at the laptop").length - 1`), 1, 'the laptop line once');
        assert.equal(await evalJs('document.querySelectorAll("#e-pace .say.bad, #e-pace [role=alert], .toast").length'), 0, 'no toast and no error line');
        assert.equal(await evalJs('document.querySelectorAll("#e-pace [data-pseek]:not([disabled])").length > 0'), true, 'Show me where still works');
        await click('#e-pace [data-pdismiss]', 0, { allowDisabled: true }); // a click on an off chip does nothing
        await sleep(300);
        assert.equal(await evalJs('document.querySelectorAll("#e-pace .say.bad, .toast").length'), 0);
        assert.equal(await evalJs('document.documentElement.scrollWidth <= 390'), true);
      });
      assert.deepEqual(errors, []);
    });
  });

  it('"always hide" a hint, reload the page: the hint stays hidden (and no new version is made)', async () => {
    await withPacing(async () => {
      await openEdit(ids.paceHide, 1440, 900, PACE_READY);
      await wait('document.querySelector("#e-pace [data-pseek]:not([disabled])") !== null');
      const keysOf = () => evalJs('[...document.querySelectorAll("#e-pace [data-pseek]")].map((b) => b.dataset.pseek)');
      const before = await keysOf();
      assert.ok(before.length >= 1);
      const versions = await versionsOf(ids.paceHide);
      const key = before[0];
      await click(`#e-pace [data-pdismiss="${key}"][data-reason="meant_still"]`);
      await wait(`document.querySelector('#e-pace [data-pdismiss="${key}"]') === null`);
      assert.equal(await evalJs(`(${PACE_TEXT}).includes("could not")`), false);
      await send('Page.reload');
      await wait(`document.readyState === "complete" && !document.getElementById("view").hasAttribute("aria-busy") && (${PACE_READY})`);
      await sleep(300);
      assert.equal((await keysOf()).includes(key), false, 'the hidden hint did not come back');
      assert.equal((await paceApi(ids.paceHide)).hints.some((h) => h.key === key), false, 'nor in the server list');
      assert.equal(await versionsOf(ids.paceHide), versions, 'no new version');
      assert.deepEqual(errors, []);
    });
  });

  // Found by the PNGs: the pacing row's <p class="pl"> was also the Post screen's platform row (post.css:45, a global rule: a 34 px
  // first column, a border, padding), so the sentence was squeezed into a column of about 60 px at every width.
  for (const width of [390, 1440]) {
    it(`the hint sentence is as wide as its row at ${width} (the Post screen's .pl rule does not reach it)`, async () => {
      await withPacing(async () => {
        await openEdit(ids.pace, width, 900, PACE_READY);
        // the box of the words themselves (a range), not of the <p>: the <p> stays full width while its words sit in a 34 px grid column
        const [text, box] = await evalJs('(() => { const p = document.querySelector("#e-pace li > p:first-child"); const r = document.createRange(); r.selectNodeContents(p); return [r.getBoundingClientRect().width, p.clientWidth]; })()');
        // a short sentence in a wide box is not squeezed: it only has to be wider than a 34 px column (52 px before the fix), and fill 60 % of a narrow box
        assert.ok(text >= Math.min(box * 0.6, 300), `the words are ${Math.round(text)} px wide in a ${Math.round(box)} px sentence box`);
      });
    });
  }

  it('pacing hints off (the default): no panel, no pacing request, the same frame as before; the routes answer 404 with their own sentence', async () => {
    await setPacing(false);
    await evalJs('performance.clearResourceTimings()'); // the page is one document across the hash routes: forget the earlier cases' requests
    await openEdit(ids.pace, 1440, 900);
    await sleep(500);
    assert.equal(await evalJs('document.getElementById("e-pace")'), null);
    assert.equal(await evalJs('document.querySelectorAll(".epace").length'), 0);
    assert.deepEqual(await evalJs('[...document.querySelector(".edit-page").children].map((e) => e.id || e.className)'), ['e-top', 'e-head', 'e-bands', 'egrid', 'e-dialog']);
    assert.equal(await evalJs('document.body.innerText.includes("Pacing hints")'), false);
    assert.equal(await evalJs('performance.getEntriesByType("resource").some((e) => e.name.includes("/editor/pacing"))'), false, 'the page never asked');
    const answer = await evalJs(`fetch("/api/content/${ids.pace}/editor/pacing").then(async (r) => [r.status, (await r.json()).error])`);
    assert.equal(answer[0], 404);
    assert.equal(answer[1].message, 'Pacing hints are switched off.');
    assert.equal(answer[1].hint, 'Turn them on in Settings, AI.');
    assert.deepEqual(errors, []);
  });

  // A global rule of another screen once reached the pacing row by its class name too (home.css:25 `.prow`: margin-top 10 px, align-items center),
  // so the rows were 10 px further apart than the panel's own gap. The check is by structure (li, first paragraph), not by class name.
  it('no rule of another screen reaches the pacing rows: no extra margin, no border or padding on the hint sentence, rows stack as a grid', async () => {
    await withPacing(async () => {
      await openEdit(ids.pace, 1440, 900, PACE_READY);
      const seen = await evalJs('(() => { const li = document.querySelector("#e-pace li"); const p = li.querySelector(":scope > p:first-child"); const a = getComputedStyle(li); const b = getComputedStyle(p); return { margin: a.marginTop, align: a.alignItems, display: a.display, pad: b.paddingTop + b.paddingLeft, border: b.borderTopWidth, pdisplay: b.display }; })()');
      assert.deepEqual(seen, { margin: '0px', align: 'normal', display: 'grid', pad: '0px0px', border: '0px', pdisplay: 'block' });
    });
  });
  /** Opens the video with the switch on and presses "Show me where" for each listed hint: where the player lands, against the hint's time and where the scene starts in the take. */
  const seekNumbers = async (id) => {
    await openEdit(id, 1440, 900, PACE_READY);
    await wait('document.querySelector("#e-pace [data-pseek]:not([disabled])") !== null');
    const hints = (await paceApi(id)).hints;
    const choices = (await draftOf(id)).project.package.takePlan.lineChoices;
    const out = [];
    for (const h of hints) {
      await evalJs('document.getElementById("e-video").currentTime = 0');
      await wait('!document.getElementById("e-video").seeking', 5_000);
      await click(`#e-pace [data-pseek="${h.key}"]`);
      await wait('document.getElementById("e-video").currentTime > 0 || document.querySelector("#e-pace .say.bad") !== null', 5_000);
      const landed = await evalJs('document.getElementById("e-video").currentTime');
      out.push({ scene: h.sceneId, hintFrom: h.from, landed: r2(landed), sceneStartInTake: choices.find((c) => c.lineId.split(':')[0] === h.sceneId).start });
    }
    return out;
  };

  it('"Show me where" seeks the player: on the Edit screen\'s own clock it lands on the first word of the hint\'s scene', async (t) => {
    await withPacing(async () => {
      const numbers = await seekNumbers(ids.paceSync);
      t.diagnostic(`seek (render times on the Edit clock) ${JSON.stringify(numbers)} render ${JSON.stringify(ids.paceSyncScenes)}`);
      assert.ok(numbers.length >= 1);
      for (const n of numbers) {
        assert.ok(n.landed > 0, `the player moved for ${n.scene}`);
        assert.ok(n.landed >= n.sceneStartInTake - 0.05 && n.landed <= n.sceneStartInTake + 0.7, `${n.scene}: hint at ${n.hintFrom} s -> take ${n.landed} s, scene starts at ${n.sceneStartInTake} s`);
      }
      assert.deepEqual(errors, []);
    });
  });

  // The same press when the render's scene times are the plain sum of the version's line pieces (no pause cut, no join gap): the render's clock is NOT the
  // Edit screen's clock here (seconds apart), so the seek must be scene-relative: it lands on the first word of the hint's scene, whatever the render says.
  it('"Show me where" with render times that are the plain sum of the line pieces still lands on the first word of the hint\'s scene', async (t) => {
    await withPacing(async () => {
      const numbers = await seekNumbers(ids.pace);
      t.diagnostic(`seek (render times = sum of pieces) ${JSON.stringify(numbers)} render ${JSON.stringify(ids.paceScenes)} edit clock ${JSON.stringify(editClockScenes((await draftOf(ids.pace)).project.package, FILLED))}`);
      assert.ok(numbers.length >= 1);
      for (const n of numbers) assert.ok(Math.abs(n.landed - n.sceneStartInTake) <= 0.05, `${n.scene}: hint at ${n.hintFrom} s -> take ${n.landed} s, the scene starts at ${n.sceneStartInTake} s`);
      assert.deepEqual(errors, []);
    });
  });
});
