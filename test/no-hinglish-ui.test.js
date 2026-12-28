/**
 * No Hinglish in UI string literals.
 * (R4-V2 F2: also public/v2/**, no allowlist, and public/v2/index.html.)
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
  'ne likha', 'ki list', 'ke baad', 'aaj ka', 'busy tha', 'fail hua', 'se bana',
  'wale', 'aapki', 'apna', 'sirf',
  'jayega', 'honge', 'banega', 'chuki',
  // Added by C1 second widening (feedback-box, studio, server jobs/media)
  'yahan', 'kaato', 'ho raha', 'ho rahi', 'mili', 'jodo',
  'dobara', 'achha', 'theek', 'chuno', 'lagao',
  'hoga', 'hogi', 'raha hai', 'rahi hai', 'chahiye',
  'kuch', 'thoda', 'badla', 'aayi', 'jaayega',
  'ghante', 'wapas', 'likho', 'batao', 'shabd',
  // Added by C1 Part 2 (editor-entry open button)
  'kholo',
  // R4-W1 (Q6): the five phrases found in the image-post form and the trending view
  'post ka look', 'ke hisaab', 'har post alag', 'is par idea', 'khabar ↗',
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
// R4-V2 F2: the v2 app (shell, strings/en.js, every feature) is walked too, with no allowlist: its strings registry must stay plain English.
const publicV2 = path.join(ROOT, 'public', 'v2');
const v2IndexHtml = path.join(publicV2, 'index.html');
const publicV5 = path.join(ROOT, 'public', 'v5');
const v5IndexHtml = path.join(publicV5, 'index.html');

test('No Hinglish UI strings outside strings.js / status.js', () => {
  const files = collectJs(publicJs);
  // Also check index.html
  if (fs.existsSync(indexHtml)) files.push(indexHtml);
  // R4-V2 F2: and the v2 files
  if (fs.existsSync(publicV2)) files.push(...collectJs(publicV2));
  if (fs.existsSync(v2IndexHtml)) files.push(v2IndexHtml);
  // App v5 P1A: and the v5 app, the same way (no allowlist)
  if (fs.existsSync(publicV5)) files.push(...collectJs(publicV5));
  if (fs.existsSync(v5IndexHtml)) files.push(v5IndexHtml);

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
    // AI prompt templates that write Hinglish scripts — pure content-generation, nothing reaches the UI
    'src/ai/prompts.js',
    'src/scripting/template.js',
    'src/scripting/human-style.js',
    'src/scripting/hooks.js',
    'src/scripting/fact-script.js',
    'src/scripting/fact-proof.js',
    'src/scripting/compare-scene.js',
    'src/scripting/compare-script.js',
    'src/content/voice-tips.js',
    // QC rules: Hinglish example text and detection patterns used to analyse scripts — no UI output text
    'src/qc/script-rules.js',
    'src/qc/human-writing.js',
    'src/qc/spoken.js',
    // src/qc/script-quality.js — cleaned; writer fix guidance (hai/karo/milega verb examples) carries // hinglish-ok
    // src/qc/hook.js — cleaned; re-hook example phrases in fix guidance carry // hinglish-ok
    // src/qc/title.js — cleaned; Hinglish stop-word list for topic extraction carries // hinglish-ok
    // src/qc/checks.js — cleaned; user-facing hints are now English; HARD_HYPE/SOFT_HYPE pattern lines carry // hinglish-ok
    // Media analysis: romanisation tables and beat-detection word lists — no UI text
    'src/media/romanise.js',
    // src/media/captions.js — cleaned; STALE_MSG and issues.push strings are now English
    'src/media/beats.js',
    // Media takes: FILLERS word list detects filler/retry words in recordings — no UI text
    'src/media/takes.js',
    // src/media/covers.js — cleaned; Hinglish cover hook example in error hint carries // hinglish-ok
    // src/media/edit-settings.js — cleaned; caption-overlap error is now English
    // src/media/voice-engines.js — cleaned; engine labels are now English
    // Token / language analysis: Hinglish stop-word arrays used for title/topic extraction — no UI text
    'src/edit/tokens.js',
    // Learning content: example Hinglish decoder lessons and seed data — no UI text
    'src/learning/decode.js',
    'src/learning/decoder-seed.js',
    // src/learning/experiments-live.js — cleaned; VARIANT_LABELS, METRIC_LABELS, liveSummary verdict are now English; DB-key names carry // hinglish-ok
    // src/learning/registry.js — cleaned; all note entries are now English
    // Image-post AI prompt templates that generate Hinglish slide text — pure content-generation
    'src/imageposts/templates/prompts.js',
    'src/imageposts/templates/samples.js',
    'src/imageposts/templates/quiz.js',
    'src/imageposts/templates/index.js',
    // Image-post AI prompt helpers: slide-content generators and cover-prompt builders — pure content-generation
    'src/imageposts/covers.js',
    'src/imageposts/generate.js',
    // Image-post analysis: hook-score patterns (scoreHook notes are English); visuals is icon-mapping only
    'src/imageposts/hooks.js',
    'src/imageposts/render.js',
    'src/imageposts/visuals.js',
    // src/imageposts/value-check.js — cleaned; post-check labels and fix texts are now English; YOU regex carries // hinglish-ok
    // Community: comment classification patterns (SPAM/CORRECTION/HINGLISH_PRAISE regexes) — no UI output
    'src/community/comments.js',
    // src/community/keyword-dm.js — cleaned; FOLLOW_BUTTON_TITLE and default DM message are now English
    // src/community/compare-comments.js — cleaned; conflict error and hint are now English
    // src/moves/director/rules.js — cleaned; transcript analysis tokens carry // hinglish-ok
    // src/moves/index.js — cleaned; moveQcWarning is now English; content tokens carry // hinglish-ok
    // src/moves/lib/chapter-dots.js — cleaned; validation reasons are now English
    // src/analytics/why-views.js — cleaned; all verdict texts are now English
    // src/notify/big-story.js — cleaned; Telegram push text is now English; internal log label carries // hinglish-ok
    // src/notify/telegram.js — cleaned; all send() messages are now English
    // Delivery cues: STRESS_TIERS word arrays detect stress patterns in scripts — no UI text
    'src/content/delivery.js',
    // src/content/edit-chat.js — cleaned; Hinglish command examples in error message are now English
    // src/content/edit-chat-takes.js — cleaned; ask/refuse command examples and regex detection patterns carry // hinglish-ok
    // src/content/voice-candidates.js — cleaned; staleWarning field changed to English
    // src/content/shot-sheet.js — generates Hinglish script-preview content for AI — pure content-generation
    'src/content/shot-sheet.js',
    // src/planning/brief.js — cleaned; all Home-brief section titles and lines are now English
    // src/research/compare-ideas.js — cleaned; conflict error and hint are now English
    // src/presenter/path-validate.js — cleaned; PATH_HINT in AppError messages is now English
    // src/presenter/animated/build.js — cleaned; PATH_HINT in AppError messages is now English
    // src/core/secrets.js — cleaned; Setup-page label and hint fields are now English
    // src/cloud/voice-runs.js — cleaned; failRun reason text is now English
    // DB migrations: schema-only DDL and seed rows, no Hinglish UI text
    'src/db/migrations.js',
    // What a line can show in 3D: lists of words that are looked for in a spoken Hinglish line. What he reads (its reasons) is English.
    'src/reels/what-to-show.js',
    'src/reels/object-words.js',
    // Vendored reel engine (byte-exact copy, never edited here): word lists that match what is SPOKEN in a Hinglish reel
    // (re-hook phrases, pose cue words) and the default on-screen text of the save-card template. Reel content, not app UI.
    'src/reels/engine/templates/savecard.js',
    'src/reels/engine/vendor-stage/core/beats.js',
    'src/reels/engine/vendor-stage/presenter/props.js',
    'src/reels/engine/vendor-stage/presenter/scheduler.js',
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
