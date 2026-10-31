/**
 * No Hinglish in UI string literals.
 * Scans public/js/**\/*.js, public/index.html, and src/**\/*.js for common Hinglish words.
 * Every violation must be fixed inline as plain English.
 * Lines that intentionally contain Hinglish (content-generation, AI prompts, analysis) must carry
 * a trailing `// hinglish-ok: <reason>` marker; the guard skips them.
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
  // Original words
  'taiyaar', 'banao', 'chalao', 'karo', 'karein',
  'nahi', 'abhi', 'pehle', 'phir', 'gaya',
  'hain', 'kyun', 'dekho', 'rakho', 'hatao',
  'sujhao', 'bachao', 'jaari', 'purana', 'hissa',
  'awaaz', 'muqabla', 'agla', 'kaam', 'wala', 'wali', 'wahi',
  'chal raha', 'ruka hua', 'ho gaya',
  // Added by C1 first widening
  'ne likha', 'ki list', 'ke baad',
  'wale', 'aapki', 'apna', 'sirf',
  'jayega', 'honge', 'banega', 'chuki',
  // Added by C1 second widening (feedback-box, studio, server jobs/media)
  'yahan', 'kaato', 'ho raha', 'ho rahi', 'mili', 'jodo',
  'dobara', 'achha', 'theek', 'chuno', 'lagao',
  'hoga', 'hogi', 'raha hai', 'rahi hai', 'chahiye',
  'kuch', 'thoda', 'badla', 'aayi', 'jaayega',
  'ghante', 'wapas', 'likho', 'batao', 'shabd',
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
// Lines marked with `// hinglish-ok: <reason>` are intentional content strings — remove them too.
function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    // Remove entire lines that are pure single-line comments
    .replace(/^\s*\/\/.*$/gm, '')
    // Remove lines with a hinglish-ok marker (intentional Hinglish content/analysis lines)
    .replace(/^.*\/\/\s*hinglish-ok\b.*$/gm, '')
    // Remove trailing comments on code lines (but not hinglish-ok — already removed above)
    .replace(/\s+\/\/[^'"`\n]*$/gm, '');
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
      `Replace each with plain English, or move shared constants to public/js/strings.js.\n\n` +
      msg,
    );
  }
});

test('No Hinglish user-facing strings in server code (src/)', () => {
  const srcDir = path.join(ROOT, 'src');

  // Allowlist: files that may contain Hinglish because they GENERATE or ANALYSE
  // Hinglish content (AI prompts, script style guides, QC pattern matchers,
  // romanisation tables, move director rules, learning examples). These are not
  // UI strings — they are intentional content-generation or analysis code.
  const SERVER_ALLOWLIST = new Set([
    // AI prompt templates that write Hinglish scripts
    'src/ai/prompts.js',
    'src/scripting/template.js',
    'src/scripting/human-style.js',
    'src/scripting/hooks.js',
    'src/scripting/fact-script.js',
    'src/scripting/fact-proof.js',
    'src/scripting/compare-scene.js',
    'src/scripting/compare-script.js',
    'src/content/voice-tips.js',
    // QC rules: contain Hinglish example text used to DETECT issues in scripts
    'src/qc/script-rules.js',
    'src/qc/script-quality.js',
    'src/qc/human-writing.js',
    'src/qc/hook.js',
    'src/qc/spoken.js',
    'src/qc/title.js',
    // src/qc/checks.js — cleaned; user-facing hints are now English; HARD_HYPE/SOFT_HYPE pattern lines carry // hinglish-ok
    // Media analysis: Hinglish word-lists, romanisation, cue-word detection
    'src/media/romanise.js',
    // src/media/captions.js — cleaned; STALE_MSG and issues.push strings are now English
    'src/media/beats.js',
    // Token / language analysis (Hinglish stop-word lists)
    'src/edit/tokens.js',
    // Learning content: example Hinglish lessons and decoder seed data
    'src/learning/decode.js',
    'src/learning/decoder-seed.js',
    // src/learning/registry.js — cleaned; all note entries are now English
    'src/learning/experiments-live.js',
    // Image post prompt templates that generate Hinglish slide text
    'src/imageposts/templates/prompts.js',
    'src/imageposts/templates/samples.js',
    'src/imageposts/templates/quiz.js',
    'src/imageposts/templates/index.js',
    // src/moves/director/rules.js — cleaned; transcript analysis tokens carry // hinglish-ok
    // src/moves/index.js — cleaned; moveQcWarning is now English; content tokens carry // hinglish-ok
    // src/moves/lib/chapter-dots.js — cleaned; validation reasons are now English
    // src/analytics/why-views.js — cleaned; all verdict texts are now English
    // src/notify/big-story.js — cleaned; Telegram push text is now English; internal log label carries // hinglish-ok
    // src/notify/telegram.js — cleaned; all send() messages are now English
    // Community: DM keyword examples and comment comparison prompts
    'src/community/keyword-dm.js',
    'src/community/compare-comments.js',
    // Planning brief: channel description examples
    'src/planning/brief.js',
    // Image/cover prompt generation
    'src/imageposts/covers.js',
    'src/imageposts/generate.js',
    'src/imageposts/hooks.js',
    'src/imageposts/render.js',
    'src/imageposts/visuals.js',
    'src/imageposts/value-check.js',
    // Presenter/animated build (Hinglish pose labels)
    'src/presenter/animated/build.js',
    'src/presenter/path-validate.js',
    // src/media/edit-settings.js — cleaned; caption-overlap error is now English
    // src/media/voice-engines.js — cleaned; engine labels are now English
    // Media helpers: script-content processing files with no user-facing strings
    'src/media/takes.js',
    'src/media/covers.js',
    // DB migrations (historical Hinglish data comments)
    'src/db/migrations.js',
    // Shot sheet (generates Hinglish script preview content)
    'src/content/shot-sheet.js',
    // src/content/voice-candidates.js — cleaned; staleWarning field changed to English
    // Edit chat/project (may include Hinglish placeholder/example text)
    'src/content/edit-chat.js',
    'src/content/edit-chat-takes.js',
    // Delivery cues: STRESS_TIERS is a content-analysis structure for detecting stress patterns in scripts
    'src/content/delivery.js',
    // Jobs: all user-facing strings must be English; use // hinglish-ok for any intentional content.
    // Community comments (draft reply generation)
    'src/community/comments.js',
    // Research comparison (idea scoring examples)
    'src/research/compare-ideas.js',
    // Secrets core file (error message templates for config, not browser UI)
    'src/core/secrets.js',
    // Cloud voice runs (sets state_reason internally, migrated to messages.js)
    'src/cloud/voice-runs.js',
  ]);

  function collectSrcJs(dir, out = []) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) collectSrcJs(full, out);
      else if (entry.name.endsWith('.js')) out.push(full);
    }
    return out;
  }

  const files = collectSrcJs(srcDir);
  const violations = [];

  for (const file of files) {
    const rel = path.relative(ROOT, file).replace(/\\/g, '/');
    if (SERVER_ALLOWLIST.has(rel)) continue;
    // Only check files that actually exist
    if (!fs.existsSync(file)) continue;

    const raw = fs.readFileSync(file, 'utf8');
    const src = stripComments(raw);

    for (const word of HINGLISH_WORDS) {
      const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const pattern = word.includes(' ')
        ? new RegExp(escaped, 'gi')
        : new RegExp(`\\b${escaped}\\b`, 'gi');

      for (const m of src.matchAll(pattern)) {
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
      `${violations.length} Hinglish server string(s) found.\n` +
      `Replace each with plain English inline, or mark intentional content lines with // hinglish-ok: <reason>.\n\n` +
      msg,
    );
  }
});
