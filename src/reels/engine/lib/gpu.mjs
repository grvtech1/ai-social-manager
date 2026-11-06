// gpu.mjs - the GPU choice (moved out of session.mjs, which re-exports it) + the verdict WITH IDENTITY (F8).
//   * identity = { host, cpuModel, chromePath (resolved, forward slashes, lowercase on win32), flagsHash (sha1 of the full flag lists) }; chromeVersion and the WebGL
//     renderer and the GPU driver version (CDP SystemInfo.getInfo) are only known after a launch: they are stored in the verdict and compared by checkRenderer().
//   * verdicts live in GPU_VERDICT_FILE (<SHARED_DIR>/reel-engine-gpu.json) as a map identity-hash -> { identity, summary, rule, renderer, chromeVersion, at }: per machine, so a
//     runner swap keeps them. The choice is always re-derived from `summary`; a stored `choice` is never read.
//   * 'auto' without a matching verdict (none, legacy out/gpu-choice.json, another machine / chrome / flags) = SwiftShader, unverified, with a loud line. No auto re-test.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CHROME, OUT_DIR, GPU_VERDICT_FILE } from './paths.mjs';
import { BASE_FLAGS, proxyBypassFlag } from './browserflags.mjs';
import { writeFileAtomic } from './fsx.mjs';

// frozen (fix round 1, Sonnet L8): the lists are hashed into the identity, so a direct hand-over to puppeteer (which edits the list it is given) must throw instead of silently changing flagsHash
export const GPU_FLAGS = Object.freeze({
  swiftshader: Object.freeze([...BASE_FLAGS, '--enable-unsafe-swiftshader']),
  d3d11: Object.freeze([...BASE_FLAGS, '--use-gl=angle', '--use-angle=d3d11', '--enable-gpu-rasterization']),
});
/** the ONE test for "this WebGL renderer string is a software renderer" (SwiftShader, llvmpipe, Microsoft Basic Render Driver ...) */
export const SOFTWARE_RENDERER = /swiftshader|llvmpipe|software|basic render/i;
/**
 * the flag list to hand to puppeteer: a COPY, because puppeteer edits the list it is given (it merges --disable-features into its own flag), and GPU_FLAGS is hashed into the identity.
 * `enginePort` (the port of the engine's own server) goes into the proxy bypass list; it is not in GPU_FLAGS, so the flagsHash does not depend on a port.
 */
export const launchArgs = (name, { enginePort } = {}) => [...GPU_FLAGS[name], proxyBypassFlag(enginePort)];
export const GPU_CHOICE_FILE =path.join(OUT_DIR, 'gpu-choice.json');           // the LEGACY verdict file: still read (as 'legacy'), no longer written

/**
 * d3d11 is ~3x faster than SwiftShader (the approved 81 s reel full render: 13 min vs ~36). Its picture differs slightly (measured here: 0.82 % of pixels by more than 8/255,
 * worst frame 1.8 %, not visible), so 'auto' takes d3d11 when the MEAN differing share is < 1.0 % and the WORST frame < 3 %.
 * (The first rule, worst < 0.5 %, was never met on a real reel and kept every render on the slow path.)
 */
export const GPU_RULE = { meanPctOver8: 1.0, worstPctOver8: 3.0 };
export function deriveChoice(summary) {
  return summary && summary.pctOver8_mean < GPU_RULE.meanPctOver8 && summary.pctOver8_worst < GPU_RULE.worstPctOver8 ? 'd3d11' : 'swiftshader';
}
export const gpuIdentity = () => ({ machine: os.hostname(), chrome: CHROME });      // the legacy shape (kept: frozen name)

// ---- identity
const sha1 = (s) => crypto.createHash('sha1').update(s).digest('hex');
const normPath = (p) => { const r = path.resolve(p).replace(/\\/g, '/'); return process.platform === 'win32' ? r.toLowerCase() : r; };
/** the part of the identity known before a launch */
export function machineIdentity({ host = os.hostname(), cpuModel = os.cpus()[0]?.model ?? '', chrome = CHROME, flags = GPU_FLAGS } = {}) {
  return { host, cpuModel, chromePath: normPath(chrome), flagsHash: sha1(JSON.stringify(flags)) };
}
export const identityKey = (id) => sha1(JSON.stringify([id.host, id.cpuModel, id.chromePath, id.flagsHash])).slice(0, 16);

const verdictPath = () => process.env.REEL_GPU_VERDICT_FILE || GPU_VERDICT_FILE;    // the env name lets tests (and a second user) keep their own file
export function readVerdicts(file = verdictPath()) {
  try { const m = JSON.parse(fs.readFileSync(file, 'utf8')); return m && typeof m === 'object' && !Array.isArray(m) ? m : {}; } catch { return {}; }
}
/** null when the verdict file is absent or a JSON object; else why it cannot be read (fix round 1, Sonnet L9: a damaged file is not "no verdict yet") */
function verdictFileProblem(file) {
  let text; try { text = fs.readFileSync(file, 'utf8'); } catch (e) { return e.code === 'ENOENT' ? null : e.code || e.message; }
  try { const m = JSON.parse(text); return m && typeof m === 'object' && !Array.isArray(m) ? null : 'not a JSON object'; } catch (e) { return `not valid JSON (${e.message})`; }
}
const shortReason = (text) => String(text ?? '').split(/\r?\n/)[0].trim().slice(0, 160);
/**
 * the entry gpu-test stores for this machine. A d3d11 run that FAILED (Chrome did not start, fell back to software ...) is not a measurement: it is stored as a failure
 * (d3d11Failed + the short error text, summary null), never as the verdict "d3d11 differs too much here" that later renders would report as verified.
 */
export function verdictEntry({ summary = null, d3d11Error = null, renderer = null, chromeVersion = null, driverVersion = null, at = new Date().toISOString() } = {}) {
  return { summary: d3d11Error ? null : summary, ...(d3d11Error ? { d3d11Failed: true, d3d11Error: shortReason(d3d11Error) } : {}), rule: GPU_RULE, renderer, chromeVersion, driverVersion, at };
}
/** add / replace the verdict of `identity` in the map file (the other machines' entries stay); the whole file is rewritten atomically */
export function writeVerdict(entry, { file = verdictPath(), identity = machineIdentity() } = {}) {
  const map = readVerdicts(file);
  map[identityKey(identity)] = { identity, ...entry };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  writeFileAtomic(file, JSON.stringify(map, null, 1));
  return file;
}

// ---- resolve
const DETAIL = {
  legacy: 'the old out/gpu-choice.json has no machine identity (legacy verdict)',
  'no-verdict': 'no GPU verdict for this machine yet',
};
const differs = (a, b) => ['host', 'cpuModel', 'chromePath', 'flagsHash', 'chromeVersion', 'driverVersion'].filter((k) => a?.[k] != null && b?.[k] != null && a[k] !== b[k]);
const warned = new Set();
let lastInfo = null;

/**
 * -> { name, verified, reason, detail, renderer, chromeVersion }  (sync; the frozen core is name / verified / reason)
 * reason: explicit | verdict | legacy | no-verdict | mismatch:<fields>. A verdict that says "d3d11 is too different here" is verified:true, name swiftshader.
 * opts (tests / gpu-test): { verdictFile, legacyFile, identity, log }
 */
export function resolveGpuInfo(req = 'auto', { verdictFile = verdictPath(), legacyFile = GPU_CHOICE_FILE, identity = machineIdentity(), log = console.log } = {}) {
  if (req !== 'auto') {
    if (!GPU_FLAGS[req]) throw new Error(`--gpu must be auto|swiftshader|d3d11, got ${req}`);
    return (lastInfo = { name: req, verified: true, reason: 'explicit', detail: `--gpu ${req} was asked for` });
  }
  const map = readVerdicts(verdictFile), entry = map[identityKey(identity)];
  let info;
  if (entry) {
    const bad = differs({ ...entry.identity, chromeVersion: entry.chromeVersion, driverVersion: entry.driverVersion }, identity);   // chromeVersion and driverVersion are only compared when the caller already knows them (gpu-test --check)
    if (bad.length) info = { name: 'swiftshader', verified: false, reason: `mismatch:${bad.join(',')}`, detail: `the verdict was made with another ${bad.join(', ')}` };
    else if (entry.d3d11Failed) info = { name: 'swiftshader', verified: false, reason: 'd3d11-failed', detail: `d3d11 failed the last gpu-test: ${entry.d3d11Error || 'no reason was stored'}`, hint: 're-run gpu-test: node gpu-test.mjs <spec>' };
    else info = { name: deriveChoice(entry.summary), verified: true, reason: 'verdict', detail: 'verdict for this machine', renderer: entry.renderer ?? null, chromeVersion: entry.chromeVersion ?? null, driverVersion: entry.driverVersion ?? null };
  } else if (Object.keys(map).length) {
    const other = Object.values(map).find((e) => e.identity?.host === identity.host) ?? Object.values(map)[0], bad = differs(other?.identity, identity);
    info = { name: 'swiftshader', verified: false, reason: `mismatch:${bad.join(',') || 'identity'}`, detail: `the stored verdicts are for another ${bad.join(', ') || 'machine'}` };
  } else if (verdictFileProblem(verdictFile)) info = { name: 'swiftshader', verified: false, reason: 'unreadable', detail: `the GPU verdict file ${verdictFile} is unreadable (${verdictFileProblem(verdictFile)}); gpu-test writes a new one` };
  else if (fs.existsSync(legacyFile)) info = { name: 'swiftshader', verified: false, reason: 'legacy', detail: DETAIL.legacy };
  else info = { name: 'swiftshader', verified: false, reason: 'no-verdict', detail: DETAIL['no-verdict'] };
  if (!info.verified) {
    const once = `${verdictFile}|${info.reason}`;
    if (!warned.has(once)) { warned.add(once); log(`WARNING: rendering on the slow CPU path (SwiftShader, about 3x slower): ${info.detail}; ${info.hint ?? 'run node gpu-test.mjs <spec>'}`); }
  }
  return (lastInfo = info);
}
/** the legacy entry point: the name only */
export const resolveGpu = (gpu = 'auto') => resolveGpuInfo(gpu).name;

// ---- after the launch
const READ_RENDERER = `(() => { try { const c = document.createElement('canvas'), gl = c.getContext('webgl') || c.getContext('experimental-webgl'); if (!gl) return null;
  const e = gl.getExtension('WEBGL_debug_renderer_info'); return String(gl.getParameter(e ? e.UNMASKED_RENDERER_WEBGL : gl.RENDERER)); } catch (err) { return null; } })()`;
const looksSoftware = (r) => SOFTWARE_RENDERER.test(r || '');

/**
 * round 2 (Sonnet M4): the GPU DRIVER version, through CDP SystemInfo.getInfo (gpu.devices[0].driverVersion, e.g. "31.0.101.2127"); the WebGL renderer string of this Chrome has no driver
 * version ("... Direct3D11 vs_5_0 ps_5_0, D3D11"), so a driver update was not noticed. null when it cannot be read (no CDP, empty device list, any error): never a throw.
 */
export async function readDriverVersion(browser) {
  let cdp = null;
  try {
    cdp = await browser.target().createCDPSession();
    return (await cdp.send('SystemInfo.getInfo'))?.gpu?.devices?.[0]?.driverVersion || null;
  } catch { return null; } finally { if (cdp) await cdp.detach().catch(() => {}); }
}

/**
 * async: the WebGL renderer string (GPU + driver) of a launched browser, read in a separate about:blank page that is closed before the engine page opens, so it cannot touch
 * engine pixels. `info` (default: what the last resolveGpuInfo returned) is compared with what Chrome really renders with:
 *   -> { renderer, chromeVersion, driverVersion, match, fellBack, reason }
 *   match: false = the verdict said d3d11 but the renderer / chrome version differ or Chrome fell back to software (the caller relaunches on SwiftShader); null = nothing to compare
 *   fellBack: d3d11 was chosen but the renderer says software
 */
export async function checkRenderer(browser, info = lastInfo) {
  let chromeVersion = null, renderer = null;
  try { chromeVersion = await browser.version(); } catch { /* old puppeteer */ }
  const driverVersion = await readDriverVersion(browser);
  const page = await browser.newPage();
  try { renderer = (await page.evaluate(READ_RENDERER)) ?? null; } catch { renderer = null; } finally { await page.close().catch(() => {}); }
  const out = { renderer, chromeVersion, driverVersion, match: null, fellBack: false, reason: null };
  if (info?.name !== 'd3d11') return out;
  out.fellBack = looksSoftware(renderer);
  if (info.reason === 'explicit' || !info.verified) return out;
  const why = [];
  if (out.fellBack) why.push(`Chrome fell back to software rendering (${renderer})`);
  else if (info.renderer && renderer && renderer !== info.renderer) why.push(`the renderer changed (verdict: ${info.renderer}; now: ${renderer})`);
  else if (info.renderer && !renderer) why.push('the WebGL renderer could not be read');
  if (info.chromeVersion && chromeVersion && info.chromeVersion !== chromeVersion) why.push(`the chrome version changed (verdict: ${info.chromeVersion}; now: ${chromeVersion})`);
  if (info.driverVersion && !driverVersion) why.push('the GPU driver version could not be read');
  else if (info.driverVersion && info.driverVersion !== driverVersion) why.push(`the GPU driver changed (verdict: ${info.driverVersion}; now: ${driverVersion})`);
  out.match = why.length === 0; out.reason = why.join('; ') || null;
  return out;
}

// launch -> check -> relaunch on SwiftShader when the verdict no longer holds: ONE path, launchChecked() in session.mjs (it calls checkRenderer above)

/** the RESULT `gpu` object and the warnings for it */
export function gpuReport(info, { requested = 'auto', used = info.name, renderer = null } = {}) {
  const gpu = { requested, used, verified: !!info.verified, slowPath: used === 'swiftshader', renderer: renderer ?? info.renderer ?? null, reason: info.reason };
  const warnings = !info.verified ? [{ code: 'gpu_unverified', msg: `${info.detail ?? info.reason}; ${info.hint ?? 'run node gpu-test.mjs <spec>'}` }] : [];
  return { gpu, warnings };
}

/**
 * gpu-test --check: what the stored verdict (`info`, resolved with this machine's identity) and the launched browser's renderer check (`c`, from checkRenderer) add up to.
 * -> { verified, used, why }. A valid verdict that says "use SwiftShader" is VERIFIED (that is a measurement, not a missing one); a verdict that says d3d11 is verified only when the
 * renderer and Chrome version still match; no / foreign / unreadable / failed-d3d11 verdicts are not verified.
 */
export function checkOutcome(info, c) {
  if (info.verified && info.name === 'swiftshader') return { verified: true, used: 'swiftshader', why: 'the verdict for this machine says d3d11 differs too much here, so renders use SwiftShader (a valid verdict)' };
  if (info.verified && info.name === 'd3d11' && c.match === true) return { verified: true, used: 'd3d11', why: 'the stored verdict matches this machine, chrome and renderer' };
  return { verified: false, used: 'd3d11', why: (info.verified ? c.reason : info.detail) ?? c.reason ?? info.reason };
}
