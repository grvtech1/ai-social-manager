// Programs the app runs on this PC (today: the Piper voice) are named in data/local-tools.json
// (as private as the data folder's Windows permissions).
// They are never set over HTTP: a stolen dashboard session could otherwise point the app at any
// program and have it run. Values stored in the settings before this file existed are ignored.
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../config.js';
import { AppError, MissingRequirementError } from './errors.js';

/**
 * Settings paths that the dashboard may not change (PUT /api/settings refuses a new value).
 * ai.local.baseUrl is included so a stolen session cannot redirect the local AI to an
 * attacker-controlled server (analogous to the piperExe and publicBaseUrl restrictions).
 */
export const LOCAL_ONLY_SETTINGS = Object.freeze([
  ['production', 'voice', 'piperExe'],
  ['production', 'voice', 'piperModel'],
  ['publishing', 'instagram', 'publicBaseUrl'],
  ['ai', 'local', 'baseUrl'],
  // Animated presenter rig and lip-sync tool: programs the app runs on this PC.
  // A stolen dashboard session must not be able to point the app at arbitrary executables.
  // Set these in data/local-tools.json (animatedRigDir, animatedRhubarbPath, animatedGsapPath), never via HTTP.
  ['presenter', 'animated', 'rigDir'],
  ['presenter', 'animated', 'rhubarbPath'],
  // gsap.min.js may live in a separate vendor directory (e.g. a different spike project).
  // Configuring it locally prevents a stolen session from redirecting the asset copy to an
  // arbitrary path outside the app's own vendor tree.
  ['presenter', 'animated', 'gsapPath'],
  // R3-PORT: the reel engine's Chrome, puppeteer folder and scratch folder. They have no settings field at all (see
  // src/reels/engine-config.js): they are named only as reelChromeExe, reelPuppeteerDir and reelEngineScratchDir in
  // data/local-tools.json. Listing them here makes PUT /api/settings answer 403 with the reason instead of silently dropping them.
  ['engineReels', 'chromeExe'],
  ['engineReels', 'puppeteerDir'],
  ['engineReels', 'scratchDir'],
  // Phase 1: Riso (AI-andar-se) local paths. The work folder, lemo lib and Python envs are laptop-specific
  // executables and project roots — a stolen dashboard session must not be able to redirect them.
  // Set risoWorkDir, risoLibDir, risoPythonExe in data/local-tools.json only.
  ['risoReels', 'workDir'],
  ['risoReels', 'libDir'],
  ['risoReels', 'pythonExe'],
  ['risoReels', 'scratchDir'],
]);

/** The programs (Piper, Python, cloudflared) and addresses named in data/local-tools.json ('' when the file does not name them). */
export function localTools() {
  let file = {};
  try {
    file = JSON.parse(fs.readFileSync(path.join(paths.data, 'local-tools.json'), 'utf8'));
  } catch {
    file = {}; // no file, or not valid JSON: Piper is not set up
  }
  const pick = (k) => (typeof file?.[k] === 'string' ? file[k].trim() : '');
  return {
    piperExe: pick('piperExe'),
    piperModel: pick('piperModel'),
    publicBaseUrl: pick('publicBaseUrl'),
    pythonExe: pick('pythonExe'),
    cloudflaredExe: pick('cloudflaredExe'),
    // Animated presenter: rig directory, Rhubarb lip-sync tool, and vendored gsap (laptop-only paths).
    // gsapPath is optional — when empty, buildRigConfig falls back to the sibling-of-rigDir convention.
    animatedRigDir: pick('animatedRigDir'),
    animatedRhubarbPath: pick('animatedRhubarbPath'),
    animatedGsapPath: pick('animatedGsapPath'),
    // R3-PORT: reel engine (src/reels/engine-config.js): Chrome (chrome-headless-shell), the folder that holds puppeteer-core,
    // and where the engine's scratch files go (for example a folder on D:). All three are optional; '' = the engine finds / derives it.
    reelChromeExe: pick('reelChromeExe'),
    reelPuppeteerDir: pick('reelPuppeteerDir'),
    reelEngineScratchDir: pick('reelEngineScratchDir'),
    // Phase 1: Riso (AI-andar-se) laptop-only paths.
    // risoWorkDir: the AI-PopUp-work root (source of _riso engine, presenter rig, voice-data).
    // risoLibDir: the lemo playwright-core lib (D:\reel-engine-scratch\lemo\lib or similar).
    // risoPythonExe: the lemo .venv python (numpy, soundfile, soxr for score.py).
    // risoScratchDir: where render scratch goes (default: <reelEngineScratchDir>/riso or data/tmp/riso).
    risoWorkDir: pick('risoWorkDir'),
    risoLibDir: pick('risoLibDir'),
    risoPythonExe: pick('risoPythonExe'),
    risoScratchDir: pick('risoScratchDir'),
    // risoVoiceRefDir: his voice reference folder (ref_plus.wav + ref_text.txt) for Riso voice runs.
    risoVoiceRefDir: pick('risoVoiceRefDir'),
  };
}

/** The Python (with MediaPipe and OpenCV) that picks cover frames and refines cut-outs, named on this PC only. */
export function locatePython() {
  const exe = localTools().pythonExe;
  if (!exe || !fs.existsSync(exe)) {
    throw new MissingRequirementError('Covers need Python with MediaPipe on this PC',
      'Name it as pythonExe in data\\local-tools.json (for example the python.exe in AI-PopUp-work\\venv-mp\\Scripts), then make the covers again.');
  }
  return exe;
}

/**
 * Instagram's public base URL (public_url upload method) as an origin, from data/local-tools.json only (14 Oct).
 * Instagram fetches the video from that address, so a stolen dashboard session that could set it would have a
 * stranger's video posted in place of an approved one: an allow-list of tunnel domains does not stop that, since
 * anyone can get a free *.trycloudflare.com or *.ngrok-free.app name. A value stored in the settings is ignored.
 * Fails closed: the address must be a plain https origin (no user, path, query or odd characters). Any port is fine
 * (Tailscale Funnel serves on 443, 8443 or 10000); the URL parser has already checked it is a number.
 */
export function publicBaseOrigin({ env = process.env } = {}) {
  const fromEnv = String(env.ASM_SHARE_PUBLIC_ORIGIN ?? '').trim();
  const raw = fromEnv || localTools().publicBaseUrl;
  const hint = 'Name your tunnel\'s https address (pointed only at the share port 8788) as ASM_SHARE_PUBLIC_ORIGIN (cloud) or publicBaseUrl in data\\local-tools.json on this PC, or switch the Instagram upload method to "resumable".';
  if (!raw) throw new MissingRequirementError('Public URL upload needs a public base URL', hint);
  let u = null;
  try {
    u = /[\s\\@\u0000-\u001f]/.test(raw) ? null : new URL(raw);
  } catch {
    u = null;
  }
  const allowHttp = Boolean(fromEnv && env.ASM_ALLOW_HTTP_CLOUD_TEST === '1' && u?.protocol === 'http:' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost'));
  const plain = u && (u.protocol === 'https:' || allowHttp) && !u.username && !u.password && !u.search && !u.hash
    && (u.pathname === '/' || u.pathname === '') && (allowHttp || (u.hostname.includes('.') && !u.hostname.endsWith('.')));
  if (!plain) throw new AppError('local_only', `${fromEnv ? 'ASM_SHARE_PUBLIC_ORIGIN' : 'publicBaseUrl in data\\local-tools.json'} is not a plain https address: ${raw.slice(0, 60)}`, { status: 412, hint });
  return u.origin;
}

/**
 * Known OpenAI-compatible provider hosts the dashboard may set as ai.openaiCompatible.baseUrl.
 * Any other https host (a potential SSRF target) must be set locally in data/local-tools.json,
 * the same restriction that applies to piperExe. Local servers (localhost / 127.0.0.1) are
 * always accepted regardless of this list.
 */
export const ALLOWED_BASE_URL_HOSTS = Object.freeze([
  'api.openai.com',
  'generativelanguage.googleapis.com',
  'models.github.ai',
  'models.inference.ai.azure.com',
  'openrouter.ai',
  'api.groq.com',
  'api.together.xyz',
  'api.deepseek.com',
]);

/**
 * Throws AppError('local_only', ...) when `urlStr` is an https URL whose host is not in the
 * allow-list above. Returns null when the URL is acceptable (empty, localhost, or a known host).
 * Called from the PUT /api/settings handler so that a stolen session cannot redirect the AI key
 * to an attacker-controlled server.
 *
 * Only https URLs are checked: non-https non-localhost URLs are already rejected by the zod
 * schema (status 422). We only guard the SSRF path, which requires a valid https endpoint.
 */
export function checkBaseUrlChange(urlStr) {
  if (!urlStr) return null;
  // A server on this PC (local Ollama etc., plain or behind local TLS) is always accepted.
  if (/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/|$)/i.test(urlStr)) return null;
  // Non-https URLs that are not localhost are invalid by the zod schema — let it return 422.
  if (!/^https:\/\//.test(urlStr)) return null;
  // https URL: check against the provider allow-list.
  try {
    const { hostname } = new URL(urlStr);
    if (ALLOWED_BASE_URL_HOSTS.includes(hostname)) return null;
  } catch {
    return null; // malformed URL: zod schema validation will reject it separately
  }
  throw new AppError('local_only',
    `AI base URL "${urlStr.slice(0, 60)}" is not a known provider, so the AI key is not sent there. Choose one in Settings → AI (OpenAI, Gemini, GitHub Models, OpenRouter, Groq, Together, DeepSeek) or a server on this PC (localhost).`,
    { status: 403 });
}
