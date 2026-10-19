// Browser smoke check of Ideas → "Abhi trending" in a real (headless) Edge: a throw-away app server and data folder
// with a trends snapshot (a Google search that matches a researched topic and one that does not, two Google News
// India top tech stories (one matched), two YouTube India videos). Then: the three columns and their items; Video
// banao / Post banao on a matched trend; Research karo on a Google search (its news link prefilled in "URL add karo")
// and on a Google News story (its outlet filled in, the link left for him to paste, with the hint why); the picks'
// why-chips (the live trend first); no page wider than a phone (390 px). No network: nothing is fetched from Google
// or YouTube.
// Run from PowerShell (Edge's pipe closes when started from Git Bash):
//   node scripts/smoke/trending-ui.mjs
// Prints JSON { seen, errors } and exits 1 on a failure.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-trending-'));
process.env.ASM_DATA_DIR = dataDir;
const mod = (p) => import(pathToFileURL(path.join(app, p)).href);
const { launchBrowser } = await mod('src/media/cdp.js');
const { openDatabase } = await mod('src/db/database.js');
const { getSettings } = await mod('src/core/settings.js');
const { rescoreTopic } = await mod('src/research/collector.js');
const { SNAPSHOT_KEY } = await mod('src/research/trending.js');
const { newId, nowIso } = await mod('src/core/util.js');

const port = 21000 + Math.floor(Math.random() * 400) * 2;
const base = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/server.js'], { cwd: app, env: { ...process.env, ASM_PORT: String(port), ASM_SHARE_PORT: String(port + 1), ASM_DATA_DIR: dataDir, ASM_DISABLE_WHISPER: '1', ASM_NO_MODEL_DOWNLOADS: '1', ASM_MIN_FREE_BYTES: String(300e6) }, stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hoursAgo = (h) => new Date(Date.now() - h * 3_600_000).toISOString();
let browser = null;
const errors = [];
const seen = {};

/** A researched topic with evidence from `pubs`, published `ageH` hours ago. */
function seed(db, title, pubs, ageH) {
  const ids = pubs.map((publisher) => {
    const id = newId('ev');
    db.run(`INSERT INTO evidence (id, source_id, url, publisher, title, summary, published_at, retrieved_at, trust_tier, status, claims_json)
      VALUES (?, NULL, ?, ?, ?, 'summary', ?, ?, 'reputable', 'active', '[]')`, id, `https://${publisher.toLowerCase().replace(/\W/g, '')}.example.com/${id}`, publisher, title, hoursAgo(ageH), nowIso());
    return id;
  });
  const id = newId('top');
  db.run(`INSERT INTO topics (id, title, pillar, series, kind, status, score, label, evidence_ids_json, origin, expires_at, created_at, updated_at)
    VALUES (?, ?, 'news', 'ai-news', 'time_sensitive', 'candidate', 0.5, 'editorial_recommendation', ?, 'research', ?, ?, ?)`,
  id, title, JSON.stringify(ids), new Date(Date.now() + 5 * 86_400_000).toISOString(), nowIso(), nowIso());
  return id;
}

try {
  for (let i = 0; i < 80; i += 1) {
    try { if ((await fetch(`${base}/api/health`)).ok) break; } catch { /* starting */ }
    await sleep(300);
  }
  const key = fs.readFileSync(path.join(dataDir, 'session.key'), 'utf8').trim();
  const db = openDatabase(path.join(dataDir, 'app.db'));
  const settings = getSettings(db);
  const iphone = seed(db, 'Apple iPhone 17 Pro price cut in India: new price and offers', ['Mint'], 5);
  const whatsapp = seed(db, 'WhatsApp brings usernames to chats in India', ['Mint', 'The Indian Express', 'Gadgets 360'], 4);
  const trend = { source: 'google', query: 'iphone 17 pro', traffic: 20000, trafficLabel: '20K+', seenAt: nowIso() };
  rescoreTopic(db, iphone, settings, { demand: { trend } });
  const snapshot = {
    fetchedAt: nowIso(),
    scope: 'ai_tech',
    google: { ok: true, total: 20, items: [
      { query: 'iphone 17 pro', traffic: 20000, trafficLabel: '20K+', startedAt: hoursAgo(2), topicId: iphone, news: [{ title: 'iPhone 17 Pro gets a price cut in India', url: 'https://www.livemint.com/technology/iphone-17-pro-price-cut.html', source: 'Mint' }] },
      { query: 'chatgpt down', traffic: 5000, trafficLabel: '5K+', startedAt: hoursAgo(1), topicId: null, news: [{ title: 'ChatGPT down for thousands of users in India', url: 'https://indianexpress.com/article/technology/chatgpt-down/', source: 'The Indian Express' }] },
    ] },
    gnews: { ok: true, total: 30, items: [
      { rank: 1, title: 'WhatsApp brings usernames to chats in India', source: 'Mint', url: 'https://news.google.com/rss/articles/CBMiWHdoYXRzYXBw?oc=5', publishedAt: hoursAgo(3), sites: 3, outlets: ['Mint', 'The Indian Express', 'Gadgets 360'], topicId: whatsapp },
      { rank: 2, title: 'Galaxy F70 5G price in India explained', source: 'GSMArena.com', url: 'https://news.google.com/rss/articles/CBMiR2FsYXh5?oc=5', publishedAt: hoursAgo(5), sites: 4, outlets: ['GSMArena.com', 'FoneArena.com', 'TelecomTalk', 'tech-insider.org'], topicId: null },
    ] },
    youtube: { ok: true, items: [
      { rank: 1, videoId: 'a1', title: 'iPhone 17 Pro unboxing in Hindi', channel: 'Tech Burner', views: 900000, perHour: 30000, url: 'https://www.youtube.com/watch?v=a1', topicId: iphone },
      { rank: 2, videoId: 'b2', title: 'Ye 5 AI tools aapka kaam aadha kar denge', channel: 'AI Wala', views: 120000, perHour: 12000, url: 'https://www.youtube.com/watch?v=b2', topicId: null },
    ] },
  };
  db.run('INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json', SNAPSHOT_KEY, JSON.stringify(snapshot), nowIso());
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
  await send('Page.navigate', { url: `${base}/#/research` });
  await waitFor(`!!document.querySelector('#trending .trend-cols')`);
  await waitFor(`document.querySelectorAll('.ideas-pick-card').length > 0`);
  seen.heading = await js(`document.querySelector('#trending h2')?.textContent`);
  seen.columns = await js(`[...document.querySelectorAll('#trending .trend-col h3')].map((h) => h.textContent)`);
  seen.items = await js(`[...document.querySelectorAll('#trending .trend-col')].map((c) => c.querySelectorAll('.trend-item').length)`);
  seen.matchedActions = await js(`[...document.querySelectorAll('#trending .trend-col')][0].querySelector('.trend-item').textContent.includes('Video banao') && !!document.querySelector('#trending [data-post]')`);
  seen.searches = await js(`[...document.querySelectorAll('#trending .badge.warn')].map((b) => b.textContent)`);
  seen.newsSites = await js(`[...document.querySelectorAll('#trending .trend-col:nth-child(2) .badge.info')].map((b) => b.textContent)`);
  seen.newsMatched = await js(`!!document.querySelector('#trending .trend-col:nth-child(2) [data-produce]')`);
  seen.chips = await js(`[...document.querySelectorAll('.ideas-pick-chip')].map((c) => c.textContent)`);
  // Research karo: the news link of the unmatched trend in "URL add karo", for him to check.
  await js(`document.querySelector('#trending [data-research^="google:"]').click()`);
  await waitFor(`!!document.querySelector('#ev-form [name=url]')`);
  seen.prefilled = await js(`({ url: document.querySelector('#ev-form [name=url]').value, publisher: document.querySelector('#ev-form [name=publisher]').value, tier: document.querySelector('#ev-form [name=trust_tier]').value, vendor: document.querySelector('#ev-form [name=is_vendor]').checked })`);
  seen.googleHint = await js(`!!document.querySelector('#ev-form [data-hint]')`);
  await js(`document.querySelector('.modal [data-close]').click()`);
  await waitFor(`!document.querySelector('#ev-form')`);
  // Research karo on a Google News story: its outlet in the form, the link left empty with the hint to paste it.
  await js(`document.querySelector('#trending [data-research^="gnews:"]').click()`);
  await waitFor(`!!document.querySelector('#ev-form [name=url]')`);
  seen.gnewsPrefill = await js(`({ url: document.querySelector('#ev-form [name=url]').value, publisher: document.querySelector('#ev-form [name=publisher]').value, tier: document.querySelector('#ev-form [name=trust_tier]').value, hint: document.querySelector('#ev-form [data-hint]')?.textContent ?? '' })`);
  // He pastes the article's own link: the tier follows its address.
  seen.tierAfterPaste = await js(`(() => { const u = document.querySelector('#ev-form [name=url]'); u.value = 'https://www.livemint.com/technology/galaxy-f70.html'; u.dispatchEvent(new Event('input', { bubbles: true })); return document.querySelector('#ev-form [name=trust_tier]').value; })()`);
  await js(`document.querySelector('.modal [data-close]').click()`);
  await waitFor(`!document.querySelector('#ev-form')`);
  // A phone: nothing wider than the screen.
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await sleep(800);
  seen.phoneWidth = await js(`Math.max(document.documentElement.scrollWidth, innerWidth)`);
  console.log(JSON.stringify({ seen, errors }, null, 1));
  const ok = seen.heading?.startsWith('Abhi trending') && seen.columns.length === 3 && seen.columns[1].includes('Google News') && seen.items.join(',') === '2,2,2' && seen.matchedActions
    && seen.searches.includes('20K+ searches') && seen.newsSites.join(',') === '3 sites,4 sites' && seen.newsMatched && seen.chips.some((c) => c.includes('Google India: 20K+ searches'))
    && seen.prefilled.url.includes('indianexpress.com') && seen.prefilled.publisher === 'The Indian Express' && seen.prefilled.tier === 'reputable' && seen.prefilled.vendor === false && !seen.googleHint
    && seen.gnewsPrefill.url === '' && seen.gnewsPrefill.publisher === 'GSMArena.com' && seen.gnewsPrefill.tier === 'community' && seen.gnewsPrefill.hint.includes('asli link') && seen.tierAfterPaste === 'reputable'
    && seen.phoneWidth <= 391 && !errors.length;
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
