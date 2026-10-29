// Tests for src/content/voice-pick.js
// 29 Oct 2026: smart voice take selection — heard words, fluency (pauses) and ASR score.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSilencedetect, keyTermsFor, pickTake } from '../src/content/voice-pick.js';

// ── parseSilencedetect ────────────────────────────────────────────────────────

test('parseSilencedetect: no silences at all → count=0, longest=0', () => {
  const result = parseSilencedetect('  Duration: 00:00:05.00\n', 5.0);
  assert.deepEqual(result, { count: 0, longest: 0 });
});

test('parseSilencedetect: lead silence (start < 0.35) is excluded', () => {
  const stderr = `
    Duration: 00:00:05.00
    silence_start: 0.05
    silence_end: 0.30 | silence_duration: 0.25
  `;
  const result = parseSilencedetect(stderr, 5.0);
  assert.deepEqual(result, { count: 0, longest: 0 }, 'lead silence must not be counted');
});

test('parseSilencedetect: trail silence (end > total - 0.45) is excluded', () => {
  const stderr = `
    Duration: 00:00:05.00
    silence_start: 4.70
    silence_end: 5.10 | silence_duration: 0.40
  `;
  const result = parseSilencedetect(stderr, 5.0);
  // 4.70 > 0.35 BUT end = 4.70+0.40=5.10 > 5.0-0.45=4.55 → not inner
  assert.deepEqual(result, { count: 0, longest: 0 }, 'trail silence must not be counted');
});

test('parseSilencedetect: inner silence (start > 0.35 and end < total - 0.45) is counted', () => {
  const stderr = `
    Duration: 00:00:05.00
    silence_start: 2.00
    silence_end: 2.50 | silence_duration: 0.50
  `;
  const result = parseSilencedetect(stderr, 5.0);
  assert.deepEqual(result, { count: 1, longest: 0.50 });
});

test('parseSilencedetect: only inner pauses counted when lead + inner + trail all present', () => {
  const stderr = `
    Duration: 00:00:06.00
    silence_start: 0.10
    silence_end: 0.25 | silence_duration: 0.15
    silence_start: 2.00
    silence_end: 2.40 | silence_duration: 0.40
    silence_start: 3.50
    silence_end: 4.10 | silence_duration: 0.60
    silence_start: 5.70
    silence_end: 6.20 | silence_duration: 0.50
  `;
  const result = parseSilencedetect(stderr, 6.0);
  // lead: 0.10 < 0.35 → excluded
  // inner 1: start=2.00, end=2.40 < 6-0.45=5.55 → included (dur=0.40)
  // inner 2: start=3.50, end=4.10 < 5.55 → included (dur=0.60)
  // trail: start=5.70, end=5.70+0.50=6.20 > 5.55 → excluded
  assert.deepEqual(result, { count: 2, longest: 0.60 });
});

test('parseSilencedetect: orphaned trailing silence_start (no silence_end) is silently ignored', () => {
  // When the audio file ends while a silence is in progress, ffmpeg emits the
  // silence_start but never emits the matching silence_end.
  // The inner silence (1.50–1.90) is properly closed and must be counted.
  // The trailing silence_start at 3.90 has no end — it is simply ignored.
  const stderr = [
    '  Duration: 00:00:04.00, bitrate: 384 kb/s',
    '[silencedetect] silence_start: 0.05',
    '[silencedetect] silence_end: 0.25 | silence_duration: 0.20',    // lead, excluded
    '[silencedetect] silence_start: 1.50',
    '[silencedetect] silence_end: 1.90 | silence_duration: 0.40',    // inner ✓
    '[silencedetect] silence_start: 3.90',                           // trailing, never closed
  ].join('\n');
  const result = parseSilencedetect(stderr, 4.0);
  // inner: s=1.50, d=0.40, end=1.90 < 4.0-0.45=3.55 → included
  // trailing start at 3.90: no end → ignored
  assert.deepEqual(result, { count: 1, longest: 0.40 });
});

// ── Bug #2: leading silence (silence_end without preceding silence_start) ────
// When audio starts already in silence, ffmpeg can emit silence_end without
// a preceding silence_start. The old index-based pairing shifts every duration
// by one, giving the first inner pause the leading silence's (larger) duration.

test('parseSilencedetect: leading silence (no silence_start) does not shift duration pairing', () => {
  // Constructed stderr: a leading silence_end without any silence_start (orphan end),
  // followed by two genuine inner pauses.
  // Old (index-based) code would:
  //   starts=[2.00, 4.00, 7.70], lens=[0.60, 0.25, 0.30, 0.40]
  //   → inner pair 0: s=2.00, d=0.60 (WRONG — 0.60 is the leading silence's dur)
  //   → inner pair 1: s=4.00, d=0.25 (WRONG — shifted by one)
  //   → longest=0.60 (wrong)
  // New (sequential) code:
  //   skips the orphan end, correctly pairs start→end for each silence
  //   → inner1: s=2.00, d=0.25; inner2: s=4.00, d=0.30
  //   → longest=0.30 (correct)
  const stderr = [
    '  Duration: 00:00:08.00, bitrate: 384 kb/s',
    // No silence_start before this end (leading, audio started mid-silence)
    '[silencedetect] silence_end: 0.40 | silence_duration: 0.60',
    '[silencedetect] silence_start: 2.00',
    '[silencedetect] silence_end: 2.25 | silence_duration: 0.25',
    '[silencedetect] silence_start: 4.00',
    '[silencedetect] silence_end: 4.30 | silence_duration: 0.30',
    '[silencedetect] silence_start: 7.70',
    '[silencedetect] silence_end: 8.10 | silence_duration: 0.40',
  ].join('\n');
  const result = parseSilencedetect(stderr, 8.0);
  // inner1: s=2.00, d=2.25-2.00=0.25; end=2.25 < 8.0-0.45=7.55 → inner ✓
  // inner2: s=4.00, d=4.30-4.00=0.30; end=4.30 < 7.55 → inner ✓
  // trailing: s=7.70, end=8.10 > 7.55 → not inner
  assert.deepEqual(result, { count: 2, longest: 0.30 },
    'old index-based code gives longest=0.60 (shifted by leading silence); correct answer is 0.30');
});

// ── Bug #3: missing Duration → null pauses (unknown is worse than measured 0) ─

test('parseSilencedetect: totalSeconds <= 0 returns null count and longest', () => {
  // totalSeconds=0 means Duration was not found in stderr — pauses are unknown.
  // Must return null so the caller can distinguish "no pauses" from "unknown".
  const result = parseSilencedetect('silence_start: 2.00\nsilence_end: 2.50 | silence_duration: 0.50\n', 0);
  assert.deepEqual(result, { count: null, longest: null },
    'missing Duration must give null (unknown), not 0 (measured zero)');
});

// ── Bug #3 in pickTake: null pauses loses to measured pauses ─────────────────

test('pickTake: candidate with null pauses never beats one with measured zero pauses', () => {
  // Null means "unknown" (no Duration line in stderr) — must not be treated as 0.
  // It should sort AFTER any candidate whose pauses are actually measured.
  // Both candidates must be near-best so the nearBest criterion does not decide
  // first; only the pauses criterion should separate them.
  const result = pickTake(
    { id: 'u01', text: 'test text,' },   // expected commas=1
    [
      { seed: 7,  asrScore: 0.95, heard: 'test text', pauses: null, longest: null },  // unknown, near-best
      { seed: 21, asrScore: 0.94, heard: 'test text', pauses: 0,    longest: 0    },  // measured, near-best (0.94 >= 0.95-0.03=0.92)
    ]
  );
  assert.equal(result.seed, 21,
    'measured 0-pause candidate must beat unknown even with slightly lower score (both near-best)');
});

// ── Bug #5: manualSeed not in candidates → null seed (never fall through) ────

test('pickTake: manualSeed not in candidates → returns null seed (not the algorithm result)', () => {
  // The EXISTING test expected the algorithm to run when manualSeed is not found.
  // That was the bug. After the fix: return {seed: null} so the caller keeps the
  // current defaultSeed rather than overriding it with an algorithmic pick.
  const result = pickTake(
    { id: 'u01', text: 'test text here' },
    [
      { seed: 7,  asrScore: 0.95, heard: 'test text here', pauses: 0, longest: 0 },
      { seed: 21, asrScore: 0.80, heard: 'test text here', pauses: 0, longest: 0 },
    ],
    { manualSeed: 999 }   // 999 is not in candidates
  );
  assert.equal(result.seed, null,
    'must return null seed when manualSeed is given but not found');
  assert.match(String(result.reason), /999|not found|not in/i,
    'reason must reference the missing seed');
});

// ── keyTermsFor ───────────────────────────────────────────────────────────────

test('keyTermsFor: pure Devanagari text → no key terms', () => {
  const terms = keyTermsFor('यह एक हिंदी वाक्य है।');
  assert.deepEqual(terms, []);
});

test('keyTermsFor: Latin word in text → extracted as key term', () => {
  const terms = keyTermsFor('PHP update karo');
  const names = terms.map(t => t.text);
  assert.ok(names.includes('PHP'), `expected PHP in ${JSON.stringify(names)}`);
});

test('keyTermsFor: alphanumeric token (2FA) → extracted as key term', () => {
  const terms = keyTermsFor('enable 2FA please');
  const names = terms.map(t => t.text);
  assert.ok(names.includes('2FA'), `expected 2FA in ${JSON.stringify(names)}`);
});

test('keyTermsFor: mixed script — Devanagari + Latin both present', () => {
  const terms = keyTermsFor('PHP सर्वर update important');
  const names = terms.map(t => t.text);
  assert.ok(names.includes('PHP'), `expected PHP in ${JSON.stringify(names)}`);
  assert.ok(names.includes('update'), `expected update in ${JSON.stringify(names)}`);
});

test('keyTermsFor: short single-letter Latin tokens ignored (< 2 chars)', () => {
  const terms = keyTermsFor('A B C test');
  const names = terms.map(t => t.text);
  assert.ok(!names.includes('A'), 'single char A should be excluded');
  assert.ok(!names.includes('B'), 'single char B should be excluded');
  assert.ok(names.includes('test'), 'multi-char test should be included');
});

test('keyTermsFor: pattern matches case-insensitively', () => {
  const terms = keyTermsFor('PHP update karo');
  const phpTerm = terms.find(t => t.text === 'PHP');
  assert.ok(phpTerm, 'PHP term must exist');
  assert.ok(phpTerm.pattern.test('php security'), 'lowercase php matches');
  assert.ok(phpTerm.pattern.test('PHP security'), 'uppercase PHP matches');
  assert.ok(!phpTerm.pattern.test('beHP security'), 'partial match must not fire');
});

test('keyTermsFor: deduplicates repeated tokens', () => {
  const terms = keyTermsFor('PHP is PHP and more PHP');
  const phpTerms = terms.filter(t => t.text === 'PHP');
  assert.equal(phpTerms.length, 1, 'PHP must appear only once');
});

// ── pickTake ─────────────────────────────────────────────────────────────────

const c = (seed, asrScore, heard, pauses = 0, longest = 0) => ({ seed, asrScore, heard, pauses, longest });

test('pickTake: throws when candidates array is empty', () => {
  assert.throws(() => pickTake({ id: 'u01', text: 'test' }, []), /candidates/i);
});

test('pickTake: single candidate → always picked', () => {
  const result = pickTake({ id: 'u01', text: 'test' }, [c(7, 0.9, 'test')]);
  assert.equal(result.seed, 7);
  assert.ok(typeof result.reason === 'string' && result.reason.length > 0);
});

test('pickTake: manual override wins even when score is lowest', () => {
  const result = pickTake(
    { id: 'u07c', text: 'चेकलिस्ट चाहिए? कमेंट में सेफ़ लिखो' },
    [
      c(256, 0.58, 'checklist comment safe'),
      c(42,  0.99, 'चेकलिस्ट कमेट सेफ', 0, 0),
      c(99,  0.99, 'चेकलिस्ट कमेंट सेफ', 0, 0),
    ],
    { manualSeed: 256 }
  );
  assert.equal(result.seed, 256);
  assert.match(result.reason, /manual/i);
});

// NOTE: This test was updated for Bug #5. The old behaviour (fall through to
// algorithm) was wrong. manualSeed not found must return seed:null so the caller
// keeps the existing defaultSeed. See also the explicit Bug #5 test below.
test('pickTake: manualSeed is found → returns that seed (sanity check)', () => {
  const result = pickTake(
    { id: 'u01', text: 'test text here' },
    [
      c(7,  0.95, 'test text here', 0, 0),
      c(21, 0.80, 'test text here', 0, 0),
    ],
    { manualSeed: 7 }
  );
  assert.equal(result.seed, 7);
  assert.match(result.reason, /manual/i);
});

test('pickTake: candidate that heard all Latin key terms beats higher-scored one that missed them', () => {
  // unit has "PHP" in text → it is a key term
  const result = pickTake(
    { id: 'u01', text: 'PHP security update karo' },
    [
      c(10, 0.93, 'PHP security update karo',   0, 0), // heard PHP ✓
      c(20, 0.97, 'be HP security update karo', 0, 0), // missed PHP ✗
    ]
  );
  assert.equal(result.seed, 10, 'seed 10 heard PHP; seed 20 scored higher but missed it');
});

test('pickTake: all key terms heard → score near-best decides', () => {
  const result = pickTake(
    { id: 'u01', text: 'AI update important' },
    [
      c(7,  0.95, 'AI update important',  0, 0), // near-best (0.95 >= 0.95-0.03=0.92)
      c(21, 0.80, 'AI update important',  0, 0), // NOT near-best (0.80 < 0.92)
    ]
  );
  assert.equal(result.seed, 7, 'seed 7 is near-best; seed 21 is not');
});

test('pickTake: near-best with fewer excess pauses beats near-best with more', () => {
  // text has 1 comma → expected=1; excess = max(0, pauses - 1)
  const result = pickTake(
    { id: 'u01b', text: 'वेबसाइट्स में, ये इंजन है।' },
    [
      c(21, 0.842, 'heard 21', 1, 0.28), // near-best (0.842 >= 0.868-0.03=0.838), excess=max(0,1-1)=0
      c(99, 0.868, 'heard 99', 2, 0.45), // near-best (best), excess=max(0,2-1)=1
      c(3,  0.816, 'heard 3',  1, 0.35), // NOT near-best (0.816 < 0.838), excess=0
    ]
  );
  assert.equal(result.seed, 21, 'seed 21: near-best + 0 excess pauses wins over seed 99 (1 excess)');
});

test('pickTake: same near-best, same excess → shorter longest-pause wins', () => {
  // no commas in body text → expected=0; excess=max(0, pauses - 0)=pauses
  const result = pickTake(
    { id: 'u04e', text: 'जापान के एक बड़े बैंक ने भी, कुछ देर के लिए।' },
    [
      c(42, 0.975, 'heard 42', 0, 0.00), // near-best, excess=0, longest=0
      c(7,  0.975, 'heard 7',  0, 0.22), // near-best, excess=0, longest=0.22
      c(21, 0.975, 'heard 21', 0, 0.35), // near-best, excess=0, longest=0.35
    ]
  );
  assert.equal(result.seed, 42, 'seed 42 has shortest longest-pause (0)');
});

test('pickTake: all else equal → higher asrScore wins', () => {
  const result = pickTake(
    { id: 'u01', text: 'simple test' },
    [
      c(7,  0.85, 'simple test', 0, 0),
      c(21, 0.90, 'simple test', 0, 0),
    ]
  );
  assert.equal(result.seed, 21, 'seed 21 has higher score when all else ties');
});

test('pickTake: returns non-empty reason string for every path', () => {
  // manual
  const r1 = pickTake({ id: 'u', text: 'test' }, [c(5, 0.9, 'test')], { manualSeed: 5 });
  assert.ok(r1.reason.length > 0);

  // key terms
  const r2 = pickTake({ id: 'u', text: 'PHP test' }, [
    c(1, 0.90, 'PHP test', 0, 0),
    c(2, 0.95, 'be test',  0, 0),
  ]);
  assert.ok(r2.reason.length > 0);

  // fluency
  const r3 = pickTake({ id: 'u', text: 'test,' }, [
    c(1, 0.90, 'test', 0, 0.10),
    c(2, 0.90, 'test', 0, 0.50),
  ]);
  assert.ok(r3.reason.length > 0);
});

test('pickTake: does not mutate the input candidates array', () => {
  const candidates = [c(7, 0.9, 'test', 1, 0.3), c(21, 0.8, 'test', 0, 0)];
  const snapshot = JSON.stringify(candidates);
  pickTake({ id: 'u', text: 'test' }, candidates);
  assert.equal(JSON.stringify(candidates), snapshot, 'candidates must not be mutated');
});
