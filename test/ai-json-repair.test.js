// JSON repair for structured output (src/ai/json-repair.js): free models wrap, pad or slightly break their JSON.
import test from 'node:test';
import assert from 'node:assert/strict';
import { extractJsonObject } from '../src/ai/json-repair.js';

test('a clean object parses as it is', () => {
  assert.deepEqual(extractJsonObject('{"title":"ok","n":2}'), { title: 'ok', n: 2 });
});

test('a markdown fence and prose around the object are dropped', () => {
  assert.deepEqual(extractJsonObject('Sure! Here it is:\n```json\n{"title":"fenced"}\n```\nHope this helps.'), { title: 'fenced' });
});

test('braces in prose before the object do not hide it', () => {
  assert.deepEqual(extractJsonObject('Use the {title} field. {"title":"real"}'), { title: 'real' });
});

test('a stray, never-closed brace in prose before the object does not swallow it', () => {
  assert.deepEqual(extractJsonObject('Oops { not closed. {"title":"real"}'), { title: 'real' });
  assert.deepEqual(extractJsonObject('Note {x and {y} then {"title":"real"}'), { title: 'real' });
});

test('a cut-off answer never yields a fragment of itself (an inner object could pass the schema by accident)', () => {
  assert.equal(extractJsonObject('{"items":[{"title":"x"}],"tit'), null);
  assert.equal(extractJsonObject('{"title":"A","more":{"title":"B"}'), null);
  assert.equal(extractJsonObject('Here: {"scenes":[{"title":"x"},{"title":"y"'), null);
  // A closed but broken object is not mined for a valid inner one either.
  assert.equal(extractJsonObject('{"items":[{"title":"x"}] oops}'), null);
});

test('braces and quotes inside strings are not structure', () => {
  assert.deepEqual(extractJsonObject('note: {x} stray }\n{"title":"a } b { c","q":"say \\"hi\\" }"}'), { title: 'a } b { c', q: 'say "hi" }' });
});

test('trailing commas outside strings are repaired, commas inside strings are kept', () => {
  assert.deepEqual(extractJsonObject('{"a":[1,2,],"b":{"c":"x, }",},}'), { a: [1, 2], b: { c: 'x, }' } });
});

test('nested objects come back whole', () => {
  assert.deepEqual(extractJsonObject('{"scenes":[{"n":1,"v":{"t":"x"}}],"ok":true}'), { scenes: [{ n: 1, v: { t: 'x' } }], ok: true });
});

test('with two objects the first valid one wins', () => {
  assert.deepEqual(extractJsonObject('{"a":1}\n{"b":2}'), { a: 1 });
});

test('no object, a cut-off object, an array or a non-string gives null', () => {
  for (const bad of ['no json here', '{"title":"cut off', '[1,2,3]', '"just a string"', '', '   ', null, undefined, 42, {}]) {
    assert.equal(extractJsonObject(bad), null, String(bad));
  }
});

test('a huge answer is not scanned past the size limit', () => {
  const big = `${'x'.repeat(600_000)}{"late":true}`;
  assert.equal(extractJsonObject(big), null);
});
