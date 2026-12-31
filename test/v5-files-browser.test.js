// UI3 "Your files" in a real browser, on made-up files only (a scratch database, never the live app): the drawer by kind,
// search, one file lifted out, "I looked", Delete only where nothing uses the file, and adding a picture with its form, at
// 1440 and 390 px. Screenshots (JPG) are saved only when ASM_SHOTS_DIR is set.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { ffmpeg } from '../src/media/ffmpeg.js';
import { svgToPngAsync } from '../src/media/slides.js';
import { createContentItem, addVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { settingsFor } from './helpers.js';
import { answer, click, count, skip, sleep, startKit, textOf, type } from './v5-ui3-browser-kit.mjs';

const at = (minutes) => new Date(Date.UTC(2026, 11, 20, 8, 0) + minutes * 60_000).toISOString();
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

/** A drawn picture: a made-up app window, page or photo, so the shapes can be judged by eye. */
function art(kind, title, tint, width, height) {
  const lines = Array.from({ length: 9 }, (_, i) => `<rect x="${width * 0.08}" y="${height * 0.3 + i * height * 0.065}" width="${width * (0.78 - (i % 3) * 0.16)}" height="${height * 0.022}" rx="4" fill="#3b3528" opacity=".32"/>`).join('');
  const head = `<text x="${width * 0.08}" y="${height * 0.17}" font-family="Arial" font-weight="bold" font-size="${width * 0.075}" fill="#16140F">${esc(title)}</text>`;
  const body = kind === 'photo'
    ? `<circle cx="${width * 0.7}" cy="${height * 0.34}" r="${width * 0.13}" fill="#FBF6E8"/><path d="M0 ${height} L${width * 0.35} ${height * 0.45} L${width * 0.6} ${height * 0.78} L${width * 0.8} ${height * 0.58} L${width} ${height * 0.8} L${width} ${height} Z" fill="#2E2A20" opacity=".55"/>`
    : `${head}<rect x="${width * 0.08}" y="${height * 0.21}" width="${width * 0.3}" height="${height * 0.045}" fill="${tint}"/>${lines}`;
  const back = kind === 'photo' ? tint : '#FFFDF6';
  return svgToPngAsync(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="${width}" height="${height}" fill="${back}"/>${body}</svg>`);
}

async function prepare(db) {
  const id = (n) => `ast_demo${String(n).padStart(4, '0')}`;
  let n = 0;
  const add = async ({ kind, name, ext = '.png', bytes = null, rights = 'owned', credit = '', license = '', meta = null, content = null, missing = false, checked = 0, note = '' }) => {
    n += 1;
    const file = path.join(paths.uploads, `${id(n)}${ext}`);
    if (bytes && !missing) fs.writeFileSync(file, bytes);
    db.run(
      `INSERT INTO assets (id, kind, path, original_name, sha256, origin, license, attribution, usage_rights, rights_note, platforms_allowed_json, voice_consent, illustrative, privacy_checked, content_id, created_at, meta_json)
       VALUES (?, ?, ?, ?, ?, 'user_upload', ?, ?, ?, ?, '["youtube","instagram"]', 0, 0, ?, ?, ?, ?)`,
      id(n), kind, file, name, `made-up-${n}`, license, credit, rights, note, checked, content, at(n * 50), meta ? JSON.stringify(meta) : null,
    );
    return id(n);
  };
  const media = async (name, args) => {
    const out = path.join(paths.uploads, name);
    await ffmpeg([...args, out], { timeoutMs: 60_000 });
    const bytes = fs.readFileSync(out);
    fs.rmSync(out);
    return bytes;
  };
  const still = path.join(paths.uploads, 'still.png');
  fs.writeFileSync(still, await art('screen', 'Demo settings window', '#F7DF2E', 640, 360));
  const screen = await media('demo-screen.mp4', ['-loop', '1', '-i', still, '-t', '2', '-r', '10', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart']);
  fs.writeFileSync(still, await art('photo', '', '#7FB7C9', 360, 640));
  const clip = await media('demo-clip.mp4', ['-loop', '1', '-i', still, '-t', '2', '-r', '10', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart']);
  fs.rmSync(still);
  const tune = await media('demo-tune.mp3', ['-f', 'lavfi', '-i', 'sine=frequency=330:duration=3']);

  const settings = settingsFor(db);
  const video = (title) => {
    const item = createContentItem(db, { title, series: 'ai-in-30', pillar: 'tutorial', language: 'hinglish' });
    addVersion(db, item.id, packageFromIdea(getIdea('agents-explained'), settings), { createdBy: 'test' });
    return item.id;
  };
  const first = video('Three ways to sort your photos');
  const second = video('What an AI agent really does');
  db.run('UPDATE content_items SET title = ? WHERE id = ?', 'Three ways to sort your photos', first);
  db.run('UPDATE content_items SET title = ? WHERE id = ?', 'What an AI agent really does', second);
  const use = (contentId, assetId) => {
    const row = db.get('SELECT id, package_json FROM content_versions WHERE content_id = ?', contentId);
    const pkg = JSON.parse(row.package_json);
    db.run('UPDATE content_versions SET package_json = ? WHERE id = ?', JSON.stringify({ ...pkg, testFiles: [...(pkg.testFiles ?? []), { assetId }] }), row.id);
  };

  const words = (list) => ({ transcript: { words: list.map((w, i) => ({ w, s: i, e: i + 1 })) } });
  await add({ kind: 'take_video', name: 'take 1 opening.mp4', ext: '.mp4', bytes: clip, content: first, meta: { durationS: 42, ...words(['namaste', 'kettle']) } });
  await add({ kind: 'take_video', name: 'take 2 the main part.mp4', ext: '.mp4', bytes: clip, content: first, meta: { durationS: 95 } });
  const shot = await add({ kind: 'screen_recording', name: 'recording of the settings window.mp4', ext: '.mp4', bytes: screen, meta: { durationS: 2 } });
  await add({ kind: 'screen_recording', name: 'recording of a sign-up form.mp4', ext: '.mp4', bytes: screen, meta: { durationS: 2 }, checked: 1 });
  const used = await add({ kind: 'screenshot', name: 'chat window.png', bytes: await art('screen', 'Chat window', '#FF5FA8', 900, 600) });
  await add({ kind: 'screenshot', name: 'price table.png', bytes: await art('screen', 'Price table', '#7FE0A8', 900, 600), checked: 1 });
  await add({ kind: 'image', name: 'hills at morning.png', bytes: await art('photo', '', '#E7B86A', 700, 700), rights: 'cc', license: 'CC BY 4.0', credit: 'A. Maker' });
  const gone = await add({ kind: 'image', name: 'old poster.png', missing: true });
  await add({ kind: 'page_still', name: 'example.org (2026-12-20).png', bytes: await art('page', 'Release notes', '#F7DF2E', 600, 800), rights: 'quoted', credit: 'Example Org', meta: { title: 'Release notes', words: [['changelog', 1, 1, 1, 1]] } });
  await add({ kind: 'ai_video', name: 'clip of a paper boat.mp4', ext: '.mp4', bytes: clip, meta: { durationS: 2 } });
  const music = await add({ kind: 'music', name: 'soft morning tune.mp3', ext: '.mp3', bytes: tune, rights: 'cc', license: 'CC0', credit: 'A. Player', meta: { durationS: 3 } });
  await add({ kind: 'music', name: 'fast beat.mp3', ext: '.mp3', bytes: tune, meta: { durationS: 3 } });
  use(first, used);
  use(second, used);
  use(first, gone);
  use(second, music);
  return { ids: { shot, used, gone, music } };
}

test('Your files: the drawer, one file, Delete and adding, at 1440 and 390 px', { skip, timeout: 240_000 }, async (t) => {
  const { seed, page, db } = await startKit(t, { prepare });
  const { evalJs: js, wait, go, size, guards, send, key } = page;
  const shoot = async (name, whole = true) => {
    const dir = process.env.ASM_SHOTS_DIR;
    if (!dir) return;
    fs.mkdirSync(dir, { recursive: true });
    await js('document.fonts.ready.then(() => true)');
    await sleep(350); // pictures and first frames are painted
    const image = await send('Page.captureScreenshot', { format: 'jpeg', quality: 84, captureBeyondViewport: whole });
    fs.writeFileSync(path.join(dir, `${name}.jpg`), Buffer.from(image.data, 'base64'));
  };
  const open = (name) => `[data-open="${seed.ids[name]}"]`;
  const ready = 'document.querySelectorAll(".fl-item").length > 5';
  const shut = async () => { await click(page, '#fl-dlg [data-act="close"]'); await wait('!document.getElementById("fl-dlg").open'); };

  await size(1440);
  await go('#/home', 'document.querySelector("a[href=\'#/files\']")');
  await js('document.querySelector("a[href=\'#/files\']").scrollIntoView({ block: "center" })');
  await shoot('files-way-in-home-1440', false);
  await click(page, 'a[href="#/files"]');
  await wait(ready);
  assert.equal(await count(page, '.fl-sheet'), 6, 'a sheet for each kind');
  await guards(1440);
  await shoot('files-1440');

  // search by a word said in a take
  await click(page, '#fl-q');
  await type(page, 'kettle');
  await wait('document.querySelectorAll(".fl-item").length === 1');
  assert.match(await textOf(page, '.fl-item'), /take 1 opening/);
  await wait('document.getElementById("fl-say").textContent === "1 file found."');
  await js('(() => { const q = document.getElementById("fl-q"); q.value = ""; q.dispatchEvent(new Event("input", { bubbles: true })); })()');
  await wait(ready);

  // one kind through its divider
  await click(page, '.fl-tabs a[href="#/files?kind=music"]');
  await wait('document.querySelectorAll(".fl-item").length === 2 && document.querySelectorAll(".fl-sheet").length === 1');
  assert.equal(await js('location.hash'), '#/files?kind=music');
  await click(page, '.fl-tabs a[href="#/files"]');
  await wait(ready);

  // a used picture: said where, with links, and no Delete
  await click(page, open('used'));
  await wait('document.getElementById("fl-dlg").open && document.querySelector(".fl-used li")');
  assert.equal(await count(page, '.fl-used li a[href^="#/edit/"]'), 2);
  assert.match(await textOf(page, '#fl-dbody'), /It is used, so it cannot be deleted/);
  assert.equal(await count(page, '[data-act="ask-delete"]'), 0);
  await shoot('files-used-1440', false);
  await key('Escape', 'Escape', 27);
  await wait('!document.getElementById("fl-dlg").open');
  assert.equal(await js('document.activeElement?.dataset.open'), seed.ids.used, 'focus returns to the thing');

  // a recording: "I looked" only after it was played
  await click(page, open('shot'));
  await wait('document.querySelector("#fl-preview video")');
  assert.equal(await js('document.querySelector("[data-act=looked]").getAttribute("aria-disabled")'), 'true');
  await js('document.querySelector("#fl-preview video").play().then(() => true, () => true)');
  await wait('document.querySelector("[data-act=looked]") && !document.querySelector("[data-act=looked]").hasAttribute("aria-disabled")');
  await answer(page, '[data-act="looked"]');
  await wait('document.querySelector(".fl-look.done")');
  assert.equal(db('SELECT privacy_checked AS c FROM assets WHERE id = ?', seed.ids.shot)[0].c, 1);
  // ...and nothing uses it, so it can be deleted, with one question that names it
  await answer(page, '[data-act="ask-delete"]');
  await wait('document.querySelector("[data-act=delete]")');
  assert.match(await textOf(page, '.fl-del'), /Delete “recording of the settings window\.mp4” from this laptop\?/);
  assert.equal(await js('document.activeElement?.dataset.act'), 'keep');
  await shoot('files-delete-1440', false);
  await answer(page, '[data-act="delete"]');
  await wait(`!document.getElementById("fl-dlg").open && !document.querySelector('[data-open="${seed.ids.shot}"]')`);
  assert.equal(db('SELECT COUNT(*) AS n FROM assets WHERE id = ?', seed.ids.shot)[0].n, 0);
  assert.match(await textOf(page, '#fl-done'), /was deleted/);

  // a missing file says so
  await click(page, open('gone'));
  await wait('document.querySelector("#fl-preview .fl-gone")');
  assert.match(await textOf(page, '#fl-preview'), /not on this laptop/);
  await shut();

  // adding a screenshot: the form asks what and whose, then the licence and the credit
  const added = path.join(paths.data, 'new map.png');
  fs.writeFileSync(added, await art('screen', 'A map of the office', '#12688F', 900, 600));
  await click(page, '[data-act="add"]');
  await wait('document.querySelector("input[data-fl-choose]")');
  const { root } = await send('DOM.getDocument', {});
  const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector: 'input[data-fl-choose]' });
  await send('DOM.setFileInputFiles', { nodeId, files: [added] });
  await wait('document.getElementById("fl-adddlg").open && document.querySelector("#fl-adddlg form")');
  await answer(page, '#fl-adddlg [data-send]');
  await wait('document.querySelector("[data-problem=kind]:not([hidden])") && document.querySelector("[data-problem=rights]:not([hidden])")');
  await shoot('files-add-asks-1440', false);
  await click(page, '#fl-adddlg input[value="screenshot"]');
  await click(page, '#fl-adddlg input[value="cc"]');
  await click(page, '#fl-adddlg input[name="license"]');
  await type(page, 'CC BY 4.0');
  await click(page, '#fl-adddlg input[name="credit"]');
  await type(page, 'B. Drawer');
  assert.equal(await count(page, '#fl-adddlg [data-problem]:not([hidden])'), 0, 'a warning goes once it is answered');
  await shoot('files-add-1440', false);
  await answer(page, '#fl-adddlg [data-send]');
  await wait('document.getElementById("fl-dlg").open && document.querySelector("#fl-preview img")');
  const [row] = db("SELECT * FROM assets WHERE attribution = 'B. Drawer'");
  assert.deepEqual([row.kind, row.usage_rights, row.license, row.attribution, row.privacy_checked], ['screenshot', 'cc', 'CC BY 4.0', 'B. Drawer', 0]);
  assert.match(await textOf(page, '#fl-dbody'), /I looked: nothing private shows/);
  await wait('!document.querySelector("[data-act=looked]").hasAttribute("aria-disabled")');
  await shut();
  await guards(1440);

  // a phone: two to a row, nothing sideways, the same presses
  await size(390);
  await go('#/files', ready);
  await guards(390);
  await shoot('files-390');
  await click(page, open('used'));
  await wait('document.querySelector(".fl-used li")');
  assert.ok(await js('document.getElementById("fl-dlg").getBoundingClientRect().width <= 390'));
  await shoot('files-used-390', false);
  await shut();
  await click(page, '[data-act="add"]');
  await wait('document.querySelector("input[data-fl-choose]")');
  const again = await send('DOM.getDocument', {});
  const field = await send('DOM.querySelector', { nodeId: again.root.nodeId, selector: 'input[data-fl-choose]' });
  await send('DOM.setFileInputFiles', { nodeId: field.nodeId, files: [added] });
  await wait('document.querySelector("#fl-adddlg form")');
  await click(page, '#fl-adddlg input[value="licensed"]');
  await shoot('files-add-390', false);
  await click(page, '#fl-adddlg [data-skip]');
  await wait('!document.getElementById("fl-adddlg").open');
  await guards(390);
  const writes = page.writes().map(([m, url]) => `${m} ${new URL(url).pathname}`).filter((line) => line.includes('/api/assets'));
  assert.deepEqual(writes, ['POST /api/assets/' + seed.ids.shot + '/privacy-checked', 'DELETE /api/assets/' + seed.ids.shot, 'POST /api/assets'], 'only what he pressed was sent');
});
