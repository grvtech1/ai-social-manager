// Screens of the app as it is now, for a design review: every main view at desktop (1440) and phone
// (390) width, with the creator's real content — read-only and safe:
//   - a consistent SNAPSHOT of data/app.db (SQLite `VACUUM INTO`; the live app is not touched),
//   - no secrets (no API can be called), pictures up to 8 MB only (covers, page stills, post slides,
//     his photo; no videos), copied — only files really inside the data folder, never through a link
//     or junction, and never a link into it (a cleanup could follow one),
//   - a throw-away server with ASM_NO_WORKER=1: no job and no schedule runs (nothing is published),
//   - the throw-away copy is deleted however the run ends.
// The screens show his photo, scripts and posts: keep the out folder private.
// Run from PowerShell (Edge's pipe closes when started from Git Bash):
//   node scripts/smoke/screens.mjs <out folder> [--routes home,studio,...] [--dark | --light]
// --dark / --light: the device asks for that scheme (prefers-color-scheme; else the PC's own), files end in -dark/-light.
// --ui 2 (or --ui=2): send the ui=2 cookie so the throw-away server answers with the v2 shell (the app then runs the same routes inside it);
//         files end in -ui2 (scripts/smoke/visual-diff.mjs pairs them with the v1 names). Without it (or --ui 1) the v1 app is shot.
//         --check-args prints how the flags were read and stops. // R4-V2 F2
// --ui 3: the same for the v5 shell (ui=3 cookie; its Home, Post and Edit routes, files end in -ui3; ASM_SCREENS_EDIT=<video id> picks the Edit video).
// Writes <route>-1440.png and <route>-390.png into the out folder and prints what it made, and any
// page wider than the screen (exit 1 then: a phone would scroll it sideways). It also prints every page's height and the
// phone pages over 2,500 px (REPORT-ONLY: that list never changes the exit code).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { screenRoutes, pickRecordIds, pickPostIds, pickPrompterId, pickReadyId, pickEditId } from './screens-routes.mjs';

const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const out = path.resolve(process.argv[2] ?? path.join(os.tmpdir(), 'asm-screens'));
const only = process.argv.includes('--routes') ? process.argv[process.argv.indexOf('--routes') + 1].split(',') : null;
const scheme = ['dark', 'light'].find((x) => process.argv.includes(`--${x}`)) ?? null;
// R4-V2 F2: --ui 2 or --ui=2 = the v2 shell, 1 = the v1 app. Any other value, a missing value, or a flag that only looks like --ui
// (--UI, --ui-2) is a typo that would silently shoot v1 under the wrong names: stop before a server starts.
const uiFlags = process.argv.slice(3).filter((a) => /^--ui/i.test(a));
let uiArg = null;
for (const a of uiFlags) {
  if (a === '--ui') uiArg = process.argv[process.argv.indexOf(a) + 1] ?? '';
  else if (a.startsWith('--ui=')) uiArg = a.slice(5);
  else {
    console.error(`unknown flag ${a}: did you mean --ui 2?`);
    process.exit(2);
  }
}
if (uiArg !== null && !['1', '2', '3'].includes(uiArg)) {
  console.error(`--ui takes 1, 2 or 3, not "${uiArg}"`);
  process.exit(2);
}
const ui = ['2', '3'].includes(uiArg) ? uiArg : null;
// --check-args: print what was understood and stop (no server, no browser): the flag parsing can be tested without a run.
if (process.argv.includes('--check-args')) {
  const known = screenRoutes({ ui, readyId: 'y', editId: 'e', scriptId: 's', contentId: 'c', reviewId: 'r', postId: 'p', recordId: 'a', recordEmptyId: 'b', prompterId: 'q', postIds: { review: 'x', approved: 'x', published: 'x', failed: 'x' } }).map((r) => r[0]);
  console.log(JSON.stringify({ out, ui: ui ?? '1', scheme, routes: only, known }));
  process.exit(0);
}
const PHONE_HEIGHT_LIMIT = 2500; // R4-V2 F2: report-only phone page height (plan 5.4)
// Run from a worktree (.worktrees/<name>) the code is the worktree's, the data the main folder's: ASM_LIVE_DATA_DIR.
const live = process.env.ASM_LIVE_DATA_DIR ? path.resolve(process.env.ASM_LIVE_DATA_DIR) : path.join(app, 'data');
const MAX_PICTURE = 8 * 1024 * 1024;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Copies `file` into the throw-away folder when it is a picture really inside the live data folder:
 * the path is normalised first (a stored "<data>\..\x" is outside), the file itself is not a link,
 * and no folder on the way is a junction out of it. Anything else, or a file that cannot be read, is
 * simply not in the screens.
 */
function copyPicture(file, dataDir, realLive, kind = /\.(png|jpe?g|webp)$/i) {
  try {
    if (typeof file !== 'string' || !file) return;
    const abs = path.resolve(file);
    const rel = path.relative(live, abs);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return;
    const st = fs.lstatSync(abs);
    if (!st.isFile() || st.size > MAX_PICTURE || !kind.test(abs)) return;
    const real = fs.realpathSync.native(abs);
    if (!real.startsWith(realLive + path.sep)) return;
    const dest = path.join(dataDir, rel);
    if (path.relative(dataDir, dest).startsWith('..')) return;
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(real, dest);
  } catch {
    // gone meanwhile, locked, unreadable: left out
  }
}

/**
 * v5 Post shot: the newest cover set of a render, and the set its chosen cover is from (covers.json + at most 8 cover pictures each),
 * through the same checks as every other copied picture.
 */
function copyCoverRuns(render, dataDir, realLive) {
  if (!render?.dir) return;
  const root = path.join(render.dir, 'covers');
  let runs = [];
  try { runs = fs.readdirSync(root).filter((n) => /^[\w-]{1,40}$/.test(n)).sort().reverse(); } catch { return; }
  let chosen = null;
  try { chosen = JSON.parse(render.cover_choice_json ?? 'null')?.run ?? null; } catch { /* no readable choice */ }
  for (const run of new Set([runs[0], chosen].filter((r) => r && runs.includes(r)))) {
    let names = [];
    try { names = fs.readdirSync(path.join(root, run)); } catch { continue; }
    copyPicture(path.join(root, run, 'covers.json'), dataDir, realLive, /covers\.json$/i);
    for (const name of names.filter((x) => /^cover-[\w-]+\.png$/i.test(x)).slice(0, 8)) copyPicture(path.join(root, run, name), dataDir, realLive);
  }
}

/** The snapshot and its pictures in `dataDir`, its paths pointed there; the ids of the screens to take. */
function snapshot(dataDir) {
  // A consistent copy of the database, read while the live app may be writing (WAL readers never block it).
  const snap = new DatabaseSync(path.join(live, 'app.db'), { readOnly: true });
  snap.exec(`VACUUM INTO '${path.join(dataDir, 'app.db').replace(/'/g, "''")}'`);
  snap.close();
  const realLive = fs.realpathSync.native(live);
  const db = new DatabaseSync(path.join(dataDir, 'app.db'));
  try {
    for (const r of db.prepare('SELECT cover_path FROM renders ORDER BY created_at DESC LIMIT 60').all()) copyPicture(r.cover_path, dataDir, realLive);
    for (const a of db.prepare("SELECT path FROM assets WHERE kind IN ('page_still', 'screenshot', 'image', 'thumbnail', 'cover', 'presenter_photo', 'creator_cutout') ORDER BY created_at DESC LIMIT 120").all()) copyPicture(a.path, dataDir, realLive);
    // Image posts' slides (their paths are relative to data/media, so they need no rewriting).
    for (const p of db.prepare('SELECT slides_json FROM image_posts ORDER BY created_at DESC LIMIT 12').all()) {
      let slides = [];
      try { slides = JSON.parse(p.slides_json || '[]'); } catch { /* a broken row shows no slides */ }
      for (const s of Array.isArray(slides) ? slides : []) for (const rel of [s?.jpg, s?.png]) if (typeof rel === 'string') copyPicture(path.join(live, 'media', rel), dataDir, realLive);
    }
    const readyId = pickReadyId((sql) => db.prepare(sql).all());
    const records = pickRecordIds((sql) => db.prepare(sql).all());
    const readyRender = readyId ? db.prepare('SELECT r.dir, r.cover_path, r.cover_choice_json FROM renders r JOIN content_items c ON r.version_id = c.current_version_id WHERE c.id = ? ORDER BY r.created_at DESC LIMIT 1').get(readyId) : null;
    copyPicture(readyRender?.cover_path, dataDir, realLive); // its own cover (the poster), so its folder exists in the copy
    copyCoverRuns(readyRender, dataDir, realLive);
    // The copy points at the throw-away folder: paths under the live data folder are rewritten.
    // srt_path must be included so ownedMediaFile passes its ownership check against the temp media dir.
    for (const [table, col] of [['renders', 'video_path'], ['renders', 'cover_path'], ['renders', 'dir'], ['renders', 'srt_path'], ['assets', 'path']]) {
      db.prepare(`UPDATE ${table} SET ${col} = replace(${col}, ?, ?) WHERE ${col} LIKE ?`).run(live, dataDir, `${live}%`);
    }
    return {
      readyId, // v5 Post
      // v5 Edit: ASM_SCREENS_EDIT=<id> picks the video, else the newest editable one whose Edit screen is ready
      editId: (process.env.ASM_SCREENS_EDIT ? db.prepare('SELECT id FROM content_items WHERE id = ?').get(process.env.ASM_SCREENS_EDIT)?.id : null)
        ?? pickEditId((sql, ...params) => db.prepare(sql).all(...params)),
      // ASM_SCREENS_CONTENT=<id> picks the video for the studio/editor screens (e.g. one still editable)
      contentId: (process.env.ASM_SCREENS_CONTENT ? db.prepare('SELECT id FROM content_items WHERE id = ?').get(process.env.ASM_SCREENS_CONTENT)?.id : null)
        ?? db.prepare("SELECT id FROM content_items WHERE state NOT IN ('cancelled') ORDER BY updated_at DESC LIMIT 1").get()?.id ?? null,
      // A video waiting for his review: rendered and checked (the player and the QC tab).
      reviewId: db.prepare("SELECT id FROM content_items WHERE state = 'review_required' ORDER BY updated_at DESC LIMIT 1").get()?.id ?? null,
      postId: db.prepare("SELECT id FROM image_posts WHERE slides_json != '[]' ORDER BY created_at DESC LIMIT 1").get()?.id ?? null,
      // Hallmark A5: a video with a script and one without (the Record page), and one post for each state (the post page)
      ...records,
      // v5 Script: ASM_SCREENS_SCRIPT=<id> picks the video, else the Record page's video with a script
      scriptId: (process.env.ASM_SCREENS_SCRIPT ? db.prepare('SELECT id FROM content_items WHERE id = ?').get(process.env.ASM_SCREENS_SCRIPT)?.id : null) ?? records.recordId ?? null,
      prompterId: pickPrompterId((sql) => db.prepare(sql).all()), // an open Studio page: a published video has no teleprompter button
      postIds: pickPostIds((sql) => db.prepare(sql).all()),
    };
  } finally {
    db.close();
  }
}

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-screens-'));
let server = null;
let browser = null;
const made = [];
const overflow = [];
const heights = []; // R4-V2 F2: { route, screen, height } for every page
const tallOnPhone = []; // R4-V2 F2: report-only
const errors = [];
try {
  fs.mkdirSync(out, { recursive: true });
  const picked = snapshot(dataDir);
  const mod = (p) => import(pathToFileURL(path.join(app, p)).href);
  const { launchBrowser } = await mod('src/media/cdp.js');
  const port = 23000 + Math.floor(Math.random() * 400) * 2;
  const base = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/server.js'], { cwd: app, env: { ...process.env, ASM_PORT: String(port), ASM_SHARE_PORT: String(port + 1), ASM_DATA_DIR: dataDir, ASM_NO_WORKER: '1', ASM_DISABLE_WHISPER: '1', ASM_NO_MODEL_DOWNLOADS: '1' }, stdio: 'ignore' });
  // [name, route, tab to open first (a [role=tablist] button), or 'click:<selector>' to press first, selector to wait for (up to 8 s) before the picture]
  const ROUTES = screenRoutes({ ...picked, ui });
  for (let i = 0; i < 80; i += 1) {
    try { if ((await fetch(`${base}/api/health`)).ok) break; } catch { /* starting */ }
    await sleep(300);
  }
  const key = fs.readFileSync(path.join(dataDir, 'session.key'), 'utf8').trim();
  browser = await launchBrowser({ width: 1440, height: 900 });
  const { cdp } = browser;
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (m, p = {}) => cdp.send(m, p, sessionId);
  cdp.on('Runtime.exceptionThrown', (p, sid) => { if (sid === sessionId) errors.push(`exception: ${p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text}`); });
  cdp.on('Log.entryAdded', (p, sid) => { if (sid === sessionId && p.entry.level === 'error') errors.push(`log: ${p.entry.text} ${p.entry.url ?? ''}`); });
  cdp.on('Page.javascriptDialogOpening', (p, sid) => { if (sid === sessionId) send('Page.handleJavaScriptDialog', { accept: false }).catch(() => {}); });
  await send('Runtime.enable');
  await send('Log.enable');
  await send('Page.enable');
  if (scheme) await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
  if (ui) {
    // R4-V2 F2: the same cookie /?ui=2 sets (src/web/ui-switch.js), put in the throw-away browser profile before the launch redirect
    await send('Network.enable');
    await send('Network.setCookie', { name: 'ui', value: ui, url: base, httpOnly: true, sameSite: 'Strict' });
  }
  await send('Page.navigate', { url: `${base}/launch?k=${key}` });
  await sleep(1500);
  const missed = []; // a route that could not show what it is named for: reported and exit 1, never a quiet picture of the wrong page
  for (const [name, hash, tab, waitFor] of ROUTES.filter(([n]) => !only || only.includes(n))) {
    for (const [w, h] of [[1440, 900], [390, 844]]) {
      await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: w < 600 });
      await send('Page.navigate', { url: `${base}/?w=${w}${hash}` });
      await sleep(1800);
      if (tab) {
        const target = tab.startsWith('click:') ? tab.slice(6) : `[role=tablist] [data-tab="${tab}"], #detail-tabs [data-tab="${tab}"]`;
        const { result: clicked } = await send('Runtime.evaluate', { expression: `(() => { const el = document.querySelector(${JSON.stringify(target)}); if (!el) return false; el.click(); return true; })()`, returnByValue: true });
        if (!clicked.value) missed.push(`${name} @${w}: nothing to click for ${target}`);
        await sleep(1800);
      }
      // A view that fills in after its first paint (a Setup tab): wait until its own content exists, not for a fixed time.
      if (waitFor) {
        const deadline = Date.now() + 8000;
        for (;;) {
          const { result } = await send('Runtime.evaluate', { expression: `Boolean(document.querySelector(${JSON.stringify(waitFor)}))`, returnByValue: true });
          if (result.value) break;
          if (Date.now() > deadline) { missed.push(`${name} @${w}: ${waitFor} never appeared`); break; }
          await sleep(250);
        }
        await sleep(400);
      }
      // Lazy pictures below the first screen are loaded as scrolling would.
      await send('Runtime.evaluate', { expression: `document.querySelectorAll('img[loading=lazy]').forEach((i) => { i.loading = 'eager'; })` });
      await sleep(300);
      // A page wider than the screen scrolls sideways on a phone: reported, with what sticks out. (Against
      // the screen's own width: a phone browser widens its layout to fit such a page, so innerWidth grows too.)
      const { result: wide } = await send('Runtime.evaluate', { expression: `(() => { const screen = ${w}; const width = Math.max(document.documentElement.scrollWidth, innerWidth); if (width <= screen + 1) return null; const out = [...document.querySelectorAll('body *')].filter((e) => e.getBoundingClientRect().width > screen + 1 && !e.closest('.tabs, .take-alts, .ig-track, .table-wrap')).slice(-3).map((e) => e.tagName.toLowerCase() + (e.className && typeof e.className === 'string' ? '.' + e.className.trim().split(/\\s+/).join('.') : '')); return { width, out }; })()`, returnByValue: true });
      if (wide.value) overflow.push({ route: name, screen: w, ...wide.value });
      const { result } = await send('Runtime.evaluate', { expression: 'document.documentElement.scrollHeight', returnByValue: true });
      heights.push({ route: name, screen: w, height: result.value }); // R4-V2 F2: the real height; only the picture is capped at 9000
      if (w === 390 && result.value > PHONE_HEIGHT_LIMIT) tallOnPhone.push({ route: name, height: result.value });
      await send('Emulation.setDeviceMetricsOverride', { width: w, height: Math.max(h, Math.min(9000, result.value)), deviceScaleFactor: 1, mobile: w < 600 });
      await sleep(400);
      const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
      const file = path.join(out, `${name}-${w}${scheme ? `-${scheme}` : ''}${ui ? `-ui${ui}` : ''}.png`);
      fs.writeFileSync(file, Buffer.from(shot.data, 'base64'));
      made.push(path.basename(file));
    }
  }
  console.log(JSON.stringify({ out, ui: ui ?? '1', made, overflow, heights, phoneOver2500: tallOnPhone, missed, errors: errors.slice(0, 30) }, null, 1));
  if (overflow.length || missed.length) process.exitCode = 1; // phoneOver2500 is report-only: it never sets the exit code
} catch (err) {
  console.log(JSON.stringify({ failed: String(err.message), out, ui: ui ?? '1', made, overflow, heights, phoneOver2500: tallOnPhone, errors: errors.slice(0, 30) }, null, 1));
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => {});
  server?.kill();
  await sleep(800);
  fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
}
