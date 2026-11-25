// R4-V2 wave 4: the server's own words (a job's error, a Connection check detail, a data-flow description, a log line) in plain English.
// plainServerText(raw) -> { plain, technical } for an ERROR: one plain sentence for the common causes (a service used too much, too slow, busy, offline,
// refused the key, a full disk, a file the app may not use, an interrupted job, out of memory), the older plain rules of public/js/plain-errors.js, a short
// readable message as it is, or "something went wrong" otherwise. plainInfo(raw) -> { plain, technical } for a DESCRIPTION: short stays, long is cut.
// `technical` is the raw text with every link and path replaced ([link], [path]) and cut at a word: it goes behind a closed "Technical details".
// Pure: no DOM, no network. Same idea as plainReason in features/posts/posts.api.js (P6-B1).
import { STRINGS } from '../../strings/en.js';
import { plainError, withoutMetaCode } from '../../../js/plain-errors.js';

const P = STRINGS.settingsA.plain;
const URL_RE = /\b(?:https?|ftp|wss?):\/\/[^\s"'<>)]+/gi;
const WIN_PATH_RE = /\b[A-Za-z]:[\\/][^\s"'<>:*?|]*/g; // C:\Users\x\y.txt
const UNC_PATH_RE = /\\\\[^\s"'<>]+/g;
const FILE_PATH_RE = /(?<![\w.:/\\-])(?:[\w.-]+[\\/])+[\w.-]+\.[A-Za-z0-9]{1,5}\b(?::\d+(?::\d+)?)?/g; // data/local-tools.json, src/jobs/handlers.js:412:9
const ABS_PATH_RE = /(?<![\w.:/\\-])\/(?:[\w.-]+\/)+[\w.-]+/g; // /home/x/y
const TECHNICAL = /HTTP|Error:|Exception|\bat \S+ \(|[A-Z_]{4,}|\b\d{3}\b|https?:|\[link\]|\[path\]/;
export const TECHNICAL_MAX = 300;
export const INFO_SHORT = 140;
const INFO_MAX = 600;

/** The text with links and paths replaced and spaces collapsed. */
export function scrub(raw) {
  return String(raw ?? '')
    .replace(URL_RE, '[link]').replace(WIN_PATH_RE, '[path]').replace(UNC_PATH_RE, '[path]').replace(FILE_PATH_RE, '[path]').replace(ABS_PATH_RE, '[path]')
    .replace(/\s+/g, ' ').trim();
}

/** `text` cut at the last space before `max` characters, with an ellipsis; unchanged when it is short enough. */
export function cutAtWord(text, max) {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const at = cut.lastIndexOf(' ');
  return `${(at > 0 ? cut.slice(0, at) : cut).trimEnd()}…`;
}

// First match wins. 429 and "quota" come before the 5xx rule: a limit answer often also says "HTTP".
const CAUSES = Object.freeze([
  [/\b429\b|quota|rate.?limit|too many requests/i, 'limit'],
  [/time[ds]?[ -]?out|ETIMEDOUT|took too long/i, 'slow'],
  [/ENOTFOUND|ECONNREFUSED|ECONNRESET|EAI_AGAIN|network error|fetch failed|socket hang up|offline/i, 'offline'],
  [/\b40[13]\b|unauthori[sz]ed|forbidden|invalid[_ ](?:grant|token|api key)|token (?:has been )?(?:expired|revoked)|authentication/i, 'auth'],
  [/ENOMEM|out of memory|heap/i, 'memory'],
  [/EACCES|EPERM|permission denied|access is denied/i, 'permission'],
  [/restart|interrupted|app (?:was )?(?:closed|stopped)|server (?:was )?stopped/i, 'interrupted'],
  [/\b5\d\d\b|unavailable|overloaded|high demand|bad gateway/i, 'busy'],
]);

/** { plain, technical } for an error text, or null when there is none. technical is null when the plain sentence IS the text. */
export function plainServerText(raw, { max = TECHNICAL_MAX } = {}) {
  const text = scrub(raw);
  if (!text) return null;
  const technical = cutAtWord(text, max);
  const bare = withoutMetaCode(text);
  const cause = CAUSES.find(([re]) => re.test(bare));
  if (cause) return { plain: P[cause[1]], technical };
  const old = plainError(String(raw)); // the older rules (a post that failed, a full disk) for what is left
  if (old) return { plain: `${old.what} ${old.tryThis}`.trim(), technical };
  if (bare.length <= INFO_SHORT && !TECHNICAL.test(bare)) return { plain: bare, technical: bare === text ? null : technical };
  return { plain: P.other, technical };
}

/** { plain, technical } for a description (not an error): short stays, a long one is cut at a word and the cleaned whole is the technical text. */
export function plainInfo(raw, { short = INFO_SHORT, max = INFO_MAX } = {}) {
  const text = scrub(raw);
  if (!text) return null;
  if (text.length <= short) return { plain: text, technical: null };
  return { plain: cutAtWord(text, short), technical: cutAtWord(text, max) };
}
