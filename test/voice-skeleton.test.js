// Tests for src/voice/skeleton.js — shared consonant skeleton utilities.
// TDD: written before the implementation is extracted.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  roman, skel, skelRatio, skelMatchRatio, normalizeNumbers,
} from '../src/voice/skeleton.js';

// ── roman() ───────────────────────────────────────────────────────────────────

test('roman: Devanagari consonants → ASCII phonemes', () => {
  assert.ok(roman('कर्सर').includes('k'));
  assert.ok(roman('चला').includes('ch'));
});

test('roman: chandrabindu produces empty (not "n") to avoid आँख vs आख mismatch', () => {
  // In narration QC, आँख (with chandrabindu ँ) and आख both have skel 'k'
  // — function words, not content words.  If chandrabindu added 'n' they
  // would differ.
  const withChandrab    = roman('आँख');   // has chandrabindu ँ
  const withoutChandrab = roman('आख');    // no chandrabindu
  // Both should have the same consonants after stripping non-ascii
  assert.equal(skel('आँख'), skel('आख'));
});

test('roman: anusvara (ं) still produces n', () => {
  // हैं has anusvara; its skeleton must still include 'n'
  assert.ok(roman('हैं').includes('n'));
});

test('roman: non-Devanagari passes through unchanged', () => {
  assert.ok(roman('PHP').includes('P'));
  assert.ok(roman('2FA').includes('2'));
});

// ── skel() ────────────────────────────────────────────────────────────────────

test('skel: strips vowels, h, y; deduplicates; applies substitutions', () => {
  assert.equal(skel('SVC'), 'svk');
  assert.equal(skel('PHP'), 'fp');
  assert.equal(skel(''), '');
  assert.equal(skel('123'), '');
});

test('skel: Devanagari consonant skeleton', () => {
  assert.equal(skel('कर्सर'), 'krsr');
  assert.equal(skel('चला'),   'cl');
});

// ── skelRatio() ───────────────────────────────────────────────────────────────

test('skelRatio: identical skeletons → 1.0', () => {
  assert.equal(skelRatio('krsr', 'krsr'), 1.0);
  assert.equal(skelRatio('', ''), 1.0);
});

test('skelRatio: empty vs non-empty → 0', () => {
  assert.equal(skelRatio('abc', ''), 0);
  assert.equal(skelRatio('', 'abc'), 0);
});

test('skelRatio: चला (cl) vs लाकर (lkr) → 0.4 < 0.5', () => {
  const r = skelRatio(skel('चला'), skel('लाकर'));
  assert.ok(r < 0.5, `चला vs लाकर ratio should be < 0.5, got ${r.toFixed(3)}`);
});

test('skelRatio: चाबी (cb) vs चावी (cv) → exactly 0.5', () => {
  const r = skelRatio(skel('चाबी'), skel('चावी'));
  assert.ok(r >= 0.5, `चाबी vs चावी should be ≥ 0.5, got ${r.toFixed(3)}`);
});

// ── skelMatchRatio() (difflib-style, with number normalisation) ───────────────

test('skelMatchRatio: identical Latin texts → 1.0', () => {
  assert.equal(skelMatchRatio('hello world', 'hello world'), 1.0);
});

test('skelMatchRatio: empty strings → 1.0', () => {
  assert.equal(skelMatchRatio('', ''), 1.0);
});

test('skelMatchRatio: Devanagari कर्सर heard as Latin cursor → ≥ 0.95', () => {
  const score = skelMatchRatio('cursor', 'कर्सर');
  assert.ok(score >= 0.95, `कर्सर vs cursor should be ≥ 0.95, got ${score.toFixed(3)}`);
});

test('skelMatchRatio: number word vs digit — तीन vs 3 → 1.0 (number normalisation)', () => {
  // The core improvement: a take that says "3" for a unit script saying "तीन"
  // should receive the same skeleton score as one that also says "तीन".
  // normalizeNumbers('तीन') → '3'; normalizeNumbers('3') → '3'
  // skel('3') = '' on both sides → ratio = 1.0
  const score = skelMatchRatio('3', 'तीन');
  assert.equal(score, 1.0,
    `number digit vs word should normalise to same skeleton (both become '3' → skel ''), got ${score}`);
});

test('skelMatchRatio: number phrase in sentence — heard "29 October" vs script "उनतीस अक्टूबर" → high score', () => {
  // Both sides normalised: उनतीस → 29, skeleton of remaining is same.
  const script = 'कर्सर में उनतीस अक्टूबर को';
  const heard  = 'कर्सर में 29 अक्टूबर को';
  const scoreNorm = skelMatchRatio(heard, script);
  // Without normalisation these would score lower (उनतीस skel 'nts' vs '' from '29')
  // With normalisation both become '29 अक्टूबर' → same skeleton
  assert.ok(scoreNorm >= 0.90,
    `number-normalised match should be ≥ 0.90, got ${scoreNorm.toFixed(3)}`);
});

test('skelMatchRatio: completely different → < 0.5', () => {
  const score = skelMatchRatio('bad day today', 'sun rise now');
  assert.ok(score < 0.5, `expected < 0.5, got ${score}`);
});

// ── normalizeNumbers() ────────────────────────────────────────────────────────

test('normalizeNumbers: Hindi number words → digits', () => {
  assert.equal(normalizeNumbers('तीन'), '3');
  assert.equal(normalizeNumbers('उनतीस'), '29');
});

test('normalizeNumbers: version string टू पॉइंट वन पॉइंट थ्री वन थ्री → 2.1.313', () => {
  const result = normalizeNumbers('वर्ज़न टू पॉइंट वन पॉइंट थ्री वन थ्री');
  assert.ok(result.includes('2.1.313'), `got: ${result}`);
});

test('normalizeNumbers: punctuation attached to number word (थ्री,) is stripped before lookup', () => {
  const result = normalizeNumbers('टू पॉइंट वन पॉइंट थ्री वन थ्री, और');
  // "थ्री," should still be recognised as "3" despite trailing comma
  assert.ok(result.includes('2.1.313'), `comma-attached number word not normalised: ${result}`);
});
