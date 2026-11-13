// A free model that writes a "rationale" a little longer than the schema allows must not fail the whole script job:
// explanatory fields are cut to their limit at a word boundary; spoken text (narration, hooks, headlines) is NEVER cut.
import test from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { trimOverlongStrings } from '../src/ai/json-repair.js';

const schema = z.object({
  hooks: z.array(z.object({ text: z.string().max(120), rationale: z.string().max(40) })).min(1),
  hookRationale: z.string().max(30),
  whatChanged: z.string().max(25),
  narration: z.string().max(30),
});
const check = (v) => schema.safeParse(v);

test('an over-long explanatory field is cut to its limit at a word boundary and the answer then passes', () => {
  const answer = {
    hooks: [{ text: 'Short hook', rationale: 'This explains the hook in far too many words for the schema' }],
    hookRationale: 'A very long explanation of why this hook works well',
    whatChanged: 'Google launched a new faster model today',
    narration: 'Spoken text that fits.',
  };
  const first = check(answer);
  assert.equal(first.success, false);
  const fixed = trimOverlongStrings(answer, first.error.issues);
  assert.ok(fixed.changed.length >= 3, `changed: ${JSON.stringify(fixed.changed)}`);
  const again = check(fixed.value);
  assert.equal(again.success, true, JSON.stringify(again.error?.issues));
  assert.ok(fixed.value.hookRationale.length <= 30 && !/\s$/.test(fixed.value.hookRationale));
  assert.ok(fixed.value.hooks[0].rationale.length <= 40);
  assert.ok('A very long explanation of why this hook works well'.startsWith(fixed.value.hookRationale.replace(/…$/, '')), 'a prefix of the original, never rewritten');
  assert.equal(answer.hookRationale.length > 30, true, 'the input object is not mutated');
});

test('spoken text is never cut: an over-long narration or hook text stays an error', () => {
  const answer = {
    hooks: [{ text: 'x'.repeat(150), rationale: 'ok' }],
    hookRationale: 'ok',
    whatChanged: 'ok',
    narration: 'This narration is much longer than the thirty characters the schema allows',
  };
  const first = check(answer);
  assert.equal(first.success, false);
  const fixed = trimOverlongStrings(answer, first.error.issues);
  assert.deepEqual(fixed.changed, []);
  assert.equal(fixed.value.narration, answer.narration);
  assert.equal(fixed.value.hooks[0].text.length, 150);
  assert.equal(check(fixed.value).success, false, 'still invalid: the leg fails honestly and the next one is tried');
});

test('only the over-long explanatory field is cut when a spoken field is also too long (the result is still refused)', () => {
  const answer = { hooks: [{ text: 'fine', rationale: 'r'.repeat(80) }], hookRationale: 'ok', whatChanged: 'ok', narration: 'n'.repeat(60) };
  const first = check(answer);
  const fixed = trimOverlongStrings(answer, first.error.issues);
  assert.deepEqual(fixed.changed, ['hooks.0.rationale']);
  assert.equal(fixed.value.narration.length, 60);
});

test('a single word longer than the limit is hard-cut; the result never exceeds the limit', () => {
  const answer = { hooks: [{ text: 'fine', rationale: 'ok' }], hookRationale: 'Supercalifragilisticexpialidocious_and_more', whatChanged: 'ok', narration: 'ok' };
  const first = check(answer);
  const fixed = trimOverlongStrings(answer, first.error.issues);
  assert.ok(fixed.value.hookRationale.length <= 30);
  assert.equal(check(fixed.value).success, true);
});

test('no issues, or issues that are not about string length, change nothing', () => {
  const ok = { hooks: [{ text: 'a', rationale: 'b' }], hookRationale: 'c', whatChanged: 'd', narration: 'e' };
  assert.deepEqual(trimOverlongStrings(ok, []).changed, []);
  const wrongType = { ...ok, hookRationale: 5 };
  const r = check(wrongType);
  const fixed = trimOverlongStrings(wrongType, r.error.issues);
  assert.deepEqual(fixed.changed, []);
});

test('published or shown text is never cut: a description, caption, note or context stays an error', () => {
  const s2 = z.object({ description: z.string().max(10), caption: z.string().max(10), note: z.string().max(10), context: z.string().max(10), summary: z.string().max(10) });
  const answer = { description: 'd'.repeat(30), caption: 'c'.repeat(30), note: 'n'.repeat(30), context: 'x'.repeat(30), summary: 's'.repeat(30) };
  const first = s2.safeParse(answer);
  const fixed = trimOverlongStrings(answer, first.error.issues);
  assert.deepEqual(fixed.changed, []);
  assert.deepEqual(fixed.value, answer);
});
