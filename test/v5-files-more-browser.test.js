// The second half of "Your files" in a real browser: record the screen (a failed save keeps the recording), private text,
// a free clip and a missing file replaced, at 1440 and 390 px. THE SCREEN IS NEVER REAL: before any page loads, the
// browser's screen sharing is swapped for a drawn canvas, the camera and microphone for a refusal, and the test stops if
// the stand-in is not there. The mouse notes, the clip search and the clip download are answered here, so nothing is read
// from this laptop and nothing reaches a network. Screenshots (JPG) are saved only when ASM_SHOTS_DIR is set.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { getSettings } from '../src/core/settings.js';
import { ffmpeg } from '../src/media/ffmpeg.js';
import { optsHash, SCREEN_ANALYSIS_VERSION } from '../src/media/screen-analyze.js';
import { svgToPngAsync } from '../src/media/slides.js';
import { createContentItem, addVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { settingsFor } from './helpers.js';
import { answer, click, count, errorJson, intercept, okJson, skip, sleep, startKit, textOf, type } from './v5-ui3-browser-kit.mjs';

const at = (minutes) => new Date(Date.UTC(2026, 11, 20, 8, 0) + minutes * 60_000).toISOString();

const STAND_IN = `(() => {
  const md = navigator.mediaDevices;
  if (!md) return;
  const draw = async () => {
    window.__asked = (window.__asked || 0) + 1;
    const canvas = document.createElement('canvas');
    canvas.width = 640; canvas.height = 360;
    const g = canvas.getContext('2d');
    let n = 0;
    const paint = () => { g.fillStyle = '#FBF6E8'; g.fillRect(0, 0, 640, 360); g.fillStyle = '#16140F'; g.font = 'bold 34px sans-serif'; g.fillText('A made-up screen ' + (n++), 40, 90); g.fillStyle = '#F7DF2E'; g.fillRect(40, 130, (n * 9) % 560, 28); };
    paint();
    setInterval(paint, 100);
    const stream = canvas.captureStream(10);
    const track = stream.getVideoTracks()[0];
    const settings = track.getSettings.bind(track);
    track.getSettings = () => ({ ...settings(), displaySurface: 'monitor' });
    return stream;
  };
  const no = () => Promise.reject(new DOMException('No camera or microphone in a test.', 'NotAllowedError'));
  Object.defineProperty(md, 'getDisplayMedia', { value: draw });
  Object.defineProperty(md, 'getUserMedia', { value: no });
  window.__standIn = md.getDisplayMedia === draw;
})();`;

const picture = (words, tint) => svgToPngAsync(`<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="#FFFDF6"/><rect x="40" y="110" width="260" height="34" fill="${tint}"/><text x="40" y="70" font-family="Arial" font-weight="bold" font-size="34" fill="#16140F">${words}</text><rect x="40" y="180" width="520" height="12" fill="#3b3528" opacity=".3"/><rect x="40" y="220" width="410" height="12" fill="#3b3528" opacity=".3"/></svg>`);

async function prepare(db) {
  const media = async (name, words, tint) => {
    const still = path.join(paths.uploads, `${name}.png`);
    const out = path.join(paths.uploads, `${name}.mp4`);
    fs.writeFileSync(still, await picture(words, tint));
    await ffmpeg(['-loop', '1', '-i', still, '-t', '2', '-r', '10', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out], { timeoutMs: 60_000 });
    fs.rmSync(still);
    return out;
  };
  const settings = settingsFor(db);
  const video = (title, state) => {
    const item = createContentItem(db, { title, series: 'ai-in-30', pillar: 'tutorial', language: 'hinglish' });
    addVersion(db, item.id, packageFromIdea(getIdea('agents-explained'), settings), { createdBy: 'test' });
    db.run('UPDATE content_items SET title = ?, state = ? WHERE id = ?', title, state, item.id);
    return item.id;
  };
  const draft = video('Three ways to sort your photos', 'scripted');
  const done = video('What an AI agent really does', 'approved');

  let n = 0;
  const add = ({ id, name, file, content = null, meta = null, kind = 'screen_recording' }) => {
    n += 1;
    const sha = fs.existsSync(file) ? crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') : 'gone';
    db.run(
      `INSERT INTO assets (id, kind, path, original_name, sha256, origin, license, attribution, usage_rights, rights_note, platforms_allowed_json, voice_consent, illustrative, privacy_checked, content_id, created_at, meta_json)
       VALUES (?, ?, ?, ?, ?, 'user_upload', '', '', 'owned', '', '["youtube","instagram"]', 0, 0, 0, ?, ?, ?)`,
      id, kind, file, name, sha, content, at(n * 30), meta ? JSON.stringify(meta) : null,
    );
    return sha;
  };

  const original = await media('ast_scanned', 'A made-up sign-up form', '#FF5FA8');
  const clean = await media('ast_scanned.clean-1111aaaa', 'The same form, hidden', '#16140F');
  const sha = crypto.createHash('sha256').update(fs.readFileSync(original)).digest('hex');
  const found = [
    { id: 'p1', kind: 'email', label: 'a•••@example.com', vk: 'v1', t0: 0.2, t1: 1.1 },
    { id: 'p2', kind: 'phone', label: '98••••••10', vk: 'v2', t0: 0.6, t1: 1.6 },
    { id: 'p3', kind: 'secret', label: 'sk-••••', vk: 'v3', t0: 1.2, t1: 1.9 },
  ].map((it) => ({ ...it, keep: false, keys: [{ t: it.t0, box: { x: 40, y: 110, w: 260, h: 34 } }] }));
  const screen = {
    v: SCREEN_ANALYSIS_VERSION, sha, opts: optsHash(getSettings(db)), at: at(0), video: { w: 640, h: 360, duration: 2, fps: 10 },
    activity: [[0, 2, 'active']], keep: [], privacy: { status: 'ok', frames: 4, items: found, blurs: [] },
    clean: { file: clean, sha: 'c1', blurred: 3, stabilized: false },
  };
  add({ id: 'ast_scanned', name: 'recording of a sign-up form.mp4', file: original, content: done, meta: { durationS: 2, screen } });

  const gone = path.join(paths.uploads, 'ast_lost.mp4');
  add({ id: 'ast_lost', name: 'the settings walk.mp4', file: gone, content: draft, meta: { durationS: 2 } });
  add({ id: 'ast_fits', name: 'the settings walk again.mp4', file: await media('ast_fits', 'A made-up settings page', '#7FE0A8'), content: draft, meta: { durationS: 2 } });
  add({ id: 'ast_loose', name: 'added without a video.mp4', file: await media('ast_loose', 'A made-up list', '#F7DF2E'), meta: { durationS: 2 } });

  const row = db.get('SELECT id, package_json FROM content_versions WHERE content_id = ?', draft);
  const pkg = JSON.parse(row.package_json);
  const scenes = pkg.scenes.map((s, i) => (i === 1 ? { ...s, broll: { kind: 'recording', assetId: 'ast_lost' } } : s));
  db.run('UPDATE content_versions SET package_json = ? WHERE id = ?', JSON.stringify({ ...pkg, scenes }), row.id);
  return { ids: { draft, done } };
}

const CLIP = { id: '4242', pageUrl: 'https://www.pexels.com/video/4242/', duration: 8, width: 1080, height: 1920, author: 'A. Maker', authorUrl: null, quality: '1080×1920' };

test('Your files: record, private text, a free clip and a missing file, at 1440 and 390 px', { skip, timeout: 240_000 }, async (t) => {
  const { seed, page, db } = await startKit(t, { prepare });
  const { evalJs: js, wait, go, size, guards, send, key } = page;
  await send('Page.addScriptToEvaluateOnNewDocument', { source: STAND_IN });
  const shoot = async (name, whole = false) => {
    const dir = process.env.ASM_SHOTS_DIR;
    if (!dir) return;
    fs.mkdirSync(dir, { recursive: true });
    await js('document.fonts.ready.then(() => true)');
    await sleep(350);
    const image = await send('Page.captureScreenshot', { format: 'jpeg', quality: 84, captureBeyondViewport: whole });
    fs.writeFileSync(path.join(dir, `${name}.jpg`), Buffer.from(image.data, 'base64'));
  };

  const thumb = `data:image/png;base64,${(await picture('A made-up clip', '#12688F')).toString('base64')}`;
  let uploads = 0;
  let searches = 0;
  await intercept(page, '*/api/*', ({ method, url }) => {
    const { pathname } = new URL(url);
    if (pathname === '/api/screen-record/start') return okJson({ trackId: 'trk_0123456789ab', startedAt: 0 });
    if (pathname === '/api/screen-record/stop') return okJson({ samples: 0 });
    if (method === 'POST' && pathname === '/api/assets') { uploads += 1; return uploads === 1 ? errorJson(500, 'internal', 'The disk did not answer.') : null; }
    if (pathname === '/api/stock/search') { searches += 1; return searches === 1 ? errorJson(412, 'missing_requirement', 'No Pexels API key') : okJson([{ ...CLIP, image: thumb }]); }
    if (pathname === '/api/files/stock') return okJson({ id: 'ast_clip', name: 'pexels-4242.mp4', credit: 'Video by A. Maker on Pexels', license: 'Pexels License', forVideo: true });
    return null;
  });
  const recordings = () => db("SELECT id, original_name FROM assets WHERE kind = 'screen_recording'").length;

  // ---- record the screen ----
  await size(1440);
  await go('#/files', 'document.querySelectorAll(".fl-item").length > 2');
  assert.equal(await js('window.__standIn'), true, 'never go on without the stand-in for the screen');
  await shoot('files2-head-1440');
  const before = recordings();
  await click(page, '[data-act="record"]');
  await wait('document.getElementById("fl-recdlg").open');
  assert.match(await textOf(page, '#fl-recdlg'), /stays on this laptop/);
  await shoot('files2-record-start-1440');
  await answer(page, '[data-rec="start"]');
  await wait('document.querySelector("[data-rec=stop]")');
  await sleep(1600);
  await shoot('files2-recording-1440');
  await key('Escape', 'Escape', 27);
  assert.equal(await js('document.getElementById("fl-recdlg").open'), true, 'Esc does not throw a recording away');
  await answer(page, '[data-rec="stop"]');
  await wait('document.querySelector("#fl-recvideo video") && document.querySelector("[data-rec=save]")');
  assert.equal(await js('window.__asked'), 1);
  await answer(page, '[data-rec="save"]');
  await wait('/The recording is still here/.test(document.getElementById("fl-recdlg").innerText)');
  assert.equal(await count(page, '#fl-recvideo video'), 1);
  assert.equal(recordings(), before);
  await shoot('files2-record-failed-1440');
  await answer(page, '[data-rec="save"]');
  await wait('!document.getElementById("fl-recdlg").open && document.getElementById("fl-dlg").open');
  assert.equal(recordings(), before + 1, 'the same recording went in on the second press');
  assert.match(await textOf(page, '#fl-dh'), /^screen recording \d{4}-/);
  await wait('document.querySelector(".fl-priv")');
  assert.doesNotMatch(await textOf(page, '.fl-priv'), /nothing private found/i);
  await shoot('files2-record-saved-1440');
  await click(page, '#fl-dlg [data-act="close"]');

  // ---- private text ----
  await click(page, '[data-open="ast_scanned"]');
  await wait('document.querySelector(".fl-priv .is-found")');
  await answer(page, '[data-act="private"]');
  await wait('document.querySelectorAll(".fl-found").length === 3 && document.querySelector("#fl-scanvideo video")');
  assert.match(await js('document.querySelector("#fl-scanvideo video").getAttribute("src")'), /clean/);
  await click(page, '[data-see="p3"]');
  await wait('document.querySelector("#fl-scanvideo video").currentTime > 1');
  await click(page, '[data-pick="p1"]');
  await click(page, '[data-pick="p2"]');
  assert.match(await textOf(page, '#fl-draws'), /approved, scheduled or posted, so it stays as it is/);
  assert.match(await textOf(page, '[data-scan="show"]'), /show 2/);
  await shoot('files2-private-1440');
  await answer(page, '[data-scan="show"]');
  await wait('/drawn again|looking now|2 /.test(document.getElementById("fl-scansay").textContent)');
  const keep = () => JSON.parse(db("SELECT meta_json AS m FROM assets WHERE id = 'ast_scanned'")[0].m).screen.keep;
  for (let i = 0; i < 100 && keep().length < 2; i += 1) await sleep(100);
  assert.deepEqual(keep().map((k) => k.kind), ['email', 'phone']);
  await answer(page, '#fl-scandlg [data-scan="close"]');
  await click(page, '#fl-dlg [data-act="close"]');

  // ---- a free clip ----
  await answer(page, '[data-act="stock"]');
  await wait('document.getElementById("fl-stockdlg").open');
  await type(page, 'paper boat');
  await key('Enter', 'Enter', 13);
  await wait('/none is saved yet/.test(document.getElementById("fl-stockdlg").innerText)');
  await shoot('files2-stock-nokey-1440');
  await click(page, '#fl-stockq');
  await key('Enter', 'Enter', 13);
  await wait('document.querySelector("[data-put]")');
  assert.match(await textOf(page, '.fl-clip'), /Credit: Video by A\. Maker on Pexels/);
  await shoot('files2-stock-1440');
  await answer(page, '[data-put="4242"]');
  await wait('document.querySelector(".fl-clip .fl-got")');
  await answer(page, '#fl-stockdlg [data-stock="close"]');

  // ---- replace a missing file, by its own address ----
  await go(`#/files?replace=ast_lost&video=${seed.ids.draft}`, 'document.querySelector("#fl-repdlg[open] .fl-fit")');
  assert.equal(await count(page, '[data-use]'), 1);
  assert.match(await textOf(page, '.fl-others summary'), /do(es)? not fit/);
  await click(page, '.fl-others summary');
  await wait('document.querySelector(".fl-others[open]")');
  await shoot('files2-replace-1440');
  await answer(page, '[data-use="ast_fits"]');
  await wait('document.querySelector(".fl-rep-done")');
  const project = db('SELECT project_json AS p FROM edit_drafts WHERE content_id = ?', seed.ids.draft)[0].p;
  assert.ok(project.includes('ast_fits') && !project.includes('ast_lost'));
  await shoot('files2-replaced-1440');
  await guards(1440);

  // ---- a phone width ----
  await size(390);
  await go('#/files', 'document.querySelectorAll(".fl-item").length > 2');
  await guards(390);
  await shoot('files2-head-390');
  await click(page, '[data-open="ast_scanned"]');
  await wait('document.querySelector("[data-act=private]")');
  await answer(page, '[data-act="private"]');
  await wait('document.querySelector("#fl-scandlg .fl-found")');
  assert.ok(await js('document.getElementById("fl-scandlg").scrollWidth <= 390'));
  await shoot('files2-private-390');
  await answer(page, '#fl-scandlg [data-scan="close"]');
  // this Close stands where the one before stood: a person sees the sheet first, and a press right after the last one is dropped (core/press-guard.js)
  await answer(page, '#fl-dlg [data-act="close"]');
  await wait('!document.getElementById("fl-dlg").open');
  await answer(page, '[data-act="record"]');
  await wait('document.getElementById("fl-recdlg").open');
  await shoot('files2-record-390');
  await answer(page, '#fl-recdlg [data-rec="close"]');
  await go(`#/files?replace=ast_lost&video=${seed.ids.done}`, 'document.querySelector("#fl-repdlg[open]") && /not/.test(document.getElementById("fl-repbody").innerText)');
  await shoot('files2-replace-not-390');
  await guards(390);
});
