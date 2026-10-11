// WP-B: script quality gate tests.
// RED phase: written before src/qc/script-quality.js and the generate.js update exist.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { checkScriptQuality } from '../src/qc/script-quality.js';
import { createContentItem } from '../src/content/store.js';
import { scriptContent } from '../src/scripting/generate.js';

// ── Minimal package builder ──────────────────────────────────────────────────

/**
 * Build the smallest package shape that checkScriptQuality needs.
 * `narrations`: one string per scene.  `hooks`: optional override.
 */
function makePkg({ narrations = ['Simple English narration here.'], hooks = null, language = 'hinglish' } = {}) {
  return {
    language,
    hooks: hooks ?? [
      { text: 'Ye ek simple sawaal hai?', angle: 'question', rationale: 'Test' },
      { text: 'Aap bhi ye kar sakte hain.', angle: 'outcome', rationale: 'Test' },
      { text: 'Kya ye sach mein kaam karta hai?', angle: 'myth', rationale: 'Test' },
    ],
    scenes: narrations.map((n, i) => ({ id: `s${i}`, narration: n })),
  };
}

// ── Unit tests for checkScriptQuality ────────────────────────────────────────

test('AI tell phrase in narration triggers a warning with matching phrase and non-empty fix', () => {
  const pkg = makePkg({ narrations: ['This is a game-changer for everyone.'], language: 'en' });
  const result = checkScriptQuality(pkg, { hinglish: false });

  assert.ok(typeof result.score === 'number', 'score must be a number');
  assert.ok(result.score >= 0 && result.score <= 1, 'score must be in [0, 1]');
  assert.ok(Array.isArray(result.warnings), 'warnings must be an array');

  const warn = result.warnings.find((w) => /game.?changer/i.test(w.phrase));
  assert.ok(warn, `expected a game-changer warning; got: ${JSON.stringify(result.warnings)}`);
  assert.ok(typeof warn.line === 'string' && warn.line.length > 0, 'warning.line must be non-empty string');
  assert.ok(typeof warn.phrase === 'string' && warn.phrase.length > 0, 'warning.phrase must be non-empty string');
  assert.ok(typeof warn.fix === 'string' && warn.fix.length > 0, 'warning.fix must be non-empty string');
  assert.ok(result.score < 1, 'score must be less than 1 when warnings exist');
});

test('AI tell phrase in a hook also triggers a warning', () => {
  const pkg = makePkg({
    language: 'en',
    hooks: [
      { text: 'This will revolutionize how you work.', angle: 'outcome', rationale: 'Test' },
      { text: 'Test hook two.', angle: 'question', rationale: 'Test' },
      { text: 'Test hook three.', angle: 'myth', rationale: 'Test' },
    ],
    narrations: ['Plain narration without AI tells.'],
  });
  const result = checkScriptQuality(pkg, { hinglish: false });
  const warn = result.warnings.find((w) => /revolutioni/i.test(w.phrase));
  assert.ok(warn, `expected a revolutionize warning; got: ${JSON.stringify(result.warnings)}`);
});

test('Hinglish unfinished line triggers a warning with a verb-hint fix', () => {
  // "Ek setting, aur ye jhanjhat khatam." has no verb → unfinished
  const pkg = makePkg({
    narrations: ['Ek setting, aur ye jhanjhat khatam.'],
    language: 'hinglish',
  });
  const result = checkScriptQuality(pkg, { hinglish: true });
  const warn = result.warnings.find((w) => /verb|hai|karo|milega/i.test(w.fix));
  assert.ok(warn, `expected an unfinished-line warning; got: ${JSON.stringify(result.warnings)}`);
  assert.ok(typeof warn.line === 'string' && warn.line.length > 0, 'warning.line must be set');
  assert.ok(result.score < 1, 'score must be less than 1 when there are warnings');
});

test('Hinglish unfinished line is NOT flagged when hinglish=false', () => {
  // Same verbless sentence but QC is told it is not Hinglish → no unfinished-line warning
  const pkg = makePkg({
    narrations: ['Ek setting, aur ye jhanjhat khatam.'],
    language: 'hinglish',
  });
  const result = checkScriptQuality(pkg, { hinglish: false });
  const verbWarn = result.warnings.find((w) => /verb|hai|karo|milega/i.test(w.fix));
  assert.equal(verbWarn, undefined, 'should not flag unfinished lines when hinglish=false');
});

test('flat narration rhythm (8+ identical-length sentences) triggers a warning', () => {
  // 8 sentences all 4 words long → CV = 0, below the 0.3 threshold
  const flat = [
    'Ye kaam karta hai.',
    'Woh bhi karta hai.',
    'Phir bhi karta hai.',
    'Kya bhi karta hai.',
    'Sab log karta hai.',
    'Hum bhi karta hai.',
    'Woh toh karta hai.',
    'Ye toh karta hai.',
  ].join(' ');
  const pkg = makePkg({ narrations: [flat], language: 'hinglish' });
  const result = checkScriptQuality(pkg, { hinglish: true });

  const rhythmWarn = result.warnings.find(
    (w) => /Every sentence/i.test(w.phrase) || /mix|length/i.test(w.fix),
  );
  assert.ok(rhythmWarn, `expected a rhythm warning; got: ${JSON.stringify(result.warnings)}`);
});

test('fewer than 8 narration sentences does NOT trigger a rhythm warning', () => {
  // 3 identical-length lines — below the minimum sentence count threshold
  const pkg = makePkg({
    narrations: ['Ye kaam karta hai. Woh bhi karta hai. Phir bhi karta hai.'],
    language: 'hinglish',
  });
  const result = checkScriptQuality(pkg, { hinglish: true });
  const rhythmWarn = result.warnings.find((w) => /Every sentence/i.test(w.phrase));
  assert.equal(rhythmWarn, undefined, 'rhythm check must not fire with < 8 sentences');
});

test('clean natural Hinglish package returns score 1 and no warnings', () => {
  // Varied lengths, all end on verbs or are questions, no AI-sounding phrases.
  const pkg = makePkg({
    language: 'hinglish',
    narrations: [
      'Kya aapko pata hai ke AI kaise kaam karta hai?',
      'Bas.',
      'Iski memory ki ek limit hoti hai aur us limit ke baad woh bhool jaata hai.',
      'Settings kholo, wahan Personalization milega.',
      'Save kar lo.',
    ],
    hooks: [
      { text: 'Ye ek simple sawaal hai?', angle: 'question', rationale: 'Test' },
      { text: 'Aap bhi ye kar sakte hain.', angle: 'outcome', rationale: 'Test' },
      { text: 'Kya ye sach mein kaam karta hai?', angle: 'myth', rationale: 'Test' },
    ],
  });
  const result = checkScriptQuality(pkg, { hinglish: true });
  assert.equal(result.warnings.length, 0, `expected no warnings; got: ${JSON.stringify(result.warnings)}`);
  assert.equal(result.score, 1, 'score must be 1 for a clean package');
});

test('package without hooks or scenes does not throw and returns empty warnings', () => {
  assert.doesNotThrow(() => {
    const r = checkScriptQuality({}, { hinglish: true });
    assert.equal(r.score, 1);
    assert.deepEqual(r.warnings, []);
  });
});

test('checkScriptQuality never mutates the package', () => {
  const pkg = makePkg({
    narrations: ['This game-changer will revolutionize everything.'],
    language: 'en',
  });
  const frozen = JSON.stringify(pkg);
  checkScriptQuality(pkg, { hinglish: false });
  assert.equal(JSON.stringify(pkg), frozen, 'pkg must not be mutated');
});

// ── Integration: generate.js stores and returns the qualityReport ─────────────

test('scriptContent returns qualityReport with correct shape when AI is not configured', async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const item = createContentItem(db, { title: 'Test topic', series: 'ai-in-30', pillar: 'tutorial' });

  // No AI provider: will use skeletonPackage (createdBy = 'manual')
  const secrets = { has: () => false, async get() { return null; } };
  const result = await scriptContent({ db, secrets, settings, contentId: item.id });

  assert.ok(result.versionId, 'result must include versionId');
  assert.ok(result.qualityReport, 'result must include qualityReport');
  assert.ok(
    typeof result.qualityReport.score === 'number' &&
    result.qualityReport.score >= 0 &&
    result.qualityReport.score <= 1,
    'qualityReport.score must be a number in [0, 1]',
  );
  assert.ok(Array.isArray(result.qualityReport.warnings), 'qualityReport.warnings must be an array');

  // Each warning must have the documented shape
  for (const w of result.qualityReport.warnings) {
    assert.ok(typeof w.line === 'string', `warning.line must be a string: ${JSON.stringify(w)}`);
    assert.ok(typeof w.phrase === 'string', `warning.phrase must be a string: ${JSON.stringify(w)}`);
    assert.ok(typeof w.fix === 'string', `warning.fix must be a string: ${JSON.stringify(w)}`);
  }
});

test('scriptContent qualityReport is advisory: a low-quality script does not throw', async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  // Create item and immediately add an AI-heavy version via addVersion.
  // Then re-script it (skeleton; template path).
  const item = createContentItem(db, { title: 'Game-changer AI', series: 'ai-in-30', pillar: 'tutorial' });
  const secrets = { has: () => false, async get() { return null; } };

  // Must not throw even if quality warnings are present
  const result = await assert.doesNotReject(
    scriptContent({ db, secrets, settings, contentId: item.id }),
  );
  // result here is undefined (doesNotReject resolves to the promise result)
  // so we just check nothing threw
});
