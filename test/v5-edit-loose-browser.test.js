// App v5 Edit, "loose ends" in a real browser: the slip under a sentence that leans on a cut one, on a video made of two
// takes, at 1440 and 390 px. Three at a time, none at the first line of a take, "Fine as it is", "Put it back", one
// Undo and What changed. Made-up sentences only. Screenshots (JPG) only when ASM_SHOTS_DIR is set.
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ensureDataDirs, paths } from '../src/config.js';
import { openDatabase } from '../src/db/database.js';
import { SESSION_COOKIE } from '../src/web/session.js';
import { launchBrowser, locateBrowser } from '../src/media/cdp.js';
import { ffmpeg, locateFfmpeg } from '../src/media/ffmpeg.js';
import { firstEdit } from '../src/edit/first-edit.js';
import { packageFromTakes, placeholderPackage } from '../src/content/recording-package.js';
import { withDelivery } from '../src/content/delivery.js';
import { commandsEditorDraft, getEditorDraft } from '../src/content/edit-drafts.js';
import { addVersion, createContentItem } from '../src/content/store.js';
import { newId, nowIso } from '../src/core/util.js';
import { settingsFor } from './helpers.js';
import { take } from './first-edit-helpers.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SHOTS = process.env.ASM_SHOTS_DIR ?? '';
const skip = !locateBrowser() ? 'no browser installed' : !locateFfmpeg() ? 'no ffmpeg' : false;

const LATE = 'kal supplier der se aaya tha';
const SO = 'इसलिए aaj printer ki baat karte hain';
const STOCK = 'stock ka register bhi adhoora pada tha';
const AFTER = 'Uske baad grahak ko bill dena hota hai';
const QUEUE = 'dopahar mein counter par lambi line lagi';
const SECOND = 'Doosri baat roll hamesha sookhi jagah rakho';
const LAST = 'shaam ko dukaan ka hisaab milaya';
const FIRST_B = 'इसलिए nayi recording yahan se shuru karta hoon';
const OLD = 'purana roll aadhe mein hi phat gaya';
const THIRD = 'Teesra kaam hai test print nikal kar dekhna';
const TALK_A = ['aaj dukaan ke ek kaam ki baat', 'dukaan ka invoice printer se nikalta hai', LATE, SO, STOCK, AFTER, QUEUE, SECOND, 'har hafte printer ka head saaf karo', LAST];
const TALK_B = [FIRST_B, 'ab naya roll seedha andar daalo', OLD, THIRD, 'agle hafte phir milenge dosto'];
const CUT = [LATE, STOCK, QUEUE, LAST, OLD];

describe('v5 Edit: loose ends, in the browser', { skip }, () => {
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
  const wait = async (expression, ms = 30_000) => {
    const end = Date.now() + ms;
    for (;;) {
      if (await evalJs(expression).catch(() => false)) return;
      if (Date.now() > end) throw new Error(`Timed out: ${expression}\nErrors: ${errors.join(' | ')}\nPage: ${await evalJs('location.hash + " " + (document.getElementById("view")?.innerText ?? "").slice(0, 900)').catch(() => '')}`);
      await sleep(60);
    }
  };
  const q = (selector) => `document.querySelector(${JSON.stringify(selector)})`;
  /** The sentence that says `text`, as a JS expression (its words stand in buttons, or plain when cut). */
  const lineWith = (text) => `[...document.querySelectorAll(".tx .ln")].find((l) => [...l.querySelectorAll(".w")].map((w) => w.textContent.replace(/\\.$/, "")).join(" ") === ${JSON.stringify(text)})`;
  const slips = () => evalJs('[...document.querySelectorAll(".tx .loose")].map((s) => ({ text: s.querySelector(".lt").textContent, under: [...s.closest(".ln").querySelectorAll(".w")].map((w) => w.textContent.replace(/\\.$/, "")).join(" ") }))');
  /** A real mouse press where the element now is; it must be the thing under the pointer. */
  const press = async (target) => {
    const box = await evalJs(`(() => { const r = (${target}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    const hit = await evalJs(`(() => { const e = ${target}; const h = document.elementFromPoint(${box.x}, ${box.y}); return !h || e.contains(h) ? '' : h.outerHTML.slice(0, 120); })()`);
    assert.equal(hit, '', 'the press would land on something else');
    for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: box.x, y: box.y, button: 'left', clickCount: 1 });
  };
  const click = async (selector) => {
    await wait(`(() => { const e = ${q(selector)}; return !!e && e.getClientRects().length > 0; })()`);
    await evalJs(`${q(selector)}.scrollIntoView({ block: 'center' })`);
    await press(q(selector));
  };
  const bring = async (text) => { await evalJs(`${lineWith(text)}.scrollIntoView({ block: 'center' })`); await sleep(250); };
  const topOf = (text) => evalJs(`Math.round(${lineWith(text)}.getBoundingClientRect().top)`);
  const draftOf = (id) => evalJs(`fetch("/api/content/${id}/editor").then((r) => r.json()).then((j) => j.data)`);
  const openEdit = async (id, width, height) => {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await send('Page.navigate', { url: 'about:blank' });
    await send('Page.navigate', { url: `${base}/#/edit/${id}` });
    await wait('document.readyState === "complete" && !document.getElementById("view").hasAttribute("aria-busy") && document.querySelector(".tx .w") !== null', 90_000);
    await wait(`!!(${lineWith(THIRD)})`, 90_000); // both takes are read as one once their joined copy is made
    await sleep(400);
  };
  const shoot = async (name) => {
    if (!SHOTS) return;
    fs.mkdirSync(SHOTS, { recursive: true });
    const shot = await send('Page.captureScreenshot', { format: 'jpeg', quality: 82 });
    fs.writeFileSync(path.join(SHOTS, `${name}.jpg`), Buffer.from(shot.data, 'base64'));
  };

  before(async () => {
    ensureDataDirs();
    const db = openDatabase(path.join(paths.data, 'app.db'));
    const settings = settingsFor(db);
    const clip = async (name, seconds) => {
      const file = path.join(paths.uploads, `${name}.mp4`);
      await ffmpeg(['-y', '-v', 'error', '-f', 'lavfi', '-i', `testsrc2=s=180x320:r=10:d=${seconds}`, '-f', 'lavfi', '-i', `sine=frequency=220:sample_rate=16000:d=${seconds}`, '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '38', '-c:a', 'aac', '-b:a', '24k', '-shortest', file]);
      return file;
    };
    const video = async (name, title) => {
      const takes = [take(newId('ast'), TALK_A), take(newId('ast'), TALK_B)];
      const pkg = packageFromTakes(placeholderPackage({ title, language: 'hinglish', settings }), { takes, edit: firstEdit({ takes, answer: null }) });
      const item = createContentItem(db, { title, series: pkg.topic.series, pillar: pkg.topic.pillar });
      for (const [n, t] of takes.entries()) {
        const seconds = Math.ceil(t.words.at(-1).end + 1);
        const file = await clip(`loose-${name}-${n}`, seconds);
        const meta = { takeLook: { seconds }, transcript: { source: 'Whisper large-v3 on Kaggle', method: 'asr', clock: 'file', words: t.words.map((w) => ({ ...w })) } };
        db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at, meta_json) VALUES (?, 'take_video', ?, ?, ?, 'user_upload', 'owned', '[]', 1, ?, ?, ?)", t.id, file, `recording-${n + 1}.mp4`, `${name}-${n}`, item.id, nowIso(), JSON.stringify(meta));
      }
      addVersion(db, item.id, withDelivery(pkg), { createdBy: 'recording' });
      const draft = getEditorDraft(db, item.id);
      const lines = draft.project.package.takePlan.lines;
      const lineIds = CUT.map((text) => lines.find((l) => l.text === `${text}.`).id);
      commandsEditorDraft(db, item.id, { commands: [{ type: 'lines.decision', lineIds, decision: 'drop' }], by: 'owner', expectedRev: draft.rev });
      return item.id;
    };
    ids.wide = await video('wide', 'Printer ki teen baatein');
    ids.phone = await video('phone', 'Printer ki teen baatein, phone');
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

  for (const [width, height, name] of [[1440, 900, 'wide'], [390, 844, 'phone']]) {
    it(`at ${width}: the slips, Fine as it is, Put it back, one Undo and What changed`, async () => {
      const id = ids[name];
      await openEdit(id, width, height);
      const first = await slips();
      assert.deepEqual(first.map((s) => s.under), [SO, AFTER, SECOND], 'three at a time, the first ones, none at the first line of the second take');
      assert.equal(first[0].text, 'Starts with "इसलिए", but the line before it is cut.');
      assert.equal(first[1].text, 'Starts with "Uske baad", but the line before it is cut.');
      await bring(SO);
      await shoot(`loose-slips-${width}`);
      assert.equal(await evalJs('document.documentElement.scrollWidth <= innerWidth'), true, `${width}: no sideways scroll`);
      const small = await evalJs('[...document.querySelectorAll(".tx .loose .btn")].filter((b) => b.getBoundingClientRect().height < (innerWidth > 640 ? 40 : 44)).length');
      assert.equal(small, 0, `${width}: every button of a slip is tall enough to press`);
      const high = await evalJs('Math.max(...[...document.querySelectorAll(".tx .loose")].map((s) => Math.round(s.getBoundingClientRect().height)))');
      console.log(`${width}px: the tallest slip is ${high} px`);
      assert.ok(high <= (width > 640 ? 56 : 100), `${width}: a slip stays small (${high} px)`);

      // Fine as it is: that slip goes, the next one in the video comes, and the sentence he reads stays where it is.
      await bring(SO);
      const before = await topOf(SO);
      await press(`${lineWith(SO)}.querySelector("[data-loosefine]")`);
      await wait(`!(${lineWith(SO)}).querySelector(".loose")`);
      assert.equal(await topOf(SO), before, `${width}: the page did not move`);
      assert.deepEqual((await slips()).map((s) => s.under), [AFTER, SECOND, THIRD]);
      assert.equal((await draftOf(id)).history.filter((h) => h.applied).length, 1, 'it is no step of the draft');

      // Put it back: the old command of the cut sentence.
      await bring(AFTER);
      const top = await topOf(AFTER);
      await press(`${lineWith(AFTER)}.querySelector("[data-looseback]")`);
      await wait(`!(${lineWith(STOCK)}).classList.contains("dropped") && !(${lineWith(AFTER)}).querySelector(".loose")`);
      await sleep(300);
      const moved = (await topOf(AFTER)) - top;
      console.log(`${width}px: the sentence moved ${moved} px when its line came back`);
      assert.ok(Math.abs(moved) <= 2, `${width}: the sentence stayed in place (${moved} px)`);
      await bring(STOCK);
      await shoot(`loose-back-${width}`);

      await click('#e-chg-open');
      await wait(`${q('#e-changes .chg-open')} !== null`);
      assert.equal(await evalJs(`${q('#e-changes .chg-open .chg-what')}.textContent`), 'Put a sentence back');
      await shoot(`loose-changes-${width}`);
      await press(q('#e-chg-open'));
      await wait(`${q('#e-changes .chg-open')} === null`);

      // One Undo takes it back: cut again (a video with a first edit folds it into a thin row), and its slip with it.
      await click('#e-undo');
      await wait(`!(${lineWith(STOCK)}) && !!(${lineWith(AFTER)}).querySelector(".loose")`);
      assert.deepEqual((await slips()).map((s) => s.under), [AFTER, SECOND, THIRD]);

      // The one he called fine stays away after the page is opened again.
      await openEdit(id, width, height);
      assert.deepEqual((await slips()).map((s) => s.under), [AFTER, SECOND, THIRD]);
      assert.deepEqual(errors, []);
    });
  }
});
