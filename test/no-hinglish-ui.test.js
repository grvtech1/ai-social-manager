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
  // Original words
  'taiyaar', 'banao', 'chalao', 'karo', 'karein',
  'nahi', 'abhi', 'pehle', 'phir', 'gaya',
  'hain', 'kyun', 'dekho', 'rakho', 'hatao',
  'sujhao', 'bachao', 'jaari', 'purana', 'hissa',
  'awaaz', 'muqabla', 'agla', 'kaam', 'wala', 'wali', 'wahi',
  'chal raha', 'ruka hua', 'ho gaya',
  // Added by C1 widening
  'ne likha', 'ki list', 'ke baad',
  'wale', 'aapki', 'apna', 'sirf',
  'jayega', 'honge', 'banega', 'chuki',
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

test('No Hinglish user-facing strings in server code outside messages.js', () => {
  const srcDir = path.join(ROOT, 'src');
  const messagesJs = path.join(srcDir, 'core', 'messages.js');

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
    'src/qc/checks.js',
    // Media analysis: Hinglish word-lists, romanisation, cue-word detection
    'src/media/romanise.js',
    'src/media/captions.js',
    'src/media/beats.js',
    'src/media/tts-indicf5.js',
    'src/media/tts.js',
    // Token / language analysis (Hinglish stop-word lists)
    'src/edit/tokens.js',
    // Learning content: example Hinglish lessons and decoder seed data
    'src/learning/decode.js',
    'src/learning/decoder-seed.js',
    'src/learning/registry.js',
    'src/learning/experiments-live.js',
    // Image post prompt templates that generate Hinglish slide text
    'src/imageposts/templates/prompts.js',
    'src/imageposts/templates/samples.js',
    'src/imageposts/templates/quiz.js',
    'src/imageposts/templates/index.js',
    // Move / director rules: creative Hinglish-direction instructions for the render
    'src/moves/director/rules.js',
    'src/moves/index.js',
    'src/moves/lib/chapter-dots.js',
    // Analytics why-views: audience insight examples in Hinglish
    'src/analytics/why-views.js',
    // Notification content (big story/telegram push) intentionally in Hinglish
    'src/notify/big-story.js',
    'src/notify/telegram.js',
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
    // Media render/edit helpers that reference Hinglish script content
    'src/media/render.js',
    'src/media/edit-settings.js',
    'src/media/takes.js',
    'src/media/voice-engines.js',
    'src/media/covers.js',
    // DB migrations (historical Hinglish data comments)
    'src/db/migrations.js',
    // Shot sheet (generates Hinglish script preview content)
    'src/content/shot-sheet.js',
    // Voice candidates (reference Hinglish voice names)
    'src/content/voice-candidates.js',
    // Edit chat/project (may include Hinglish placeholder/example text)
    'src/content/edit-chat.js',
    'src/content/edit-chat-takes.js',
    // Delivery cues: STRESS_TIERS is a content-analysis structure for detecting stress patterns in scripts
    'src/content/delivery.js',
    // Jobs handlers (worker internal Hinglish status strings in job data, not UI)
    'src/jobs/handlers.js',
    'src/jobs/compare-job.js',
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
    // Skip messages.js (this IS the centralized module) and allowlisted AI prompt files
    if (file === messagesJs) continue;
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
      `${violations.length} Hinglish server string(s) found outside src/core/messages.js.\n` +
      `Move each to src/core/messages.js as English, import at the call site.\n\n` +
      msg,
    );
  }
});
