// "What changed", the speed of the whole video and the ways out of a sentence, in a real browser (src/media/cdp.js) on a server with a throw-away
// data folder. A synthetic talking video (no real person or name). The real buttons are pressed at 1440 and 390 px.
// Screenshots (JPG) only when ASM_SHOTS_DIR is set.
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ensureDataDirs, paths } from '../src/config.js';
import { openDatabase } from '../src/db/database.js';
import { SESSION_COOKIE } from '../src/web/session.js';
import { launchBrowser, locateBrowser } from '../src/media/cdp.js';
import { ffmpeg, locateFfmpeg } from '../src/media/ffmpeg.js';
import { createRecording, startRecordingEdit } from '../src/content/recording-start.js';
import { commandsEditorDraft, getEditorDraft } from '../src/content/edit-drafts.js';
import { newId, nowIso } from '../src/core/util.js';
import { settingsFor } from './helpers.js';
import { wordsOf } from './editor-ai-pass-helpers.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SHOTS = process.env.ASM_SHOTS_DIR ?? '';
const skip = !locateBrowser() ? 'no browser installed' : !locateFfmpeg() ? 'no ffmpeg' : false;
const TALK = wordsOf([
  'Aaj main notes dekhkar umm video banata hoon.', 'Pehle apni baat ek line mein likho.', 'Phir usko saaf saaf bolkar record karo.',
  'Jo galti ho usko kaat do.', 'Aakhir mein ek baar poora dekh lo.', 'Bas itna hi karna hai.',
].map((s) => [s, 0.6]));

describe('v5 Edit: what changed, one speed, and the ways out of a sentence, in the browser', { skip }, () => {
  const teardown = [];
  const ids = {};
  const errors = [];
  let browser;
  let send;
  let base;

  const evalJs = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(`${r.exceptionDetails.text}: ${r.exceptionDetails.exception?.description ?? ''}`);
    return r.result.value;
  };
  const wait = async (expression, ms = 20_000) => {
    const end = Date.now() + ms;
    for (;;) {
      if (await evalJs(expression).catch(() => false)) return;
      if (Date.now() > end) throw new Error(`Timed out: ${expression}\nErrors: ${errors.join(' | ')}\nPage: ${await evalJs('location.hash + " " + (document.getElementById("view")?.innerText ?? "").slice(0, 600)').catch(() => '')}`);
      await sleep(60);
    }
  };
  const q = (selector) => `document.querySelector(${JSON.stringify(selector)})`;
  /** A real mouse press on the middle of the element, after it is scrolled into view; it must be the thing under the pointer. */
  const click = async (selector) => {
    await wait(`(() => { const e = ${q(selector)}; return !!e && e.getClientRects().length > 0; })()`);
    const box = await evalJs(`(() => { const e = ${q(selector)}; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    const hit = await evalJs(`(() => { const e = ${q(selector)}; const h = document.elementFromPoint(${box.x}, ${box.y}); return !h || e.contains(h) || h.contains(e) ? '' : h.outerHTML.slice(0, 120); })()`);
    assert.equal(hit, '', `the press on ${selector} would land on something else`);
    for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: box.x, y: box.y, button: 'left', clickCount: 1 });
  };
  const press = async (key, code) => {
    for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: code });
  };
  const draftOf = (id) => evalJs(`fetch("/api/content/${id}/editor").then((r) => r.json()).then((j) => j.data)`);
  const saved = () => wait('document.querySelector(".saved")?.innerText.includes("Saved in your draft")');
  const openEdit = async (id, width, height) => {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await send('Page.navigate', { url: 'about:blank' });
    await send('Page.navigate', { url: `${base}/#/edit/${id}` });
    await wait('document.readyState === "complete" && !document.getElementById("view").hasAttribute("aria-busy") && document.querySelector(".tx .w") !== null');
    await sleep(300);
  };
  /** The window as he sees it. */
  const shoot = async (name) => {
    if (!SHOTS) return;
    fs.mkdirSync(SHOTS, { recursive: true });
    const shot = await send('Page.captureScreenshot', { format: 'jpeg', quality: 82 });
    fs.writeFileSync(path.join(SHOTS, `${name}.jpg`), Buffer.from(shot.data, 'base64'));
  };
  const noSideways = async (width) => assert.equal(await evalJs('document.documentElement.scrollWidth <= innerWidth'), true, `${width}: no sideways scroll`);

  before(async () => {
    ensureDataDirs();
    const db = openDatabase(path.join(paths.data, 'app.db'));
    const settings = settingsFor(db);
    const seconds = Math.ceil(TALK.at(-1).end + 1);
    const file = path.join(paths.uploads, 'edit-changes.mp4');
    await ffmpeg(['-y', '-v', 'error', '-f', 'lavfi', '-i', `testsrc2=s=180x320:r=10:d=${seconds}`, '-f', 'lavfi', '-i', `sine=frequency=220:sample_rate=16000:d=${seconds}`, '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '38', '-c:a', 'aac', '-b:a', '24k', '-shortest', file]);
    const video = (title) => {
      const { contentId } = createRecording(db, settings, { title, language: 'hinglish' });
      const meta = { takeLook: { seconds }, transcript: { source: 'Whisper large-v3 on Kaggle', method: 'asr', clock: 'file', words: TALK.map((w) => ({ ...w })) } };
      db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at, meta_json) VALUES (?, 'take_video', ?, 'recording.mp4', 'x', 'user_upload', 'owned', '[]', 1, ?, ?, ?)", newId('ast'), file, contentId, nowIso(), JSON.stringify(meta));
      startRecordingEdit(db, contentId);
      // one step that is not his: the AI made the video a little faster, with its reason
      commandsEditorDraft(db, contentId, { commands: [{ type: 'pace.set', speed: 1.02 }], by: 'ai', why: 'A little faster keeps it lively.', expectedRev: getEditorDraft(db, contentId).rev });
      return contentId;
    };
    ids.wide = video('Notes se video kaise banayein');
    ids.phone = video('Ek aur recording');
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
    await send('Network.enable');
    await send('Network.setCookie', { name: SESSION_COOKIE, value: server.key, url: base, httpOnly: true, sameSite: 'Strict' });
    await send('Network.setCookie', { name: 'ui', value: '3', url: base, httpOnly: true, sameSite: 'Strict' });
  });

  after(async () => {
    await browser?.close().catch(() => {});
    for (const end of teardown) await end();
  });

  it('the title stays where it is, whatever the line about saving says; on a phone the first sentence is in the first screen, and the four tools stay in view with the player', async () => {
    const left = () => evalJs('Math.round(document.querySelector(".etop .vt").getBoundingClientRect().left)');
    const says = (words) => evalJs(`(() => { document.querySelector('#e-status').textContent = ${JSON.stringify(words)}; })()`);
    for (const width of [1440, 1280, 1061, 1000]) {
      await openEdit(ids.wide, width, 900);
      const at = await left();
      for (const words of ['Saved in your video.', 'Saved in your draft. Not in your video yet.', 'Could not save. The last change is not in your draft, press Retry to send it again.']) {
        await says(words);
        assert.equal(await left(), at, `${width}: "${words}"`);
      }
      await noSideways(width);
    }
    await openEdit(ids.phone, 390, 844);
    const at = (selector) => evalJs(`(() => { const r = ${q(selector)}.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right) }; })()`);
    const [next, line] = [await at('#e-next'), await at('.tx .ln')];
    assert.ok(line.bottom <= 844, `the first sentence ends at ${line.bottom}`);
    assert.ok(next.top >= 0 && next.bottom <= 844);
    await shoot('head-top-390');
    await evalJs('window.scrollTo(0, 500)');
    await wait('scrollY > 300');
    const [undo, more, player] = [await at('#e-undo'), await at('#e-more'), await at('#e-preview')];
    assert.ok(player.top === 0 && undo.top > 0 && undo.bottom < player.bottom && undo.top === more.top && more.right <= 390, `the tools stay with the player: ${JSON.stringify({ undo, more, player })}`);
    await shoot('head-scrolled-390');
    await noSideways(390);
  });

  for (const [width, height, name] of [[1440, 900, 'wide'], [390, 844, 'phone']]) {
    it(`at ${width}: two cuts, the list, the words of one, back to before it, and Redo`, async () => {
      const id = ids[name];
      await openEdit(id, width, height);
      const words = await evalJs('[...document.querySelectorAll(".ln:not(.retake):not(.dropped) button.w:not(.cut)")].map((w) => Number(w.dataset.w))');
      await click(`[data-w="${words[2]}"]`);
      await saved();
      await click(`[data-w="${words[10]}"]`);
      await saved();
      const tops = await evalJs('[...document.querySelectorAll("#e-undo, #e-redo, #e-chg-open")].map((b) => Math.round(b.getBoundingClientRect().top))');
      assert.equal(new Set(tops).size, 1, `${width}: What changed stands beside Undo and Redo (${tops})`);
      await shoot(`changes-head-${width}`);

      await click('#e-chg-open');
      await wait(`${q('#e-changes .chg-open')} !== null && document.activeElement?.id === "e-chg-title"`);
      const rows = await evalJs('[...document.querySelectorAll("#e-changes .chg-open")].map((b) => ({ what: b.querySelector(".chg-what").textContent, place: b.querySelector("q")?.textContent ?? "", meta: b.querySelector(".chg-meta").textContent }))');
      assert.deepEqual(rows.map((r) => r.what), ['Cut words', 'Cut words', 'Changed the speed of the video']);
      assert.ok(rows[0].place && rows[1].place, 'each cut names its sentence');
      assert.match(rows[0].meta, /^You, /);
      assert.match(rows[2].meta, /^AI, /);
      await shoot(`changes-list-${width}`);
      await noSideways(width);

      await click('[data-chg="open:1"]');
      await wait(`${q('#e-changes .chg-side del')} !== null`);
      assert.deepEqual(await evalJs('[...document.querySelectorAll("#e-changes .chg-side dt")].slice(0, 2).map((d) => d.textContent)'), ['Without this change', 'Now']);
      assert.match(await evalJs(`${q('#e-changes .chg-back p')}.textContent`), /2 in all/);
      await evalJs(`${q('#e-changes .chg-back')}.scrollIntoView({ block: 'nearest' })`);
      await shoot(`changes-words-${width}`);
      await noSideways(width);

      await click('[data-chg="back:1"]');
      await wait(`/Took back 2 changes/.test(${q('#e-changes')}.textContent)`);
      let draft = await draftOf(id);
      assert.deepEqual(draft.history.map((h) => h.applied), [true, false, false]);
      await shoot(`changes-back-${width}`);

      await press('Escape', 27);
      await wait(`${q('#e-changes')}.innerHTML === "" && document.activeElement?.id === "e-chg-open"`);
      await click('#e-redo');
      await saved();
      await click('#e-redo');
      await wait(`document.querySelectorAll(".tx .w.cut").length === 2`);
      draft = await draftOf(id);
      assert.deepEqual(draft.history.map((h) => h.applied), [true, true, true]);
      assert.deepEqual(errors, []);
    });

    it(`at ${width}: the speed of the whole video in Sound, with each length; a sentence leads to a web page and to his files`, async () => {
      const id = ids[name];
      await openEdit(id, width, height);
      await click('[data-cs="open:sound"]');
      await click('#e-cs-more');
      const speeds = await evalJs('[...document.querySelectorAll(".snd-speed .fxp-op")].map((b) => [b.querySelector("span").textContent, b.querySelector("small").textContent, b.getAttribute("aria-pressed")])');
      assert.deepEqual(speeds.map((s) => s[0]), ['As recorded', 'A little faster', 'Faster']);
      assert.ok(speeds.every((s) => /^\d+:\d\d$/.test(s[1])), 'each choice says how long the video gets');
      await click('[data-cs="speed:faster"]');
      await wait(`${q('[data-cs="speed:faster"]')}?.getAttribute("aria-pressed") === "true"`);
      await saved();
      assert.equal((await draftOf(id)).project.package.takePlan.speed, 1.05);
      await evalJs(`${q('.snd-speed')}.scrollIntoView({ block: 'center' })`);
      await shoot(`changes-speed-${width}`);
      await noSideways(width);
      await click('[data-cs="close"]');

      // the draft holds changes that no version has: the page is one press away all the same
      await click('[data-goline="1"]');
      await wait(`${q('.edock .dock-way')} !== null`);
      const ways = await evalJs('[...document.querySelectorAll(".edock .dock-way")].map((e) => [e.tagName, e.textContent, e.getAttribute("href") ?? ""])');
      assert.deepEqual(ways.map((w) => w.slice(0, 2)), [['A', 'Show a web page']]);
      assert.match(ways[0][2], /^#\/page\/.+\?from=edit$/);
      await evalJs(`${q('.edock')}.scrollIntoView({ block: 'center' })`);
      await shoot(`changes-dock-${width}`);
      await noSideways(width);
      assert.deepEqual(errors, []);
    });
  }
});
