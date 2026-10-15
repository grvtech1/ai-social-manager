// The text layer of a captured web page (src/media/page-capture.js): every word on the still with
// its box. A video's highlight is found here, not on the live page, so any line of a captured page
// can be highlighted later without loading it again, and a line that is not on the page is known
// before a render ever starts. Also: private details to blur (emails, phone numbers), the word
// under a click (choosing a line on the still), and which cookie buttons decline.
//
// A word is [text, x, y, w, h, block] in CSS px of the captured region; `block` indexes the
// page's block-level elements (a paragraph, a list item, a table cell), whose boxes frame a
// highlight with its whole column.

const QUOTES = /[‘’‚‛′`]/g;
const DQUOTES = /[“”„‟″«»]/g;
const DASHES = /[‐‑‒–—―−]/g;
// What may lead or end a comparable word: a currency or hash sign in front, a percent sign after.
const LEAD = /^[^\p{L}\p{N}$₹€£#@]+/u;
const TRAIL = /[^\p{L}\p{N}%]+$/u;

/** A word as compared: NFKC, lower case, straight quotes and dashes, no punctuation at its edges ('' when nothing is left). */
export function normToken(s) {
  return String(s ?? '').normalize('NFKC').toLowerCase().replace(QUOTES, "'").replace(DQUOTES, '"').replace(DASHES, '-').replace(LEAD, '').replace(TRAIL, '');
}

/** The comparable words of a phrase (pieces that are only punctuation are dropped). */
export function tokensOf(text) {
  return String(text ?? '').split(/\s+/).map(normToken).filter(Boolean);
}

/** The page words between `from` (included) and `to` (excluded), as one line of text. */
export function wordsText(words, from, to) {
  return to > from ? words.slice(from, to).map((w) => w[0]).join(' ') : '';
}

/**
 * One box per line for the words from `start` to `end` (excluded): words whose centres sit within
 * half a line height of each other share a line; a word further left than the previous one starts
 * a new line (the text wrapped).
 */
export function lineRects(words, start, end) {
  const lines = [];
  let cur = null;
  for (let i = start; i < end; i += 1) {
    const [, x, y, w, h] = words[i];
    const cy = y + h / 2;
    const sameLine = cur && Math.abs(cy - cur.cy) <= Math.max(h, cur.h) * 0.5 && x >= cur.lastX - 2;
    if (!sameLine) {
      cur = { x0: x, y0: y, x1: x + w, y1: y + h, cy, h, lastX: x };
      lines.push(cur);
    } else {
      cur.x0 = Math.min(cur.x0, x);
      cur.y0 = Math.min(cur.y0, y);
      cur.x1 = Math.max(cur.x1, x + w);
      cur.y1 = Math.max(cur.y1, y + h);
      cur.lastX = x;
    }
  }
  return lines.map((l) => [l.x0, l.y0, l.x1 - l.x0, l.y1 - l.y0]);
}

/**
 * Where `phrase` is on the page: { start, end, rects (one per line), block, text }, or null.
 * Words are compared as normTokens, so quotes, dashes, case and punctuation at word edges never
 * stop a match. A phrase that occurs more than once is taken where it starts nearest `near` (a
 * word index chosen on the still), else at its first occurrence.
 */
export function findPhrase(words, phrase, { near = null, blocks = null } = {}) {
  const want = tokensOf(phrase);
  if (!want.length || !words?.length) return null;
  const idx = [];
  const toks = [];
  words.forEach((w, i) => {
    const t = normToken(w[0]);
    if (t) {
      idx.push(i);
      toks.push(t);
    }
  });
  const hits = [];
  for (let j = 0; j + want.length <= toks.length; j += 1) {
    let k = 0;
    while (k < want.length && toks[j + k] === want[k]) k += 1;
    if (k === want.length) hits.push(j);
  }
  if (!hits.length) return null;
  const j = Number.isFinite(near) ? hits.reduce((best, h) => (Math.abs(idx[h] - near) < Math.abs(idx[best] - near) ? h : best), hits[0]) : hits[0];
  const start = idx[j];
  const end = idx[j + want.length - 1] + 1;
  const blockIndex = words[start][5];
  return {
    start,
    end,
    rects: lineRects(words, start, end),
    block: blocks && Number.isInteger(blockIndex) ? blocks[blockIndex] ?? null : null,
    text: wordsText(words, start, end),
  };
}

const EMAIL = /^[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(\.[\p{L}\p{N}-]+)+$/u;
const NUMERIC = /^\(?\+?\d[\d().-]*\)?$/;
const YEAR = /^(19|20)\d\d$/;

const union = (boxes) => {
  const x0 = Math.min(...boxes.map((b) => b[1]));
  const y0 = Math.min(...boxes.map((b) => b[2]));
  const x1 = Math.max(...boxes.map((b) => b[1] + b[3]));
  const y1 = Math.max(...boxes.map((b) => b[2] + b[4]));
  return [x0, y0, x1 - x0, y1 - y0];
};

// Brackets and quotes round a detail, and its trailing punctuation.
const WRAP = /^[([<{"'“‘«]+|[)\]>}"'”’»,;:!?.]+$/g;
const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const isIpv4 = (t) => {
  const m = IPV4.exec(t);
  return Boolean(m) && m.slice(1).every((n) => Number(n) <= 255);
};

/**
 * Private details on a page, to blur before it is shown: emails, phone numbers (10 to 15 digits
 * in one run of number-like words on one line; a run of years such as "2025 2026" is not a phone
 * number) and IP addresses, also in brackets or quotes or after a label ("Email:", "Mob."). Returns
 * [x, y, w, h, kind] boxes.
 */
export function piiBoxes(words) {
  const out = [];
  let run = [];
  const flush = () => {
    const digits = run.reduce((n, w) => n + (w[0].match(/\d/g)?.length ?? 0), 0);
    const years = run.every((w) => YEAR.test(w[0].replace(/[^\d]/g, '')) && w[0].replace(/[^\d]/g, '').length === 4);
    if (digits >= 10 && digits <= 15 && !years) out.push([...union(run), 'phone']);
    run = [];
  };
  for (const w of words ?? []) {
    // "Email:jane@x.com" or "mailto=jane@x.com": each side of the label is looked at.
    const parts = String(w[0]).split(/[:=]/).map((p) => p.replace(WRAP, '')).filter(Boolean);
    if (parts.some((p) => EMAIL.test(p))) {
      flush();
      out.push([w[1], w[2], w[3], w[4], 'email']);
      continue;
    }
    const last = parts.at(-1) ?? '';
    if (isIpv4(last)) {
      flush();
      out.push([w[1], w[2], w[3], w[4], 'ip']);
      continue;
    }
    // A short label glued to the number ("Mob.9876543210", "Ph#555…").
    const bare = last.replace(/^\p{L}{1,8}[.#]/u, '');
    if (bare && NUMERIC.test(bare)) {
      const prev = run.at(-1);
      if (prev && Math.abs(prev[2] + prev[4] / 2 - (w[2] + w[4] / 2)) > Math.max(prev[4], w[4]) * 0.5) flush();
      run.push(w);
      continue;
    }
    flush();
  }
  flush();
  return out;
}

const REJECT = [
  /^(reject|decline|deny|refuse)( all)?( cookies)?$/,
  /^reject (all )?(non-essential|non essential|optional|additional)( cookies)?$/,
  /^(only |use only )?(strictly )?necessary( cookies)?( only)?$/,
  /^use (only )?(strictly )?necessary cookies( only)?$/,
  /^(do not|don't) accept( all)?$/,
];

/**
 * True for a consent button that declines (the privacy-preserving choice the capture makes):
 * "Reject all", "Decline", "Only necessary", "Don't accept"… Never "Accept", "Customize" or "OK".
 */
export function isRejectLabel(label) {
  // A label comes from the page: a huge one is no consent button (and would stall the regexes below).
  const raw = String(label ?? '');
  if (raw.length > 100) return false;
  const t = raw.normalize('NFKC').replace(QUOTES, "'").toLowerCase().replace(/\s+/g, ' ').trim().replace(/[.!]+$/, '');
  if (!t || t.length > 40) return false;
  return REJECT.some((re) => re.test(t));
}

/**
 * When the spoken words of a point start: a function word → seconds (from the point's start), or
 * null when it is not said. Each call takes the next occurrence after the words used so far (two
 * highlights on one word get its first and second time); `anywhere` also looks before them (a stamp
 * he names before the highlight's word). `sceneWords`: [{ text, startRel }] or null.
 */
export function wordClock(sceneWords) {
  const spoken = Array.isArray(sceneWords) ? sceneWords : null;
  let cursor = 0;
  return (word, { anywhere = false } = {}) => {
    if (!word || !spoken) return null;
    const want = tokensOf(word)[0];
    if (!want) return null;
    let k = spoken.findIndex((w, i) => i >= cursor && normToken(w.text) === want);
    if (k < 0 && anywhere) k = spoken.findIndex((w) => normToken(w.text) === want);
    if (k < 0) return null;
    cursor = Math.max(cursor, k + 1);
    return Math.max(0.35, spoken[k].startRel - 0.05);
  };
}

/** The word under (x, y) on the still, else the nearest word on that line, else the nearest word; -1 for none. */
export function wordAt(words, x, y) {
  if (!words?.length) return -1;
  const inside = words.findIndex(([, wx, wy, ww, wh]) => x >= wx && x <= wx + ww && y >= wy && y <= wy + wh);
  if (inside >= 0) return inside;
  const dist = ([, wx, wy, ww, wh]) => Math.hypot(Math.max(wx - x, 0, x - (wx + ww)), Math.max(wy - y, 0, y - (wy + wh)));
  const onLine = words.map((w, i) => [w, i]).filter(([[, , wy, , wh]]) => y >= wy - 4 && y <= wy + wh + 4);
  const pool = onLine.length ? onLine : words.map((w, i) => [w, i]);
  return pool.reduce((best, cur) => (dist(cur[0]) < dist(best[0]) ? cur : best))[1];
}
