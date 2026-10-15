// Screens of the app as it is now, for a design review: every main view at desktop (1440) and phone
// (390) width, with the creator's real content — read-only and safe:
//   - a consistent SNAPSHOT of data/app.db (SQLite `VACUUM INTO`; the live app is not touched),
//   - no secrets (no API can be called), small cover images only (no videos), and never a link or
//     junction into the real data folder (a cleanup could follow it),
//   - a throw-away server with ASM_NO_WORKER=1: no job and no schedule runs (nothing is published).
// Run from PowerShell (Edge's pipe closes when started from Git Bash):
//   node scripts/smoke/screens.mjs <out folder> [--routes home,studio,...]
// Writes <route>-1440.png and <route>-390.png into the out folder and prints what it made.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';

const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const out = path.resolve(process.argv[2] ?? path.join(os.tmpdir(), 'asm-screens'));
const only = process.argv.includes('--routes') ? process.argv[process.argv.indexOf('--routes') + 1].split(',') : null;
const live = path.join(app, 'data');
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-screens-'));
fs.mkdirSync(out, { recursive: true });

// A consistent copy of the database, read while the live app may be writing (WAL readers never block it).
const snap = new DatabaseSync(path.join(live, 'app.db'), { readOnly: true });
snap.exec(`VACUUM INTO '${path.join(dataDir, 'app.db').replace(/'/g, "''")}'`);
snap.close();
// Small images only (covers, page stills, thumbnails): copied, never linked.
const db = new DatabaseSync(path.join(dataDir, 'app.db'));
const copySmall = (file) => {
  if (!file || !file.startsWith(live + path.sep) || !fs.existsSync(file)) return;
  const st = fs.statSync(file);
  if (!st.isFile() || st.size > 3 * 1024 * 1024 || !/\.(png|jpe?g|webp)$/i.test(file)) return;
  const dest = path.join(dataDir, path.relative(live, file));
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(file, dest);
};
for (const r of db.prepare('SELECT cover_path FROM renders ORDER BY created_at DESC LIMIT 60').all()) copySmall(r.cover_path);
for (const a of db.prepare("SELECT path FROM assets WHERE kind IN ('page_still', 'screenshot', 'image', 'thumbnail', 'cover') ORDER BY created_at DESC LIMIT 120").all()) copySmall(a.path);
// The copy points at the throw-away folder: paths under the live data folder are rewritten.
for (const [table, col] of [['renders', 'video_path'], ['renders', 'cover_path'], ['renders', 'dir'], ['assets', 'path']]) {
  db.prepare(`UPDATE ${table} SET ${col} = replace(${col}, ?, ?) WHERE ${col} LIKE ?`).run(live, dataDir, `${live}%`);
}
const contentId = db.prepare("SELECT id FROM content_items WHERE state NOT IN ('cancelled') ORDER BY updated_at DESC LIMIT 1").get()?.id ?? null;
db.close();

const mod = (p) => import(pathToFileURL(path.join(app, p)).href);
const { launchBrowser } = await mod('src/media/cdp.js');
const port = 23000 + Math.floor(Math.random() * 400) * 2;
const base = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/server.js'], { cwd: app, env: { ...process.env, ASM_PORT: String(port), ASM_SHARE_PORT: String(port + 1), ASM_DATA_DIR: dataDir, ASM_NO_WORKER: '1', ASM_DISABLE_WHISPER: '1', ASM_NO_MODEL_DOWNLOADS: '1' }, stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ROUTES = [
  ['home', '#/home'], ['overview', '#/overview'], ['studio', '#/studio'], ...(contentId ? [['studio-item', `#/studio/${contentId}`], ['studio-aiedit', `#/studio/${contentId}`, 'aiedit']] : []),
  ['posts', '#/posts'], ['calendar', '#/calendar'], ['research', '#/research'], ['publishing', '#/publishing'], ['analytics', '#/analytics'],
  ['community', '#/community'], ['learning', '#/learning'], ['operations', '#/operations'], ['setup', '#/setup'],
];
let browser = null;
const made = [];
const errors = [];
try {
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
  await send('Page.navigate', { url: `${base}/launch?k=${key}` });
  await sleep(1500);
  for (const [name, hash, tab] of ROUTES.filter(([n]) => !only || only.includes(n))) {
    for (const [w, h] of [[1440, 900], [390, 844]]) {
      await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: w < 600 });
      await send('Page.navigate', { url: `${base}/${hash}` });
      await sleep(1800);
      if (tab) {
        await send('Runtime.evaluate', { expression: `document.querySelector('#detail-tabs [data-tab="${tab}"]')?.click()` });
        await sleep(1800);
      }
      const { result } = await send('Runtime.evaluate', { expression: 'Math.min(6000, document.documentElement.scrollHeight)', returnByValue: true });
      await send('Emulation.setDeviceMetricsOverride', { width: w, height: Math.max(h, result.value), deviceScaleFactor: 1, mobile: w < 600 });
      await sleep(400);
      const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
      const file = path.join(out, `${name}-${w}.png`);
      fs.writeFileSync(file, Buffer.from(shot.data, 'base64'));
      made.push(path.basename(file));
    }
  }
  console.log(JSON.stringify({ out, made, errors: errors.slice(0, 30) }, null, 1));
} catch (err) {
  console.log(JSON.stringify({ failed: String(err.message), out, made, errors: errors.slice(0, 30) }, null, 1));
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => {});
  server.kill();
  await sleep(800);
  fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
}
