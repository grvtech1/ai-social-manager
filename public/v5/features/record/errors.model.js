// UI3 step 6: what went wrong while recording or saving, as one of the plain problems in strings/en.record.js. Pure.
import { PROBLEMS } from '../../strings/en.record.js';
import { fmt } from '../../strings/en.js';

const DENIED = new Set(['NotAllowedError', 'SecurityError', 'PermissionDeniedError']);
const GONE = new Set(['NotFoundError', 'DevicesNotFoundError']);
const BUSY = new Set(['NotReadableError', 'TrackStartError', 'AbortError']);
const NARROW = new Set(['OverconstrainedError', 'ConstraintNotSatisfiedError']);

/** The key of the problem for an error from getUserMedia. `source` is 'voice' or 'camera'; micFound is false when the microphone itself is missing. */
export function deviceProblem(err, { source = 'voice', micFound = true } = {}) {
  const name = err?.name ?? '';
  if (err?.code === 'no_media' || err instanceof TypeError) return 'unsupported';
  if (DENIED.has(name)) return 'denied';
  if (GONE.has(name)) return source === 'camera' && micFound !== false ? 'noCam' : 'noMic';
  if (NARROW.has(name)) return 'picked';
  if (BUSY.has(name)) return 'busy';
  return 'busy';
}

// What a browser throws when the connection goes while a file is going up (a TypeError, an abort, a reset) or a gateway in between gives up.
const NETWORK_DOWN = /failed to fetch|networkerror|network error|load failed|fetch failed|ECONNRESET|connection (?:was )?(?:lost|reset|closed)/i;
const DROPPED = (err) => (err instanceof TypeError && NETWORK_DOWN.test(err.message)) || ['AbortError', 'NetworkError'].includes(err?.name) || NETWORK_DOWN.test(String(err?.message ?? '')) || [502, 503, 504].includes(err?.status);

const text = (err) => [err?.message, err?.hint].filter(Boolean).join(' ');

/** { key, why } for an error from saving the take: a full disk, a file too big, the app not reached, the phone, or anything else (said with the app's own words). */
export function uploadProblem(err) {
  const message = String(err?.message ?? '');
  if (/disk|space left|no space|ENOSPC/i.test(message)) return { key: 'full', why: text(err) };
  if (err?.status === 413 || /larger than|too large|too big/i.test(message)) return { key: 'tooBig', why: text(err) };
  if (err?.code === 'record_changed') return { key: 'changed', why: '' };
  if (DROPPED(err)) return { key: 'offline', why: text(err) };
  if (err?.code === 'offline' || err?.code === 'timeout' || err?.status === 0 || err?.status === 408) return { key: 'offline', why: text(err) };
  if (/laptop/i.test(message)) return { key: 'phone', why: text(err) };
  return { key: 'failed', why: text(err) || 'no reason was given' };
}

const stop = (s) => (/[.!?]$/.test(s.trim()) ? s.trim() : `${s.trim()}.`);

/** { text, next, fix } of a problem, with the reason filled in. */
export function problemText(key, why = '') {
  const p = PROBLEMS[key] ?? PROBLEMS.busy;
  return Object.freeze({ key: PROBLEMS[key] ? key : 'busy', text: stop(fmt(p.text.replace(' ({why})', why ? ' ({why})' : ''), { why })), next: stop(p.next), fix: p.fix });
}
