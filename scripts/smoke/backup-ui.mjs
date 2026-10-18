// Browser smoke check of the backup folder's vault in a real (headless) Edge: a throw-away app server and data folder
// with one recording, a throw-away "backup folder" (standing in for G:\My Drive), then Operations → Back up now (the
// job runs, the vault gets its first snapshot, the laptop copy is database-only), Test vault, and the page at phone
// width. Run from PowerShell (Edge's pipe closes when started from Git Bash):
//   node scripts/smoke/backup-ui.mjs [screenshot folder]
// Prints JSON { seen, errors } and exits 1 on a failure.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const shots = process.argv[2] ? path.resolve(process.argv[2]) : null;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-ui-'));
const folder = path.join(dataDir, 'backup-folder');
fs.mkdirSync(folder);
process.env.ASM_DATA_DIR = dataDir;
const mod = (p) => import(pathToFileURL(path.join(app, p)).href);
const { launchBrowser } = await mod('src/media/cdp.js');
const { openDatabase } = await mod('src/db/database.js');
const { nowIso } = await mod('src/core/util.js');

const port = 23000 + Math.floor(Math.random() * 400) * 2;
const base = `http://127.0.0.1:${port}`;
// The throw-away data folder is on a nearly full laptop disk: the vault's floor is lowered for this check only.
const server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/server.js'], { cwd: app, env: { ...process.env, ASM_PORT: String(port), ASM_SHARE_PORT: String(port + 1), ASM_DATA_DIR: dataDir, ASM_DISABLE_WHISPER: '1', ASM_NO_MODEL_DOWNLOADS: '1', ASM_MIN_FREE_BYTES: String(300e6) }, stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let browser = null;
const errors = [];
const seen = {};
try {
  for (let i = 0; i < 80; i += 1) {
    try { if ((await fetch(`${base}/api/health`)).ok) break; } catch { /* starting */ }
    await sleep(300);
  }
  const key = fs.readFileSync(path.join(dataDir, 'session.key'), 'utf8').trim();
  const take = path.join(dataDir, 'uploads', 'ast_smoketake.mp4');
  fs.writeFileSync(take, Buffer.alloc(256 * 1024, 3));
  const db = openDatabase(path.join(dataDir, 'app.db'));
  db.run("INSERT INTO assets (id, kind, path, origin, usage_rights, created_at) VALUES ('ast_smoketake', 'presenter_video', ?, 'user_upload', 'owned', ?)", take, nowIso());
  db.raw.close();

  browser = await launchBrowser({ width: 1300, height: 1100 });
  const { cdp } = browser;
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (m, p = {}) => cdp.send(m, p, sessionId);
  cdp.on('Runtime.exceptionThrown', (p, sid) => { if (sid === sessionId) errors.push(`exception: ${p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text}`); });
  cdp.on('Runtime.consoleAPICalled', (p, sid) => { if (sid === sessionId && ['error', 'assert'].includes(p.type)) errors.push(`console.${p.type}: ${p.args.map((a) => a.value ?? a.description).join(' ')}`); });
  cdp.on('Page.javascriptDialogOpening', (p, sid) => { if (sid === sessionId) send('Page.handleJavaScriptDialog', { accept: true }).catch(() => {}); });
  await send('Runtime.enable');
  await send('Page.enable');
  const js = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(`page: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
    return r.result.value;
  };
  const waitFor = async (expression, ms = 30000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (await js(expression).catch(() => false)) return true;
      await sleep(300);
    }
    throw new Error(`timed out waiting for: ${expression}`);
  };
  const toasts = () => js(`[...document.querySelectorAll('#toasts .toast')].map((t) => t.textContent)`);
  const shot = async (name) => {
    if (!shots) return;
    fs.mkdirSync(shots, { recursive: true });
    const { data } = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
    fs.writeFileSync(path.join(shots, `${name}.png`), Buffer.from(data, 'base64'));
  };
  await send('Page.navigate', { url: `${base}/launch?k=${key}` });
  await sleep(1500);

  // 1. Off: the card says how to turn it on.
  await send('Page.navigate', { url: `${base}/#/operations` });
  await waitFor(`!!document.querySelector('[data-backup]')`);
  seen.off = await js(`document.querySelector('.alert.info')?.textContent.includes('Google Drive for desktop')`);
  if (!seen.off) throw new Error('the card does not say how to turn the vault on');

  // 2. The backup folder set (Setup does the same PUT), then Back up now. (The throw-away app's own daily jobs may run
  // first, the daily backup among them: the button's job waits its turn.)
  const write = (method, url, body) => js(`fetch(${JSON.stringify(url)}, { method: ${JSON.stringify(method)}, credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': document.querySelector('meta[name="csrf-token"]').content }, body: ${JSON.stringify(JSON.stringify(body))} }).then((r) => r.status)`);
  await write('POST', '/api/ops/pause', { component: 'scheduler', paused: true });
  const saved = await write('PUT', '/api/settings', { backup: { copyToDir: folder } });
  if (saved !== 200) throw new Error(`saving the backup folder answered ${saved}`);
  await send('Page.navigate', { url: `${base}/#/setup` });
  await sleep(500);
  await send('Page.navigate', { url: `${base}/#/operations` });
  await waitFor(`document.body.textContent.includes('Vault in')`);
  await js(`document.querySelector('[data-backup]').click()`);
  await waitFor(`[...document.querySelectorAll('#toasts .toast')].some((t) => t.textContent.startsWith('Backup written') || t.textContent.startsWith('Backup failed'))`, 240000);
  await waitFor(`!!document.querySelector('[data-vault-verify]')`, 20000);
  seen.backupToast = (await toasts()).find((t) => t.startsWith('Backup written'));
  if (!/vault: \d+ new file/.test(seen.backupToast ?? '')) throw new Error(`no vault in the backup toast: ${JSON.stringify(await toasts())}`);
  seen.vaultLine = await js(`[...document.querySelectorAll('p.small')].map((p) => p.textContent).find((t) => t.startsWith('Vault in'))`);
  seen.databaseOnlyBadge = await js(`[...document.querySelectorAll('.badge.info')].some((b) => b.textContent === 'database only')`);
  if (!seen.databaseOnlyBadge) throw new Error('the laptop copy is not shown as database only');
  await shot('backups-1300');

  // 3. Test vault.
  await js(`document.querySelector('[data-vault-verify]').click()`);
  await waitFor(`[...document.querySelectorAll('#toasts .toast')].some((t) => t.textContent.startsWith('Vault test'))`);
  seen.testToast = (await toasts()).find((t) => t.startsWith('Vault test'));
  if (!seen.testToast.startsWith('Vault test passed')) throw new Error(seen.testToast);

  // 4. Phone width: nothing wider than the screen.
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await sleep(800);
  seen.phoneOverflow = await js(`document.documentElement.scrollWidth > window.innerWidth + 1`);
  await shot('backups-390');
  if (seen.phoneOverflow) errors.push('the page is wider than a phone screen');
  console.log(JSON.stringify({ seen, errors }, null, 1));
  if (errors.length) process.exitCode = 1;
} catch (err) {
  console.log(JSON.stringify({ failed: String(err.message), seen, errors }, null, 1));
  process.exitCode = 1;
} finally {
  await browser?.close?.().catch(() => {});
  server.kill();
  await sleep(500);
  try {
    fs.rmSync(dataDir, { recursive: true, force: true });
  } catch {
    // Windows may still hold a handle; the OS temp cleaner removes it.
  }
}
