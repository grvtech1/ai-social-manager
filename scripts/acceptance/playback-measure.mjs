// v2.2 P05 (Smart editor) Performance rule: 50 warm seeks and three 10-second section runs on the REAL Edit player, with p95
// seek time and dropped frames. Run it on a quiet laptop (a render or a suite running at the same time spoils the numbers).
//   node --disable-warning=ExperimentalWarning scripts/acceptance/playback-measure.mjs [--out result.json] [--seed 1] [--small]
//        [--seeks 50] [--sections 3] [--section-seconds 10]
// It never touches the live app: it makes its own temp data folder, a synthetic 64 s take with ffmpeg, seeds one recording
// video, starts its own app copy on a free port (never 8787/8788) and drives headless Chrome/Edge through the app's own
// browser driver (src/media/cdp.js). The Edit screen is opened as the owner would; the script waits until the player
// has swapped to the take's light copy (the app's proxy, editor phase 2b) and says which file was measured.
// Steps: COLD = the first 5 seeks after the page loads (reported, no limit); WARM-UP = 10 more seeks (reported, no
// limit); WARM = the seeks at fixed seeded places (the number asked for, default 50); SECTIONS = the real Play button
// pressed from a fixed place, until the playhead has moved N seconds (default 3 runs of 10 s). A seek is timed until the
// wanted frame is SHOWN (requestVideoFrameCallback, playback-page-probe.mjs); dropped frames are the change in
// getVideoPlaybackQuality over each run. Limits (master prompt v2.2): p95 seek <= 250 ms, dropped frames under 2%.
// Exit: 0 PASS, 1 FAIL, 3 INCOMPLETE (something was not measured, or the run broke: the first summary line says why),
// 2 refused to start.
// Everything it starts is stopped and its temp folder removed at the end, also on an error or Ctrl+C.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs, launchRefusal, freePort, fixtureOf, lowDisk } from './playback-guard.mjs';
import { summarizeSeeks, summarizeDrops, seekPositions } from './playback-stats.mjs';
import { pagePlaybackProbe } from './playback-page-probe.mjs';
import { buildResult, formatSummary } from './playback-report.mjs';
import { APP_DATA, MAIN_DATA, isSameOrInside } from './safe-scratch.mjs';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const mod = (p) => import(pathToFileURL(path.join(APP, p)).href);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DISK_FLOOR_MB = 1500;
const COLD_SEEKS = 5;
const WARMUP_SEEKS = 10;
const SEEK_TIMEOUT_MS = 3000;
const SECTION_FROM = 5; // seconds into the take where each section run starts
const PROXY_WAIT_MS = 150_000;
const MAX_CDP_ERRORS_IN_A_ROW = 5;
const EXIT = Object.freeze({ PASS: 0, FAIL: 1, INCOMPLETE: 3 });

const refuse = (why) => { console.error(`Refused: ${why}`); process.exit(2); };
let opts;
try { opts = parseArgs(process.argv.slice(2)); } catch (err) { console.error(err.message); process.exit(2); }
const outFile = opts.out ?? path.resolve('playback-result.json');
for (const live of [MAIN_DATA, APP_DATA]) if (live && isSameOrInside(live, outFile)) refuse('the result file would be written inside an app data folder');

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-playback-'));
const port = await freePort();
const why = launchRefusal({ port, scratch }) ?? lowDisk({ dir: scratch, floorMb: DISK_FLOOR_MB });
if (why) { fs.rmSync(scratch, { recursive: true, force: true }); refuse(why); }
// The app reads its data folder when it is first loaded: set it BEFORE any app module is imported.
process.env.ASM_DATA_DIR = scratch;
delete process.env.ASM_PORT;
delete process.env.ASM_SHARE_PORT;

let server = null;
let serverExited = null;
let browser = null;
let cleaned = null;

function killTree(child) {
  if (!child || child.exitCode !== null || child.signalCode) return;
  try {
    if (process.platform === 'win32') execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    else child.kill('SIGKILL');
  } catch { /* already gone */ }
}

/** Stops the browser and the server and removes the temp folder. Once only; the answer says what is left. */
function cleanup() {
  cleaned ??= (async () => {
    await browser?.close().catch(() => {});
    killTree(server);
    if (serverExited) await Promise.race([serverExited, sleep(8000)]);
    let left = null;
    for (let i = 0; i < 10; i += 1) {
      try { fs.rmSync(scratch, { recursive: true, force: true }); left = null; break; } catch (err) { left = err.message; await sleep(500); }
    }
    return fs.existsSync(scratch) ? `left behind: ${scratch} (${left ?? 'still there'})` : 'server and browser stopped, temp folder removed';
  })();
  return cleaned;
}
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { cleanup().then((m) => { console.error(`Stopped (${sig}): ${m}`); process.exit(130); }); });
process.on('exit', () => { try { killTree(server); fs.rmSync(scratch, { recursive: true, force: true }); } catch { /* the last resort only */ } });

const dirBytes = (dir) => {
  let total = 0;
  try {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      try { total += e.isDirectory() ? dirBytes(full) : fs.statSync(full).size; } catch { /* a file that vanished */ }
    }
  } catch { /* a folder that vanished */ }
  return total;
};

async function startServer(base, log) {
  const fd = fs.openSync(log, 'a');
  server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/server.js'], {
    cwd: APP, stdio: ['ignore', fd, fd], windowsHide: true,
    env: { ...process.env, ASM_PORT: String(port), ASM_SHARE_PORT: String(port + 1), ASM_DATA_DIR: scratch, ASM_NO_WORKER: '1', ASM_OFFLINE: '1', ASM_DISABLE_WHISPER: '1', ASM_NO_MODEL_DOWNLOADS: '1' },
  });
  serverExited = new Promise((r) => server.once('exit', r));
  for (let i = 0; i < 100; i += 1) {
    if (server.exitCode !== null) break;
    try { if ((await fetch(`${base}/api/health`)).ok) return; } catch { /* starting */ }
    await sleep(300);
  }
  const tail = fs.readFileSync(log, 'utf8').split('\n').slice(-15).join('\n');
  throw new Error(`the app copy did not start on port ${port}:\n${tail}`);
}

async function seedVideo({ takeFile, seconds, words }) {
  const { paths } = await mod('src/config.js');
  const { openDatabase } = await mod('src/db/database.js');
  const { getSettings } = await mod('src/core/settings.js');
  const { createRecording, startRecordingEdit } = await mod('src/content/recording-start.js');
  const { newId, nowIso } = await mod('src/core/util.js');
  const db = openDatabase(path.join(paths.data, 'app.db'));
  try {
    const { contentId } = createRecording(db, getSettings(db), { title: 'Playback measurement', language: 'hinglish' });
    const meta = { takeLook: { seconds }, transcript: { source: 'Whisper large-v3 on Kaggle', method: 'asr', clock: 'file', words: words.map((w) => ({ ...w })) } };
    db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at, meta_json) VALUES (?, 'take_video', ?, 'recording.mp4', 'x', 'user_upload', 'owned', '[]', 1, ?, ?, ?)", newId('ast'), takeFile, contentId, nowIso(), JSON.stringify(meta));
    startRecordingEdit(db, contentId);
    return contentId;
  } finally { db.close(); }
}

/** The browser, one page with the app's session, and the helpers to run script in it. */
async function openPage(base) {
  const { launchBrowser } = await mod('src/media/cdp.js');
  const { SESSION_COOKIE } = await mod('src/web/session.js');
  const key = fs.readFileSync(path.join(scratch, 'session.key'), 'utf8').trim();
  browser = await launchBrowser({ width: 1440, height: 900, extraArgs: ['--autoplay-policy=no-user-gesture-required', '--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows'] });
  const { cdp } = browser;
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (m, p = {}) => cdp.send(m, p, sessionId);
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Network.enable');
  await send('Page.bringToFront');
  await send('Network.setCookie', { name: SESSION_COOKIE, value: key, url: base, httpOnly: true, sameSite: 'Strict' });
  await send('Network.setCookie', { name: 'ui', value: '3', url: base, httpOnly: true, sameSite: 'Strict' });
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  const evalJs = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true });
    if (r.exceptionDetails) throw new Error(`${r.exceptionDetails.text}: ${r.exceptionDetails.exception?.description ?? ''}`);
    return r.result.value;
  };
  const waitFor = async (expression, ms, what) => {
    const end = Date.now() + ms;
    while (!(await evalJs(expression).catch(() => false))) {
      if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
      await sleep(200);
    }
  };
  return { send, evalJs, waitFor, cdp };
}

const INSTALL = `(() => { const v = document.getElementById('e-video'); if (!v) return false; if (window.__probeVideo !== v) { window.__probe = (${pagePlaybackProbe})({ video: v, now: () => performance.now(), later: (f, ms) => setTimeout(f, ms), cancel: (id) => clearTimeout(id) }); window.__probeVideo = v; } return true; })()`;

async function run() {
  const progress = { cold: [], warmup: [], seeks: [], runs: [], positions: [] };
  const info = { source: null, fixture: null, environment: null, scratchBytes: 0 };
  let error = null;
  try {
    const { paths, ensureDataDirs } = await mod('src/config.js');
    const { ffmpeg, ffmpegVersion, locateFfmpeg } = await mod('src/media/ffmpeg.js');
    locateFfmpeg();
    const { FIXTURE_WORDS } = await import(pathToFileURL(path.join(APP, 'test', 'recording-60s-fixture.js')).href);
    ensureDataDirs();
    const seconds = Math.ceil(FIXTURE_WORDS.at(-1).end + 1);
    const fixture = { ...opts.fixture, seconds };
    const takeFile = path.join(paths.uploads, 'playback-take.mp4');
    await ffmpeg(fixtureOf(fixture, takeFile));
    info.fixture = { ...fixture, bytes: fs.statSync(takeFile).size, sha256: crypto.createHash('sha256').update(fs.readFileSync(takeFile)).digest('hex') };
    const contentId = await seedVideo({ takeFile, seconds, words: FIXTURE_WORDS });
    const base = `http://127.0.0.1:${port}`;
    await startServer(base, path.join(scratch, 'server.log'));
    const page = await openPage(base);
    const { evalJs, waitFor, send, cdp } = page;
    await send('Page.navigate', { url: `${base}/#/edit/${contentId}` });
    await waitFor('document.readyState === "complete" && !document.getElementById("view").hasAttribute("aria-busy") && document.querySelector(".tx .w") !== null && document.getElementById("e-video") !== null', 60_000, 'the Edit screen');
    // The player swaps to the light copy once it is made; measure that one, and say so if it never came.
    const onProxy = '(document.getElementById("e-video")?.currentSrc ?? "").includes("/take-proxies/") && document.getElementById("e-video").readyState >= 1 && !document.getElementById("e-video").seeking';
    const swapped = await waitFor(onProxy, PROXY_WAIT_MS, 'the light copy').then(() => true, () => false);
    await waitFor('document.getElementById("e-video").readyState >= 1 && Number.isFinite(document.getElementById("e-video").duration)', 30_000, 'the video');
    await sleep(2000);
    info.scratchBytes = dirBytes(scratch);
    const v = await evalJs('(() => { const v = document.getElementById("e-video"); return { w: v.videoWidth, h: v.videoHeight, duration: v.duration, src: v.currentSrc }; })()');
    info.source = { kind: swapped && v.src.includes('/take-proxies/') ? 'proxy' : 'original', width: v.w, height: v.h };
    const { product } = await cdp.send('Browser.getVersion');
    info.environment = { browser: product, node: process.version, os: `${os.platform()} ${os.release()}`, cpu: `${os.cpus()[0]?.model ?? 'unknown'} x${os.cpus().length}`, memoryMb: Math.round(os.totalmem() / 1048576), ffmpeg: ffmpegVersion(), appCommit: gitHead() };

    if (SECTION_FROM + opts.sectionSeconds > v.duration - 1) throw new Error(`the take (${v.duration.toFixed(1)} s) is too short for a ${opts.sectionSeconds} s section from ${SECTION_FROM} s`);
    const tolerance = 1.5 / opts.fixture.fps;
    let errorsInARow = 0;
    const seek = async (t) => {
      try {
        await evalJs(INSTALL);
        const r = await evalJs(`window.__probe.seekTo(${t}, { toleranceS: ${tolerance}, timeoutMs: ${SEEK_TIMEOUT_MS} })`);
        errorsInARow = 0;
        return r;
      } catch (err) {
        errorsInARow += 1;
        if (errorsInARow >= MAX_CDP_ERRORS_IN_A_ROW) throw new Error(`the browser stopped answering (${err.message})`);
        return { ok: false, reason: 'cdp-error' };
      }
    };
    const dur = v.duration;
    // One seeded series, so two seeks in a row are always at least a second apart (a seek to the frame already shown shows nothing new).
    const series = seekPositions({ seed: opts.seed, count: COLD_SEEKS + WARMUP_SEEKS + opts.seeks, duration: dur });
    progress.positions = series.slice(COLD_SEEKS + WARMUP_SEEKS);
    for (const t of series.slice(0, COLD_SEEKS)) progress.cold.push(await seek(t));
    for (const t of series.slice(COLD_SEEKS, COLD_SEEKS + WARMUP_SEEKS)) { progress.warmup.push(await seek(t)); await sleep(30); }
    for (const t of progress.positions) { progress.seeks.push(await seek(t)); await sleep(30); }

    cdp.timeoutMs = (opts.sectionSeconds * 3 + 60) * 1000;
    for (let i = 0; i < opts.sections; i += 1) {
      if (Math.abs((await evalJs('window.__probe ? document.getElementById("e-video").currentTime : 0')) - SECTION_FROM) < 1) await seek(SECTION_FROM + 20); // never a seek to the frame already shown
      const start = await seek(SECTION_FROM);
      if (!start.ok) { progress.runs.push({ ok: false, reason: 'start-seek-failed' }); continue; }
      await evalJs('window.__probe.arm()');
      await clickPlay(page);
      progress.runs.push(await evalJs(`window.__probe.finishSection({ seconds: ${opts.sectionSeconds}, timeoutMs: ${(opts.sectionSeconds * 3 + 20) * 1000} })`));
      await sleep(500);
    }
    info.scratchBytes = Math.max(info.scratchBytes, dirBytes(scratch));
  } catch (err) {
    error = String(err?.message ?? err).split('\n')[0];
    console.error(`The run broke: ${err?.stack ?? err}`);
  }
  return { progress, info, error };
}

/** A real mouse click on the Edit screen's own Play button (the player's toggle, as the owner presses it). */
async function clickPlay({ evalJs, send }) {
  const box = await evalJs('(() => { const e = document.getElementById("e-vplay"); e.scrollIntoView({ block: "center" }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()');
  for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: box.x, y: box.y, button: 'left', clickCount: 1 });
}

function gitHead() {
  try { return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: APP, encoding: 'utf8', timeout: 10_000 }).trim(); } catch { return 'unknown'; }
}

const { progress, info, error } = await run();
const planned = opts.seeks;
const result = buildResult({
  now: new Date().toISOString(),
  environment: info.environment ?? {},
  fixture: info.fixture ?? {},
  source: info.source,
  seed: opts.seed,
  cold: summarizeSeeks(progress.cold, { planned: COLD_SEEKS }),
  warmup: summarizeSeeks(progress.warmup, { planned: WARMUP_SEEKS }),
  seeks: summarizeSeeks(progress.seeks, { planned }),
  seekPositions: progress.positions,
  seekSamples: progress.seeks,
  sections: summarizeDrops([...progress.runs, ...Array.from({ length: Math.max(0, opts.sections - progress.runs.length) }, () => ({ ok: false, reason: 'missing' }))]),
  sectionRuns: progress.runs,
  scratchBytes: info.scratchBytes,
  error,
});
fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, `${JSON.stringify(result, null, 2)}\n`);
const cleanedUp = await cleanup();
console.log(formatSummary(result, { file: outFile }));
console.log(`cleanup: ${cleanedUp}`);
process.exit(EXIT[result.verdict] ?? 1);
