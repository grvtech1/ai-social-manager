// Small HTTP helper for platform APIs: timeouts, JSON parsing, and error classification.
import { IntegrationError } from '../core/errors.js';
import { assertJobActive, jobSignal } from '../core/job-context.js';

export async function request(url, { method = 'GET', headers = {}, body = undefined, timeoutMs = 60_000, expectJson = true } = {}) {
  assertJobActive();
  const controller = new AbortController();
  const owner = jobSignal();
  const signal = owner ? AbortSignal.any([owner, controller.signal]) : controller.signal;
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res, text;
  try {
    res = await fetch(url, { method, headers, body, signal, redirect: 'follow', duplex: body && typeof body.pipe === 'function' ? 'half' : undefined });
    text = await res.text();
  } catch (err) {
    throw new IntegrationError(`Network error calling ${new URL(url).host}: ${err?.name === 'AbortError' ? 'timeout' : err?.cause?.code ?? err?.message}`, { retryable: true, details: { uncertain: method !== 'GET' } });
  } finally {
    clearTimeout(timer);
  }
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
