// Browser smoke check of the story screen (Studio → AI Edit → Takes, the lines engine) in a real (headless) Edge:
// a throw-away app server and data folder, a four-point script and one take (a real file whose sound is a tone where
// each word is said) that says the first point, half of the second (with a slip) and the third, never the fourth.
// Then: the takes chosen line by line; kept lines and players shown; the missing line and the empty point shown and
// the join held; "Leave it out" on the missing line; the empty point taken out of the script; a line in a take left
// out (shown as his, still playable) and put back, a point's only line without the button; the pace and the B-roll
// pauses set; the join run; the last join's report.
// Run from PowerShell (Edge's pipe closes when started from Git Bash):
//   node scripts/smoke/story-ui.mjs
// Prints JSON { seen, errors } and exits 1 on a failure.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-story-'));
process.env.ASM_DATA_DIR = dataDir;
const mod = (p) => import(pathToFileURL(path.join(app, p)).href);
const { launchBrowser } = await mod('src/media/cdp.js');
const { openDatabase } = await mod('src/db/database.js');
const { getSettings, updateSettings } = await mod('src/core/settings.js');
const { addVersion, createContentItem } = await mod('src/content/store.js');
const { packageFromIdea } = await mod('src/scripting/template.js');
const { getIdea } = await mod('src/research/ideas.js');
const { ffmpeg } = await mod('src/media/ffmpeg.js');
const { newId, nowIso } = await mod('src/core/util.js');

const port = 21000 + Math.floor(Math.random() * 400) * 2;
const base = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/server.js'], { cwd: app, env: { ...process.env, ASM_PORT: String(port), ASM_SHARE_PORT: String(port + 1), ASM_DATA_DIR: dataDir, ASM_DISABLE_WHISPER: '1', ASM_NO_MODEL_DOWNLOADS: '1', ASM_MIN_FREE_BYTES: String(300e6) }, stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let browser = null;
const errors = [];
const seen = {};
const LINES = ['Claude ne police ko ek fake tip bhej di.', 'July 18 ko test mein ye hua. Aur kisi ko pata nahi chala.', 'Ye abhi ka case hai. Police ne maana.', 'Comment mein batao aap kya karte ho.'];
const said = (text, t0) => text.replace(/[.,]/g, '').split(' ').map((w, i) => ({ text: w, start: Math.round((t0 + i * 0.42) * 1000) / 1000, end: Math.round((t0 + i * 0.42 + 0.3) * 1000) / 1000 }));
try {
  for (let i = 0; i < 80; i += 1) {
    try { if ((await fetch(`${base}/api/health`)).ok) break; } catch { /* starting */ }
    await sleep(300);
  }
  const key = fs.readFileSync(path.join(dataDir, 'session.key'), 'utf8').trim();
  const db = openDatabase(path.join(dataDir, 'app.db'));
  updateSettings(db, { production: { voice: { provider: 'upload' } }, aiEdit: { engine: 'lines' } });
  const settings = getSettings(db);
  const item = createContentItem(db, { title: 'Story smoke', series: 'ai-in-30', pillar: 'news' });
  const b = packageFromIdea(getIdea('token-basics'), settings);
  const scenes = LINES.map((narration, i) => {
    const { beats: _b, delivery: _d, ...s } = b.scenes[Math.min(i, b.scenes.length - 1)];
    return { ...s, id: ['hook', 'ctx', 'case', 'cta'][i], role: ['hook', 'context', 'explanation', 'cta'][i], narration, claimIds: [] };
  });
  addVersion(db, item.id, { ...b, scenes, claims: [], presenter: { mode: 'camera', assetId: null, focusY: 0.4 }, hooks: b.hooks.map((h) => ({ ...h, text: LINES[0] })) }, { createdBy: 'test' });
  const uploads = path.join(dataDir, 'uploads');
  fs.mkdirSync(uploads, { recursive: true });
  const words = [...said(LINES[0], 0.4), ...said('July 18 ko test test mein ye hua.', 5), ...said(LINES[2], 9.5)];
  const file = path.join(uploads, `${newId('ast')}.mp4`);
  const on = words.map((w) => `between(t,${w.start},${w.end})`).join('+');
  await ffmpeg(['-f', 'lavfi', '-i', 'color=c=gray:s=360x640:r=30:d=15', '-f', 'lavfi', '-i', `aevalsrc='0.4*sin(2*PI*220*t)*(${on})':s=48000:d=15`, '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-shortest', file]);
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at, meta_json) VALUES (?, 'take_video', ?, 'take-A.mp4', 'x', 'user_upload', 'owned', '[]', 1, ?, ?, ?)",
    newId('ast'), file, item.id, nowIso(), JSON.stringify({ transcript: { source: 'test', method: 'asr', clock: 'file', words }, takeLook: { look: null, clipped: false, lufs: -20, seconds: 15, offset: 0 } }));
  db.raw.close();

  browser = await launchBrowser({ width: 1300, height: 1000 });
  const { cdp } = browser;
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (m, p = {}) => cdp.send(m, p, sessionId);
  cdp.on('Runtime.exceptionThrown', (p, sid) => { if (sid === sessionId) errors.push(`exception: ${p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text}`); });
  cdp.on('Runtime.consoleAPICalled', (p, sid) => { if (sid === sessionId && ['error', 'assert'].includes(p.type)) errors.push(`console.${p.type}: ${p.args.map((a) => a.value ?? a.description).join(' ')}`); });
  cdp.on('Log.entryAdded', (p, sid) => { if (sid === sessionId && p.entry.level === 'error') errors.push(`log: ${p.entry.text} ${p.entry.url ?? ''}`); });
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
  const text = `document.querySelector('[data-takes]')?.textContent ?? ''`;
  await send('Page.navigate', { url: `${base}/launch?k=${key}` });
  await sleep(1500);
  await send('Page.navigate', { url: `${base}/#/studio/${item.id}` });
  await waitFor(`!!document.querySelector('[data-takes] ol')`);
  await js(`document.querySelector('[data-run="plan"]').click()`);
  await waitFor(`!!document.querySelector('[data-takes] .story')`, 60000);
  seen.story = await js(`(${text}).match(/Story: \\d+ of \\d+ lines found[^.]*/)?.[0]`);
  seen.kept = await js(`[...document.querySelectorAll('[data-takes] .story-line .badge')].filter((b) => b.textContent === 'kept').length`);
  seen.players = await js(`document.querySelectorAll('[data-takes] .story video.take-play').length`);
  seen.missing = await js(`[...document.querySelectorAll('[data-takes] .story-line .badge')].filter((b) => b.textContent === 'in no take').length`);
  seen.emptyPoint = await js(`!!document.querySelector('[data-remove-point="cta"]')`);
  seen.cutShown = await js(`/Cut out: "test"/.test(${text}) || /Cut out:/.test(${text})`);
  seen.joinHeld = await js(`document.querySelector('[data-run="join"]').disabled`);
  // He leaves the half of point 2 out.
  await js(`document.querySelector('[data-line="ctx:2"][data-decide="leave"]').click()`);
  await waitFor(`[...document.querySelectorAll('[data-takes] .story-line .badge')].some((b) => b.textContent === 'left out (your OK)')`);
  seen.leftOut = true;
  seen.joinStillHeld = await js(`document.querySelector('[data-run="join"]').disabled`);
  // The empty point comes out of the script.
  await js(`document.querySelector('[data-remove-point="cta"]').click()`);
  await waitFor(`!document.querySelector('[data-remove-point="cta"]') && !!document.querySelector('[data-takes] .story')`, 30000);
  seen.pointRemoved = await js(`document.querySelectorAll('[data-takes] .story .sb-point').length`);
  seen.joinReady = await js(`!document.querySelector('[data-run="join"]').disabled`);
  // A line in a take (point 3 has two): left out, shown as his, then put back. A point's only line has no button.
  seen.onlyLineHasNoLeave = await js(`!document.querySelector('[data-line="hook:1"][data-decide="leave"]')`);
  await js(`document.querySelector('[data-line="case:2"][data-decide="leave"]').click()`);
  await waitFor(`!!document.querySelector('[data-line="case:2"][data-decide=""]')`);
  seen.droppedShown = await js(`[...document.querySelectorAll('[data-takes] .story-line')].some((li) => li.textContent.includes('Police ne maana') && li.textContent.includes('left out (your OK)') && !!li.querySelector('video.take-play'))`);
  seen.droppedCount = await js(`/1 left out by you/.test(document.querySelector('[data-takes] .story')?.textContent ?? '')`);
  await js(`document.querySelector('[data-line="case:2"][data-decide=""]').click()`);
  await waitFor(`!!document.querySelector('[data-line="case:2"][data-decide="leave"]')`);
  seen.putBack = true;
  // His pace, and his pauses over B-roll, for this video.
  await js(`(() => { const s = document.querySelector('[data-pace]'); s.value = '1.03'; s.dispatchEvent(new Event('change')); })()`);
  await sleep(1200);
  await js(`(() => { const s = document.querySelector('[data-pauses="broll"]'); s.value = '0.9'; s.dispatchEvent(new Event('change')); })()`);
  await sleep(1200);
  seen.pauses = await js(`fetch('/api/content/${item.id}/takes').then((r) => r.json()).then((j) => j.data.pauses)`);
  await js(`document.querySelector('[data-run="join"]').click()`);
  await waitFor(`[...document.querySelectorAll('[data-takes] .badge.good')].some((b) => b.textContent === 'joined') || /Joining the takes failed/.test(document.querySelector('[data-takes]')?.textContent ?? '')`, 240000);
  seen.joinError = await js(`[...document.querySelectorAll('[data-takes] .alert.danger')].map((a) => a.textContent.trim()).join(' | ') || null`);
  seen.joined = await js(`[...document.querySelectorAll('[data-takes] .badge.good')].some((b) => b.textContent === 'joined')`);
  seen.report = await js(`[...document.querySelectorAll('[data-takes] .help')].map((p) => p.textContent.trim()).find((t) => t.startsWith('Last join:')) ?? null`);
  console.log(JSON.stringify({ seen, errors }, null, 1));
  const ok = seen.kept >= 3 && seen.missing >= 2 && seen.emptyPoint && seen.joinHeld && seen.joinStillHeld && seen.pointRemoved === 3 && seen.joinReady
    && seen.onlyLineHasNoLeave && seen.droppedShown && seen.droppedCount && seen.putBack && seen.pauses?.broll === 0.9 && seen.pauses?.face === 1
    && seen.joined && /1\.03x/.test(seen.report ?? '') && !errors.length;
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
