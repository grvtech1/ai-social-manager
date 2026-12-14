// Image posts: a raw error in plain words (used by posts.api.js for AI and app errors; a publish attempt's saved note is
// shown as it is instead, publish-words.js). Pure: no DOM, no network.
import { STRINGS } from '../../strings/en.js';
import { withoutMetaCode } from '../../../js/plain-errors.js';
import { whereToFix } from '../../shared/where-to-fix.js';

export const TECHNICAL_MAX = 300; // characters of raw error text kept behind Technical details
const URL_RE = /https?:\/\/\S+/gi;
const READABLE = /^.{1,100}$/;
const TECHNICAL = /HTTP|Error:|[A-Z_]{4,}|\d{3}\b|https?:/;
const LIMIT = /\b429\b|quota|rate.?limit|too many requests/i;
// A publish attempt's note starts with the platform's name (src/imageposts/publish-status.js); a Meta limit also carries Meta's own code.
const PLATFORM_NOTE = /^(?:Not sent to )?(Instagram|Facebook|YouTube)\b/;
const META_CODE = /\(#\d+\)|Application request limit|\bMeta code\b/;

const SLOW = /time[ds]?[ -]?out|ETIMEDOUT|took too long/i;
const BUSY = /\b5\d\d\b|unavailable|overloaded|high demand|bad gateway/i;

/** A limit from a publish attempt names the platform; only an error from the AI provider says "the AI service". */
function limitWords(full) {
  const R = STRINGS.posts.reasons;
  const platform = PLATFORM_NOTE.exec(full)?.[1];
  if (platform) return R.platformLimit.replace('{name}', platform);
  return META_CODE.test(full) ? R.platformLimitUnnamed : R.limit;
}

/** Busy and slow follow the same rule: a publish attempt's note names the platform, anything else is the AI provider. */
const sourced = (full, platformWords, aiWords) => {
  const platform = PLATFORM_NOTE.exec(full)?.[1];
  return platform ? platformWords.replace('{name}', platform) : aiWords;
};

/**
 * A raw error (a provider's own words) as { plain, technical }: ONE plain sentence for the known causes (limit or quota, busy, too slow), a short
 * readable message as it is, a generic sentence otherwise. technical = the raw text with every link taken out, cut at a word (null when the plain
 * sentence IS the text). A Meta code at the end is left out of the plain words and kept in technical. null for an empty error.
 */
export function plainReason(raw) {
  // A v1 page name in the server's words ("Setup → Secrets") becomes the v2 place.
  const full = whereToFix(String(raw ?? '')).text.replace(URL_RE, '[link]').replace(/\s+/g, ' ').trim();
  const text = withoutMetaCode(full);
  if (!text) return null;
  const R = STRINGS.posts.reasons;
  const known = LIMIT.test(text) ? limitWords(full)
    : SLOW.test(text) ? sourced(full, R.platformSlow, R.slow)
      : BUSY.test(text) ? sourced(full, R.platformBusy, R.busy) : null;
  if (!known && READABLE.test(text) && !TECHNICAL.test(text)) return { plain: text, technical: text === full ? null : full };
  let technical = full;
  if (full.length > TECHNICAL_MAX) {
    const cut = full.slice(0, TECHNICAL_MAX);
    technical = `${cut.slice(0, cut.lastIndexOf(' ')).trimEnd()}…`;
  }
  return { plain: known ?? R.other, technical };
}
