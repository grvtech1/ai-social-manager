// Thin client for the official Telegram Bot API (https://core.telegram.org/bots/api).
// The bot token is part of every URL, so it is scrubbed from every error message.
import fs from 'node:fs';
import { IntegrationError } from '../core/errors.js';

const BASE = 'https://api.telegram.org';
export const MAX_VIDEO_BYTES = 49 * 1024 * 1024; // sendVideo accepts up to 50 MB
export const CAPTION_MAX = 1024;
export const TEXT_MAX = 4096;

const scrub = (text, token) => String(text ?? '').split(token).join('[bot-token]').slice(0, 300);

/** Escape text for parse_mode=HTML. */
export const tgEscape = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function createBotClient({ getToken, fetchImpl = (...a) => fetch(...a), base = BASE }) {
  async function call(method, params = {}, { signal = null, timeoutMs = 30_000, files = null } = {}) {
    const token = await getToken();
    if (!token) throw new IntegrationError('The Telegram bot token is not set', { hint: 'Paste it in Setup → Secrets → Telegram bot token.' });
    let body;
    const headers = {};
    if (files) {
      body = new FormData();
      for (const [k, v] of Object.entries(params)) {
        if (v !== undefined && v !== null) body.append(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
      }
      for (const [k, f] of Object.entries(files)) body.append(k, await fs.openAsBlob(f.path, { type: f.type }), f.name);
    } else {
      body = JSON.stringify(params);
      headers['Content-Type'] = 'application/json';
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    const onAbort = () => ctrl.abort();
    signal?.addEventListener('abort', onAbort);
    let res;
    try {
      res = await fetchImpl(`${base}/bot${token}/${method}`, { method: 'POST', body, headers, signal: ctrl.signal, redirect: 'error' });
    } catch (err) {
      throw new IntegrationError(`Telegram ${method} failed: ${scrub(err?.message, token)}`, { retryable: true });
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
    const json = await res.json().catch(() => null);
    if (!json?.ok) {
      const err = new IntegrationError(`Telegram ${method}: ${scrub(json?.description ?? `HTTP ${res.status}`, token)}`, {
        retryable: res.status === 429 || res.status >= 500,
        hint: res.status === 401 ? 'The bot token was rejected. Create a new one with @BotFather and paste it in Setup → Secrets.' : null,
      });
      err.httpStatus = res.status;
      err.retryAfter = json?.parameters?.retry_after ?? null;
      throw err;
    }
    return json.result;
  }
  return { call };
}
