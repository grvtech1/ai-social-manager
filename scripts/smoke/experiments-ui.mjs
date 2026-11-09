// Browser smoke check of Results → Experiments → "Prayog jo khud chal rahe hain" in a real (headless) Edge: a
// throw-away app server and data folder with six published Instagram videos a day old — three on his face (about half
// swiped within 3 s), three in an AI voice (about three in four swiped). Then: the three prayog are shown; "Chehra vs AI
// awaaz" has a side each and says his face looks better; "Rule banaun?" offers the face lesson, and Haan confirms it
// (the card then shows it as applied); the hook prayog says which side the next script gets; no page wider than a
// phone (390 px). No network.
// Run from PowerShell (Edge's pipe closes when started from Git Bash):
//   node scripts/smoke/experiments-ui.mjs
// Prints JSON { seen, errors } and exits 1 on a failure.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-prayog-'));
process.env.ASM_DATA_DIR = dataDir;
const mod = (p) => import(pathToFileURL(path.join(app, p)).href);
const { launchBrowser } = await mod('src/media/cdp.js');
const { openDatabase } = await mod('src/db/database.js');
const { paths } = await mod('src/config.js');
const { getSettings } = await mod('src/core/settings.js');
const { addVersion, approve, createContentItem } = await mod('src/content/store.js');
const { packageFromIdea } = await mod('src/scripting/template.js');
const { getIdea } = await mod('src/research/ideas.js');
const { newId, nowIso, sha256File } = await mod('src/core/util.js');

const port = 23000 + Math.floor(Math.random() * 300) * 2;
const base = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/server.js'], { cwd: app, env: { ...process.env, ASM_PORT: String(port), ASM_SHARE_PORT: String(port + 1), ASM_DATA_DIR: dataDir, ASM_DISABLE_WHISPER: '1', ASM_NO_MODEL_DOWNLOADS: '1', ASM_MIN_FREE_BYTES: String(300e6) }, stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let browser = null;
const errors = [];
const seen = {};

/** A published Instagram video a day old: who spoke (his face or an AI voice) and how many swiped within 3 s. */
async function published(db, settings, { mode, tts, skip }) {
  const item = createContentItem(db, { title: `Video ${newId('t')}`, series: 'ai-in-30', pillar: 'news' });
  const pkg = packageFromIdea(getIdea('agents-explained'), settings);
  const v = addVersion(db, item.id, pkg, { createdBy: 'smoke' });
  const dir = path.join(paths.media, item.id, 'smoke');
  fs.mkdirSync(dir, { recursive: true });
  const video = path.join(dir, 'final.mp4');
  fs.writeFileSync(video, Buffer.from(`stand-in video ${Math.random()}`));
  const renderId = newId('rnd');
  db.run("INSERT INTO renders (id, content_id, version_id, status, dir, video_path, video_sha256, duration_s, tts_provider, created_at, finished_at) VALUES (?, ?, ?, 'succeeded', ?, ?, ?, 60, 'upload', ?, ?)", renderId, item.id, v.id, dir, video, await sha256File(video), nowIso(), nowIso());
  db.run('INSERT INTO qc_reports (id, content_id, version_id, render_id, result, checks_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', newId('qc'), item.id, v.id, renderId, 'warn', JSON.stringify([{ id: 'claims.sourced', status: 'pass', label: 'x', group: 'g', detail: '' }, { id: 'disclosure.ai', status: 'manual', label: 'x', group: 'g', detail: '' }]), nowIso());
  db.run("UPDATE content_items SET state = 'review_required' WHERE id = ?", item.id);
  await approve(db, item.id, { reviewer: 'owner', versionId: v.id, acknowledged: ['disclosure.ai'] });
  db.run('UPDATE content_versions SET package_json = ? WHERE id = ?', JSON.stringify({ ...pkg, presenter: { ...(pkg.presenter ?? {}), mode } }), v.id);
  db.run('UPDATE renders SET tts_provider = ? WHERE id = ?', tts, renderId);
  const approval = db.get('SELECT id FROM approvals WHERE content_id = ? ORDER BY created_at DESC LIMIT 1', item.id);
  const at = new Date(Date.now() - 30 * 3_600_000).toISOString();
  const post = newId('post');
  db.run(`INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, remote_id, remote_url, published_at, created_at, updated_at)
    VALUES (?, ?, 'instagram', ?, ?, 'published', 'publish', ?, 'https://www.instagram.com/reel/smoke/', ?, ?, ?)`, post, item.id, v.id, approval.id, `r${post}`, at, at, at);
  for (const [metric, value] of [['views', 300], ['reels_skip_rate', skip]]) {
    db.run("INSERT INTO metric_observations (post_id, platform, metric, value, collected_at, post_age_hours, snapshot_label, source) VALUES (?, 'instagram', ?, ?, ?, 24, '24h', 'api')", post, metric, value, nowIso());
  }
}

try {
  for (let i = 0; i < 80; i += 1) {
    try { if ((await fetch(`${base}/api/health`)).ok) break; } catch { /* starting */ }
    await sleep(300);
  }
  const key = fs.readFileSync(path.join(dataDir, 'session.key'), 'utf8').trim();
  let db = openDatabase(path.join(dataDir, 'app.db'));
  const settings = getSettings(db);
  for (const skip of [50, 52, 48]) await published(db, settings, { mode: 'camera', tts: 'upload', skip });
  for (const skip of [76, 78, 74]) await published(db, settings, { mode: 'none', tts: 'indicf5-clone', skip });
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
  await send('Page.navigate', { url: `${base}/#/analytics` });
  await waitFor(`!!document.querySelector('#a-tabs [data-tab="experiments"]')`);
  await js(`document.querySelector('#a-tabs [data-tab="experiments"]').click()`);
  await waitFor(`document.querySelectorAll('#a-body .live-exp').length === 3`);
  const read = `[...document.querySelectorAll('#a-body .live-exp')].map((x) => ({ name: x.querySelector('strong')?.textContent, lines: [...x.querySelectorAll('li')].map((l) => l.textContent.trim()), text: x.textContent.replace(/\\s+/g, ' ').trim(), yes: x.querySelector('[data-rule-yes]')?.dataset.ruleYes ?? null }))`;
  seen.before = await js(read);
  await js(`document.querySelector('#a-body [data-rule-yes="presenter.face_more"]').click()`);
  await waitFor(`[...document.querySelectorAll('#a-body .live-exp')].some((x) => x.textContent.includes('✓ Rule laga'))`);
  seen.after = await js(read);
  db = openDatabase(path.join(dataDir, 'app.db'));
  seen.rule = db.get("SELECT status FROM learned_rules WHERE key = 'presenter.face_more'")?.status ?? null;
  db.raw.close();
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await sleep(800);
  seen.phoneWidth = await js(`Math.max(document.documentElement.scrollWidth, innerWidth)`);
  console.log(JSON.stringify({ seen, errors }, null, 1));
  const face = seen.before.find((x) => x.name === 'Chehra vs AI awaaz');
  const hook = seen.before.find((x) => x.name === 'Hook: aapka fayda vs hairani');
  const faceAfter = seen.after.find((x) => x.name === 'Chehra vs AI awaaz');
  const ok = face?.lines[0]?.startsWith('Instagram: Aapka chehra 3 videos') && face.text.includes('"Aapka chehra" behtar lag raha hai') && face.yes === 'presenter.face_more'
    && hook?.text.includes('Agla naya script: Hook: aapka fayda') && faceAfter.text.includes('✓ Rule laga') && !faceAfter.yes
    && seen.rule === 'confirmed' && seen.phoneWidth <= 391 && !errors.length;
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
