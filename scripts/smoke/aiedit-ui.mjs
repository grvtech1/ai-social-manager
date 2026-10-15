// Browser smoke check of Studio → AI Edit's storyboard buttons and the quick look in a real
// (headless) Edge: a throw-away app server and data folder, a script with a storyboard (no AI key,
// no page to capture), then: a point shown full screen, a point moved down, a point taken out
// (confirmed), and a quick preview made and played (540×960). A Windows voice reads the script.
// Run from PowerShell (Edge's pipe closes when started from Git Bash):
//   node scripts/smoke/aiedit-ui.mjs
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
const { getSettings, updateSettings } = await mod('src/core/settings.js');
const { addVersion, createContentItem } = await mod('src/content/store.js');
const { packageFromIdea } = await mod('src/scripting/template.js');
const { getIdea } = await mod('src/research/ideas.js');
const { nowIso } = await mod('src/core/util.js');

const port = 22000 + Math.floor(Math.random() * 400) * 2;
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
  // A Windows voice is synthetic, so Human-only is switched off for this check.
  updateSettings(db, { production: { voice: { provider: 'sapi' } }, hardware: { x264Preset: 'ultrafast' }, review: { humanOnly: false } });
  const settings = getSettings(db);
  const idea = getIdea('counter-arguments');
  const item = createContentItem(db, { title: 'AI Edit buttons smoke', series: idea.series, pillar: idea.pillar });
  const b = packageFromIdea(idea, settings);
  const roles = ['hook', 'explanation', 'context', 'takeaway', 'cta'];
  const scenes = b.scenes.slice(0, 5).map((s, i) => ({ ...s, id: `p${i + 1}`, role: roles[i], claimIds: [] }));
  scenes[1] = { ...scenes[1], layout: 'split', broll: { kind: 'motion', motion: { type: 'big', value: '8 October' } } };
  addVersion(db, item.id, {
    ...b, scenes, claims: [], sources: [],
    storyboard: { madeAt: nowIso(), by: 'rules', approvedAt: null, scenes: scenes.map((s) => ({ sceneId: s.id, kind: s.broll ? 'big' : 'face', by: 'rules', why: 'Made by the rules for this check.', notes: [] })) },
  }, { createdBy: 'test' });
  db.raw.close();

  browser = await launchBrowser({ width: 1300, height: 1100 });
  const { cdp } = browser;
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (m, p = {}) => cdp.send(m, p, sessionId);
  cdp.on('Runtime.exceptionThrown', (p, sid) => { if (sid === sessionId) errors.push(`exception: ${p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text}`); });
  cdp.on('Runtime.consoleAPICalled', (p, sid) => { if (sid === sessionId && ['error', 'assert'].includes(p.type)) errors.push(`console.${p.type}: ${p.args.map((a) => a.value ?? a.description).join(' ')}`); });
  cdp.on('Log.entryAdded', (p, sid) => { if (sid === sessionId && p.entry.level === 'error') errors.push(`log: ${p.entry.text} ${p.entry.url ?? ''}`); });
  // "Take this point out?" is answered yes.
  cdp.on('Page.javascriptDialogOpening', (p, sid) => { if (sid === sessionId) send('Page.handleJavaScriptDialog', { accept: true }).catch(() => {}); });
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
  const points = `[...document.querySelectorAll('#detail-body .sb-point')].filter((p) => p.querySelector('[data-layout]'))`;
  await send('Page.navigate', { url: `${base}/launch?k=${key}` });
  await sleep(1500);
  await send('Page.navigate', { url: `${base}/#/studio/${item.id}` });
  await waitFor(`!!document.querySelector('#detail-tabs')`);
  await js(`document.querySelector('#detail-tabs [data-tab="aiedit"]')?.click()`);
  await waitFor(`${points}.length === 5`);
  seen.points = await js(`${points}.map((p) => p.querySelector('strong').textContent + ':' + [...p.querySelectorAll('[data-layout]')].map((b) => (b.disabled ? '(' + b.textContent + ')' : b.textContent)).join('/'))`);
  // The six steps at a glance, each jumping to its section.
  seen.steps = await js(`[...document.querySelectorAll('.ae-steps .ae-step')].map((b) => b.querySelector('b').textContent + ': ' + b.querySelector('small').textContent)`);
  if (seen.steps.length !== 6) throw new Error(`expected 6 steps, saw ${seen.steps.length}`);
  seen.jumps = await js(`[...document.querySelectorAll('.ae-steps [data-jump]')].every((b) => document.getElementById(b.dataset.jump))`);
  // Point 2 (a card) full screen; the chosen place is shown pressed.
  await js(`document.querySelector('[data-layout="p2"][data-to="full"]').click()`);
  await waitFor(`${points}[1]?.textContent.includes('full screen')`);
  seen.full = await js(`document.querySelector('[data-layout="p2"][aria-pressed="true"]')?.textContent`);
  if (seen.full !== 'Full') throw new Error(`point 2 should show Full pressed, shows ${seen.full}`);
  // The whole video redraws after a change (and every few seconds while a job runs): a line
  // half-written in the chat box survives it, with the cursor still in it.
  await js(`(() => { const c = document.querySelector('[data-chat]'); c.value = 'kept while it redraws'; c.focus(); })()`);
  await js(`document.querySelector('[data-layout="p2"][data-to="half"]').click()`);
  await waitFor(`document.querySelector('[data-layout="p2"][aria-pressed="true"]')?.textContent === 'Half'`);
  seen.typedKept = await js(`({ value: document.querySelector('[data-chat]').value, focused: document.activeElement === document.querySelector('[data-chat]') })`);
  if (seen.typedKept.value !== 'kept while it redraws') throw new Error(`the half-written line was lost: ${JSON.stringify(seen.typedKept)}`);
  // Point 2 moved down: its line is now the third.
  const line2 = await js(`${points}[1].querySelector('.sb-line').textContent`);
  await js(`document.querySelector('[data-move="p2"][data-dir="down"]').click()`);
  await waitFor(`${points}[2]?.querySelector('.sb-line').textContent === ${JSON.stringify(line2)}`);
  seen.moved = true;
  seen.hookFixed = await js(`document.querySelector('[data-move="p1"][data-dir="down"]').disabled && document.querySelector('[data-remove="p1"]').disabled`);
  seen.ctaFixed = await js(`document.querySelector('[data-move="p5"][data-dir="up"]').disabled`);
  // Point 4 taken out (confirmed).
  await js(`document.querySelector('[data-remove="p4"]').click()`);
  await waitFor(`${points}.length === 4`);
  seen.removed = true;
  // The quick look: made, then played.
  await waitFor(`!!document.querySelector('[data-preview-make]')`);
  await js(`document.querySelector('[data-preview-make]').click()`);
  // The section looks again by itself while the preview is made: no clicks needed.
  const end = Date.now() + 420000;
  while (Date.now() < end) {
    await sleep(2000);
    if (await js(`!!document.querySelector('video.preview-play')`).catch(() => false)) break;
    const failed = await js(`document.querySelector('[data-preview] .alert.danger')?.textContent ?? ''`).catch(() => '');
    if (failed) throw new Error(failed);
  }
  seen.preview = await js(`new Promise((resolve) => {
    const read = () => { const v = document.querySelector('video.preview-play'); return v && v.videoWidth ? { w: v.videoWidth, h: v.videoHeight, seconds: Math.round(v.duration) } : null; };
    const t0 = Date.now();
    const tick = () => { const got = read(); if (got || Date.now() - t0 > 15000) resolve(got); else setTimeout(tick, 300); };
    tick();
  })`);
  if (!seen.preview) throw new Error('the preview did not play');
  seen.previewNote = await js(`document.querySelector('[data-preview] .row .muted')?.textContent ?? ''`);
  seen.previewStep = await js(`document.querySelector('[data-step="preview"] small')?.textContent`);
  console.log(JSON.stringify({ seen, errors }, null, 1));
  if (seen.preview.w !== 540 || seen.preview.h !== 960) process.exitCode = 1;
} catch (err) {
  console.log(JSON.stringify({ failed: String(err.message), seen, errors }, null, 1));
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => {});
  server.kill();
  await sleep(800);
  fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
}
