// Test helper (App v5 W1.3): the text of every string and template literal in a script, without comments. Template text
// keeps a NUL where a ${...} was, and the literals inside a ${...} come out too. Pure; no regex literal or comment confuses it.
const REGEX_BEFORE = new Set(['(', ',', '=', ':', '[', '!', '&', '|', '?', '{', '}', ';', '+', '-', '*', '%', '<', '>', '~', '^']);

export function scanLiterals(src) {
  const out = [];
  let i = 0;
  let prev = ''; // the last significant character, to tell a regex literal from a divide
  const skipRegex = () => {
    i += 1;
    let inClass = false;
    while (i < src.length && (src[i] !== '/' || inClass)) {
      if (src[i] === '\\') i += 1;
      else if (src[i] === '[') inClass = true;
      else if (src[i] === ']') inClass = false;
      i += 1;
    }
    i += 1;
  };
  const quoted = (q) => {
    let s = '';
    i += 1;
    while (i < src.length && src[i] !== q) {
      if (src[i] === '\\') i += 1;
      s += src[i];
      i += 1;
    }
    i += 1;
    out.push(s);
  };
  const template = () => {
    let s = '';
    i += 1;
    while (i < src.length && src[i] !== '`') {
      if (src[i] === '\\') { s += src[i + 1]; i += 2; continue; }
      if (src[i] === '$' && src[i + 1] === '{') { s += '\u0000'; i += 2; code(true); continue; }
      s += src[i];
      i += 1;
    }
    i += 1;
    out.push(s);
  };
  const code = (inBraces) => {
    let depth = 0;
    while (i < src.length) {
      const c = src[i];
      const n = src[i + 1];
      if (c === '/' && n === '/') { i = src.indexOf('\n', i); if (i < 0) i = src.length; continue; }
      if (c === '/' && n === '*') { i = src.indexOf('*/', i) + 2; continue; }
      if (c === '/' && (prev === '' || REGEX_BEFORE.has(prev))) { skipRegex(); prev = 'r'; continue; }
      if (c === "'" || c === '"') { quoted(c); prev = 's'; continue; }
      if (c === '`') { template(); prev = 's'; continue; }
      if (inBraces && c === '{') depth += 1;
      if (inBraces && c === '}') { if (depth === 0) { i += 1; return; } depth -= 1; }
      if (!/\s/.test(c)) prev = c;
      i += 1;
    }
  };
  code(false);
  return out;
}

// ---- the plain-words rules, shared by the v5 screen test and the server-text test ----
// Kaggle is the owner's own word for a service he uses every day (like Instagram), so it is allowed.
const JARGON = ['ffmpeg', 'zonos', 'voxcpm', 'sqlite', 'whisper', 'rhubarb', 'kokoro', 'hyperflow', 'chromium', 'puppeteer',
  'python', 'powershell', 'npm', 'stderr', 'stdout', 'json', 'api', 'preflight', 'render', 'renders', 'rendered', 'rendering', 'renderid', 'localhost'];
const HINGLISH = ['karo', 'karna', 'kare', 'hai', 'hain', 'nahi', 'nahin', 'kya', 'kyun', 'abhi', 'wala', 'wali', 'accha', 'achha', 'theek', 'thik',
  'bhai', 'chalo', 'dekho', 'likho', 'batao', 'bolo', 'aur', 'ke', 'ki', 'mera', 'meri', 'apna', 'aapka', 'kaise', 'kaam'];

// [what it is, pattern, words only: skip one-word literals (classes, ids, keys)]
export const PLAIN_RULES = Object.freeze([
  ['a file path', /[A-Za-z]:[\\/]|\\\\|\/Users\/|(?:^|\s)\/home\/|~\//],
  ['a drive letter', /(?:^|[^\w])[A-Z]:(?![\w/\\])/],
  ['a tool or engine name', new RegExp(`\\b(?:${JARGON.join('|')})\\b`, 'i'), true],
  ['a setting or key name', /\b[A-Z][A-Z0-9]+_[A-Z0-9_]+\b|\bapp\.db\b|\.(?:env|json|db|ps1)\b/, true],
  ['a Hinglish word', new RegExp(`\\b(?:${HINGLISH.join('|')})\\b`, 'i'), true],
  ['an emoji', /\p{Extended_Pictographic}/u],
]);

/** The names of the rules a text breaks. `multiWord` false (a class, id or key) skips the word rules. */
export const plainProblems = (text, multiWord = true) => PLAIN_RULES.filter(([, re, wordsOnly]) => (multiWord || !wordsOnly) && re.test(text)).map(([name]) => name);

/**
 * The texts a script holds: [text, multiWord]. Markup is not text: its words are the text between tags, plus the labels in
 * aria-label, title, placeholder and alt. A URL, a route or a regex source (starts with / ^ # .) is code.
 */
export function sourceTexts(src) {
  const out = [];
  for (const raw of scanLiterals(src)) {
    const labels = [...raw.matchAll(/\b(?:aria-label|title|placeholder|alt)="([^"]*)"/g)].map((m) => m[1]);
    const text = raw.replace(/<[^>]*>/g, ' ').replace(/\u0000/g, ' ').trim();
    for (const t of [/^[/^#.]/.test(text) ? '' : text, ...labels].filter(Boolean)) out.push([t, /\s/.test(t)]);
  }
  return out;
}
