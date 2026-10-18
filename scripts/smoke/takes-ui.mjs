// Browser smoke check of Studio → AI Edit → Takes (the points engine; the lines engine: story-ui.mjs) in a real (headless) Edge: a throw-away app
// server and data folder, a script, two synthetic takes with transcripts already saved (no Kaggle,
// no AI key), then: the takes listed, the best takes chosen (each point's badges and the Record
// again list), a point switched to another attempt, a chat change, the join, a transcription
// result that left a take out and could not confirm a Kaggle delete, a part of a take left out,
// a backwards part refused, and a video with more takes than the app reads.
// Run from PowerShell (Edge's pipe closes when started from Git Bash):
//   node scripts/smoke/takes-ui.mjs
// Prints JSON { seen, errors } (a 422 for the backwards part is expected) and exits 1 on a failure.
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
const { ffmpeg } = await mod('src/media/ffmpeg.js');
const { newId, nowIso } = await mod('src/core/util.js');

const port = 21000 + Math.floor(Math.random() * 400) * 2;
const base = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/server.js'], { cwd: app, env: { ...process.env, ASM_PORT: String(port), ASM_SHARE_PORT: String(port + 1), ASM_DATA_DIR: dataDir, ASM_DISABLE_WHISPER: '1', ASM_NO_MODEL_DOWNLOADS: '1', ASM_MIN_FREE_BYTES: String(300e6) }, stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let browser = null;
const errors = [];
const seen = {};
const LINES = ['Claude ne police ko ek fake tip bhej di', 'July 18 ko test mein ye hua aur kisi ko pata nahi chala', 'Comment mein batao aap kya karte'];
const speak = (text, t0) => {
  let t = t0;
  return text.split(' ').map((w) => {
    const word = { text: w, start: Math.round(t * 1000) / 1000, end: Math.round((t + 0.3) * 1000) / 1000 };
    t += 0.38;
    return word;
  });
};
try {
  for (let i = 0; i < 80; i += 1) {
    try { if ((await fetch(`${base}/api/health`)).ok) break; } catch { /* starting */ }
    await sleep(300);
  }
  const key = fs.readFileSync(path.join(dataDir, 'session.key'), 'utf8').trim();
  const db = openDatabase(path.join(dataDir, 'app.db'));
  updateSettings(db, { production: { voice: { provider: 'upload' } }, aiEdit: { engine: 'points' } });
  const settings = getSettings(db);
  const item = createContentItem(db, { title: 'Takes smoke', series: 'ai-in-30', pillar: 'news' });
  const b = packageFromIdea(getIdea('token-basics'), settings);
  const scenes = LINES.map((narration, i) => {
    const { beats: _b, delivery: _d, ...s } = b.scenes[i];
    return { ...s, id: ['hook', 'ctx', 'cta'][i], role: ['hook', 'context', 'cta'][i], narration, claimIds: [] };
  });
  const pkgOf = () => ({ ...b, scenes, claims: [], presenter: { mode: 'camera', assetId: null, focusY: 0.4 }, hooks: b.hooks.map((h) => ({ ...h, text: LINES[0] })) });
  addVersion(db, item.id, pkgOf(), { createdBy: 'test' });
  const uploads = path.join(dataDir, 'uploads');
  fs.mkdirSync(uploads, { recursive: true });
  const takes = [
    ['A', 14, [...speak(LINES[0], 0.4), ...speak('July 18 ko um test test mein ye hua aur kisi ko pata nahi chala', 4.2), ...speak(LINES[2], 10)]],
    ['B', 6, speak(LINES[1], 0.5)],
  ];
  for (const [name, seconds, words] of takes) {
    const id = newId('ast');
    const file = path.join(uploads, `${id}.mp4`);
    await ffmpeg(['-f', 'lavfi', '-i', `color=c=${name === 'A' ? 'gray' : 'silver'}:s=360x640:r=30:d=${seconds}`, '-f', 'lavfi', '-i', `sine=frequency=220:sample_rate=48000:d=${seconds}`, '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-shortest', file]);
    const meta = { transcript: { source: 'test', method: 'asr', words }, takeLook: { look: null, clipped: false, lufs: -20, seconds } };
    db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at, meta_json) VALUES (?, 'take_video', ?, ?, 'x', 'user_upload', 'owned', '[]', 1, ?, ?, ?)", id, file, `take-${name}.mp4`, item.id, nowIso(), JSON.stringify(meta));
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
  await send('Page.navigate', { url: `${base}/launch?k=${key}` });
  await sleep(1500);
  await send('Page.navigate', { url: `${base}/#/studio/${item.id}` });
  await waitFor(`!!document.querySelector('[data-takes] ol')`);
  seen.takes = await js(`document.querySelectorAll('[data-takes] ol > li').length`);
  await js(`document.querySelector('[data-run="plan"]').click()`);
  await waitFor(`document.querySelectorAll('[data-takes] .sb-point').length === 3`, 60000);
  seen.planned = await js(`[...document.querySelectorAll('[data-takes] .sb-point .badge.info')].map((b) => b.textContent)`);
  seen.saidBadges = await js(`[...document.querySelectorAll('[data-takes] .sb-point .row.small .badge')].map((b) => b.textContent).filter((t) => /line|misses|filler|finished|repeat|lens/.test(t))`);
  seen.recordAgain = await js(`(document.querySelector('[data-takes] .alert.warn, [data-takes] .alert.good')?.textContent ?? '').slice(0, 200)`);
  seen.players = await js(`document.querySelectorAll('[data-takes] video.take-play').length`);
  // A still of each chosen and other attempt, made by the app the first time it is shown (the stills
  // load lazily: brought into view first, as scrolling does).
  await js(`document.querySelector('[data-takes] .sb-point')?.scrollIntoView({ block: 'start' })`);
  seen.stills = await js(`new Promise((resolve) => {
    const t0 = Date.now();
    const tick = () => {
      const imgs = [...document.querySelectorAll('[data-takes] img.take-thumb')];
      const loaded = imgs.filter((i) => i.complete && i.naturalWidth > 0).length;
      if ((imgs.length && loaded === imgs.length) || Date.now() - t0 > 20000) resolve({ shown: imgs.length, loaded, size: imgs[0] ? imgs[0].naturalWidth + 'x' + imgs[0].naturalHeight : null });
      else setTimeout(tick, 300);
    };
    tick();
  })`);
  if (seen.stills.loaded < seen.stills.shown) {
    seen.stillErrors = await js(`Promise.all([...document.querySelectorAll('[data-takes] img.take-thumb')].filter((i) => !i.naturalWidth).slice(0, 3).map((i) => fetch(i.src).then(async (r) => r.status + ' ' + (await r.text()).slice(0, 160))))`);
  }
  if (await js(`!!document.querySelector('[data-use]')`)) {
    await js(`document.querySelector('[data-use]').click()`);
    await waitFor(`[...document.querySelectorAll('[data-takes] .help')].some((h) => h.textContent === 'Chosen by you.')`);
    seen.switched = true;
  }
  await js(`(() => { const e = document.querySelector('[data-chat]'); e.value = 'point 2 full screen'; })()`);
  await js(`document.querySelector('[data-chat-send]').click()`);
  await waitFor(`/point 2 full screen/.test(document.querySelector('#detail-body').textContent) && /Changed point 2|shows your face/.test(document.querySelector('#detail-body').textContent)`, 60000);
  seen.chat = await js(`[...document.querySelectorAll('#detail-body p.small')].map((p) => p.textContent).find((t) => /point 2 full screen/.test(t))`);
  await js(`document.querySelector('[data-run="join"]').click()`);
  await waitFor(`[...document.querySelectorAll('[data-takes] .badge.good')].some((b) => b.textContent === 'joined')`, 120000);
  seen.joined = true;

  // A finished transcription that left a take out and could not confirm the Kaggle delete.
  const db2 = openDatabase(path.join(dataDir, 'app.db'));
  const at = nowIso();
  db2.run("INSERT INTO jobs (id, type, payload_json, status, attempts, max_attempts, run_after, result_json, created_at, updated_at, started_at, finished_at) VALUES (?, 'takes.transcribe', ?, 'succeeded', 1, 1, ?, ?, ?, ?, ?, ?)",
    newId('job'), JSON.stringify({ contentId: item.id }), at,
    JSON.stringify({ transcribed: 1, where: 'kaggle', cleanup: { allVerified: false, pending: ['Kaggle dataset grv/asm-asr-x: could not check — delete it in Kaggle → Your Work'] }, notKept: ['take-C.mp4: no words were heard'] }),
    at, at, at, at);
  // A second video with more takes than the app reads.
  const many = createContentItem(db2, { title: 'Many takes', series: 'ai-in-30', pillar: 'news' });
  addVersion(db2, many.id, pkgOf(), { createdBy: 'test' });
  for (let i = 0; i < 31; i += 1) {
    db2.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at, meta_json) VALUES (?, 'take_video', ?, ?, 'x', 'user_upload', 'owned', '[]', 1, ?, ?, '{}')",
      newId('ast'), path.join(uploads, `none-${i}.mp4`), `take-${i}.mp4`, many.id, new Date(Date.UTC(2026, 9, 15, 10, 0, i)).toISOString());
  }
  db2.raw.close();
  await send('Page.navigate', { url: `${base}/#/studio/${many.id}` });
  await sleep(500);
  await send('Page.navigate', { url: `${base}/#/studio/${item.id}` });
  await waitFor(`/Not transcribed: take-C\\.mp4: no words were heard/.test(document.querySelector('[data-takes]').textContent)`);
  seen.notKept = true;
  seen.cleanupNote = await js(`/not confirmed deleted yet \\(the app checks again in a few hours\\)/.test(document.querySelector('[data-takes]').textContent)`);
  // Leave out 1–2 s of the first take.
  const firstTake = await js(`document.querySelector('[data-ex-add]').dataset.exAdd`);
  await js(`(() => { document.querySelector('[data-ex-from="${firstTake}"]').value = '1'; document.querySelector('[data-ex-to="${firstTake}"]').value = '2'; document.querySelector('[data-ex-add="${firstTake}"]').click(); })()`);
  await waitFor(`/Left out: 1\\.0 s–2\\.0 s/.test(document.querySelector('[data-takes]').textContent)`);
  seen.leftOut = true;
  // A part that runs backwards is refused with the plain message (no change saved).
  await js(`(() => { document.querySelector('[data-ex-from="${firstTake}"]').value = '5'; document.querySelector('[data-ex-to="${firstTake}"]').value = '3'; document.querySelector('[data-ex-add="${firstTake}"]').click(); })()`);
  await sleep(1500);
  seen.backwardsRefused = await js(`!/3\\.0 s/.test(document.querySelector('[data-takes]').textContent.split('Left out:')[1]?.split('leave out')[0] ?? '')`);
  await send('Page.navigate', { url: `${base}/#/studio/${many.id}` });
  await waitFor(`/This video has 31 takes; the app reads the newest 30\\. Older ones are left out\\./.test(document.querySelector('[data-takes]')?.textContent ?? '')`);
  seen.manyWarning = await js(`document.querySelectorAll('[data-takes] ol > li').length`);
  console.log(JSON.stringify({ seen, errors }, null, 1));
} catch (err) {
  console.log(JSON.stringify({ failed: String(err.message), seen, errors }, null, 1));
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => {});
  server.kill();
  await sleep(800);
  fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
}
