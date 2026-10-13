// Programs the app runs on this PC (today: the Piper voice) are named in data/local-tools.json
// (as private as the data folder's Windows permissions).
// They are never set over HTTP: a stolen dashboard session could otherwise point the app at any
// program and have it run. Values stored in the settings before this file existed are ignored.
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../config.js';
import { AppError } from './errors.js';

/** Settings paths that the dashboard may not change (PUT /api/settings refuses a new value). */
export const LOCAL_ONLY_SETTINGS = Object.freeze([['production', 'voice', 'piperExe'], ['production', 'voice', 'piperModel']]);

/** The Piper program and model named in data/local-tools.json ('' when the file does not name them). */
export function localTools() {
  let file = {};
  try {
    file = JSON.parse(fs.readFileSync(path.join(paths.data, 'local-tools.json'), 'utf8'));
  } catch {
    file = {}; // no file, or not valid JSON: Piper is not set up
  }
  const pick = (k) => (typeof file?.[k] === 'string' ? file[k].trim() : '');
  return { piperExe: pick('piperExe'), piperModel: pick('piperModel') };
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
