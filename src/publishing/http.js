// Small HTTP helper for platform APIs: timeouts, JSON parsing, and error classification.
import { IntegrationError } from '../core/errors.js';
import { assertJobActive, jobSignal } from '../core/job-context.js';

// No connection was made (the address could not be looked up, nothing answered, no route): the request never reached
// the platform, so trying again cannot make a duplicate. 18 Oct 2026: a three-minute DNS outage at 10:00 marked every
// such failure "uncertain" and left 104's posts waiting for a reconciliation that had already given up.
const NOT_SENT = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ENETUNREACH', 'EHOSTUNREACH', 'ENETDOWN', 'UND_ERR_CONNECT_TIMEOUT']);

/**
 * The network error's codes: fetch puts one on its cause, or an AggregateError when every address was tried (IPv6 and
 * IPv4) and each failed. A request counts as not sent only when every one of them never connected.
 */
export function networkCodes(err) {
  const cause = err?.cause;
  const many = Array.isArray(cause?.errors) ? cause.errors.map((e) => e?.code).filter(Boolean) : [];
  if (many.length) return many;
  const one = cause?.code ?? err?.code;
  return one ? [one] : [];
}
export const notSentCodes = (codes) => codes.length > 0 && codes.every((c) => NOT_SENT.has(c));

/**
 * For a search of "the post this publish made" by its text: whether a platform timestamp is at or after `sinceIso`
 * (when this post's publishing began; 10 minutes early for clock skew). Without `sinceIso` nothing qualifies, so an
 * older post with the same text is never taken for this one. 18 Oct 2026: 104 shared yesterday's caption, and the
 * text alone linked it to yesterday's Instagram and Facebook Reels.
 */
export function madeSince(sinceIso, skewMs = 10 * 60_000) {
  const t = Date.parse(sinceIso ?? '');
  const from = Number.isFinite(t) ? t - skewMs : Infinity;
  return (stamp) => Date.parse(stamp ?? '') >= from;
}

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
    const codes = err?.name === 'AbortError' ? [] : networkCodes(err);
    const code = codes[0] ?? null;
    const notSent = notSentCodes(codes);
    // A write that failed after the connection was made may have reached the platform: reconciliation looks first.
    throw new IntegrationError(`Network error calling ${new URL(url).host}: ${err?.name === 'AbortError' ? 'timeout' : code ?? err?.message}`, { retryable: true, details: { uncertain: method !== 'GET' && !notSent, ...(notSent ? { notSent: true } : {}) } });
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

/** The number a platform gave, a real 0 too; null when it is absent, empty or not a number (Number('') and Number(null) are 0). */
export function givenNumber(given) {
  const readable = typeof given === 'number' || (typeof given === 'string' && given.trim() !== '');
  return readable && Number.isFinite(Number(given)) ? Number(given) : null;
}
