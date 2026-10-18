// Small shared helpers: ids, hashing, canonical JSON, time zones, sanitising.
import crypto from 'node:crypto';
import fs from 'node:fs';

// ---------- ids ----------
export function newId(prefix) {
  const time = Date.now().toString(36).padStart(9, '0');
  const rand = crypto.randomBytes(5).toString('hex');
  return `${prefix}_${time}${rand}`;
}

export function randomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('base64url');
}

// ---------- hashing ----------
export function sha256(data) {
  return crypto.createHash('sha256').update(data).digest('hex');
}

export function sha256File(file) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    fs.createReadStream(file)
      .on('data', (chunk) => hash.update(chunk))
      .on('error', reject)
      .on('end', () => resolve(hash.digest('hex')));
  });
}

/** JSON with sorted keys so the same content always hashes the same. */
export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

export function parseJson(text, fallback = null) {
  if (text === null || text === undefined || text === '') return fallback;
  try {
    return JSON.parse(text);
  } catch {
    return fallback;
  }
}

// ---------- time ----------
export const nowIso = () => new Date().toISOString();

function zoneParts(date, timeZone) {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    weekday: 'short',
  });
  return Object.fromEntries(dtf.formatToParts(date).map((p) => [p.type, p.value]));
}

function offsetMinutes(date, timeZone) {
  const p = zoneParts(date, timeZone);
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return Math.round((asUtc - date.getTime()) / 60000);
}

/** 'YYYY-MM-DD' of `date` as seen in `timeZone`. */
export function localDate(date, timeZone) {
  const p = zoneParts(date, timeZone);
  return `${p.year}-${p.month}-${p.day}`;
}

export function localTime(date, timeZone) {
  const p = zoneParts(date, timeZone);
  return `${p.hour}:${p.minute}`;
}

export function localWeekday(date, timeZone) {
  return zoneParts(date, timeZone).weekday;
}

/** Convert a wall-clock date + time in `timeZone` into a UTC Date. */
export function zonedTimeToUtc(dateStr, timeStr, timeZone) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const [hh, mm] = timeStr.split(':').map(Number);
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  const first = offsetMinutes(new Date(guess), timeZone);
  let ts = guess - first * 60000;
  const second = offsetMinutes(new Date(ts), timeZone);
  if (second !== first) ts = guess - second * 60000;
  return new Date(ts);
}

export function formatLocal(dateLike, timeZone) {
  const date = new Date(dateLike);
  return `${localDate(date, timeZone)} ${localTime(date, timeZone)}`;
}

export function addDaysToDateStr(dateStr, days) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

export function hoursBetween(a, b) {
  return (new Date(b).getTime() - new Date(a).getTime()) / 3_600_000;
}

// ---------- sanitising ----------
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };

// Untrusted HTML is capped before any regex runs, and every pattern below is linear-time
// (no lazy spans across the whole document) so hostile input cannot stall the process.
const MAX_HTML_INPUT = 400_000;

/** `s` without its <tag>…</tag> blocks (script, style, svg…), each left as one space. */
export function stripBlocks(s, tag) {
  const lower = s.toLowerCase();
  const open = `<${tag}`;
  const close = `</${tag}`;
  let out = '';
  let i = 0;
  while (i < s.length) {
    const a = lower.indexOf(open, i);
    if (a < 0) {
      out += s.slice(i);
      break;
    }
    out += `${s.slice(i, a)} `;
    const b = lower.indexOf(close, a + open.length);
    if (b < 0) break;
    const end = lower.indexOf('>', b);
    i = end < 0 ? s.length : end + 1;
  }
  return out;
}

/** Plain text of untrusted HTML, at most maxLen characters; maxInput caps the markup read (a whole page needs more). */
export function htmlToText(html, maxLen = 4000, { maxInput = MAX_HTML_INPUT } = {}) {
  if (!html) return '';
  let s = String(html).slice(0, maxInput);
  for (const tag of ['script', 'style', 'noscript']) s = stripBlocks(s, tag);
  const text = s
    .replace(/<br\s{0,5}\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6])>/gi, '\n')
    .replace(/<\/?(b|i|em|strong|a|span|code|u|small|sup|sub|mark)\b[^<>]*>/gi, '')
    .replace(/<[^<>]*>/g, ' ')
    .replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{1,10});/gi, (m, e) => {
      if (e[0] === '#') {
        const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return Number.isFinite(code) && code > 31 ? String.fromCodePoint(code) : ' ';
      }
      return ENTITIES[e.toLowerCase()] ?? ' ';
    });
  return stripControl(text).replace(/[ \t]+/g, ' ').replace(/ +([.,!?;:])/g, '$1').replace(/\n\s*\n+/g, '\n').trim().slice(0, maxLen);
}

export function stripControl(text) {
  // eslint-disable-next-line no-control-regex
  return String(text ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
}

export function slugify(text, max = 48) {
  return String(text ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, max) || 'item';
}

export function safeFilename(name, fallback = 'file') {
  const base = String(name ?? '').split(/[\\/]/).pop() || fallback;
  const cleaned = base.replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^\.+/, '').slice(0, 100);
  return cleaned || fallback;
}

export function isHttpUrl(value) {
  try {
    const url = new URL(value);
    return (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password;
  } catch {
    return false;
  }
}

export function truncate(text, max) {
  const s = String(text ?? '');
  return s.length <= max ? s : `${s.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

const STOPWORDS = new Set(
  'a an and are as at be by for from has have how i in is it its of on or that the this to was what when why will with you your can do does new now just about into than then them they their our we ai'.split(' ')
);

export function keywords(text) {
  return [...new Set(String(text ?? '').toLowerCase().match(/[a-z0-9][a-z0-9.+-]*/g) ?? [])].filter(
    (w) => w.length > 2 && !STOPWORDS.has(w)
  );
}

export function jaccard(a, b) {
  const A = new Set(a);
  const B = new Set(b);
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const x of A) if (B.has(x)) inter += 1;
  return inter / (A.size + B.size - inter);
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function clamp(n, lo, hi) {
  return Math.min(hi, Math.max(lo, n));
}
