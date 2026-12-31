// "Ask for changes" on the Edit screen, in a real browser (src/media/cdp.js) on a server with a throw-away data folder. A synthetic talking video (no real
// person or name). The wish goes the whole way: the page asks, this test does the worker's part with a made-up answer (never the real AI), the page finds the
// answer by itself. The real buttons are pressed at 1440 and 390 px. Screenshots (JPG) only when ASM_SHOTS_DIR is set.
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
import { JOB_TYPE } from '../src/content/edit-propose/job.js';
import { proposeEdits } from '../src/content/edit-propose/propose.js';
import { claimNext, complete } from '../src/jobs/queue.js';
import { newId, nowIso } from '../src/core/util.js';
import { settingsFor } from './helpers.js';
import { wordsOf } from './editor-ai-pass-helpers.js';
import { answer, fakeSecrets, mockAi } from './edit-propose-job-helpers.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SHOTS = process.env.ASM_SHOTS_DIR ?? '';
const skip = !locateBrowser() ? 'no browser installed' : !locateFfmpeg() ? 'no ffmpeg' : false;
const TALK = wordsOf([
  'Aaj main dikhata hoon ki apne notes se ek achhi si video kaise banti hai.', 'Isme koi mehnga saaman nahi chahiye, aapka phone kaafi hai.',
  'Lambi video se darna nahi hai.', 'Ek baar mein ek hi baat samjhao.', 'Shuru karne ke liye bas ek kagaz chahiye.',
  'Phir apni baat ek line mein likho.', 'Matlab umm apni baat phir ek line mein likh do.', 'Ab usko umm umm saaf saaf bolkar record karo.',
  'Captions mein jo galat speling ho usko theek karo.', 'Jo galti ho usko kaat do.', 'Aakhir mein ek baar poora dekh lo.', 'Aisi aur tips ke liye follow karo.',
].map((s) => [s, 0.6]));
const UMM = TALK.findIndex((w, i) => w.text === 'umm' && TALK[i + 1]?.text === 'umm');
/** What the made-up AI answers: a sentence said twice, two fillers, a spelling, the speed; the last one cuts the first words, which the server never lets it do. */
const ANSWER = [
  { cmd: { type: 'pace.set', speed: 1.03 }, why: 'The talk is calm. A little more speed keeps people watching.' },
  { cmd: { type: 'line.decision', lineId: 'l7', decision: 'drop' }, why: 'The sentence before it says the same.' },
  { cmd: { type: 'take.exclude', takeId: 't1', firstWord: UMM, lastWord: UMM + 1 }, why: 'Two fillers in a row.' },
  { cmd: { type: 'caption.override', cueIndex: 8, text: 'Captions mein jo galat spelling ho usko theek karo.' }, why: 'Spelling is written with two l.' },
  { cmd: { type: 'take.exclude', takeId: 't1', firstWord: 0, lastWord: 1 }, why: 'Start faster.' },
];

describe('v5 Edit: Ask for changes, in the browser', { skip }, () => {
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
  /** A real mouse press on the middle of the element, after it is scrolled into view (`up` px over the middle of the window); it must be the thing under the pointer. */
  const click = async (selector, up = 0) => {
    await wait(`(() => { const e = ${q(selector)}; return !!e && e.getClientRects().length > 0; })()`);
    const box = await evalJs(`(() => { const e = ${q(selector)}; e.scrollIntoView({ block: 'center' }); if (${up}) scrollBy(0, ${up}); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    const hit = await evalJs(`(() => { const e = ${q(selector)}; const h = document.elementFromPoint(${box.x}, ${box.y}); return !h || e.contains(h) || h.contains(e) ? '' : h.outerHTML.slice(0, 120); })()`);
    assert.equal(hit, '', `the press on ${selector} would land on something else`);
    for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: box.x, y: box.y, button: 'left', clickCount: 1 });
  };
  const press = async (key, code) => {
    for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: code });
  };
  const says = (selector, words) => wait(`(${q(selector)}?.innerText ?? "").includes(${JSON.stringify(words)})`);
  const draftOf = (id) => evalJs(`fetch("/api/content/${id}/editor").then((r) => r.json()).then((j) => j.data)`);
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
    const shot = await send('Page.captureScreenshot', { format: 'jpeg', quality: 80 });
    fs.writeFileSync(path.join(SHOTS, `${name}.jpg`), Buffer.from(shot.data, 'base64'));
  };
  const noSideways = async (width) => assert.equal(await evalJs('document.documentElement.scrollWidth <= innerWidth'), true, `${width}: no sideways scroll`);
  /** On a phone: these words stand between the player and the open sheet, so he sees what plays. */
  const inBetween = (words, sheet) => evalJs(`(() => { const box = (e) => e.getBoundingClientRect(); const on = [...document.querySelectorAll(${JSON.stringify(words)})].map(box); const [top, bottom] = [box(document.querySelector('#e-preview')).bottom, box(document.querySelector(${JSON.stringify(sheet)})).top]; return on.length > 0 && on.every((r) => r.top >= top && r.bottom <= bottom) ? '' : JSON.stringify({ top, bottom, on: on.map((r) => [r.top, r.bottom]) }); })()`);
  /** Every black button he can see; a view has one at the most. */
  const blacks = () => evalJs('[...document.querySelectorAll("#view .btn.k")].filter((b) => b.getClientRects().length && getComputedStyle(b).visibility !== "hidden").map((b) => b.innerText)');
  /** The worker's part, in this process: the waiting wish is taken, the made-up AI answers it. Returns the wish. */
  const workerAnswers = async (...items) => {
    const db = openDatabase(path.join(paths.data, 'app.db'));
    try {
      const job = claimNext(db, 'test-worker', 60_000, new Date(), { types: [JOB_TYPE] });
      const { contentId, request, attempt, about } = job.payload;
      complete(db, job.id, await proposeEdits({ db, secrets: fakeSecrets, settings: settingsFor(db), contentId, request, attempt, about, jobId: job.id, aiCall: mockAi(answer(...items)).call }));
      return request;
    } finally { db.close(); }
  };
  const openAsk = async (up = 0) => {
    await click('.emore > summary', up);
    await click('[data-askfor="open"]', up);
    await wait(`${q('#e-ask-text')} !== null`);
  };
  /** The page gets this answer to "where is my proposal": for the states a test server does not get into by itself. */
  const pretend = async (status, body) => {
    const { identifier } = await send('Page.addScriptToEvaluateOnNewDocument', { source: `{ const real = window.fetch; window.fetch = (url, o) => (/\\/editor\\/proposal$/.test(String(url)) && (o?.method ?? 'GET') === 'GET' ? Promise.resolve(new Response(${JSON.stringify(JSON.stringify(body))}, { status: ${status}, headers: { 'content-type': 'application/json' } })) : real(url, o)); }` });
    return () => send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
  };

  before(async () => {
    ensureDataDirs();
    const db = openDatabase(path.join(paths.data, 'app.db'));
    const settings = settingsFor(db, { aiEdit: { proposals: true, ai: 'local' } });
    const seconds = Math.ceil(TALK.at(-1).end + 1);
    const file = path.join(paths.uploads, 'edit-ask.mp4');
    await ffmpeg(['-y', '-v', 'error', '-f', 'lavfi', '-i', `testsrc2=s=180x320:r=10:d=${seconds}`, '-f', 'lavfi', '-i', `sine=frequency=220:sample_rate=16000:d=${seconds}`, '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '38', '-c:a', 'aac', '-b:a', '24k', '-shortest', file]);
    const video = (title) => {
      const { contentId } = createRecording(db, settings, { title, language: 'hinglish' });
      const meta = { takeLook: { seconds }, transcript: { source: 'Whisper large-v3 on Kaggle', method: 'asr', clock: 'file', words: TALK.map((w) => ({ ...w })) } };
      db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at, meta_json) VALUES (?, 'take_video', ?, 'recording.mp4', 'x', 'user_upload', 'owned', '[]', 1, ?, ?, ?)", newId('ast'), file, contentId, nowIso(), JSON.stringify(meta));
      startRecordingEdit(db, contentId);
      return contentId;
    };
    ids.wide = video('Notes se video kaise banayein');
    ids.phone = video('Ek aur recording');
    ids.states = video('Teesri recording');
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
    it(`at ${width}: he asks, leaves, comes back to the list, hears a place, takes three, and one Undo takes them back`, async () => {
      const id = ids[name];
      await openEdit(id, width, height);
      await openAsk();
      await says('#e-ask', 'The AI on this computer reads your words. Nothing is sent.');
      assert.deepEqual(await blacks(), ['Ask'], 'the one black button is the panel\'s');
      await noSideways(width);
      await shoot(`ask-form-${width}`);

      await evalJs(`(() => { const t = ${q('#e-ask-text')}; t.focus(); t.value = 'jo baat do baar boli hai wo hata do'; t.dispatchEvent(new Event('input', { bubbles: true })); })()`);
      await click('[data-askfor="send"]');
      await says('#e-ask', 'Looking through your words');
      await says('#e-ask', 'You asked: jo baat do baar boli hai wo hata do');
      await shoot(`ask-wait-${width}`);
      await click('[data-askfor="close"]');
      await says('#e-askline', 'Looking through your words');
      await shoot(`ask-wait-closed-${width}`);

      // he leaves; the answer comes while the page is away
      await send('Page.navigate', { url: 'about:blank' });
      assert.equal(await workerAnswers(...ANSWER), 'jo baat do baar boli hai wo hata do');
      await openEdit(id, width, height);
      await says('#e-askline', '4 changes wait for your yes.');
      await shoot(`ask-ready-closed-${width}`);
      const before = await draftOf(id);
      await click('[data-askfor="show"]');
      await wait(`${q('.afc-list')} !== null`);
      const rows = await evalJs('[...document.querySelectorAll(".afc-item")].map((li) => ({ what: li.querySelector(".afc-what").textContent, on: li.querySelector("input").checked, when: li.querySelector(".afc-when").textContent }))');
      assert.deepEqual(rows.map((r) => r.what), ['Leave out this sentence', 'Cut these words', 'Correct the caption', 'Play the whole video faster']);
      assert.deepEqual(rows.map((r) => r.on), [true, true, false, true], 'only he can hear whether a caption is wrong');
      const times = rows.slice(0, 3).map((r) => r.when);
      assert.deepEqual([...times].sort(), times, 'in the order of the video, what is about all of it at the end');
      assert.deepEqual(await blacks(), ['Do these 3']);
      assert.ok((await evalJs('[...document.querySelectorAll("#e-ask button, #e-ask label")].filter((b) => b.getClientRects().length).map((b) => Math.round(b.getBoundingClientRect().height))')).every((h) => h >= (width < 640 ? 44 : 40)), 'every target is large enough');
      await noSideways(width);
      await shoot(`ask-list-${width}`);

      // he hears a place: the words that go stand marked, and it plays under his video
      const item = rows.findIndex((r) => r.what === 'Leave out this sentence');
      const play = `.afc-item:nth-child(${item + 1}) [data-askfor^="play:"]`;
      await click(play);
      await wait('document.querySelector(".afc-item.on") !== null && [...document.querySelectorAll("#view video")].some((v) => !v.paused)');
      if (width < 640) assert.equal(await inBetween('.tx .w.sel', '#e-ask .fxp'), '', 'what plays is in sight');
      await shoot(`ask-play-${width}`);
      await click('.afc-item.on [data-askfor^="play:"]');
      await wait('document.querySelector(".afc-item.on") === null');

      await click('[data-askfor="do"]');
      await says('#e-ask', '3 changes are made. One Undo takes them back.');
      const now = await draftOf(id);
      assert.equal(now.rev, before.rev + 1, 'three changes, one step');
      assert.equal(now.project.package.takePlan.lines.find((l) => l.text.startsWith('Matlab')).status, 'dropped');
      assert.equal(await evalJs(`[...document.querySelectorAll('.w.cut')].map((w) => Number(w.dataset.w)).filter((w) => w === ${UMM} || w === ${UMM + 1}).length`), 2, 'the cut words stand struck in the text');
      const seen = await evalJs('(() => { const [say, box] = [".afc-done", "#e-ask .fxp"].map((s) => document.querySelector(s).getBoundingClientRect()); return say.top >= box.top && say.bottom <= Math.min(box.bottom, innerHeight); })()');
      assert.equal(seen, true, 'what happened is in sight, not above the form');
      await shoot(`ask-done-${width}`);
      await noSideways(width);

      // he writes his next wish; what is said above the box goes with Undo, his words and the keyboard stay
      await evalJs(`(() => { window.box = ${q('#e-ask-text')}; window.box.focus(); })()`);
      await send('Input.insertText', { text: 'music thoda kam karo' });
      await click('#e-ask [data-askfor="undo"]');
      await wait(`fetch("/api/content/${id}/editor").then((r) => r.json()).then((j) => j.data.project.package.takePlan.lines.every((l) => l.status !== "dropped"))`);
      assert.equal(await evalJs('document.querySelectorAll(".w.cut").length'), 0, 'one Undo took all of them back');
      await wait(`${q('.afc-done')} === null`);
      assert.deepEqual(await evalJs(`[${q('#e-ask-text')} === window.box, window.box.value, document.activeElement?.closest('#e-ask') !== null]`), [true, 'music thoda kam karo', true]);
      await evalJs(`(() => { window.box.value = ''; window.box.dispatchEvent(new Event('input', { bubbles: true })); })()`);
      await click('[data-askfor="send"]');
      await says('#e-ask', '3 letters or more');
      await evalJs('window.box.focus()');
      await send('Input.insertText', { text: 'captions bade karo' });
      await click(`[data-w="${await evalJs('document.querySelectorAll(".ln:not(.dropped) button.w")[8].dataset.w')}"]`);
      await wait('document.querySelectorAll(".w.cut").length > 0 && document.querySelector(".saved")?.innerText.includes("Saved in your draft")');
      assert.deepEqual(await evalJs(`[${q('#e-ask-text')} === window.box, window.box.value]`), [true, 'captions bade karo'], 'a cut in between takes nothing from the box');
      assert.deepEqual(errors, []);
    });
  }

  for (const [width, height, name] of [[1440, 900, 'wide'], [390, 844, 'phone']]) {
    it(`at ${width}: a part from one sentence to another plays alone, and what changed is one press away`, async () => {
      const playing = '[...document.querySelectorAll("#view video")].some((v) => !v.paused)';
      const inSight = (selector) => evalJs(`(() => { const r = ${q(selector)}?.getBoundingClientRect(); return !!r && r.height > 0 && r.top >= 0 && r.bottom <= innerHeight; })()`);
      const word = (line, n) => evalJs(`Number([...document.querySelectorAll(".ln:not(.retake):not(.dropped)")][${line}].querySelectorAll("button.w")[${n}].dataset.w)`);
      await openEdit(ids[name], width, height);
      const { rev } = await draftOf(ids[name]);
      await shoot(`first-view-${width}`);
      await click('[data-part="pick"]');
      await says('#e-part', 'Press the first sentence of the part.');
      await shoot(`part-first-${width}`);
      const [first, last] = [await word(3, 2), await word(5, 1)];
      await evalJs(`(() => { const top = (w) => document.querySelector('[data-w="' + w + '"]').getBoundingClientRect().top; window.apart = new Set(); const look = () => { window.apart.add(Math.round(top(${last}) - top(${first}))); if (document.querySelector('.epart-say')) requestAnimationFrame(look); }; look(); })()`);
      await click(`[data-w="${first}"]`);
      await says('#e-part', 'Now press the last sentence.');
      assert.equal(await inSight('#e-part .epart-say'), true, 'what to do next is in sight while the text scrolls');
      await sleep(150);
      assert.equal(await evalJs('window.apart.size'), 1, 'the first press moves nothing under it, not for one frame: the second press lands where he aims');
      await click(`[data-w="${last}"]`);
      await says('#e-part', 'Play this part');
      assert.equal(await evalJs('document.activeElement?.dataset?.part'), 'play');
      assert.equal(await inSight('[data-part="play"]'), true);
      await noSideways(width);
      await shoot(`part-chosen-${width}`);
      await click('[data-part="play"]');
      await wait(playing);
      await says('#e-part', 'Stop');
      await shoot(`part-plays-${width}`);
      await click('[data-part="play"]');
      await wait(`!(${playing})`);
      await click('[data-part="clear"]');
      assert.equal((await draftOf(ids[name])).rev, rev, 'nothing was cut by these presses');

      // a change of his: at once one press plays it, and so does its line in What changed
      const changed = await word(4, 1);
      await click(`[data-w="${changed}"]`);
      await wait('document.querySelector(".saved")?.innerText.includes("Saved in your draft") && document.querySelector(\'[data-part="changed"]\') !== null');
      assert.equal(await inSight('[data-part="changed"]'), true);
      await noSideways(width);
      await shoot(`changed-play-${width}`);
      await click('[data-part="changed"]');
      await wait(playing);
      await wait(`!(${playing})`, 8000); // that place only: about two seconds
      await click('#e-chg-open');
      await click('.chg-play');
      await wait(`${playing} && document.querySelector(".chg-play")?.textContent === "Stop"`);
      if (width < 640) assert.equal(await inBetween(`.tx [data-w="${changed}"]`, '#e-changes .fxp'), '', 'the place that plays is in sight');
      await shoot(`changed-list-${width}`);
      await noSideways(width);
      await wait(`!(${playing}) && document.querySelector(".chg-play")?.textContent === "Play"`, 8000);
      assert.deepEqual(errors, []);
    });
  }

  it('on a phone the link of a web page takes the whole sheet, with its way back at the top', async () => {
    await openEdit(ids.phone, 390, 844);
    await click('.ln[data-line="2"] [data-goline]');
    await shoot('dock-390');
    await click('.edock [data-ov-open^="line"]');
    await click('#e-ov [data-ov-do="web"]');
    await wait(`${q('#ov-weblink')} !== null`);
    const sheet = await evalJs('(() => { const r = document.querySelector("#e-ov .fxp").getBoundingClientRect(); return [Math.round(r.top), Math.round(r.bottom)]; })()');
    assert.deepEqual(sheet, [0, 844]);
    await noSideways(390);
    await shoot('web-form-390');
    await click('#e-ov .fxp-back');
    await wait(`${q('#ov-weblink')} === null && document.querySelector("#e-ov .ov-files").getClientRects().length > 0`);
    await shoot('web-back-390');
    assert.deepEqual(errors, []);
  });

  for (const [width, height, name] of [[1440, 900, 'wide'], [390, 844, 'phone']]) {
    it(`at ${width}: "Show over these words" puts Ask for changes away, and Ask for changes puts it away; one black button at a time`, async () => {
      await openEdit(ids[name], width, height);
      await openAsk();
      const free = width < 640 ? 55 : 0; // on a phone his text is seen between the player and the panel
      await click('.ln[data-line="2"] [data-goline]', free);
      await click('.edock [data-ov-open^="line"]', free);
      await wait(`${q('#e-ov .fxp')} !== null && ${q('#e-ask .fxp')} === null`);
      assert.ok((await blacks()).length <= 1, String(await blacks()));
      await noSideways(width);
      if (width > 1100) assert.ok(await evalJs('document.querySelector("#e-tline").getBoundingClientRect().top - document.querySelector(".tx").getBoundingClientRect().bottom < 40'), 'the timeline stands right under the words, however long the panel beside them is');
      await shoot(`over-${width}`);
      await openAsk(free);
      await wait(`${q('#e-ov .fxp')} === null`);
      assert.deepEqual(await blacks(), ['Ask']);
      assert.deepEqual(errors, []);
    });
  }

  it('none of these, an answer that got old, and the finished answer that finds him in the page', async () => {
    const id = ids.states;
    await openEdit(id, 1280, 800);
    await openAsk();
    await click('[data-askfor="wish:twice"]');
    assert.equal(await evalJs(`${q('#e-ask-text')}.value`), 'Cut what I say twice');
    await click('[data-askfor="send"]');
    await says('#e-ask', 'Looking through your words');
    await workerAnswers(...ANSWER);
    await wait(`${q('.afc-list')} !== null`);
    await shoot('ask-list-1280');
    await noSideways(1280);
    await click('[data-askfor="none"]');
    await says('#e-ask', 'None of them was used. Your video is as it was.');
    await shoot('ask-none-1280');

    // the same wish again, and this time he cuts a word before he looks at the list
    await click('[data-askfor="wish:twice"]');
    await click('[data-askfor="send"]');
    await says('#e-ask', 'Looking through your words');
    await workerAnswers(...ANSWER);
    await wait(`${q('.afc-list')} !== null`);
    await click('[data-askfor="close"]');
    await click('.ln:nth-of-type(1) button.w:nth-of-type(6), button.w[data-w="5"]');
    await wait('document.querySelector(".saved")?.innerText.includes("Saved in your draft")');
    await says('#e-askline', 'Your video changed, so the answer does not fit any more.');
    await shoot('ask-stale-closed-1280');
    await openAsk();
    await says('#e-ask', 'does not fit any more. Ask again.');
    await shoot('ask-stale-1280');
    await click('[data-askfor="close"]');
    await wait(`${q('#e-askline')}.innerText === ''`); // he has seen it
    assert.deepEqual(errors, []);
  });

  it('switched off: the switch stands in the panel; one press, and he writes; without a key it shows the way to the key', async () => {
    const set = (aiEdit) => { const db = openDatabase(path.join(paths.data, 'app.db')); try { return settingsFor(db, aiEdit && { aiEdit }).aiEdit; } finally { db.close(); } };
    const openPanel = async (width, height) => {
      await openEdit(ids.phone, width, height);
      await click('.emore > summary');
      await click('[data-askfor="open"]');
      await wait(`${q('#e-ask h2')} !== null`);
      await sleep(300);
    };
    const inWindow = (selector) => evalJs(`(() => { const r = ${q(selector)}.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; })()`);
    try {
      for (const [width, height] of [[1280, 580], [1440, 900], [390, 844]]) {
        set({ proposals: false, ai: 'local' });
        await openPanel(width, height);
        await shoot(`ask-switch-off-${width}`);
        await says('#e-ask', 'You write what should be different and get a list of changes to tick. The AI on this computer reads your words, nothing is sent.');
        assert.deepEqual(await blacks(), ['Turn it on'], 'one black button');
        assert.equal(await inWindow('[data-askfor="on"]'), true, `${width}: the switch is in sight`);
        await noSideways(width);
        const there = await evalJs(`(() => { const r = ${q('[data-askfor="on"]')}.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`); // pressed where it stands: the test does not move the page
        for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, ...there, button: 'left', clickCount: 1 });
        await wait("document.activeElement?.id === 'e-ask-text'");
        await sleep(600);
        await shoot(`ask-switch-on-${width}`);
        assert.equal(set().proposals, true, 'the setting itself is changed');
        await says('#e-ask', 'It is on now. You can turn it off in Settings.');
        assert.equal(await inWindow('#e-ask-text') && await inWindow('[data-askfor="send"]'), true, `${width}: the box and its button are in sight`);
        if (width === 1280) assert.ok(Math.abs(await evalJs(`${q('#e-ask')}.getBoundingClientRect().top`) - 14) <= 1, 'in the low window the panel, now longer, comes up as when it is opened');
        await noSideways(width);
      }
      set({ proposals: false, ai: 'free' }); // the free AI of Google, and this test app has no key
      await openPanel(1280, 580);
      await shoot('ask-switch-nokey-1280');
      await says('#e-ask', 'It needs a free Gemini key, and none is saved.');
      assert.equal(await evalJs(`${q('#e-ask a[href^="#/settings/accounts?field=gemini_api_key"]')} !== null && ${q('[data-askfor="on"]')} === null`), true);
    } finally { set({ proposals: true, ai: 'local' }); }
    assert.deepEqual(errors, []);
  });

  const data = (d) => ({ ok: true, data: { reader: 'google', canWrite: true, status: 'none', ...d }, error: null });
  const none = { baseVersionId: 'v', draftRev: null, request: 'x', items: [], skipped: [], reply: '', by: 'ai', model: 'm', truncated: false };
  for (const [name, status, body, words, has] of [
    ['off', 404, { ok: false, data: null, error: { code: 'suggest_not_enabled', message: 'Off' } }, 'The AI on this computer reads your words, nothing is sent.', '[data-askfor="on"]'],
    ['nokey', 200, data({ reader: 'noKey' }), 'It needs a free Gemini key, and none is saved.', 'a[href^="#/settings/accounts?field=gemini_api_key"]'],
    ['unknown', 200, data({ reader: 'unknown' }), 'the free AI cannot suggest changes here.', '#e-ask-title'],
    ['google', 200, data({}), "matching captions, and a caption you typed for a sentence that still matches, never the picture or the sound.", '#e-ask-text'],
    ['phone', 200, data({ canWrite: false }), 'Asking works on the laptop, not on the phone.', '#e-ask-title'],
    ['failed', 200, data({ id: 'job_x', status: 'failed', request: 'Cut what I say twice', error: 'The free AI limit is reached' }), 'There is no answer.', '#e-ask-text'],
    ['empty', 200, data({ id: 'job_x', status: 'succeeded', state: 'ready', request: 'Cut what I say twice', proposal: none }), 'No change was found for this.', '#e-ask-text'],
  ]) {
    it(`the state "${name}" says what is so and what he can do, at 1280 and 390`, async () => {
      await openEdit(ids.phone, 1280, 800);
      const { rev } = await draftOf(ids.phone);
      const end = await pretend(status, body.data?.proposal ? data({ ...body.data, proposal: { ...body.data.proposal, draftRev: rev } }) : body);
      try {
        for (const [width, height] of [[1280, 800], [390, 844]]) {
          await openEdit(ids.phone, width, height);
          await click('.emore > summary');
          await click('[data-askfor="open"]');
          await says('#e-ask', words);
          assert.equal(await evalJs(`${q(`#e-ask ${has}`)} !== null`), true, has);
          assert.equal(await evalJs('[...document.querySelectorAll("#e-ask button")].every((b) => !b.disabled)'), true, 'no dead button');
          await noSideways(width);
          await shoot(`ask-${name}-${width}`);
        }
      } finally { await end(); }
      assert.deepEqual(errors, []);
    });
  }
});
