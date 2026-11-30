// Phase 5: where-to-fix.js — maps v1 page names in server hint text to v2 destinations.
// whereToFix(text) -> { text, href } frozen. Pure module, no DOM.
// Test plan: every mapped v1 page name; text with none; text with two names; unrelated word "operations" unchanged.
import test from 'node:test';
import assert from 'node:assert/strict';

const { whereToFix } = await import('../public/v2/shared/where-to-fix.js');

// ---------- mapped names ----------
test('Setup → Secrets maps to Settings › AI and keys › Keys', () => {
  const r = whereToFix('Update the key in Setup → Secrets. Keys are created at the provider.');
  assert.match(r.text, /Settings › AI and keys › Keys/);
  assert.equal(r.href, '#/settings/ai?tab=secrets');
  assert.ok(Object.isFrozen(r), 'result must be frozen');
});

test('Setup → AI maps to Settings › AI and keys', () => {
  const r = whereToFix('Pick a listed model in Setup → AI.');
  assert.match(r.text, /Settings › AI and keys/);
  assert.equal(r.href, '#/settings/ai');
});

test('Setup → Advanced maps to Settings › System', () => {
  const r = whereToFix('Raise max tokens in Setup → Advanced.');
  assert.match(r.text, /Settings › System/);
  assert.equal(r.href, '#/settings/system');
});

test('Setup → Cloud maps to Settings › System', () => {
  const r = whereToFix('Turn Kaggle on in Setup → Cloud.');
  assert.match(r.text, /Settings › System/);
  assert.equal(r.href, '#/settings/system');
});

test('Setup → Voice maps to Settings › Voice and video', () => {
  const r = whereToFix('Choose a voice in Setup → Voice.');
  assert.match(r.text, /Settings › Voice and video/);
  assert.equal(r.href, '#/settings/voice');
});

test('Setup → Publishing maps to Settings › Publishing rules', () => {
  const r = whereToFix('Fix the platform in Setup → Publishing.');
  assert.match(r.text, /Settings › Publishing rules/);
  assert.equal(r.href, '#/settings/rules');
});

test('Setup → Presenter maps to Settings › Brand and look › Presenter', () => {
  const r = whereToFix('Upload a photo in Setup → Presenter.');
  assert.match(r.text, /Settings › Brand and look › Presenter/);
  assert.equal(r.href, '#/settings/brand?tab=presenter');
});

test('Setup → Creator maps to Settings › Brand and look', () => {
  const r = whereToFix('Add your brand name in Setup → Creator.');
  assert.match(r.text, /Settings › Brand and look/);
  assert.equal(r.href, '#/settings/brand');
});

test('Setup → Phone maps to Settings › Accounts', () => {
  const r = whereToFix('Pair your phone in Setup → Phone.');
  assert.match(r.text, /Settings › Accounts/);
  assert.equal(r.href, '#/settings/accounts');
});

test('Operations as page name (capital O followed by arrow) maps to Automations', () => {
  const r = whereToFix('Operations → Backups shows this backup: check it.');
  assert.match(r.text, /Automations/);
  assert.ok(!r.text.includes('Operations'), 'Operations should be replaced');
});

test('Open Operations as page name maps to open Automations', () => {
  const r = whereToFix('Cleaning up. Open Operations — the next job starts after.');
  assert.match(r.text, /Automations/);
});

// ---------- no match ----------
test('text with no v1 page name is returned unchanged (text same, href null)', () => {
  const r = whereToFix('The file is missing. Try again.');
  assert.equal(r.text, 'The file is missing. Try again.');
  assert.equal(r.href, null);
});

test('the word "operations" lowercase in a sentence is NOT changed', () => {
  const r = whereToFix('The daily operations of the system are paused.');
  assert.equal(r.text, 'The daily operations of the system are paused.');
  assert.equal(r.href, null);
});

// ---------- edge cases ----------
test('text with two mapped names: both texts are rewritten, href is the first mapping to match', () => {
  // Input has both "Setup → AI" and "Setup → Secrets". Secrets mapping comes first in the
  // internal table (more-specific first), so href is the Secrets destination.
  const r = whereToFix('Go to Setup → AI, then check Setup → Secrets.');
  assert.match(r.text, /Settings › AI and keys(?! › Keys)/); // AI and keys (without › Keys) for the AI match
  assert.match(r.text, /Settings › AI and keys › Keys/);     // AI and keys › Keys for the Secrets match
  // Secrets is the first mapping in the table that fires, so href is the Keys tab
  assert.equal(r.href, '#/settings/ai?tab=secrets');
});

test('null/undefined/non-string input returns { text: "", href: null }', () => {
  for (const bad of [null, undefined]) {
    const r = whereToFix(bad);
    assert.equal(typeof r.text, 'string');
    assert.equal(r.href, null);
  }
});

test('input object is not mutated (whereToFix is pure)', () => {
  const original = 'Setup → Secrets needs a key.';
  const copy = original;
  whereToFix(original);
  assert.equal(original, copy, 'input string unchanged');
});

test('result is frozen', () => {
  const r = whereToFix('Any text');
  assert.ok(Object.isFrozen(r));
});

// Wiring: the other places v2 shows a server message say the v2 place too (text; the two sheets also link it).
test('wired: a post failure reason, a server error sentence and an automation result name the v2 place', async () => {
  const { plainReason } = await import('../public/v2/features/posts/plain-reason.js');
  const { whyText } = await import('../public/v2/features/posts/posts.api.js');
  const reason = plainReason('The Instagram token was refused. Add a new token in Setup → Secrets.');
  assert.match(reason.plain, /Settings › AI and keys › Keys/);
  assert.ok(!/Setup →/.test(reason.plain));
  assert.match(whyText({ message: 'Telegram is not set up.', hint: 'Pair it in Setup → Phone.' }), /Settings › Accounts/);
});

test('the link label is exactly the v2 place, even mid-sentence (no trailing words in the link)', async () => {
  const { hintParts } = await import('../public/v2/shared/where-to-fix.js');
  const mapped = whereToFix('Update the key in Setup → Secrets now and press again');
  assert.equal(mapped.place, 'Settings › AI and keys › Keys');
  const parts = hintParts(mapped);
  assert.deepEqual(parts, { before: 'Update the key in ', link: 'Settings › AI and keys › Keys', after: ' now and press again' });
  assert.equal(hintParts(whereToFix('Nothing to map here.')), null);
  const ops = hintParts(whereToFix('Open Operations to see it.'));
  assert.equal(ops.link, 'open Automations');
});
