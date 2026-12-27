// "The new screens open at once", in a real browser: what reaches the server at the first and the second open of Home and of
// Edit, with plain paths (ASM_PLAIN_ASSETS=1, as before) and with /b/<hash>/ addresses, and that the page looks the same.
// Made-up videos on a scratch database (never the live app); pictures are saved only when ASM_SHOTS_DIR is set.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { locateBrowser } from '../src/media/cdp.js';
import { ffmpeg } from '../src/media/ffmpeg.js';
import { paths } from '../src/config.js';
import { openDatabase } from '../src/db/database.js';
import { createRecording, startRecordingEdit } from '../src/content/recording-start.js';
import { newId, nowIso } from '../src/core/util.js';
import { settingsFor } from './helpers.js';
import { FILLED } from './editor-ai-pass-helpers.js';
import { openBrowser } from './v5-cdp-page.mjs';
import { seedW32 } from './v5-w32-seed.mjs';
import { startW32Server } from './v5-w32-server-helper.mjs';

const skip = !locateBrowser() ? 'no browser installed' : false;
const HOME = 'document.querySelector("#now-slot .lead") !== null';
const EDIT = 'document.querySelector(".tx .w") !== null';
const SPY = pathToFileURL(path.resolve('test/v5-request-spy.mjs')).href;
const WIDTHS = [1440, 390];
// The one file Edit still asks for each time: the caption sample's font lies outside /v5/, /v2/ and /js/, so it has no /b/ address.
const CAPTION_FONT = '/fonts/Inter_800ExtraBold.ttf';
/** The app's own files: not the page itself, not the API, not his pictures and videos. */
const isFile = (url) => /^\/(b|v5|v2|js|css|fonts|fx|moves)\//.test(url);
const plainName = (url) => url.replace(/^\/b\/[0-9a-f]+/, '');
// Where everything on the page lies and in which font: the same in both ways of naming the files, or the page looks different.
const LAYOUT = `[...document.querySelectorAll('header *, #view *')].map((e) => { const r = e.getBoundingClientRect(); return [e.tagName, Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height), getComputedStyle(e).fontFamily].join(' '); })`;
const BROKEN = `document.fonts.ready.then(() => [...[...document.images].filter((i) => !i.complete || !i.naturalWidth).map((i) => i.src), ...[...document.fonts].filter((f) => f.status === 'error').map((f) => f.family)])`;

/** A recording with words, so that Edit opens with its whole screen. */
async function addRecording() {
  const seconds = Math.ceil(FILLED.at(-1).end + 1);
  const file = path.join(paths.uploads, 'fast-open-take.mp4');
  await ffmpeg(['-y', '-v', 'error', '-f', 'lavfi', '-i', `testsrc2=s=180x320:r=15:d=${seconds}`, '-f', 'lavfi', '-i', `sine=frequency=220:sample_rate=16000:d=${seconds}`, '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-shortest', file]);
  const db = openDatabase(paths.db);
  try {
    const { contentId } = createRecording(db, settingsFor(db), { title: 'A recording to post', language: 'hinglish' });
    const meta = { takeLook: { seconds }, transcript: { source: 'Whisper large-v3 on Kaggle', method: 'asr', clock: 'file', words: FILLED.map((w) => ({ ...w })) } };
    db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at, meta_json) VALUES (?, 'take_video', ?, 'recording.mp4', 'x', 'user_upload', 'owned', '[]', 1, ?, ?, ?)",
      newId('ast'), file, contentId, nowIso(), JSON.stringify(meta));
    startRecordingEdit(db, contentId);
    return contentId;
  } finally { db.close(); }
}

/** One server and one new browser (nothing kept yet): first, second and reloaded Home, first and second Edit. */
async function visits(t, editId, plain) {
  const log = path.join(paths.data, `requests-${plain ? 'plain' : 'hashed'}.jsonl`);
  fs.writeFileSync(log, '');
  const before = process.env.NODE_OPTIONS;
  Object.assign(process.env, { NODE_OPTIONS: `--import ${SPY}`, ASM_TEST_REQUESTS: log, ASM_PLAIN_ASSETS: plain ? '1' : '0' });
  let server;
  try {
    server = await startW32Server(t);
  } finally {
    if (before === undefined) delete process.env.NODE_OPTIONS;
    else process.env.NODE_OPTIONS = before;
    delete process.env.ASM_TEST_REQUESTS;
    delete process.env.ASM_PLAIN_ASSETS;
  }
  const page = await openBrowser(t, server);
  const fileLines = () => fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)).filter((r) => isFile(r.url));
  /** The files asked for while `action` ran, once no other file has arrived for 1.5 s. */
  const asked = async (action) => {
    const from = fileLines().length;
    await action();
    for (let last = -1; last !== fileLines().length;) { last = fileLines().length; await sleep(1500); }
    const files = fileLines().slice(from);
    return { files, count: files.length, bytes: files.reduce((n, r) => n + r.bytes, 0) };
  };
  const shot = async (name) => {
    const dir = process.env.ASM_SHOTS_DIR;
    if (!dir) return;
    fs.mkdirSync(dir, { recursive: true });
    const image = await page.send('Page.captureScreenshot', { format: 'jpeg', quality: 80, captureBeyondViewport: true });
    fs.writeFileSync(path.join(dir, `${name}-${plain ? 'plain' : 'hashed'}.jpg`), Buffer.from(image.data, 'base64'));
  };

  const home = await asked(() => page.go('#/home', HOME));
  const again = await asked(() => page.go('#/home', HOME));
  const reload = await asked(async () => {
    await page.evalJs('window.__before = 1');
    await page.send('Page.reload');
    await page.wait(`!window.__before && ${HOME}`);
  });
  const layout = {};
  for (const width of WIDTHS) {
    await page.size(width);
    await page.go('#/home', HOME);
    await sleep(800);
    assert.deepEqual(await page.evalJs(BROKEN), [], `${width}: every picture and font arrived`);
    layout[width] = await page.evalJs(LAYOUT);
    await shot(`home-${width}`);
    await page.guards(width);
  }
  await page.size(1440);
  await page.go('#/home', HOME);
  const edit = await asked(async () => { await page.evalJs(`location.hash = '#/edit/${editId}'`); await page.wait(EDIT); });
  const editAgain = await asked(() => page.go(`#/edit/${editId}`, EDIT));
  await shot('edit-1440');
  await page.guards(1440);
  return { home, again, reload, edit, editAgain, layout };
}

test('a second open of Home and of Edit asks the server for none of the files again', { skip }, async (t) => {
  await seedW32();
  const editId = await addRecording();
  let plain;
  let hashed;
  await t.test('plain paths, as before', async (tt) => { plain = await visits(tt, editId, true); });
  await t.test('/b/<hash>/ addresses', async (tt) => { hashed = await visits(tt, editId, false); });

  const row = (name, r) => `${name}: plain ${r(plain).count} files ${r(plain).bytes} bytes, hashed ${r(hashed).count} files ${r(hashed).bytes} bytes`;
  for (const [name, pick] of [['Home, first open', (v) => v.home], ['Home, second open', (v) => v.again], ['Home, reload', (v) => v.reload], ['Edit, first open', (v) => v.edit], ['Edit, second open', (v) => v.editAgain]]) {
    console.log(row(name, pick));
  }
  console.log('asked again, hashed:', JSON.stringify([...hashed.again.files, ...hashed.reload.files, ...hashed.editAgain.files].map((r) => `${r.status} ${plainName(r.url)}`)));

  const names = (r) => r.files.map((f) => plainName(f.url));
  const without = (a, b) => a.filter((u) => !b.includes(u));
  console.log('Edit, first open, only plain:', JSON.stringify(without(names(plain.edit), names(hashed.edit))), 'only hashed:', JSON.stringify(without(names(hashed.edit), names(plain.edit))),
    'twice plain:', JSON.stringify(names(plain.edit).filter((u, i, a) => a.indexOf(u) !== i)), 'twice hashed:', JSON.stringify(names(hashed.edit).filter((u, i, a) => a.indexOf(u) !== i)));

  await t.test('the first open: each file once, the app code under /b/<hash>/', () => {
    for (const v of [plain, hashed]) {
      const urls = v.home.files.map((r) => r.url);
      assert.deepEqual(urls.filter((u, i) => urls.indexOf(u) !== i), [], 'asked twice: a preload that did not fit');
      assert.deepEqual(v.home.files.filter((r) => r.status !== 200).map((r) => r.url), []);
    }
    assert.deepEqual(hashed.home.files.map((r) => r.url).filter((u) => !u.startsWith('/b/')), [], 'Home names every file under /b/');
    assert.deepEqual(new Set(hashed.home.files.map((r) => plainName(r.url))), new Set(plain.home.files.map((r) => r.url)), 'the same files as before');
  });

  await t.test('the second open and a reload', () => {
    assert.ok(plain.again.count > 150, `before, every file was asked for again (${plain.again.count})`);
    assert.deepEqual(hashed.again.files.map((r) => r.url), [], 'Home');
    assert.deepEqual(hashed.reload.files.map((r) => r.url), [], 'Home, reloaded');
    assert.ok(plain.editAgain.count > 150, `${plain.editAgain.count}`);
    assert.deepEqual(hashed.editAgain.files.map((r) => r.url).filter((u) => u !== CAPTION_FONT), [], 'Edit');
  });

  await t.test('Home looks exactly as before at 1440 and 390', () => {
    for (const width of WIDTHS) assert.deepEqual(hashed.layout[width], plain.layout[width], String(width));
  });
});
