// App v5 W1.3: every word the v5 screens show stays plain English. Checks all strings in public/v5/strings/en.js and every
// literal text in the other public/v5 scripts for: file paths and drive letters, tool or engine names, secret/setting names,
// Hinglish words and emoji. Captions and scripts are the owner's content, not UI text, and are never in these files.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { STRINGS } from '../public/v5/strings/en.js';
import { scanLiterals } from './v5-strings-scan.js';

const V5 = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'v5');
const STRINGS_FILE = path.join(V5, 'strings', 'en.js');

const JARGON = ['ffmpeg', 'kaggle', 'zonos', 'voxcpm', 'sqlite', 'whisper', 'rhubarb', 'kokoro', 'hyperflow', 'chromium', 'puppeteer',
  'python', 'powershell', 'npm', 'stderr', 'stdout', 'json', 'api', 'preflight', 'render', 'renders', 'rendered', 'rendering', 'renderid', 'localhost'];
const HINGLISH = ['karo', 'karna', 'kare', 'hai', 'hain', 'nahi', 'nahin', 'kya', 'kyun', 'abhi', 'wala', 'wali', 'accha', 'achha', 'theek', 'thik',
  'bhai', 'chalo', 'dekho', 'likho', 'batao', 'bolo', 'aur', 'ke', 'ki', 'mera', 'meri', 'apna', 'aapka', 'kaise', 'kaam'];

// [what it is, pattern, words only: skip one-word literals (classes, ids, keys)]
const RULES = Object.freeze([
  ['a file path', /[A-Za-z]:[\\/]|\\\\|\/Users\/|(?:^|\s)\/home\/|~\//],
  ['a drive letter', /(?:^|[^\w])[A-Z]:(?![\w/\\])/],
  ['a tool or engine name', new RegExp(`\\b(?:${JARGON.join('|')})\\b`, 'i'), true],
  ['a setting or key name', /\b[A-Z][A-Z0-9]+_[A-Z0-9_]+\b|\bapp\.db\b|\.(?:env|json|db|ps1)\b/, true],
  ['a Hinglish word', new RegExp(`\\b(?:${HINGLISH.join('|')})\\b`, 'i'), true],
  ['an emoji', /\p{Extended_Pictographic}/u],
]);

/** Every UI text of the v5 screens: [where, text]. Words of en.js come from the object, the rest from the scripts' literals. */
function uiTexts() {
  const found = [];
  const walk = (node, where) => {
    if (typeof node === 'string') found.push([where, node]);
    else if (node && typeof node === 'object') for (const [k, v] of Object.entries(node)) walk(v, `${where}.${k}`);
  };
  walk(STRINGS, 'STRINGS');
  const files = fs.readdirSync(V5, { recursive: true }).filter((f) => f.endsWith('.js')).map((f) => path.join(V5, f)).filter((f) => f !== STRINGS_FILE);
  for (const file of files) {
    const where = path.relative(V5, file).replaceAll('\\', '/');
    for (const raw of scanLiterals(fs.readFileSync(file, 'utf8'))) {
      // Markup is not text: its words are the text between tags, plus the labels in aria-label, title, placeholder and alt.
      const labels = [...raw.matchAll(/\b(?:aria-label|title|placeholder|alt)="([^"]*)"/g)].map((m) => m[1]);
      const text = raw.replace(/<[^>]*>/g, ' ').replace(/\u0000/g, ' ').trim();
      // A literal with no space is a class, id, key or URL piece: the word rules skip it.
      // A URL, a route or a regex source (starts with / ^ # .) is code, not text.
      for (const t of [/^[/^#.]/.test(text) ? '' : text, ...labels].filter(Boolean)) found.push([where, t, /\s/.test(t)]);
    }
  }
  return found;
}

test('the scanner finds literals, skips comments and regexes, and reads template text around ${}', () => {
  const src = "// it's a note\nconst a = 'one two'; const r = /['\"]/g; const b = `x ${f('inner text')} y`; /* don't */ const c = \"q\\\"z\";";
  assert.deepEqual(scanLiterals(src), ['one two', 'inner text', 'x \u0000 y', 'q"z']);
});

test('the rules catch what they are for', () => {
  const hit = (text) => RULES.filter(([, re]) => re.test(text)).map(([name]) => name);
  assert.deepEqual(hit('Open C:\\Users\\me\\data'), ['a file path']);
  assert.deepEqual(hit('see /Users/me/x'), ['a file path']);
  assert.deepEqual(hit('Waits for the D: drive'), ['a drive letter']);
  assert.deepEqual(hit('Kaggle is full'), ['a tool or engine name']);
  assert.deepEqual(hit('Check the render id'), ['a tool or engine name']);
  assert.deepEqual(hit('Set GEMINI_API_KEY'), ['a setting or key name']);
  assert.deepEqual(hit('abhi karo'), ['a Hinglish word']);
  assert.deepEqual(hit('Done \u{1F389}'), ['an emoji']);
  assert.deepEqual(hit('Topic: write 5 to 120 letters. Fix: try again. Next: Post'), []);
  assert.deepEqual(hit('Red = cut. \u2191 \u2193 move \u00b7 Space play'), []);
});

test('no v5 UI text has a path, a drive letter, a tool name, a key name, a Hinglish word or an emoji', () => {
  const all = uiTexts();
  assert.ok(all.length > 400, `the scan reads the strings (${all.length})`);
  const bad = [];
  for (const [where, text, multiWord = true] of all) {
    for (const [name, re, wordsOnly] of RULES) {
      if (wordsOnly && !multiWord) continue;
      if (re.test(text)) bad.push(`${where}: ${name}: ${JSON.stringify(text)}`);
    }
  }
  assert.deepEqual(bad, []);
});
