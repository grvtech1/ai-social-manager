// "Edit your recording" in a real browser at the size of his window (1280 x 580): from Home, with videos he filmed, to the Edit screen that waits for
// his words; and the same part on Record, Takes and Edit. The server, the uploads and the files are real, the videos are made up. No worker runs and
// nothing leaves this machine (ASM_NO_WORKER, ASM_OFFLINE); the two saved keys are made-up words, so that the page says what it says on his laptop:
// the sound goes to Kaggle, the words to Google. The tests share one data folder: each counts from the videos that are there when it starts.
// With ASM_SHOTS_DIR set every state is a picture at 1280 x 580, 1440 x 900 and 390.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ensureDataDirs, paths } from '../src/config.js';
import { createSecretStore } from '../src/core/secrets.js';
import { updateSettings } from '../src/core/settings.js';
import { openDatabase } from '../src/db/database.js';
import { ffmpeg, locateFfmpeg } from '../src/media/ffmpeg.js';
import { addVersion, createContentItem } from '../src/content/store.js';
import { getIdea } from '../src/research/ideas.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { settingsFor } from './helpers.js';
import { openBrowser } from './v5-cdp-page.mjs';
import { answer, click, count, errorJson, intercept, rectOf, rewrite, skip as noBrowser, sleep, textOf, type } from './v5-ui3-browser-kit.mjs';

const skip = noBrowser || (!locateFfmpeg() ? 'no ffmpeg installed' : false);
const LOW = [1280, 580];
const SIZES = Object.freeze({ '1280x580': LOW, '1440x900': [1440, 900], 390: [390, 844], '1366x650': [1366, 650] });
const THREE = Object.freeze(['1280x580', '1440x900', '390']);
const ALL = Object.freeze([...THREE, '1366x650']);
const fault = () => errorJson(500, 'internal_error', 'Unexpected error. See the job history or logs for details.'); // what the server says when it does not know
const CHOOSE = '[data-focus="choose"]';
const GO = '[data-focus="go"]';
const DRAWN = Object.freeze({ first: 'VID_20261222_1015.mp4', second: 'IMG_0043.mov', third: 'VID_20261222_1022.mp4' }); // in the order they were filmed

// ---- the videos: a wall, a ledge and a pot with leaves; the file's own date is when it was filmed ----
async function film(name, { seconds, wall, minute, codec = ['-c:v', 'libx264', '-preset', 'ultrafast'] }) {
  const file = path.join(paths.data, 'filmed', name);
  const drawn = ['drawbox=x=0:y=360:w=270:h=120:color=0x9C7A52:t=fill', 'drawbox=x=92:y=270:w=86:h=92:color=0xB0603A:t=fill', 'drawbox=x=112:y=190:w=16:h=80:color=0x4F6B3A:t=fill',
    'drawbox=x=72:y=196:w=52:h=26:color=0x5F7F45:t=fill', 'drawbox=x=128:y=168:w=58:h=28:color=0x6E9150:t=fill'].join(',');
  await ffmpeg(['-y', '-f', 'lavfi', '-i', `color=c=${wall}:s=270x480:r=10:d=${seconds}`, '-f', 'lavfi', '-i', `sine=frequency=180:duration=${seconds}`, '-vf', drawn,
    ...codec, '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', file], { timeoutMs: 120_000 });
  const at = new Date(2026, 11, 22, 10, minute);
  fs.utimesSync(file, at, at);
  return file;
}

async function setUp(t) {
  ensureDataDirs();
  fs.mkdirSync(path.join(paths.data, 'filmed'), { recursive: true });
  const db = openDatabase(paths.db);
  const keys = createSecretStore({ dir: paths.secrets, log: null });
  for (const name of ['kaggle_api_token', 'gemini_api_key']) await keys.set(name, 'made up for this test');
  updateSettings(db, { cloud: { enabled: true } }, 'test');
  const first = await film(DRAWN.first, { seconds: 3, wall: '0xD9C7A3', minute: 15 });
  const second = await film(DRAWN.second, { seconds: 2, wall: '0xBFD0C4', minute: 19 });
  const third = await film(DRAWN.third, { seconds: 5, wall: '0xD8BFB0', minute: 22 });
  const { startW32Server } = await import('./v5-w32-server-helper.mjs');
  const server = await startW32Server(t);
  assert.notEqual(new URL(server.base).port, '8787', 'never the live app');
  const page = await openBrowser(t, server);
  t.after(() => { try { db.close(); } catch { /* already closed */ } });
  await setSize(page, LOW);
  return { page, db, first, second, third };
}

// ---- looking ----
const setSize = (page, [width, height]) => page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });

/** One state at the three sizes, from the top of the page: nothing runs out sideways, no error, no inline style; a picture of each. It ends at the size of his window. */
async function look(page, name, sizes = THREE) {
  for (const size of sizes) {
    await setSize(page, SIZES[size]);
    await page.evalJs('window.scrollTo(0, 0); new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))');
    await page.guards(SIZES[size][0]);
    assert.deepEqual(await page.evalJs('[...document.querySelectorAll("#view .btn")].filter((b) => b.getClientRects().length && b.scrollWidth > b.clientWidth + 1).map((b) => b.innerText.trim())'), [], `${name} ${size}: words that run out of their button`);
    if (!process.env.ASM_SHOTS_DIR) continue;
    fs.mkdirSync(process.env.ASM_SHOTS_DIR, { recursive: true });
    const image = await page.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: !['1280x580', '1366x650'].includes(size) });
    fs.writeFileSync(path.join(process.env.ASM_SHOTS_DIR, `${name}-${size}.png`), Buffer.from(image.data, 'base64'));
  }
  await setSize(page, LOW);
}
/** The ones of these that do not stand whole in his window before he scrolls. */
const outOfView = (page, selectors) => page.evalJs(`(() => { window.scrollTo(0, 0); return ${JSON.stringify(selectors)}.filter((s) => { const r = document.querySelector(s)?.getBoundingClientRect(); return !r || !r.width || r.top < 0 || r.bottom > window.innerHeight; }); })()`);
const rows = (page) => page.evalJs('[...document.querySelectorAll(".add-row")].map((r) => [r.querySelector(".add-name").textContent, r.dataset.state])');
const blacks = (page) => page.evalJs('[...document.querySelectorAll("#view .btn.k")].filter((b) => b.getClientRects().length).map((b) => b.innerText.trim())');
const hash = (page) => page.evalJs('location.hash');

// ---- his hands ----
const setFiles = async (page, press, files) => {
  await page.send('Page.setInterceptFileChooserDialog', { enabled: true });
  const opened = new Promise((resolve) => { const stop = page.on('Page.fileChooserOpened', (p) => { stop(); resolve(p); }); });
  await press();
  const { backendNodeId } = await opened;
  await page.send('DOM.setFileInputFiles', { files, backendNodeId });
};
const choose = async (page, files) => {
  const had = await count(page, '.add-row');
  await setFiles(page, () => click(page, CHOOSE), files);
  await page.wait(`document.querySelectorAll('.add-row').length === ${had + files.length}`);
};
const tick = async (page) => { await click(page, '.add-tick'); await page.wait('document.querySelector("[name=consent]").checked'); };
/** Tab, Tab, Tab ... to this control, as someone without a mouse. */
async function tabTo(page, selector) {
  for (let i = 0; i < 60; i += 1) {
    if (await page.evalJs(`document.activeElement?.matches(${JSON.stringify(selector)}) === true`)) return;
    await page.key('Tab', 'Tab', 9);
  }
  assert.fail(`the keyboard never reaches ${selector}`);
}
const enter = (page) => page.key('Enter', 'Enter', 13);
const open = (page) => page.go('#/recording', `document.querySelector('${CHOOSE}') !== null`);
const toEdit = (page) => page.wait('location.hash.startsWith("#/edit/")', 60_000);
const uploads = (page) => page.calls.filter(([method, url]) => method === 'POST' && new URL(url).pathname === '/api/assets').length;
const holdUploads = (page) => intercept(page, '*/api/assets*', (r) => (r.method === 'POST' ? 'hold' : null));
const saveSetting = (page, settings) => page.evalJs(`import('/v2/core/dom.js').then(({ api }) => api('PUT', '/api/settings', ${JSON.stringify(settings)})).then(() => true)`);

const videos = (db) => db.all('SELECT id, title FROM content_items ORDER BY created_at, rowid');
const takesOf = (db, id) => db.all("SELECT original_name AS name FROM assets WHERE content_id = ? AND kind = 'take_video' ORDER BY created_at, rowid", id).map((r) => r.name);
/** How many seconds from now the app writes down the words of this video's takes. */
const startsIn = (db, id) => {
  const jobs = db.all("SELECT payload_json AS payload, run_after AS at FROM jobs WHERE type = 'takes.transcribe' ORDER BY rowid").filter((j) => JSON.parse(j.payload).contentId === id);
  assert.equal(jobs.length, 1, 'one run, not two');
  return Math.round((Date.parse(jobs[0].at) - Date.now()) / 1000);
};

test('from Home to Edit with three videos: dropped in any order, one press, and the app starts at once', { skip, timeout: 420_000 }, async (t) => {
  const { page, db, first, second, third } = await setUp(t);
  const notes = path.join(paths.data, 'filmed', 'notes.txt');
  fs.writeFileSync(notes, 'not a video');

  // Home with nothing in the app: the topic box and the way for what he filmed stand side by side, both in his window.
  await page.go('#/home', 'document.querySelector(".first .filmed a") !== null');
  assert.deepEqual(await outOfView(page, ['#topic', '#prompt button[type="submit"]', '.filmed h2', '.filmed a']), []);
  const [box, sheet] = [await rectOf(page, '#prompt'), await rectOf(page, '.filmed')];
  assert.ok(sheet.x > box.x + box.w, 'beside the box, not under it');
  await look(page, 'home-no-videos', ALL);
  await page.go('#/videos', 'document.querySelector(\'.board-state a[href="#/recording"]\') !== null');
  await look(page, 'videos-none');

  await page.go('#/home', 'document.querySelector(".first .filmed a") !== null');
  await click(page, '.filmed a');
  await page.wait(`document.querySelector('${CHOOSE}') !== null`);
  assert.equal(await hash(page), '#/recording');
  assert.deepEqual(await blacks(page), ['Choose videos'], 'one black button: the first step');
  assert.deepEqual(await outOfView(page, ['h1', CHOOSE, '[name="about"]', '.add-tick', '#add-sends', GO]), []);
  await look(page, 'page-empty');

  // He drops them on the page, the last one first and a text file among them.
  const at = await rectOf(page, '.add-empty');
  const drag = (kind) => page.send('Input.dispatchDragEvent', { type: kind, x: at.x + 40, y: at.y + 40, data: { items: [], files: [third, notes, first, second], dragOperationsMask: 1 } });
  await drag('dragEnter');
  await drag('dragOver');
  await page.wait('document.querySelector(".add.dropping") !== null');
  await look(page, 'page-drop', ['1280x580']);
  await drag('drop');
  await page.wait('document.querySelectorAll(".add-still img").length === 3');
  assert.deepEqual((await rows(page)).map(([name]) => name), [DRAWN.first, DRAWN.second, DRAWN.third], 'in the order he filmed them');
  assert.equal(await textOf(page, '#add-h'), '3 videos, 0:10 long');
  assert.match(await textOf(page, '.add-left'), /notes\.txt is not an MP4, MOV or WEBM video\./);
  assert.deepEqual(await blacks(page), ['Start my edit']);
  await look(page, 'page-wrong-file');
  await click(page, '[data-add="seen"]');
  assert.deepEqual(await outOfView(page, ['h1', '#add-h', '.add-rows', '[name="about"]', '.add-tick', '#add-sends', GO]), [], 'three files chosen: all he must read and press is in the first view');
  assert.match(await textOf(page, '#add-sends'), /Kaggle[\s\S]*Google/);
  await look(page, 'page-three', ALL);

  // Without the tick nothing goes, and the page says so beside the button.
  await click(page, GO);
  assert.equal(await textOf(page, '.add-beside.bad'), 'Tick the box first.');
  assert.equal(videos(db).length, 0, 'looking and choosing make nothing');
  await click(page, '[name="about"]');
  await type(page, 'Plants on a hot balcony');
  await tick(page);

  // Two quick presses are one start. The files go one after the other.
  const net = await holdUploads(page);
  await click(page, GO);
  await click(page, GO);
  await page.wait(`document.querySelector('${GO}').innerText.includes('Saving 1 of 3')`);
  assert.deepEqual((await rows(page)).map(([, state]) => state), ['sending', 'ready', 'ready']);
  await look(page, 'page-saving');
  await net.off();
  await toEdit(page);
  const [made] = videos(db);
  assert.equal(videos(db).length, 1);
  assert.equal(made.title, 'Plants on a hot balcony');
  assert.equal(await hash(page), `#/edit/${made.id}`);
  assert.deepEqual(takesOf(db, made.id), [DRAWN.first, DRAWN.second, DRAWN.third]);
  assert.equal(uploads(page), 3);
  assert.equal(page.calls.filter(([method, url]) => method === 'POST' && url.endsWith('/api/recordings')).length, 1);
  assert.ok(startsIn(db, made.id) <= 0, 'it does not wait two minutes for more files');
  await page.wait('document.querySelector("#e-state")?.innerText.includes("Finding your words starts when the app is free")');
  await look(page, 'edit-waits-soon');

  // Now the app has a video: the way is one line at the topic box, and it is in his window.
  await page.go('#/home', 'document.querySelector(".hnow") !== null && document.querySelector(".filmed-line a") !== null && document.querySelector(".first") === null');
  assert.deepEqual(await outOfView(page, ['#filmed-slot .filmed-line a']), []);
  await look(page, 'home-with-videos');
  await page.go('#/videos', 'document.querySelector(\'.labels a[href="#/recording"]\') !== null');
  await look(page, 'videos-some');
});

test('with the keyboard only; one file fails once, is tried again and comes last', { skip, timeout: 420_000 }, async (t) => {
  const { page, db, first, second, third } = await setUp(t);
  const had = videos(db).length;
  await open(page);
  await tabTo(page, CHOOSE);
  await setFiles(page, () => enter(page), [first, second, third]);
  await page.wait('document.querySelectorAll(".add-row").length === 3');
  await tabTo(page, '[name="about"]');
  await type(page, 'Three takes');
  await tabTo(page, '[name="consent"]');
  await page.key(' ', 'Space', 32);
  await tabTo(page, GO);
  let sent = 0;
  const net = await intercept(page, '*/api/assets*', (r) => { if (r.method !== 'POST') return null; sent += 1; return sent === 2 ? fault() : null; });
  await enter(page);
  await page.wait('document.querySelector(".add-note") !== null', 60_000);
  assert.deepEqual((await rows(page)).map(([, state]) => state), ['saved', 'failed', 'saved'], 'the others went on');
  assert.match(await textOf(page, '.add-why'), /^Not saved: something went wrong in the app\.$/);
  assert.match(await textOf(page, '.add-note'), /^Saved: 2 of 3\. Try the other one again, or leave it out\.$/);
  assert.deepEqual(await outOfView(page, ['.add-note', GO, '[data-add="again"]']), []);
  await look(page, 'page-one-failed');
  await tabTo(page, '[data-add="again"]');
  await enter(page);
  await toEdit(page);
  await net.off();
  const made = videos(db).at(-1);
  assert.equal(videos(db).length, had + 1);
  assert.deepEqual([made.title, takesOf(db, made.id)], ['Three takes', [DRAWN.first, DRAWN.third, DRAWN.second]]);
});

test('a changed setting stops the list; leaving asks; when nothing could be saved nothing is left behind', { skip, timeout: 420_000 }, async (t) => {
  const { page, db, first, second, third } = await setUp(t);
  const had = videos(db).length;

  // Every file is refused: the reasons stand there and no video of his is made.
  await open(page);
  await choose(page, [first, second, third]);
  await tick(page);
  const down = await intercept(page, '*/api/assets*', (r) => (r.method === 'POST' ? fault() : null));
  await click(page, GO);
  await page.wait('document.querySelector(".add-note") !== null', 60_000);
  assert.equal(await textOf(page, '.add-note'), 'Nothing was saved. The reason stands beside each video.');
  assert.equal(videos(db).length, had);
  await look(page, 'page-none-saved');
  await down.off();

  // He goes away while they are on their way: he is asked, Esc stays, and Leave stops them and takes the empty video back.
  await open(page);
  await choose(page, [first, second, third]);
  await tick(page);
  let net = await holdUploads(page);
  await click(page, GO);
  await page.wait('document.querySelector(\'.add-row[data-state="sending"]\') !== null');
  const away = async () => { await page.evalJs('location.hash = "#/home"'); await page.wait('document.querySelector("#add-part dialog[open]") !== null'); };
  await away();
  assert.match(await textOf(page, '#add-part dialog'), /3 videos are not saved yet\. If you leave now, they are not added\./);
  await look(page, 'page-leave');
  await page.key('Escape', 'Escape', 27);
  await page.wait('document.querySelector("#add-part dialog") === null && location.hash === "#/recording"');
  assert.equal((await rows(page))[0][1], 'sending', 'still on its way');
  await away();
  await answer(page, '[data-add="leave"]');
  await page.wait('location.hash === "#/home" && document.querySelector("#add-part") === null');
  await net.off();
  for (let i = 0; i < 50 && videos(db).length > had; i += 1) await sleep(200);
  assert.equal(videos(db).length, had, 'nothing that looks like a video of his');

  // A setting changes after the first file: nothing more goes before he has read the new note and pressed again.
  await open(page);
  await choose(page, [first, second, third]);
  await tick(page);
  let sent = 0;
  net = await intercept(page, '*/api/assets*', (r) => { if (r.method !== 'POST') return null; sent += 1; return sent === 2 ? 'hold' : null; });
  await click(page, GO);
  for (let i = 0; i < 100 && !net.held.length; i += 1) await sleep(100);
  await saveSetting(page, { cloud: { enabled: false } });
  await net.off();
  await page.wait('document.querySelector(".add-note") !== null', 60_000);
  assert.deepEqual((await rows(page)).map(([, state]) => state), ['saved', 'ready', 'ready']);
  assert.match(await textOf(page, '.add-note'), /^A setting changed, so nothing more was sent\./);
  assert.match(await textOf(page, '#add-sends'), /^The sound is not sent to find your words[\s\S]*the Kaggle switch in Settings\.$/, 'and where he can change that');
  assert.equal(await textOf(page, GO), 'Save 2 videos', 'no edit starts by itself now, so the button does not say it');
  assert.deepEqual(await outOfView(page, ['.add-rows', '.add-tick', '.add-note', GO]), [], 'what he must read and press now');
  assert.equal(await page.evalJs('document.querySelector("[name=consent]").checked'), false, 'his tick was for the old note');
  await look(page, 'page-setting-changed');
  const before = uploads(page);
  await sleep(1500);
  assert.equal(uploads(page), before, 'nothing goes by itself');
  await tick(page);
  await click(page, GO);
  await toEdit(page);
  assert.deepEqual(takesOf(db, videos(db).at(-1).id), [DRAWN.first, DRAWN.second, DRAWN.third]);
});

test('the same part on Record, on Takes and on the empty page of Edit', { skip, timeout: 420_000 }, async (t) => {
  const { page, db, first, second, third } = await setUp(t);
  const item = createContentItem(db, { title: 'Why balcony plants die in summer', series: 'ai-in-30', pillar: 'tutorial' });
  addVersion(db, item.id, packageFromIdea(getIdea('agents-explained'), settingsFor(db)), { createdBy: 'test' });

  // Record: the line in the recorder's card, then the files in the place of the recorder, then what the app does with the takes of a script.
  await page.go(`#/record/${item.id}`, 'document.querySelector(\'[data-act="addFiles"]\') !== null');
  assert.deepEqual(await outOfView(page, ['[data-act="addFiles"]']), []);
  await look(page, 'record');
  await click(page, '[data-act="addFiles"]');
  await page.wait(`document.querySelector('#rec-add ${CHOOSE}') !== null && [...document.querySelectorAll('#rec-side, #rec-before')].every((e) => !e.getClientRects().length)`);
  assert.equal(await page.evalJs('document.activeElement.id'), 'add-own-h');
  await look(page, 'record-add');
  await choose(page, [second, first]);
  await tick(page);
  assert.equal(await textOf(page, GO), 'Save 2 videos');
  assert.deepEqual(await outOfView(page, ['.add-rows', '.add-tick', GO]), []);
  await look(page, 'record-add-two', ALL);
  await click(page, GO);
  await page.wait('document.querySelector(".rec-capture .say") !== null', 60_000);
  assert.equal(await textOf(page, '.rec-capture .say'), 'Saved. In about 2 minutes the sound of your recording goes to Kaggle to find the words.');
  assert.deepEqual(await page.evalJs('[...document.querySelectorAll("#rec-side .btn.k")].map((b) => b.innerText.trim())'), ['Next: Edit the video']);
  assert.deepEqual(takesOf(db, item.id), [DRAWN.first, DRAWN.second]);
  assert.ok(startsIn(db, item.id) > 60, 'files added here wait two minutes for more of them');
  assert.deepEqual(await outOfView(page, ['.rec-capture .say', '#rec-side .btn.k']), [], 'what is true now and what comes next; the advice for before the recording is gone');
  await look(page, 'record-added');

  // Takes: they are there; "Start now" does not wait; Add files stands beside Record another take.
  await click(page, `#rec-side a[href="#/takes/${item.id}"]`);
  await page.wait('document.querySelectorAll("[data-strip]").length === 2 && document.querySelector(\'[data-act="start"]\') !== null');
  await look(page, 'takes');
  await click(page, '[data-act="start"]');
  await page.wait('document.querySelector(\'[data-act="start"]\') === null');
  assert.ok(startsIn(db, item.id) <= 0);
  await click(page, '[data-act="add"]');
  await page.wait(`document.querySelector('.add-own ${CHOOSE}') !== null`);
  await click(page, '[data-add-close]');
  await page.wait('document.querySelector(".add-own") === null && document.activeElement?.dataset.act === "add"');
  await click(page, '[data-act="add"]');
  await page.wait(`document.querySelector('.add-own ${CHOOSE}') !== null`);
  await choose(page, [third]);
  await tick(page);
  await look(page, 'takes-add');
  await click(page, GO);
  await page.wait('document.querySelectorAll("[data-strip]").length === 3 && document.querySelector(".add-own") === null', 60_000);

  // Edit of a recording that has no video yet, then "Start now" on its waiting page.
  const id = await page.evalJs("import('/v2/core/dom.js').then(({ api }) => api('POST', '/api/recordings', { title: 'Rain on the roof', firstEdit: 'all' })).then((r) => r.contentId)");
  await page.go(`#/edit/${id}`, `document.querySelector('#e-add ${CHOOSE}') !== null`);
  await look(page, 'edit-empty');
  await choose(page, [first]);
  await tick(page);
  await click(page, GO);
  await page.wait('document.querySelector("[data-start]") !== null', 60_000);
  assert.match(await textOf(page, '#e-state'), /Finding your words starts in about 2 minutes/);
  await look(page, 'edit-waits');
  await click(page, '[data-start]');
  await page.wait('document.querySelector("[data-start]") === null && document.querySelector("#e-state").innerText.includes("Finding your words starts when the app is free")');
});

test('a long list scrolls in its sheet, a file without a picture says so, and a phone reads that this starts on the laptop', { skip, timeout: 420_000 }, async (t) => {
  const { page, first } = await setUp(t);
  const hevc = await film('IMG_0044.mov', { seconds: 2, wall: '0xCBC3D0', minute: 25, codec: ['-c:v', 'libx265', '-preset', 'ultrafast', '-tag:v', 'hvc1'] });
  const many = Array.from({ length: 11 }, (_, i) => {
    const file = path.join(paths.data, 'filmed', `VID_20261222_11${String(i).padStart(2, '0')}.mp4`);
    fs.copyFileSync(first, file);
    fs.utimesSync(file, new Date(2026, 11, 22, 11, i), new Date(2026, 11, 22, 11, i));
    return file;
  });
  await open(page);
  await choose(page, [hevc, ...many]);
  await page.wait('document.querySelectorAll(".add-still img").length >= 11');
  assert.deepEqual(await outOfView(page, ['.add-rows', '.add-tick', GO]), [], 'twelve files: the list scrolls, the page does not');
  assert.ok(await page.evalJs('document.querySelector(".add-rows").scrollHeight > document.querySelector(".add-rows").clientHeight'));
  await look(page, 'page-twelve');

  // The second one fails while the list is far below it: at the end the list stands at that row again, with what he can press.
  let sent = 0;
  const net = await intercept(page, '*/api/assets*', (r) => { if (r.method !== 'POST') return null; sent += 1; return sent === 2 ? fault() : null; });
  await tick(page);
  await click(page, GO);
  await page.wait('document.querySelector(".add-note") !== null', 120_000);
  await net.off();
  assert.match(await textOf(page, '.add-note'), /^Saved: 11 of 12\./);
  const [box, again] = [await rectOf(page, '.add-rows'), await rectOf(page, '[data-add="again"]')];
  assert.ok(again.y >= box.y && again.y + again.h <= box.y + box.h, 'Try again is in sight');
  await look(page, 'page-twelve-one-failed', ['1280x580']);
  await rewrite(page, '*/api/recordings/truth', (data) => ({ ...data, soundGoes: 'nowhere', why: 'phone' }));
  await page.go('#/recording', 'document.querySelector("#add-part .board-state:not([role])") !== null');
  assert.equal(await textOf(page, '#add-part'), 'This starts on the laptop. Open the app there to add your videos.');
  await look(page, 'page-on-a-phone', ['390']);
});
