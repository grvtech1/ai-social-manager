// Post: why a post failed, in plain words. Pure: no DOM, no network.
// The app saves no error code with a failed post, only the publisher's sentence (src/publishing/*.js), so the known causes
// are read from that sentence. What is shown from it never carries a token, an address, a file path or a stack.
import { STRINGS, fmt } from '../../strings/en.js';
import { CHECK_POST } from '../../strings/en.check-post.js';
import { settings } from '../../strings/en.settings.js';
import { BG } from '../../strings/en.post-details.js';
import { placeNames } from '../../core/place-names.js';
import { localParts, zonedMs } from '../../../js/publish-spacing.js';
import { whenParts } from './post.model.js';

const F = CHECK_POST.fail;
const LONGEST = 200;
const READ = 2000; // letters of a failure that are looked at: a platform can send pages of text
// The app's own guard (youtube-duplicate.js repeatLine): the old video's address and the day it went out.
const REPEAT = /\bis already on YouTube \((\S+) on (\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01]))\)/;

// The first that fits wins: "caption is too long" is about words, not about the video's length.
const CAUSES = Object.freeze([
  ['repeat', REPEAT],
  ['permission', /does not have (upload|publishing) permission|no permission to post|token lacks|insufficientPermissions|\(#200\)|Permissions error/i],
  ['page', /Page record is not valid/i],
  ['notConnected', /is not connected(?! \(expired\))/i],
  ['down', /token (refresh|exchange) failed \(HTTP 5\d\d\)/i],
  ['signin', /is not connected \(expired\)|access expired|access token is (invalid|expired)|token[^.]{0,40}(expired|revoked|not valid)|refused the Page token|invalid_grant|token (refresh|exchange) failed|authError|HTTP 401|Meta code 190\b/i],
  ['limit', /quotaExceeded|uploadLimitExceeded|dailyLimitExceeded|publishing limit reached|upload limit/i],
  ['busy', /rateLimitExceeded|asked to wait|rate limit|HTTP 429|too many requests/i],
  ['tags', /invalidTags\b|invalid or empty video keywords/i],
  ['words', /invalid(Title|Description|VideoMetadata)\b|invalid or empty video (title|description)|caption[^.]{0,40}too long|too long[^.]{0,40}caption|too many hashtags/i],
  ['fbCut', /Facebook version is not made yet/i],
  ['size', /longer than a [A-Za-z]+ Reel|can be at most \d+ seconds|video[^.]{0,30}too (long|large|big)|uploadTooLarge|HTTP 413|entity too large/i],
  ['links', /not giving out new temporary links/i], // src/publishing/quick-tunnel.js: asking again at once only makes it longer
  ['link', /temporary link/i],
  ['tunnel', /cloudflared/i],
  ['offline', /Network error calling|ENOTFOUND|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|fetch failed/i],
  ['twin', /another post of this video/i],
  ['own', /^(TypeError|ReferenceError|SyntaxError|RangeError)\b|Cannot read propert|is not a function|is not defined|\bE[A-Z]{3,}: |database is locked|SQLITE_/],
]);

const CONNECT = new Set(['signin', 'notConnected', 'permission', 'page']);
/** What helps here is a change to the video's words or length: not possible any more once the video is out somewhere. */
const CHANGE = new Set(['words', 'tags', 'size']);
/** Sending it again as it is, now, cannot work: "Try again" is then not the black button. */
export const NOT_NOW = new Set([...CHANGE, 'fbCut', 'limit', 'twin']);

const SAID = Object.freeze([
  /^(?:YouTube|Instagram|Facebook) [^:]{0,40}failed: (.+)$/s,
  /could not process this upload \((.+?)\)/s,
  /^(?:Instagram|Facebook) could not (?:process|take) [^:]{0,40}: (.+)$/s,
  /^Instagram did not take this video as a Trial Reel: (.+)$/s,
]);

/** The platform's own words inside the publisher's sentence, or '' when the sentence is the app's own. */
export function platformWords(message) {
  const found = SAID.map((re) => re.exec(String(message ?? ''))).find(Boolean)?.[1];
  if (!found || found.startsWith('Meta refused it with a message')) return '';
  const words = found.replace(/\s*\(Meta code [^)]*\)\s*$/, '').trim();
  const after = words.indexOf(' \u2014 '); // YouTube: "reason — message"
  return after >= 0 ? words.slice(after + 3).trim() : words;
}

/** Words fit for the screen: the first line, without markup, addresses, file paths or anything that looks like a key, cut short. */
export function safeWords(text) {
  const clean = String(text ?? '').split('\n')[0]
    .replace(/<[^>]*>/g, ' ')
    .replace(/\b(?:https?|file):\/\/\S+/gi, 'a web address')
    .replace(/(['"])(?:[A-Za-z]:\\|\\\\|\/(?:home|Users)\/)[^'"]*\1/g, 'a file')
    .replace(/(?:[A-Za-z]:\\|\\\\|\/(?:home|Users)\/).*$/g, 'a file')
    .replace(/\b(Bearer|token|access_token|refresh_token|client_secret|secret|password|key|sig|signature)\b(\s*[=:]\s*|\s+)["']?(?=[\w.~+/=-]*\d)[\w.~+/=-]{8,}/gi, '$1 [hidden]')
    .replace(/(?=[\w~+/=.-]*\d)[\w~+/=.-]{24,}/g, '[hidden]')
    .replace(/\s+/g, ' ')
    .trim();
  return clean.length > LONGEST ? `${clean.slice(0, LONGEST).trimEnd()}\u2026` : clean;
}

const WRITTEN_DAY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const YOUTUBE_LINK = /^https:\/\/(?:(?:www\.|m\.)?youtube\.com|youtu\.be)\/[\w/?=&-]+$/;

/** A repeat the app stopped: { say, link } from its own sentence. Until 2 Jan 2027 that one did not tell what was the same. link = the old video, or ''. */
function repeatWords(message) {
  const [, address, day] = REPEAT.exec(message);
  const same = message.startsWith('A video with this YouTube title') ? 'title' : message.startsWith('This video file') ? 'file' : 'either';
  return { say: fmt(F.repeat[same], { day: WRITTEN_DAY.format(new Date(day)) }), link: YOUTUBE_LINK.test(address) ? address : '' };
}

const DAY_MS = 86_400_000;
/**
 * When a limit used up at `ms` starts again. YouTube counts its quota by the Pacific day; the channel's own upload limit and
 * Instagram's are a rolling day.
 */
function freeAgain(ms, message, platform) {
  if (platform !== 'youtube' || /uploadLimitExceeded/i.test(message)) return ms + DAY_MS;
  const zone = 'America/Los_Angeles';
  const next = new Date(Date.parse(`${localParts(ms, zone).date}T00:00:00Z`) + DAY_MS).toISOString().slice(0, 10);
  return zonedMs(next, '00:00', zone);
}

/**
 * A used-up limit: { say, help, free, wait }. free = when it starts again (0 = it has, or no time is known), wait = not now.
 * looked = the row's time is his last look at the platform: when the limit was used up is not known, so nothing is held.
 */
function limitWords(row, message, { tz, now, looked }, values) {
  if (looked) return { say: fmt(F.limit.saidLooked, values), help: '', free: 0, wait: false };
  const ms = Date.parse(row?.updated_at ?? '');
  const free = Number.isFinite(ms) ? freeAgain(ms, message, row.platform) : NaN;
  if (free <= now) return { say: fmt(F.limit.saidBefore, values), help: '', free: 0, wait: false };
  const parts = Number.isFinite(free) ? whenParts(localParts(free, tz), { now, tz }) : null;
  const today = parts && localParts(free, tz).date === localParts(now, tz).date;
  return { say: fmt(F.limit.say, values), help: today ? fmt(F.limit.helpToday, { time: parts.time }) : F.limit.help, free: free || 0, wait: true };
}

function failedAt(updatedAt, { tz, now }) {
  const ms = Date.parse(updatedAt ?? '');
  const parts = Number.isFinite(ms) ? whenParts(localParts(ms, tz), { now, tz }) : null;
  if (!parts) return '';
  return fmt(parts.near ? F.whenNear : F.when, { day: parts.near ? parts.day.toLowerCase() : parts.day, time: parts.time });
}

/**
 * A failed post row -> { cause, say, help, when, connect, wait, hand, fix, free }. connect = the words of the connect button, or ''.
 * out = the video is already on a platform, so it cannot be changed here; byHand = the row offers "I posted it myself".
 * wait = sending it again now cannot work; hand = only uploading it himself can; fix = 'words' | 'tags' | 'size', the change that
 * can still be made; free = when a used-up limit starts again. A repeat ('repeat') also has link, the old video on YouTube.
 */
export function failOf(row, { tz, now = Date.now(), out = false, byHand = false } = {}) {
  const hint = String(row?.recovery_hint ?? '');
  const message = (String(row?.last_error ?? '').trim() || (/could not process this upload/.test(hint) ? hint : '')).slice(0, READ);
  const name = STRINGS.post.platform[row?.platform] ?? '';
  const values = { name, section: settings.groups.accounts, slip: BG.title };
  const looked = /Nothing was sent now\./.test(hint); // the row's time is then the look, not the failure
  const when = looked ? '' : failedAt(row?.updated_at, { tz, now });
  const done = (cause, say, help = '', connect = '', more = {}) => Object.freeze({ cause, say, help, when, connect, wait: NOT_NOW.has(cause), hand: false, fix: '', free: 0, ...more });
  if (!message) return done('none', fmt(F.none, values));
  const cause = CAUSES.find(([, re]) => re.test(message))?.[0];
  if (cause === 'repeat') {
    const { say, link } = repeatWords(message);
    return done(cause, say, F.repeat.help, '', { link });
  }
  if (cause === 'limit') {
    const limit = limitWords(row, message, { tz, now, looked }, values);
    return done(cause, limit.say, limit.help, '', { free: limit.free, wait: limit.wait });
  }
  if (cause) {
    const change = CHANGE.has(cause);
    const help = !change || !out ? F[cause].help : byHand ? F[cause].helpOut : '';
    const more = change ? { hand: out && byHand, fix: out ? '' : cause } : {};
    return done(cause, fmt(F[cause].say, values), fmt(help, values), CONNECT.has(cause) ? fmt(F[cause].connect, values) : '', more);
  }
  const words = safeWords(platformWords(message));
  if (/^\d+$/.test(words)) return done('code', fmt(F.code.say, { name, words }), fmt(F.code.help, values));
  if (words) return done('said', fmt(F.said, { name, words }));
  return done('app', safeWords(placeNames(message)));
}
