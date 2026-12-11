// Variant A/B of the script prompt: the default prompt (A) must stay byte-identical, `craft: 'v2'` (B) only appends rules.
// The golden file holds the prompt text as it was before the v2 rules existed. After an INTENDED prompt change, refresh it:
//   ASM_UPDATE_GOLDEN=1 node --import ./test/env.mjs --test test/script-ab-prompts.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { aiPrompts, CRAFT_V2_RULES } from '../src/scripting/generate.js';

const GOLDEN = fileURLToPath(new URL('./fixtures/script-ab-prompt-a.json', import.meta.url));

// Fixed, made-up inputs: independent of config/default-settings.json.
const settings = {
  brand: { name: 'Demo Channel', promise: 'Short, clear lessons.', tone: 'friendly and plain' },
  audience: { segments: ['beginners'], skillLevel: 'beginner', geography: 'India', language: 'hinglish' },
  production: { durationTargetSeconds: 40, durationMaxSeconds: 60, wordsPerSecond: 2.5 },
  publishing: { instagram: { maxHashtags: 5 } },
};
const memory = { notes: '', doList: [], avoidList: [], vocabulary: [] };
const series = { name: 'Demo series', format: 'explainer', durationSeconds: 40 };
const topic = { title: 'Made-up widget tool basics', pillar: 'tools', origin: 'manual' };
const sources = [{ id: 's1', publisher: 'Example Docs', url: 'https://example.invalid/docs', title: 'Widget docs', verifiedAt: '2026-01-01' }];
const base = { settings, memory, series, topic, idea: null, sources, experiment: null, instructions: null, language: 'hinglish' };

test('prompt A (no craft flag) is byte-identical to the stored baseline', () => {
  const now = aiPrompts(base);
  if (process.env.ASM_UPDATE_GOLDEN === '1') fs.writeFileSync(GOLDEN, `${JSON.stringify(now, null, 2)}\n`);
  const golden = JSON.parse(fs.readFileSync(GOLDEN, 'utf8'));
  assert.equal(now.system, golden.system);
  assert.equal(now.user, golden.user);
});

test('craft "v1", undefined and null all give prompt A', () => {
  const a = aiPrompts(base);
  for (const craft of [undefined, null, 'v1']) assert.deepEqual(aiPrompts({ ...base, craft }), a);
});

test('craft "v2" keeps the whole of prompt A and the user message, and adds CRAFT_V2_RULES', () => {
  const a = aiPrompts(base);
  const b = aiPrompts({ ...base, craft: 'v2' });
  assert.equal(b.user, a.user);
  assert.notEqual(b.system, a.system);
  assert.ok(b.system.includes(CRAFT_V2_RULES));
  assert.equal(b.system, `${a.system}\n${CRAFT_V2_RULES}`);
});

test('an unknown craft value is refused, not silently treated as A', () => {
  assert.throws(() => aiPrompts({ ...base, craft: 'v3' }), /craft/i);
});

test('the v2 rules text (round 2, 11 Dec) carries the two kept rules, no loop rule, the bans and the spoken-words-only rule', () => {
  assert.match(CRAFT_V2_RULES, /mistake/i);
  assert.match(CRAFT_V2_RULES, /skip it|forced/i);
  assert.doesNotMatch(CRAFT_V2_RULES, /loop line|links? back to the hook/i);
  assert.match(CRAFT_V2_RULES, /only the words (he|you) will say/i);
  assert.match(CRAFT_V2_RULES, /\/\//);
  assert.match(CRAFT_V2_RULES, /\*word\*/);
  assert.match(CRAFT_V2_RULES, /hacker|danger|chori/i);
  assert.match(CRAFT_V2_RULES, /line 1 or 2/i);
  assert.match(CRAFT_V2_RULES, /situation|problem/i);
  assert.match(CRAFT_V2_RULES, /fear|shock/i);
  assert.match(CRAFT_V2_RULES, /hype/i);
  assert.match(CRAFT_V2_RULES, /watch till the end/i);
  assert.match(CRAFT_V2_RULES, /end tak dekho/i);
  assert.match(CRAFT_V2_RULES, /one call to action|exactly one/i);
});
