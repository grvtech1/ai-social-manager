/**
 * No Hinglish in UI string literals.
 * Scans public/js/**\/*.js and public/index.html for common Hinglish words.
 * Every violation must be moved to public/js/strings.js (client) or src/core/messages.js (server).
 * Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test test/no-hinglish-ui.test.js
 */
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// Words that identify Hinglish in UI string literals (word-boundary, case-insensitive).
// Short/ambiguous words (hai, aur, mein, ko, par, se, ke, ki, ka, ya) are excluded to
// avoid false positives in English strings and NLP stop-word arrays.
const HINGLISH_WORDS = [
  'taiyaar', 'banao', 'chalao', 'karo', 'karein',
  'nahi', 'abhi', 'pehle', 'phir', 'gaya',
  'hain', 'kyun', 'dekho', 'rakho', 'hatao',
  'sujhao', 'bachao', 'jaari', 'purana', 'hissa',
  'awaaz', 'muqabla', 'agla', 'kaam', 'wala', 'wali', 'wahi',
  'chal raha', 'ruka hua', 'ho gaya',
];

/**
 * Allowlist — paths (relative to repo root, forward-slash) that may still contain Hinglish.
 * Each entry must carry a reason so it is clear why the file is excluded.
 */
const ALLOWLIST = {
  // Centralized UI string modules: the ONLY place new UI strings should live.
  'public/js/strings.js': 'centralized UI string constants — this file IS the strings registry',
  'public/js/status.js': 'describeStatus helper — plain-English sentences, references STRINGS from strings.js',
};

// Remove single-line (//) and block (/* */) comments so we don't flag developer notes.
function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')
    .replace(/\s+\/\/[^'"`\n]*$/gm, ''); // trailing comment on a code line
}

function collectJs(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) collectJs(full, out);
    else if (entry.name.endsWith('.js')) out.push(full);
  }
  return out;
}

const ROOT = path.resolve('.');
const publicJs = path.join(ROOT, 'public', 'js');
const indexHtml = path.join(ROOT, 'public', 'index.html');

test('No Hinglish UI strings outside strings.js / status.js', () => {
  const files = collectJs(publicJs);
  // Also check index.html
  if (fs.existsSync(indexHtml)) files.push(indexHtml);

  const violations = [];

  for (const file of files) {
    const rel = path.relative(ROOT, file).replace(/\\/g, '/');
    if (ALLOWLIST[rel]) continue;

    const raw = fs.readFileSync(file, 'utf8');
    const src = rel.endsWith('.html') ? raw : stripComments(raw);

    for (const word of HINGLISH_WORDS) {
      // Build a regex: for phrases use literal space; for single words use \b
      const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const pattern = word.includes(' ')
        ? new RegExp(escaped, 'gi')
        : new RegExp(`\\b${escaped}\\b`, 'gi');

      for (const m of src.matchAll(pattern)) {
        // Grab ~60 chars of context around the match
        const ctx = src.slice(Math.max(0, m.index - 30), m.index + 50).replace(/\s+/g, ' ').trim();
        violations.push({ file: rel, word, ctx });
      }
    }
  }

  if (violations.length) {
    const msg = violations
      .map((v) => `  ${v.file}: "${v.word}" in: …${v.ctx}…`)
      .join('\n');
    assert.fail(
      `${violations.length} Hinglish UI string(s) found outside centralized modules.\n` +
      `Move each to public/js/strings.js (UI) or src/core/messages.js (server).\n\n` +
      msg,
    );
  }
});
