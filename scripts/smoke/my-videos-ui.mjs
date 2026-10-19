// Browser smoke check of Home → "Meri videos" numbers in a real (headless) Edge: a throw-away app server and data
// folder with one video the app published 30 hours ago — its YouTube post has numbers, its Instagram post has none.
// Then: the YouTube chip shows its views; the Instagram chip is a ⟳ button with the "numbers nahi aaye" line; clicking
// it queues a reading of that post; no page wider than a phone (390 px). No network: nothing is fetched from a platform
// (the queued reading is checked in the database, not run).
// Run from PowerShell (Edge's pipe closes when started from Git Bash):
//   node scripts/smoke/my-videos-ui.mjs
// Prints JSON { seen, errors } and exits 1 on a failure.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-myvideos-'));
process.env.ASM_DATA_DIR = dataDir;
const mod = (p) => import(pathToFileURL(path.join(app, p)).href);
const { launchBrowser } = await mod('src/media/cdp.js');
const { openDatabase } = await mod('src/db/database.js');
const { createContentItem } = await mod('src/content/store.js');
const { newId, nowIso } = await mod('src/core/util.js');

const port = 21800 + Math.floor(Math.random() * 300) * 2;
const base = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/server.js'], { cwd: app, env: { ...process.env, ASM_PORT: String(port), ASM_SHARE_PORT: String(port + 1), ASM_DATA_DIR: dataDir, ASM_DISABLE_WHISPER: '1', ASM_NO_MODEL_DOWNLOADS: '1', ASM_MIN_FREE_BYTES: String(300e6) }, stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hoursAgo = (h) => new Date(Date.now() - h * 3_600_000).toISOString();
let browser = null;
const errors = [];
const seen = {};

try {
  for (let i = 0; i < 80; i += 1) {
    try { if ((await fetch(`${base}/api/health`)).ok) break; } catch { /* starting */ }
    await sleep(300);
  }
  const key = fs.readFileSync(path.join(dataDir, 'session.key'), 'utf8').trim();
  let db = openDatabase(path.join(dataDir, 'app.db'));
  const item = createContentItem(db, { title: 'AI ne police ko jhoothi murder tip bheji', series: 'ai-in-30', pillar: 'tutorial' });
  const at = hoursAgo(30);
  const ids = {};
  for (const [platform, url] of [['youtube', 'https://www.youtube.com/shorts/xXL14Fs9A7U'], ['instagram', 'https://www.instagram.com/reel/Del9-V7iEyF/']]) {
    ids[platform] = newId('post');
    db.run(`INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, remote_id, remote_url, published_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'apr_smoke', 'published', 'publish', ?, ?, ?, ?, ?)`, ids[platform], item.id, platform, `ver_${platform}`, `r${ids[platform]}`, url, at, at, at);
  }
  db.run("INSERT INTO metric_observations (post_id, platform, metric, value, collected_at, post_age_hours, snapshot_label, source) VALUES (?, 'youtube', 'views', 144, ?, 24, '24h', 'api')", ids.youtube, nowIso());
  // A second video whose Instagram numbers say why (Results → Views kyun?): 78 in 100 swiped within 3 seconds.
  const ltx = createContentItem(db, { title: 'LTX-2.5: free AI video', series: 'ai-in-30', pillar: 'tutorial' });
  const ltxPost = newId('post');
  db.run(`INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, remote_id, remote_url, published_at, created_at, updated_at)
    VALUES (?, ?, 'instagram', 'ver_ltx', 'apr_smoke', 'published', 'publish', ?, 'https://www.instagram.com/reel/LTX25demo/', ?, ?, ?)`, ltxPost, ltx.id, `r${ltxPost}`, hoursAgo(26), hoursAgo(26), hoursAgo(26));
  for (const [metric, value] of [['views', 129], ['reels_skip_rate', 78], ['ig_reels_avg_watch_time', 5468]]) {
    db.run("INSERT INTO metric_observations (post_id, platform, metric, value, collected_at, post_age_hours, snapshot_label, source) VALUES (?, 'instagram', ?, ?, ?, 24, '24h', 'api')", ltxPost, metric, value, nowIso());
  }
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
  await send('Page.navigate', { url: `${base}/#/home` });
  // Meri videos' cards (Home has other card sections): the two published videos.
  await waitFor(`document.querySelectorAll('.vid-card .mv-open').length === 2`);
  // The murder-tip card (its title is unique): YouTube's views, and ⟳ for Instagram's missing numbers.
  const card = `[...document.querySelectorAll('.vid-card')].find((c) => c.querySelector('.mv-open') && c.textContent.includes('murder tip'))`;
  seen.chips = await js(`[...${card}.querySelectorAll('.mv-chip')].map((c) => ({ tag: c.tagName, text: c.textContent.trim(), collect: c.dataset.collect ?? null }))`);
  seen.hint = await js(`${card}.querySelector('.mv-missing')?.textContent ?? ''`);
  seen.why = await js(`[...document.querySelectorAll('.vid-card .mv-why')].map((p) => p.textContent.trim())`);
  // "Aaj ka plan" above Meri videos: the last video and its verdict, when to post, comments off.
  seen.brief = await js(`({ heading: document.querySelector('.home-brief h3')?.textContent.trim(), parts: [...document.querySelectorAll('.home-brief .brief-title')].map((t) => t.textContent.trim()), last: document.querySelector('.home-brief .brief-last')?.textContent.replace(/\\s+/g, ' ').trim() ?? '' })`);
  // ⟳ asks for the Instagram numbers again: a reading of that post is queued.
  await js(`${card}.querySelector('[data-collect]').click()`);
  await sleep(1500);
  db = openDatabase(path.join(dataDir, 'app.db'));
  seen.queued = db.all("SELECT json_extract(payload_json, '$.postId') AS postId, json_extract(payload_json, '$.label') AS label FROM jobs WHERE type = 'analytics.collect'")
    .map((j) => ({ post: j.postId === ids.instagram ? 'instagram' : j.postId === ids.youtube ? 'youtube' : j.postId, label: j.label }));
  db.raw.close();
  // A phone: nothing wider than the screen, on Home and on Results → Views kyun? (its tables scroll inside).
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await sleep(800);
  seen.phoneWidth = await js(`Math.max(document.documentElement.scrollWidth, innerWidth)`);
  await send('Page.navigate', { url: `${base}/#/analytics` });
  await waitFor(`!!document.querySelector('#a-tabs [data-tab="why"]')`);
  await js(`document.querySelector('#a-tabs [data-tab="why"]').click()`);
  await waitFor(`!!document.querySelector('#a-body table')`);
  seen.results = await js(`({ heading: document.querySelector('#a-body h2')?.textContent, rows: [...document.querySelectorAll('#a-body table')[0].querySelectorAll('tbody tr')].map((r) => [...r.cells].map((c) => c.textContent.trim().replace(/\\s+/g, ' '))), kinds: [...document.querySelectorAll('#a-body table')[1].querySelectorAll('tbody tr')].map((r) => r.cells[0].textContent.trim()) })`);
  await sleep(400);
  seen.resultsPhoneWidth = await js(`Math.max(document.documentElement.scrollWidth, innerWidth)`);
  console.log(JSON.stringify({ seen, errors }, null, 1));
  const [yt, ig] = seen.chips;
  const ltxRow = seen.results.rows.find((r) => r[0].startsWith('LTX'));
  const ok = seen.chips.length === 2 && yt.tag === 'A' && yt.text === 'YT 144' && !yt.collect
    && ig.tag === 'BUTTON' && ig.text === 'IG ⟳' && ig.collect === ids.instagram && seen.hint.includes('Numbers nahi aaye')
    && seen.why.includes('⚠ Opening ne log kho diye')
    && seen.brief.heading === '☀️ Aaj ka plan' && seen.brief.parts.includes('🕖 Kab post karein') && seen.brief.parts.includes('💬 Comments') && seen.brief.last.includes('Opening ne log kho diye')
    && seen.queued.some((j) => j.post === 'instagram' && j.label === 'manual') && seen.phoneWidth <= 391
    && seen.results.heading === 'Views kam kyun?' && seen.results.rows.length === 2 && ltxRow?.[2] === '78%' && ltxRow?.[6].includes('78% ne pehle 3 second mein swipe')
    && seen.results.kinds.length >= 1 && seen.resultsPhoneWidth <= 391 && !errors.length;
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
