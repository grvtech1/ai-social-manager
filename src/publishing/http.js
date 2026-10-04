// Small HTTP helper for platform APIs: timeouts, JSON parsing, and error classification.
import { IntegrationError } from '../core/errors.js';

export async function request(url, { method = 'GET', headers = {}, body = undefined, timeoutMs = 60_000, expectJson = true } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res;
  try {
    res = await fetch(url, { method, headers, body, signal: controller.signal, redirect: 'follow', duplex: body && typeof body.pipe === 'function' ? 'half' : undefined });
  } catch (err) {
    throw new IntegrationError(`Network error calling ${new URL(url).host}: ${err?.name === 'AbortError' ? 'timeout' : err?.cause?.code ?? err?.message}`, { retryable: true, details: { uncertain: method !== 'GET' } });
  } finally {
    clearTimeout(timer);
  }
  const text = await res.text();
  let json = null;
  if (expectJson && text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
  }
  return { status: res.status, ok: res.ok, headers: res.headers, json, text };
}

export function form(params) {
  return new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => [k, String(v)]));
}

export function retryableStatus(status) {
  return status === 408 || status === 429 || status >= 500;
}
