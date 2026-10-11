// WP-C: tests for GET /api/content/:id/script-quality
// Tests the route handler's logic at unit level using a real DB and the same
// modules the handler calls. Versions are inserted directly (bypassing addVersion
// validation) because the route only needs package_json and language — not the
// full validated schema.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb } from './helpers.js';
import { createContentItem } from '../src/content/store.js';
import { checkScriptQuality } from '../src/qc/script-quality.js';

/** Insert a raw content version (skips package validation) and set it as current. */
function insertRawVersion(db, contentId, pkg, versionNo = 1) {
  const id = `vtst_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const now = new Date().toISOString();
  db.run(
    'INSERT INTO content_versions (id, content_id, version_no, package_json, content_hash, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    id, contentId, versionNo, JSON.stringify(pkg), `hash_${id}`, 'test', now,
  );
  db.run('UPDATE content_items SET current_version_id = ?, state = ?, updated_at = ? WHERE id = ?', id, 'scripted', now, contentId);
  return id;
}

/** Minimal package shape that checkScriptQuality reads: hooks[] and scenes[].narration. */
function minPkg({ language = 'en', narrations = ['Test narration.'], hooks = null } = {}) {
  return {
    language,
    hooks: hooks ?? [
      { text: 'Kya aapko pata hai?', angle: 'question', rationale: 'test' },
      { text: 'Aap bhi ye kar sakte hain.', angle: 'outcome', rationale: 'test' },
    ],
    scenes: narrations.map((n, i) => ({ id: `s${i + 1}`, narration: n })),
  };
}

/**
 * Reproduces what the route handler does: getItem → query current version → checkScriptQuality.
 * This is a unit test of the handler logic without booting the full HTTP server.
 */
function routeLogic(db, id) {
  const row = db.get('SELECT * FROM content_items WHERE id = ?', id);
  if (!row) return null;
  const item = { ...row, language: row.language ?? 'en' };
  const ver = item.current_version_id
    ? db.get('SELECT package_json FROM content_versions WHERE id = ? AND content_id = ?', item.current_version_id, id)
    : null;
  if (!ver) return { score: 1, warnings: [] };
  const pkg = JSON.parse(ver.package_json);
  return checkScriptQuality(pkg, { hinglish: item.language === 'hinglish' });
}

test('script-quality route: item with no version returns score 1 and empty warnings', () => {
  const db = freshDb();
  const item = createContentItem(db, { title: 'No version yet', series: 'ai-in-30', pillar: 'tutorial' });
  const result = routeLogic(db, item.id);
  assert.deepEqual(result, { score: 1, warnings: [] });
});

test('script-quality route: clean Hinglish package returns score 1 and no warnings', () => {
  const db = freshDb();
  const item = createContentItem(db, { title: 'Clean test', series: 'ai-in-30', pillar: 'tutorial', language: 'hinglish' });
  insertRawVersion(db, item.id, minPkg({
    language: 'hinglish',
    narrations: [
      'Kya aapko pata hai ke AI kaise kaam karta hai?',
      'Iski memory ki ek limit hoti hai.',
      'Settings kholo, wahan Personalization milega.',
      'Save kar lo.',
    ],
  }));
  const result = routeLogic(db, item.id);
  assert.equal(typeof result.score, 'number');
  assert.ok(result.score >= 0 && result.score <= 1);
  assert.ok(Array.isArray(result.warnings));
  assert.equal(result.score, 1, `expected score 1; got ${result.score}; warnings: ${JSON.stringify(result.warnings)}`);
});

test('script-quality route: English package with AI-tell phrase returns warnings', () => {
  const db = freshDb();
  const item = createContentItem(db, { title: 'AI tell test', series: 'ai-in-30', pillar: 'tutorial', language: 'en' });
  insertRawVersion(db, item.id, minPkg({
    language: 'en',
    narrations: ['This is a game-changer for everyone who uses AI.'],
  }));
  const result = routeLogic(db, item.id);
  assert.ok(result.warnings.length > 0, 'expected at least one warning for game-changer');
  assert.ok(result.score < 1, 'score must be less than 1 when warnings exist');
  const warn = result.warnings.find((w) => /game.?changer/i.test(w.phrase));
  assert.ok(warn, `expected game-changer warning; got: ${JSON.stringify(result.warnings)}`);
  assert.ok(typeof warn.line === 'string' && warn.line.length > 0, 'warning.line must be non-empty');
  assert.ok(typeof warn.fix === 'string' && warn.fix.length > 0, 'warning.fix must be non-empty');
});

test('script-quality route: language=hinglish → hinglish=true applied (unfinished-line check fires)', () => {
  const db = freshDb();
  const item = createContentItem(db, { title: 'Hinglish test', series: 'ai-in-30', pillar: 'tutorial', language: 'hinglish' });
  // Verbless Hinglish sentence: triggers unfinished-line warning only when hinglish=true.
  insertRawVersion(db, item.id, minPkg({
    language: 'hinglish',
    narrations: ['Ek setting, aur ye jhanjhat khatam.'],
  }));
  const result = routeLogic(db, item.id);
  const verbWarn = result.warnings.find((w) => /verb|hai|karo|milega/i.test(w.fix));
  assert.ok(verbWarn, `expected unfinished-line warning for hinglish item; got: ${JSON.stringify(result.warnings)}`);
});

test('script-quality route: language=en → unfinished-line check is NOT applied', () => {
  const db = freshDb();
  const item = createContentItem(db, { title: 'En test', series: 'ai-in-30', pillar: 'tutorial', language: 'en' });
  // Same verbless sentence but language=en → no unfinished-line check.
  insertRawVersion(db, item.id, minPkg({
    language: 'en',
    narrations: ['Ek setting, aur ye jhanjhat khatam.'],
  }));
  const result = routeLogic(db, item.id);
  const verbWarn = result.warnings.find((w) => /verb|hai|karo|milega/i.test(w.fix));
  assert.equal(verbWarn, undefined, 'unfinished-line check must not fire for language=en');
});

test('script-quality route: result always has score (0..1) and warnings array with correct shape', () => {
  const db = freshDb();
  const item = createContentItem(db, { title: 'Shape test', series: 'ai-in-30', pillar: 'tutorial' });
  insertRawVersion(db, item.id, minPkg({ language: 'en', narrations: ['Simple test narration.'] }));
  const result = routeLogic(db, item.id);
  assert.ok(typeof result.score === 'number', 'score must be a number');
  assert.ok(result.score >= 0 && result.score <= 1, 'score must be in [0, 1]');
  assert.ok(Array.isArray(result.warnings), 'warnings must be an array');
  for (const w of result.warnings) {
    assert.ok(typeof w.line === 'string', `w.line must be string: ${JSON.stringify(w)}`);
    assert.ok(typeof w.phrase === 'string', `w.phrase must be string: ${JSON.stringify(w)}`);
    assert.ok(typeof w.fix === 'string', `w.fix must be string: ${JSON.stringify(w)}`);
  }
});

test('script-quality route: only the current version is checked (latest wins)', () => {
  const db = freshDb();
  const item = createContentItem(db, { title: 'Version test', series: 'ai-in-30', pillar: 'tutorial', language: 'en' });
  // v1: has an AI tell.
  insertRawVersion(db, item.id, minPkg({ language: 'en', narrations: ['This will revolutionize everything.'] }), 1);
  // v2: clean — insertRawVersion overwrites current_version_id.
  insertRawVersion(db, item.id, minPkg({ language: 'en', narrations: ['A simple explanation of how this works.'] }), 2);
  // Route logic must use current_version_id (v2, clean).
  const result = routeLogic(db, item.id);
  assert.equal(result.score, 1, `expected clean score for v2; got ${result.score}; warnings: ${JSON.stringify(result.warnings)}`);
});
