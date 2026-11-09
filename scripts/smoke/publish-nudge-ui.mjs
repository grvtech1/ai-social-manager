// Browser smoke check of the one-a-day nudge in Studio → Publish (20 Oct: four videos went out on 18 Oct within ten
// hours), in a real (headless) Edge: a throw-away app server and data folder with one approved video and another video
// posted two hours ago. Opening Publish names the other video; picking a time two days on clears the nudge; Schedule
// is never blocked. No network: nothing is published (the pop-up is closed without scheduling).
// Run from PowerShell (Edge's pipe closes when started from Git Bash):
//   node scripts/smoke/publish-nudge-ui.mjs
// Prints JSON { seen, errors } and exits 1 on a failure.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-nudge-'));
process.env.ASM_DATA_DIR = dataDir;
const mod = (p) => import(pathToFileURL(path.join(app, p)).href);
const { launchBrowser } = await mod('src/media/cdp.js');
const { openDatabase } = await mod('src/db/database.js');
const { paths } = await mod('src/config.js');
const { getSettings, updateSettings } = await mod('src/core/settings.js');
const { addVersion, approve, createContentItem } = await mod('src/content/store.js');
const { packageFromIdea } = await mod('src/scripting/template.js');
const { getIdea } = await mod('src/research/ideas.js');
const { newId, nowIso, sha256File } = await mod('src/core/util.js');

const port = 22400 + Math.floor(Math.random() * 300) * 2;
const base = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/server.js'], { cwd: app, env: { ...process.env, ASM_PORT: String(port), ASM_SHARE_PORT: String(port + 1), ASM_DATA_DIR: dataDir, ASM_DISABLE_WHISPER: '1', ASM_NO_MODEL_DOWNLOADS: '1', ASM_MIN_FREE_BYTES: String(300e6) }, stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let browser = null;
const errors = [];
const seen = {};

/** An approved video: a script, a (stand-in) render with its QC, and his approval. */
async function approvedVideo(db, settings, title) {
  const item = createContentItem(db, { title, series: 'ai-in-30', pillar: 'tutorial' });
  const v = addVersion(db, item.id, packageFromIdea(getIdea('agents-explained'), settings), { createdBy: 'smoke' });
  const dir = path.join(paths.media, item.id, 'smoke');
  fs.mkdirSync(dir, { recursive: true });
  const video = path.join(dir, 'final.mp4');
  fs.writeFileSync(video, Buffer.from(`stand-in video ${Math.random()}`));
  db.run("INSERT INTO renders (id, content_id, version_id, status, dir, video_path, video_sha256, duration_s, tts_provider, created_at, finished_at) VALUES (?, ?, ?, 'succeeded', ?, ?, ?, 30, 'upload', ?, ?)", newId('rnd'), item.id, v.id, dir, video, await sha256File(video), nowIso(), nowIso());
  db.run('INSERT INTO qc_reports (id, content_id, version_id, render_id, result, checks_json, created_at) VALUES (?, ?, ?, (SELECT id FROM renders WHERE version_id = ?), ?, ?, ?)', newId('qc'), item.id, v.id, v.id, 'warn', JSON.stringify([{ id: 'claims.sourced', status: 'pass', label: 'x', group: 'g', detail: '' }, { id: 'disclosure.ai', status: 'manual', label: 'x', group: 'g', detail: '' }]), nowIso());
  db.run("UPDATE content_items SET state = 'review_required', title = ? WHERE id = ?", title, item.id);
  await approve(db, item.id, { reviewer: 'owner', versionId: v.id, acknowledged: ['disclosure.ai'] });
  return item.id;
}

try {
  for (let i = 0; i < 80; i += 1) {
    try { if ((await fetch(`${base}/api/health`)).ok) break; } catch { /* starting */ }
    await sleep(300);
  }
  const key = fs.readFileSync(path.join(dataDir, 'session.key'), 'utf8').trim();
  const db = openDatabase(path.join(dataDir, 'app.db'));
  updateSettings(db, { publishing: { mode: 'publish_approved' } }, 'smoke');
  const settings = getSettings(db);
  const mine = await approvedVideo(db, settings, 'ChatGPT ko baar baar intro? Custom Instructions set karo');
  const argon = createContentItem(db, { title: 'Gemini 4 Argon ne ye sab banaya', series: 'ai-in-30', pillar: 'tutorial' });
  const twoHoursAgo = new Date(Date.now() - 2 * 3_600_000).toISOString();
  db.run(`INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, remote_id, remote_url, published_at, created_at, updated_at)
    VALUES (?, ?, 'youtube', 'ver_argon', 'apr_argon', 'published', 'publish', 'rArgon', 'https://www.youtube.com/shorts/argonDemo1', ?, ?, ?)`, newId('post'), argon.id, twoHoursAgo, twoHoursAgo, twoHoursAgo);
  db.raw.close();

  browser = await launchBrowser({ width: 1300, height: 1000 });
  const { cdp } = browser;
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (m, p = {}) => cdp.send(m, p, sessionId);
  cdp.on('Runtime.exceptionThrown', (p, sid) => { if (sid === sessionId) errors.push(`exception: ${p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text}`); });
  cdp.on('Runtime.consoleAPICalled', (p, sid) => { if (sid === sessionId && ['error', 'assert'].includes(p.type)) errors.push(`console.${p.type}: ${p.args.map((a) => a.value ?? a.description).join(' ')}`); });
  cdp.on('Log.entryAdded', (p, sid) => { if (sid === sessionId && p.entry.level === 'error') errors.push(`log: ${p.entry.text} ${p.entry.url ?? ''}`); });
  await send('Runtime.enable');
  await send('Log.enable');
  await send('Page.enable');
  const js = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(`page: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
    return r.result.value;
  };
  const waitFor = async (expression, ms = 20000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (await js(expression).catch(() => false)) return true;
      await sleep(300);
    }
    throw new Error(`timed out waiting for: ${expression}`);
  };
  await send('Page.navigate', { url: `${base}/launch?k=${key}` });
  await sleep(1500);
  await send('Page.navigate', { url: `${base}/#/studio/${mine}` });
  await waitFor(`!!document.querySelector('[data-act="publish"], [data-next="publish"]')`);
  await js(`document.querySelector('[data-next="publish"]') ? document.querySelector('[data-next="publish"]').click() : document.querySelector('[data-act="publish"]').click()`);
  await waitFor(`!!document.querySelector('.modal [data-spacing] .alert')`);
  seen.nudge = await js(`document.querySelector('.modal [data-spacing]').textContent.trim()`);
  // Two days on: nothing close, no nudge; Schedule stays usable throughout.
  await js(`(() => { const d = document.querySelector('.modal [name=date]'); const t = new Date(Date.now() + 2 * 86400000); d.value = t.toISOString().slice(0, 10); d.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await sleep(300);
  seen.later = await js(`document.querySelector('.modal [data-spacing]').textContent.trim()`);
  seen.scheduleEnabled = await js(`!document.querySelector('.modal [data-go]').disabled`);
  await js(`document.querySelector('.modal [data-close]').click()`);
  console.log(JSON.stringify({ seen, errors }, null, 1));
  const ok = seen.nudge.includes('ek aur video') && seen.nudge.includes('Gemini 4 Argon ne ye sab banaya') && seen.nudge.includes('post hua')
    && seen.later === '' && seen.scheduleEnabled && !errors.length;
  if (!ok) process.exitCode = 1;
} catch (err) {
  console.log(JSON.stringify({ failed: String(err.message), seen, errors }, null, 1));
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => {});
  server.kill();
  await sleep(800);
  fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
}
