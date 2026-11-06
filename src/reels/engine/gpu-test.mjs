// gpu-test.mjs <spec> [--frames 20] [--seq 60] [--lock-wait min] [--allow-outside-paths]     |     gpu-test.mjs --check [--lock-wait min]
// Same 20 frames (5 from each chapter that has a real scene) under SwiftShader vs ANGLE/d3d11 + gpu rasterization: frames/s and per-frame
// pixel difference (mean abs diff, max diff, % pixels differing > 8/255). Then 60 sequential frames per flag for the real render speed.
// Writes out/gpu-test.json (the report) and the VERDICT of this machine into <SHARED_DIR>/reel-engine-gpu.json (lib/gpu.mjs): 'auto' = d3d11 when the MEAN share of pixels
// differing > 8/255 is < 1.0 % and the WORST frame < 3 %, else SwiftShader. The verdict carries the identity of this machine (host, cpu, chrome path, flags, chrome version, WebGL renderer).
// If Chrome silently falls back to software when asked for d3d11, the d3d11 run counts as FAILED (the diff would compare SwiftShader with itself).
// --check: launches d3d11 once with no frames (about 10 s, takes the render lock), compares identity + renderer with the stored verdict; exit 0 verified, 1 (gpu_unverified) otherwise.
// The last stdout line is `RESULT {json}` (lib/result.mjs).
import fs from 'node:fs';
import path from 'node:path';
import { loadSpec, mouthPath } from './lib/spec.mjs';
import { withSession, makeProfile, dropProfile } from './lib/session.mjs';
import { launchArgs, GPU_RULE, SOFTWARE_RENDERER, deriveChoice, machineIdentity, checkRenderer, readDriverVersion, checkOutcome, verdictEntry, writeVerdict, resolveGpuInfo, gpuReport } from './lib/gpu.mjs';
import { takeLock, freeLock, lockWaitedS } from './lib/lock.mjs';
import { decodeRgb, diffStats } from './lib/img.mjs';
import { OUT_DIR, CHROME, puppeteer, requireFreeSpace } from './lib/paths.mjs';
import { runMain, EngineError, asEngineError, specWarnings, fileOutput } from './lib/result.mjs';

const a = process.argv.slice(2), opt = (k, d = null) => { const i = a.indexOf('--' + k); return i >= 0 ? a[i + 1] : d; };
// 5 frames in each of the chapters 1-4 (chapter 5 has no real scene yet): hook (A), naya-naap (B), twist (C, D, E), india (F)
const DEFAULT_TIMES = [1.0, 2.9, 3.946, 4.8, 7.0, 16.0, 16.9, 17.7, 18.5, 19.0, 35.6, 36.0, 42.4, 45.5, 48.7, 62.2, 63.4, 64.7, 65.4, 66.5];
const RULE_TEXT = `d3d11 when the mean share of pixels differing by more than 8/255 is < ${GPU_RULE.meanPctOver8} % and the worst frame < ${GPU_RULE.worstPctOver8} %`;

async function runFlag(S, gpu, times, seqFrom, seqN, maxWaitMs) {
  const mouthFile = mouthPath(S, path.join(OUT_DIR, 'mouth.json'));
  return withSession(S, { gpu, mouthFile, maxWaitMs, owner: `reel engine runner (gpu-test.mjs ${gpu})` }, async (s) => {
    const frames = []; let t0 = performance.now();
    for (const t of times) { await s.seek(t); frames.push(await s.shot()); }
    const stillsS = (performance.now() - t0) / 1000;
    await s.seek(seqFrom); t0 = performance.now();                        // sequential frames: the real render workload
    for (let i = 0; i < seqN; i++) { await s.seek(seqFrom + i / 30); await s.shot(); }
    const seqS = (performance.now() - t0) / 1000;
    const browser = s.page.browser(), seen = await checkRenderer(browser, null);        // what Chrome REALLY rendered with, read after the timing so it cannot disturb it
    return { gpu: s.gpu, frames, stillsFps: times.length / stillsS, seqFps: seqN / seqS, logs: s.logs.slice(0, 5), renderer: seen.renderer, chromeVersion: seen.chromeVersion, driverVersion: seen.driverVersion };
  });
}

async function check(maxWaitMs) {
  requireFreeSpace();
  let browser, c, info, profile;
  await takeLock('reel engine runner (gpu-test.mjs --check)', { maxWaitMs });
  try {
    profile = makeProfile();                                                           // a throw-away profile like the session's: a kill leaves no puppeteer profile in %TEMP%
    try { browser = await puppeteer().launch({ executablePath: CHROME, headless: 'shell', userDataDir: profile, args: launchArgs('d3d11') }); } catch (e) { throw new EngineError('browser_launch_failed', `could not start Chrome with d3d11: ${e.message}`); }
    const chromeVersion = await browser.version(), driverVersion = await readDriverVersion(browser);
    info = resolveGpuInfo('auto', { identity: { ...machineIdentity(), chromeVersion, driverVersion } });
    c = await checkRenderer(browser, info);
  } finally { if (browser) await browser.close().catch(() => {}); if (profile) dropProfile(profile); freeLock(); }
  const { verified, used, why } = checkOutcome(info, c);                               // a valid verdict that says "SwiftShader" is verified too (lib/gpu.mjs)
  const rep = gpuReport({ ...info, verified }, { requested: 'auto', used, renderer: c.renderer });
  console.log(`gpu-test --check: renderer ${c.renderer ?? '(unreadable)'}; chrome ${c.chromeVersion ?? '?'}; gpu driver ${c.driverVersion ?? '?'}; verdict: ${verified ? 'VERIFIED' : 'NOT verified (' + why + ')'}`);
  const res = { gpu: { ...rep.gpu, reason: verified ? 'verdict' : info.reason }, lock: { waitedS: lockWaitedS() }, chromeVersion: c.chromeVersion, driverVersion: c.driverVersion };
  if (!verified) throw new EngineError('gpu_unverified', `${why}; run node gpu-test.mjs <spec>`, res);
  return { ...res, message: why };
}

async function fullRun(ctx, maxWaitMs) {
  if (!a[0] || a[0].startsWith('--')) throw new EngineError('usage', 'usage: node gpu-test.mjs <spec> [--frames 20] [--seq 60] | node gpu-test.mjs --check');
  let S; try { S = loadSpec(a[0], { paths: 'strict', allowOutside: a.includes('--allow-outside-paths') }); } catch (e) { throw asEngineError(e, 'spec_invalid'); }
  ctx.set({ spec: S.file }); specWarnings(S).forEach((w) => ctx.warn(w.code, w.msg));
  const seqN = parseInt(opt('seq', '60'), 10), times = DEFAULT_TIMES.slice(0, parseInt(opt('frames', '20'), 10));
  const sw = await runFlag(S, 'swiftshader', times, 62.2, seqN, maxWaitMs);
  let d3 = null, d3err = null;
  try { d3 = await runFlag(S, 'd3d11', times, 62.2, seqN, maxWaitMs); } catch (e) { if (e instanceof EngineError && e.code === 'engine_busy') throw e; d3err = e.message; }
  if (d3 && SOFTWARE_RENDERER.test(d3.renderer || '')) { d3err = `Chrome fell back to software rendering (${d3.renderer})`; d3 = null; }
  const res = { times, swiftshader: { stillsFps: +sw.stillsFps.toFixed(2), seqFps: +sw.seqFps.toFixed(2) }, d3d11: null, perFrame: [], choice: 'swiftshader', rule: RULE_TEXT };
  if (d3) {
    res.d3d11 = { stillsFps: +d3.stillsFps.toFixed(2), seqFps: +d3.seqFps.toFixed(2) };
    times.forEach((t, i) => { res.perFrame.push({ t, ...diffStats(decodeRgb(sw.frames[i]), decodeRgb(d3.frames[i])) }); });
    const pc = res.perFrame.map((f) => f.pctOver8), mean = (k) => +(res.perFrame.reduce((x, f) => x + f[k], 0) / res.perFrame.length).toFixed(3);
    res.summary = { meanAbs_mean: mean('meanAbs'), maxDiff_max: Math.max(...res.perFrame.map((f) => f.maxDiff)), pctOver8_mean: mean('pctOver8'), pctOver8_worst: Math.max(...pc) };
    res.choice = deriveChoice(res.summary);
  } else res.d3d11Error = d3err;
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const reportFile = path.join(OUT_DIR, 'gpu-test.json');
  fs.writeFileSync(reportFile, JSON.stringify(res, null, 1));
  const renderer = (d3 ?? sw).renderer ?? null, chromeVersion = (d3 ?? sw).chromeVersion ?? null, driverVersion = (d3 ?? sw).driverVersion ?? null;
  const verdictFile = writeVerdict(verdictEntry({ summary: res.summary ?? null, d3d11Error: d3err, renderer, chromeVersion, driverVersion }));      // a failed d3d11 run is stored as a failure, not as "swiftshader is right here"
  console.log('| flag | stills frames/s | sequential frames/s |\n|---|---|---|');
  console.log(`| swiftshader | ${res.swiftshader.stillsFps} | ${res.swiftshader.seqFps} |`);
  console.log(res.d3d11 ? `| d3d11 | ${res.d3d11.stillsFps} | ${res.d3d11.seqFps} |` : `| d3d11 | FAILED: ${d3err} | |`);
  if (res.summary) {
    console.log('frame diff (swiftshader vs d3d11):'); res.perFrame.forEach((f) => console.log(`  t=${f.t}: mean ${f.meanAbs} max ${f.maxDiff} >8: ${f.pctOver8}%`));
    console.log('summary', JSON.stringify(res.summary));
  }
  console.log('recommended:', res.choice, `(${RULE_TEXT})`);
  console.log(`verdict for this machine written to ${verdictFile}${d3err ? ' (d3d11 FAILED this time: later renders use SwiftShader and say so until gpu-test is run again)' : ''}`);
  const info = resolveGpuInfo('auto', { verdictFile, identity: { ...machineIdentity(), chromeVersion }, log: () => {} });      // exactly what the next render will read back
  const rep = gpuReport(info, { requested: 'auto', used: res.choice, renderer });
  return { gpu: rep.gpu, choice: res.choice, summary: res.summary ?? null, lock: { waitedS: lockWaitedS() }, outputs: [fileOutput('gpu-verdict', verdictFile), fileOutput('gpu-report', reportFile)], message: `recommended: ${res.choice}` };
}

await runMain('gpu-test', async (ctx) => {
  let lockWaitMs;                                                                       // undefined = the default of lib/queue.mjs (REEL_LOCK_WAIT_MIN, else 40 min)
  if (opt('lock-wait') !== null) {
    if (!(parseFloat(opt('lock-wait')) >= 0)) throw new EngineError('usage', `--lock-wait must be a number of minutes (0 = try once), got ${opt('lock-wait')}`);
    lockWaitMs = parseFloat(opt('lock-wait')) * 60000;
  }
  try { return a.includes('--check') ? await check(lockWaitMs) : await fullRun(ctx, lockWaitMs); } catch (e) { throw asEngineError(e, 'render_failed'); }
});
