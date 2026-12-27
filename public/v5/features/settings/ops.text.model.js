// App v5 (UI3 Settings slice C3): Settings > Operations, small pure text helpers. Whatever the app reports (a job name, an artifact name, a log line, a
// user name) is cut to a short length, stripped of control characters and, where it is a sentence, turned into a plain one by the older screens' own
// rule (links and file paths become [link] and [path]; the app's own error words never come through as they are). Markup is made later by the views,
// which escape every value. Pure: no DOM, no network, no timers.
import { dayText, fill, isObject } from './accounts.model.js';
import { plainServerText, plainInfo } from '../../../v2/features/settings/settings-a.plain.js';
import { placeNames } from '../../core/place-names.js';

export const MAX_TEXT = 200;
export const MAX_NAME = 80;

export { fill, isObject };
export const plural = (n, forms, vars = {}) => fill(forms[n === 1 ? 'one' : 'other'], { n, ...vars });

/** A short, one-line piece of text: control characters become spaces, runs of spaces become one, long text is cut with an ellipsis. '' for a non-text value. */
export function clip(value, max = MAX_TEXT) {
  const text = typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim() : '';
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

/** The text when it is a real date, else null. */
export const isoOf = (v) => (typeof v === 'string' && v.length <= 40 && !Number.isNaN(Date.parse(v)) ? v : null);

/** A whole number of zero or more, else null (a missing or odd value is never turned into 0). */
export const countOf = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : null);

/** A finite number, else null. */
export const numberOf = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** True or false only when the app said so, else null (unknown). */
export const flagOf = (v) => (typeof v === 'boolean' ? v : null);

/** "$1.25" for a number, null when the app reported none. */
export const usd = (v) => (numberOf(v) === null ? null : `$${v.toFixed(2)}`);

/** 1_500_000 -> "1.5 MB", 2_340_000_000 -> "2.34 GB"; null when the app reported no size. */
export function sizeText(bytes) {
  const n = numberOf(bytes);
  if (n === null || n < 0) return null;
  return n >= 1e9 ? `${(n / 1e9).toFixed(2)} GB` : `${(n / 1e6).toFixed(1)} MB`;
}

/** "8 Nov, 14:30" in the given time zone (the browser's own when none is given); '' for anything that is not a date. */
const clockText = (iso, timeZone) => new Intl.DateTimeFormat('en-GB', { hour: 'numeric', minute: '2-digit', hourCycle: 'h12', timeZone }).format(new Date(iso));

/** '19:00' of a setting as he reads it: "7:00 pm". */
export const hourText = (hhmm) => (/^\d{2}:\d{2}$/.test(String(hhmm)) ? clockText(`2026-01-01T${hhmm}:00Z`, 'UTC') : String(hhmm));

/** A time of today is only the time ("6:20 pm"); any other has its day ("26 Dec, 6:20 pm"). */
export function sinceText(iso, timeZone, now = Date.now()) {
  const full = whenText(iso, timeZone);
  return full && dayText(iso, timeZone) === dayText(new Date(now).toISOString(), timeZone) ? clockText(iso, timeZone) : full;
}

/** How long ago the page was read, in words: "just now", "2 min ago", "3 h ago". */
export function agoText(ms, words) {
  const min = Math.floor(Math.max(0, ms) / 60_000);
  return min < 1 ? words.now : min < 60 ? fill(words.min, { n: min }) : fill(words.hours, { n: Math.floor(min / 60) });
}

export function whenText(iso, timeZone) {
  if (!isoOf(iso)) return '';
  try {
    const day = dayText(iso, timeZone);
    return day ? `${day}, ${clockText(iso, timeZone)}` : '';
  } catch {
    return '';
  }
}

/** The last part of a file name or path, cut short: never the folders in front of it. '' when there is no usable name. */
export function baseName(value) {
  const text = clip(value, 400);
  const last = text.split(/[\\/]/).pop().trim();
  return last === '.' || last === '..' ? '' : clip(last, MAX_NAME);
}

/** One plain sentence for an error text of the app (a job's error, a failed check): links and paths are replaced, causes are named in plain words. */
const PREFIXED = /\b(?:sk-|ghp_|gho_|github_pat_|AIza|xox[abp]-|KGAT_|ya29\.)[A-Za-z0-9_\-.]{8,}/g;
const BEARER = /\bBearer\s+\S+/gi;
const LONG_RUN = /[A-Za-z0-9_\-+/=]{32,}/g;
const HIDDEN = '[hidden]';

/** Text from the app with anything shaped like a key or token taken out: a known key start, "Bearer ...", or a long run of letters and numbers (with both). */
export function hideTokens(text) {
  return String(text).replace(BEARER, HIDDEN).replace(PREFIXED, HIDDEN).replace(LONG_RUN, (run) => (/\d/.test(run) && /[A-Za-z]/.test(run) ? HIDDEN : run));
}

export const plainProblem = (raw) => (typeof raw === 'string' ? clip(placeNames(plainServerText(hideTokens(raw))?.plain ?? '')) : '');

/** One plain line for a description or a log line: short stays, long is cut at a word; links and paths are replaced. */
export const plainLine = (raw) => (typeof raw === 'string' ? clip(plainInfo(hideTokens(raw))?.plain ?? '') : '');
