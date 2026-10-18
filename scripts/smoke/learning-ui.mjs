// Browser smoke check of editor v2's screens in a real (headless) Edge: a throw-away app server and data folder, a
// video waiting for review, then: 💬 Feedback under the video (a rating, unsure words, the chip that sorts them, the
// rule it suggests confirmed), the half-screen switch in Studio → AI Edit (clip on top), and the Rules tab (starter
// pack, undo). Run from PowerShell (Edge's pipe closes when started from Git Bash):
//   node scripts/smoke/learning-ui.mjs
// Prints JSON { seen, errors } and exits 1 on a failure.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-ui-'));
process.env.ASM_DATA_DIR = dataDir;
const mod = (p) => import(pathToFileURL(path.join(app, p)).href);
const { launchBrowser } = await mod('src/media/cdp.js');
const { openDatabase } = await mod('src/db/database.js');
const { getSettings } = await mod('src/core/settings.js');
const { addVersion, createContentItem } = await mod('src/content/store.js');
const { packageFromIdea } = await mod('src/scripting/template.js');
const { getIdea } = await mod('src/research/ideas.js');
const { newId, nowIso, sha256File } = await mod('src/core/util.js');

const port = 23000 + Math.floor(Math.random() * 400) * 2;
const base = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/server.js'], { cwd: app, env: { ...process.env, ASM_PORT: String(port), ASM_SHARE_PORT: String(port + 1), ASM_DATA_DIR: dataDir, ASM_DISABLE_WHISPER: '1', ASM_NO_MODEL_DOWNLOADS: '1' }, stdio: 'ignore' });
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
  const db = openDatabase(path.join(dataDir, 'app.db'));
  const settings = getSettings(db);
  const idea = getIdea('counter-arguments');
  const item = createContentItem(db, { title: 'Editor v2 smoke', series: idea.series, pillar: idea.pillar });
  const b = packageFromIdea(idea, settings);
  const scenes = b.scenes.slice(0, 4).map((s, i) => ({ ...s, id: `p${i + 1}`, claimIds: [] }));
  scenes[1] = { ...scenes[1], layout: 'split', broll: { kind: 'motion', motion: { type: 'big', value: '8 October' } } };
  const v = addVersion(db, item.id, {
    ...b, scenes, claims: [], sources: [], presenter: { mode: 'photo', assetId: null, focusY: 0.4 },
    storyboard: { madeAt: nowIso(), by: 'rules', approvedAt: null, scenes: scenes.map((s) => ({ sceneId: s.id, kind: s.broll ? 'big' : 'face', by: 'rules', why: 'Made by the rules for this check.', notes: [] })) },
  }, { createdBy: 'test' });
  // A finished render to review (a stand-in file: the page only needs it to exist).
  const dir = path.join(dataDir, 'media', item.id, 'fake');
  fs.mkdirSync(dir, { recursive: true });
  const video = path.join(dir, 'final.mp4');
  fs.writeFileSync(video, 'stand-in video');
  const renderId = newId('rnd');
  db.run("INSERT INTO renders (id, content_id, version_id, status, dir, video_path, video_sha256, duration_s, tts_provider, created_at, finished_at) VALUES (?, ?, ?, 'succeeded', ?, ?, ?, 30, 'upload', ?, ?)", renderId, item.id, v.id, dir, video, await sha256File(video), nowIso(), nowIso());
  db.run('INSERT INTO qc_reports (id, content_id, version_id, render_id, result, checks_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', newId('qc'), item.id, v.id, renderId, 'warn', JSON.stringify([{ id: 'writing.spoken', status: 'warn', label: 'x', group: 'Human', detail: 'a line ends without a verb' }]), nowIso());
  db.run("UPDATE content_items SET state = 'review_required' WHERE id = ?", item.id);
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
  const waitFor = async (expression, ms = 20000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (await js(expression).catch(() => false)) return true;
      await sleep(300);
    }
    throw new Error(`timed out waiting for: ${expression}`);
  };
  const apiGet = (p) => js(`fetch(${JSON.stringify(p)}, { credentials: 'same-origin' }).then((r) => r.json())`);
  await send('Page.navigate', { url: `${base}/launch?k=${key}` });
  await sleep(1500);

  // 1. 💬 Feedback under the video: 👎, unsure words, the chip, the rule it suggests.
  await send('Page.navigate', { url: `${base}/#/studio/${item.id}` });
  await waitFor(`!!document.querySelector('[data-act="feedback"]')`);
  await js(`document.querySelector('[data-act="feedback"]').click()`);
  await waitFor(`!!document.querySelector('.modal [data-fb-send]')`);
  await js(`document.querySelector('.modal [data-rate="down"]').click()`);
  await js(`document.querySelector('.modal [data-fb-text]').value = 'speed thodi off lagi'`);
  await js(`document.querySelector('.modal [data-fb-send]').click()`);
  await waitFor(`!!document.querySelector('.modal [data-pick="pace_down"]')`);
  seen.question = await js(`document.querySelector('.modal [data-fb-result] strong')?.textContent`);
  await js(`document.querySelector('.modal [data-pick="pace_down"]').click()`);
  await waitFor(`!!document.querySelector('.modal [data-rule="pace.natural"]')`);
  seen.understood = await js(`[...document.querySelectorAll('.modal [data-fb-result] .badge')].map((b) => b.textContent)`);
  await js(`document.querySelector('.modal [data-rule="pace.natural"]').click()`);
  await waitFor(`document.querySelector('.modal [data-rule="pace.natural"]')?.disabled === true`);
  await waitFor(`document.querySelector('.modal [data-fb-list] .qc-item')?.textContent.includes('too fast')`);
  seen.listed = await js(`document.querySelector('.modal [data-fb-list] .qc-item')?.textContent.replace(/\\s+/g, ' ').trim()`);
  const rules1 = await apiGet('/api/learning/rules');
  seen.paceRule = (rules1.data ?? rules1).rules.find((r) => r.key === 'pace.natural')?.status;
  if (seen.paceRule !== 'confirmed') throw new Error(`pace.natural should be confirmed, is ${seen.paceRule}`);
  await js(`document.querySelector('.modal [data-close]').click()`);

  // 2. The half-screen switch: clip on top, for this video.
  await js(`document.querySelector('#detail-tabs [data-tab="aiedit"]')?.click()`);
  await waitFor(`!!document.querySelector('[data-split-order="clipTop"]')`);
  seen.splitBefore = await js(`document.querySelector('[data-split-order][aria-pressed="true"]')?.textContent`);
  await js(`document.querySelector('[data-split-order="clipTop"]').click()`);
  await waitFor(`document.querySelector('[data-split-order][aria-pressed="true"]')?.textContent === 'Clip on top'`);
  const sb = await apiGet(`/api/content/${item.id}/storyboard`);
  seen.splitAfter = (sb.data ?? sb).splitOrder;
  if (seen.splitAfter?.now !== 'clipTop' || !seen.splitAfter.own) throw new Error(`split order not saved: ${JSON.stringify(seen.splitAfter)}`);

  // 3. The Rules tab: in use, the starter pack, undo.
  await send('Page.navigate', { url: `${base}/#/learning` });
  await waitFor(`!!document.querySelector('#l-tabs [data-tab="rules"]')`);
  await js(`document.querySelector('#l-tabs [data-tab="rules"]').click()`);
  await waitFor(`!!document.querySelector('[data-seed]')`);
  seen.inUse = await js(`[...document.querySelectorAll('[data-undo]')].map((b) => b.dataset.undo)`);
  await js(`document.querySelector('[data-seed]').click()`);
  await waitFor(`document.querySelectorAll('[data-confirm]').length >= 5`);
  seen.suggested = await js(`document.querySelectorAll('[data-confirm]').length`);
  await js(`document.querySelector('[data-undo="pace.natural"]').click()`);
  await waitFor(`!document.querySelector('[data-undo="pace.natural"]') || document.querySelector('[data-undo="pace.natural"]').textContent !== 'Wapas lo'`);
  const rules2 = await apiGet('/api/learning/rules');
  seen.paceAfterUndo = (rules2.data ?? rules2).rules.find((r) => r.key === 'pace.natural')?.status;
  if (seen.paceAfterUndo !== 'refuted') throw new Error(`pace.natural should be refuted after undo, is ${seen.paceAfterUndo}`);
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
