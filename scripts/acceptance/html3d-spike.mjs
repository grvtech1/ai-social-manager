// Acceptance numbers for the HTML (three.js) move engine, on THIS PC, with the app's own headless browser.
//
//   node --disable-warning=ExperimentalWarning scripts/acceptance/html3d-spike.mjs [--runs 20] [--frames 300] [--quick]
//
// Renders the count-up-3d move ("0.24 Wh", lit extruded slab, 1080x600, transparent) and prints:
//   GL renderer (hardware or software) | fps with 1 tab and 3 tabs | frame hashes of 2 full runs (must match) |
//   alpha at the four corners | N consecutive runs of M frames: hangs, spread of hashes, browser processes left behind |
//   network: files served, requests refused, an off-list probe | size added to the repo.
// Pass line: >= 12 fps (1 tab), identical hashes, alpha 0 at corners, no hang, no leftover process, 0 requests off the list.
// Target (reported, not a pass condition): the three module pair <= 2 MB.
// Everything is written under a throw-away data folder and removed at the end. No PNG sequence is kept (hashes only).
// Refuses to start while a reel render holds C:\tmp\reel-render.lock (one heavy job at a time on this laptop).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? Number(args[i + 1]) : fallback;
};
const QUICK = args.includes('--quick');
const RUNS = flag('runs', QUICK ? 2 : 20);
const SOAK_FRAMES = flag('frames', QUICK ? 60 : 300);
const LOCK = 'C:\\tmp\\reel-render.lock';
if (fs.existsSync(LOCK)) {
  process.stderr.write(`A reel render holds ${LOCK}. Wait for it, then run this again.\n`);
  process.exit(2);
}

// A throw-away data folder (browser profiles go to <data>/tmp): set before any app module is imported.
const scratch = process.env.ASM_DATA_DIR ? null : fs.mkdtempSync(path.join(os.tmpdir(), 'asm-html3d-'));
if (scratch) process.env.ASM_DATA_DIR = scratch;

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const { paths } = await import('../../src/config.js');
const { move } = await import('../../src/moves/lib/count-up-3d.js');
const { openHtmlBrowser } = await import('../../src/moves/html/session.js');
const { normaliseSceneDesc } = await import('../../src/moves/html/scene-desc.js');
const { decodePngRgba, alphaAt, pngInfo } = await import('../../src/moves/png-probe.js');

const W = move.size({}).w;
const H = move.size({}).h;
const PARAMS = { from: 0, to: 0.24, decimals: 2, unit: 'Wh' };
const STYLE = { accent: '#22D3EE' };
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const descAt = (i, d) => normaliseSceneDesc(move.frame(i / 30, d, PARAMS, STYLE));
const fmt = (n, p = 1) => Number(n).toFixed(p);
const now = () => performance.now();

/** Browser processes whose command line points into this run's profile folder (Windows: CIM; else ps). */
function leftoverBrowsers() {
  try {
    if (process.platform === 'win32') {
      const ps = "Get-CimInstance Win32_Process | Where-Object { ($_.Name -eq 'chrome.exe' -or $_.Name -eq 'msedge.exe') -and $_.CommandLine -like ('*' + $env:C4_TMP + '*') } | Measure-Object | Select-Object -ExpandProperty Count";
      return Number(execFileSync('powershell', ['-NoProfile', '-Command', ps], { encoding: 'utf8', env: { ...process.env, C4_TMP: paths.tmp } }).trim());
    }
    const out = execFileSync('ps', ['-eo', 'args'], { encoding: 'utf8' });
    return out.split('\n').filter((l) => l.includes(paths.tmp)).length;
  } catch {
    return -1; // could not look
  }
}
const profileFolders = () => (fs.existsSync(paths.tmp) ? fs.readdirSync(paths.tmp).filter((n) => n.startsWith('browser-')).length : 0);

/** One browser, `tabs` tabs, `frames` pictures of a `d`-second clip; returns timings and one hash per frame. */
async function run({ tabs, frames, d, keep = [], probe = false }) {
  const t0 = now();
  const session = await openHtmlBrowser({ width: W, height: H });
  try {
    const opened = await Promise.all(Array.from({ length: tabs }, () => session.openTab()));
    const tOpen = now() - t0;
    const hashes = new Array(frames);
    const kept = new Map();
    const t1 = now();
    await Promise.all(opened.map(async (tab, k) => {
      for (let i = k; i < frames; i += tabs) {
        const png = await tab.render(descAt(i, d));
        hashes[i] = sha(png);
        if (keep.includes(i)) kept.set(i, png);
      }
    }));
    const ms = now() - t1;
    const net = opened.reduce((a, tab) => ({ served: a.served + tab.net.served, blocked: a.blocked + tab.net.blockedCount }), { served: 0, blocked: 0 });
    // one deliberate request off the list (after the counts above): it must be refused, and the gate must see it
    const answer = probe ? await opened[0].probe('https://example.com/probe.js') : null;
    const probeSeenByGate = probe ? opened[0].net.blockedCount : null;
    return { info: opened[0].info, bin: session.browser.bin, tOpen, ms, fps: frames / (ms / 1000), hashes, runHash: sha(hashes.join('')), kept, net, answer, probeSeenByGate };
  } finally {
    await session.close();
  }
}

// Repo size added: the vendored files, and everything under src/moves/html plus the new modules.
function sizeOf(p) {
  const st = fs.statSync(p);
  if (!st.isDirectory()) return st.size;
  return fs.readdirSync(p).reduce((s, n) => s + sizeOf(path.join(p, n)), 0);
}
const gz = (p) => zlib.gzipSync(fs.readFileSync(p), { level: 9 }).length;
const vendor = path.join(ROOT, 'src', 'moves', 'html', 'vendor');
const threePair = ['three.module.js', 'three.core.js'].map((n) => path.join(vendor, 'three', n));
const sizes = {
  threePairBytes: threePair.reduce((s, p) => s + fs.statSync(p).size, 0),
  threePairGzipBytes: threePair.reduce((s, p) => s + gz(p), 0),
  vendorBytes: sizeOf(vendor),
  htmlFolderBytes: sizeOf(path.join(ROOT, 'src', 'moves', 'html')),
};

const out = { env: {}, fps: {}, determinism: {}, alpha: {}, soak: {}, network: {}, size: sizes, pass: {} };
const before = { processes: leftoverBrowsers(), profiles: profileFolders() };
try {
  // 1 tab, run A and B (same 90 frames) -> speed + identical hashes
  const a = await run({ tabs: 1, frames: 90, d: 3, keep: [40], probe: true });
  const b = await run({ tabs: 1, frames: 90, d: 3 });
  const c = await run({ tabs: 3, frames: 90, d: 3 });
  const gl = a.info.renderer ?? '';
  out.env = { browser: path.basename(a.bin ?? ''), gl, glVersion: a.info.glVersion, three: a.info.three, hardwareGl: !/swiftshader|llvmpipe|software|basic render/i.test(gl), size: `${W}x${H}` };
  out.fps = { oneTab: +fmt(a.fps), oneTabRunB: +fmt(b.fps), threeTabs: +fmt(c.fps), startupSeconds: +fmt(a.tOpen / 1000, 2) };
  out.determinism = { runAEqualsRunB: a.runHash === b.runHash, oneTabEqualsThreeTabs: a.runHash === c.runHash, runHash: a.runHash.slice(0, 16), frames: 90 };

  const img = decodePngRgba(a.kept.get(40));
  const corners = [[0, 0], [W - 1, 0], [0, H - 1], [W - 1, H - 1]].map(([x, y]) => alphaAt(img, x, y));
  out.alpha = { size: `${pngInfo(a.kept.get(40)).w}x${pngInfo(a.kept.get(40)).h}`, corners, centre: alphaAt(img, W / 2, H / 2) };

  // N runs x M frames: no hang, same hash every time, nothing left behind
  const soakHashes = new Set();
  let hung = 0;
  let minFps = Infinity;
  let leftSamples = 0;
  const net = { served: a.net.served + b.net.served + c.net.served, blocked: a.net.blocked + b.net.blocked + c.net.blocked };
  const started = now();
  for (let i = 1; i <= RUNS; i += 1) {
    try {
      const timer = new Promise((_, reject) => setTimeout(() => reject(new Error('hang > 120 s')), 120_000).unref());
      const r = await Promise.race([run({ tabs: 1, frames: SOAK_FRAMES, d: SOAK_FRAMES / 30 }), timer]);
      soakHashes.add(r.runHash);
      minFps = Math.min(minFps, r.fps);
      net.served += r.net.served;
      net.blocked += r.net.blocked;
    } catch (err) {
      hung += 1;
      process.stderr.write(`soak run ${i} failed: ${err.message}\n`);
    }
    leftSamples += Math.max(0, leftoverBrowsers());
    process.stdout.write(`  soak ${i}/${RUNS}\r`);
  }
  out.soak = { runs: RUNS, framesPerRun: SOAK_FRAMES, hung, distinctRunHashes: soakHashes.size, minFps: +fmt(minFps), seconds: Math.round((now() - started) / 1000), leftoverProcessSamples: leftSamples };
  out.network = { filesServedFromList: net.served, pageRequestsRefused: net.blocked, probeOffList: a.answer, probeSeenByGate: a.probeSeenByGate };
} finally {
  await new Promise((r) => setTimeout(r, 500));
  out.after = { leftoverBrowserProcesses: leftoverBrowsers(), leftoverProfileFolders: profileFolders() - before.profiles, processesBefore: before.processes };
  if (scratch) fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}

out.pass = {
  fps1TabAtLeast12: out.fps.oneTab >= 12,
  hashesIdentical: out.determinism.runAEqualsRunB && out.determinism.oneTabEqualsThreeTabs && out.soak.distinctRunHashes === 1,
  cornersTransparent: out.alpha.corners.every((v) => v === 0),
  noHangs: out.soak.hung === 0,
  noLeftoverProcess: out.after.leftoverBrowserProcesses === 0 && out.soak.leftoverProcessSamples === 0 && out.after.leftoverProfileFolders === 0,
  noRequestsOffList: out.network.pageRequestsRefused === 0 && out.network.probeOffList === 'BLOCKED' && out.network.probeSeenByGate === 1,
};
// A target, not a pass condition: reported, never hidden.
out.targets = { threePairAtMost2MB: out.size.threePairBytes <= 2_000_000 };

const row = (k, v) => process.stdout.write(`${k.padEnd(34)} ${v}\n`);
process.stdout.write('\nHTML 3D engine, this PC\n');
row('browser / GL', `${out.env.browser} | ${out.env.gl} | ${out.env.hardwareGl ? 'HARDWARE' : 'SOFTWARE'} GL | three r${out.env.three}`);
row('fps, 1 tab / 3 tabs', `${out.fps.oneTab} (run B ${out.fps.oneTabRunB}) / ${out.fps.threeTabs}   start-up ${out.fps.startupSeconds} s`);
row('hashes A==B, 1 tab==3 tabs', `${out.determinism.runAEqualsRunB} / ${out.determinism.oneTabEqualsThreeTabs}  (${out.determinism.runHash})`);
row('alpha at 4 corners / centre', `${out.alpha.corners.join(',')} / ${out.alpha.centre}  (${out.alpha.size})`);
row(`soak ${RUNS} x ${SOAK_FRAMES} frames`, `hung ${out.soak.hung}, distinct hashes ${out.soak.distinctRunHashes}, min fps ${out.soak.minFps}, ${out.soak.seconds} s`);
row('processes left (during / after)', `${out.soak.leftoverProcessSamples} / ${out.after.leftoverBrowserProcesses}, profile folders left ${out.after.leftoverProfileFolders}`);
row('network', `served from list ${out.network.filesServedFromList}, page requests refused ${out.network.pageRequestsRefused}, off-list probe ${out.network.probeOffList} (gate saw ${out.network.probeSeenByGate})`);
row('size: three module pair', `${out.size.threePairBytes} B (${fmt(out.size.threePairBytes / 1048576, 2)} MiB), gzip ${out.size.threePairGzipBytes} B`);
row('size: vendor / src/moves/html', `${out.size.vendorBytes} B / ${out.size.htmlFolderBytes} B`);
process.stdout.write(`\npass:    ${JSON.stringify(out.pass)}\ntargets: ${JSON.stringify(out.targets)}${out.targets.threePairAtMost2MB ? '' : '  (the three module pair is over 2 MB; see src/moves/html/vendor/README.md)'}\n`);
const ok = Object.values(out.pass).every(Boolean);
process.stdout.write(ok ? 'PASS\n' : 'FAIL\n');
process.exit(ok ? 0 : 1);
