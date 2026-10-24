// P0 content-quality fixes from review-136.
// Four changes: show-first structure rule, 8-word hook-length QC, India angle,
// ADDRESS false-positive suppression on show-result openers.
import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers.js';
import { HUMAN_STYLE_RULES } from '../src/scripting/human-style.js';
import { CRAFT_STRUCTURE_RULE } from '../src/scripting/generate.js';
import { hookLengthCheck, hookCheck } from '../src/qc/hook.js';

const makePkg = (first, second, line = 'AI hook') => ({
  cover: { text: line },
  scenes: [
    { narration: first, visual: { type: 'title', headline: line } },
    { narration: second },
  ],
});

// ── P0.4  Structure rule: show-first hook → demo next, not context ────────────

test('structure rule names the show-first exception and is conditional', () => {
  // Must reference "show-first" or "show-result" style
  assert.match(CRAFT_STRUCTURE_RULE, /show.first|show.result/i,
    'rule names the show-first case');
  // Must say scene 2 goes to demo, not context
  assert.match(CRAFT_STRUCTURE_RULE, /scene 2.*demo|demo.*not context|continue.*demo|straight.*demo/i,
    'rule routes show-first to demo at scene 2');
  // Must still have the original structure for other hooks
  assert.match(CRAFT_STRUCTURE_RULE, /problem\/context|context.*explanation|hook.*context/i,
    'original structure preserved for non-show-first hooks');
  // Must be conditional, not an unconditional rewrite
  assert.match(CRAFT_STRUCTURE_RULE, /exception|when the hook|only when/i,
    'rule is conditional — applies only to show-first');
});

// ── P0.2  Hook length QC names "over 8 spoken words" clearly ─────────────────

test('hookLengthCheck warns on 9+ words and names the 8-word limit explicitly', () => {
  const hookPkg = (text) => ({ hooks: [{ text }], recommendedHook: 0 });

  // 8 words: must pass
  assert.equal(
    hookLengthCheck(hookPkg('Ye saare videos ek AI ne banaye hain')).status,
    'pass',
    '8 words must pass',
  );

  // 9 words: must warn
  const nine = hookLengthCheck(hookPkg('Ye saare videos ek AI ne banaye hain free'));
  assert.equal(nine.status, 'warn', '9 words must warn');
  // Detail must name the word count so the creator knows exactly what to cut
  assert.match(nine.detail, /\b9\b/, 'detail names the word count (9)');
  // Detail or fix must say "over the 8-word limit" or "at most 8 words" — not just "about 8"
  assert.match(
    `${nine.detail} ${nine.fix ?? ''}`,
    /over the 8.word|at most 8 word|8.word limit/i,
    'detail or fix names the 8-word limit explicitly',
  );
});

// ── P0.5  India angle instruction in HUMAN_STYLE_RULES ───────────────────────

test('HUMAN_STYLE_RULES instructs India availability or ₹ price from sources, with fallback', () => {
  // Must tell the writer to check India availability / ₹ price for launches and news
  assert.match(
    HUMAN_STYLE_RULES,
    /India.*available|available.*India|India.*launch|₹/i,
    'rule mentions India availability or ₹',
  );
  // Rule must be conditioned on what the sources state (never invent)
  assert.match(
    HUMAN_STYLE_RULES,
    /only when.*source|when.*sources.*state|sources.*state/i,
    'rule is conditional on what sources state',
  );
  // Rule must give a fallback for when India info is not in the sources
  assert.match(
    HUMAN_STYLE_RULES,
    /not stated|not announce|nahi mili|nahi.*announce/i,
    'rule covers the "not stated" fallback',
  );
});

// ── P0.3  ADDRESS false-positive: show-result openers skip the ADDRESS warn ──

test('hookCheck: show-result opener skips ADDRESS warn; loop miss still fires', () => {
  // Best skip-rate opener from review-136 data (54.5 % skip, best among real-reach items).
  // No "aap"/"you" — validated show-result style; ADDRESS warn must be suppressed.
  const withLoop = hookCheck(makePkg(
    'Ye racing game, ye mandir, ye 3D chess — teeno kisi studio ne nahi banaye. End mein bataunga kaise.',
    'Ye sab ek AI ne banaye hain.',
    'Ye AI kya banata hai',
  ));
  assert.equal(withLoop.status, 'pass',
    `show-result opener + open loop must pass; got: ${withLoop.detail}`);
  assert.doesNotMatch(String(withLoop.detail ?? ''), /does not talk to the viewer/,
    'no false ADDRESS warn on show-result opener');

  // Same show-result opener WITHOUT an open loop — must still warn, but only about the loop.
  const noLoop = hookCheck(makePkg(
    'Ye racing game, ye mandir, ye 3D chess — teeno kisi studio ne nahi banaye.',
    'Ye sab ek AI ne banaye hain.',
    'Ye AI kya banata hai',
  ));
  assert.equal(noLoop.status, 'warn',
    'missing loop warns even for a show-result opener');
  assert.match(noLoop.detail, /open loop/,
    'warn is about the missing open loop');
  assert.doesNotMatch(noLoop.detail, /does not talk to the viewer/,
    'no false ADDRESS warn on show-result even without loop');

  // Genuine miss: no show-result, no ADDRESS — ADDRESS warn must still fire.
  const genuine = hookCheck(makePkg(
    'Naya AI tool aaya hai. End mein bataunga.',
    'Ye tool bahut kaam ka hai.',
    'Naya AI tool',
  ));
  assert.equal(genuine.status, 'warn', 'genuine ADDRESS miss warns');
  assert.match(genuine.detail, /does not talk to the viewer/,
    'ADDRESS miss still fires for genuine non-show-result miss');
});
