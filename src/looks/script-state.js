// The state of a video's script as the Script screen reads it: { state, error, jobId }, a new frozen object.
//   recording  made from his recording (the screen sends him to Edit)
//   writing    a script job is queued, running or waiting (quota, network)
//   failed     the newest script job failed, and no script was made after it (the error is one plain sentence)
//   ready      there is a script
//   none       no script yet, nothing running
import { redactString } from '../core/logger.js';
import { isRecordingOrigin } from '../content/recording-origin.js';

const GENERIC = 'The script could not be written. Try again.';
// The words src/content/script-failure.js writes on a video whose script job gave up: NOT_WRITTEN: why. AGAIN
export const NOT_WRITTEN = 'Script not written';
export const AGAIN = 'Press Try again.';

/** The reason alone, as a sentence, from the words on the video; '' when they are not ours. */
function whyNotWritten(reason) {
  const text = String(reason ?? '');
  if (!text.startsWith(`${NOT_WRITTEN}: `)) return '';
  const why = text.slice(NOT_WRITTEN.length + 2).replace(` ${AGAIN}`, '');
  return why.charAt(0).toUpperCase() + why.slice(1);
}
const ERROR_MAX = 200;
const ACTIVE = ['queued', 'running', 'paused'];
const JOB = "type = 'content.script' AND json_extract(payload_json, '$.contentId') = ?";

// What reads as a bug of the app, not as a reason he can act on.
const INTERNAL = /Cannot read propert|\(reading |is not (?:a function|defined|iterable|a constructor)|Unexpected token|\bundefined\b|\bis null\b/i;
const FILE_EXT = /\.(?:json|txt|m?js|cjs|tsx?|jsx|db|log|py|sh|ps1|png|jpe?g|mp4|wav|webm|ya?ml|env|pem|csv|xml|html?)\b/i;
// Cut out, in this order: a quoted path; a web or file address (to the end of the line: it may hold spaces); an e-mail address; a
// machine address (IPv6, IPv4, localhost, with its port); a host name; a drive or network path or a home or POSIX path (to the end of
// the line: they may hold spaces too).
// 3.11: three of these (web address, e-mail, host name) tried a match from every start of a long run with no spaces and read the run to its end
// each time ("a-a-a-…" of 10,000 characters took 1 s, 20,000 took 4 s). Each now starts only where the first start of its run would, so a run is read once;
// the matches are the same (test/script-state-cuts-parity.test.js checks the old and new patterns on random strings).
const EMAIL_DOMAIN = String.raw`[\w-]+(?:\.[\w-]+)+`;
export const CUTS = [
  /(["'`])(?:[A-Za-z]:|~|\\\\|\/)[^"'`]*\1/g,
  // a web address: from the first start of its run (a letter after a word boundary, with no such start earlier in the run)
  /\b(?=[a-z])(?<!\b[a-z][a-z0-9+.-]*?)[a-z][a-z0-9+.-]*:\/\/.*$/gi,
  // an e-mail address: from the start of its run; a second one that follows at once ("a@b.cc+d@e.ff") is cut with it
  new RegExp(String.raw`(?<![\w.+-])[\w.+-]+@${EMAIL_DOMAIN}(?:[.+][\w.+-]*@${EMAIL_DOMAIN})*`, 'g'),
  /\[[0-9a-f:]+\](?::\d+)?/gi,
  /\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b/g,
  /\blocalhost(?::\d+)?\b/gi,
  /\bwww\.\S+/gi,
  // a host name: from the first start of its dotted run (labels joined by single dots); the digits of a port (after ":") are no earlier start: the match before took them
  /\b(?=[a-z0-9-])(?<!(?<!:)\b[a-z0-9-](?:\.?[a-z0-9-])*?\.?)(?:[a-z0-9-]+\.)+[a-z]{2,}(?::\d+)?(?:[/?#]\S*)?/gi,
  /[A-Za-z]:[\\/].*$/,
  /\\\\.*$/,
  /(?<![\w/])~\/.*$/,
  /(?<![\w:/.])\/[\w.@%+-]+\/.*$/,
];
// A long run of letters and digits mixed (a key, a hash, an id) is never a sentence of ours.
const opaqueToken = (text) => (text.match(/[A-Za-z0-9/+_=-]{20,}/g) ?? []).some((t) => /[A-Za-z]/.test(t) && /\d/.test(t));

/**
 * One plain sentence from a job's saved error: its first real line with keys, addresses and file paths cut out, no "Error:" prefix;
 * the generic sentence when it reads as a bug of the app, when anything path-like is left, or when nothing readable is. The detail
 * stays in the job's own record (and its log).
 */
export const plainError = (raw) => plainErrorWith(CUTS, raw);

/** plainError with another list of cuts (the test runs the old list beside the new one). */
export function plainErrorWith(cuts, raw) {
  const line = String(raw ?? '').split(/\r?\n/).map((l) => l.trim()).find((l) => l && !/^at\s/.test(l)) ?? '';
  const safe = redactString(line);
  if (INTERNAL.test(safe) || safe.includes('[REDACTED]')) return GENERIC;
  const cleaned = cuts.reduce((text, re) => text.replace(re, ' '), safe).replace(/^\w*Error:\s*/, '').replace(/\s+/g, ' ').trim();
  if (!/[\p{L}]{3}/u.test(cleaned) || /\\|:\/|~/.test(cleaned) || FILE_EXT.test(cleaned) || opaqueToken(cleaned)) return GENERIC;
  return [...cleaned].slice(0, ERROR_MAX).join('');
}

/** `version` = the current version of the video (with its package) or null. */
export function scriptState(db, contentId, version) {
  const done = (state, error = null, jobId = null) => Object.freeze({ state, error, jobId });
  if (version && isRecordingOrigin(version.package)) return done('recording');
  const active = db.get(`SELECT id FROM jobs WHERE ${JOB} AND status IN (${ACTIVE.map(() => '?').join(',')}) ORDER BY created_at DESC LIMIT 1`, contentId, ...ACTIVE);
  if (active) return done('writing', null, active.id);
  const newest = db.get(`SELECT status, last_error, created_at FROM jobs WHERE ${JOB} ORDER BY created_at DESC LIMIT 1`, contentId);
  if (newest?.status === 'failed' && (!version || newest.created_at > version.created_at)) {
    // The reason written on the video (src/content/script-failure.js), else the job's own message cleaned.
    const why = whyNotWritten(db.get('SELECT state_reason FROM content_items WHERE id = ?', contentId)?.state_reason);
    return done('failed', why || plainError(newest.last_error));
  }
  return done(version ? 'ready' : 'none');
}
