// The Setup → Secrets slots for the two new AI providers (LLM providers wave, phase 1).
// No network, no DPAPI: only the slot definitions are checked.
import test from 'node:test';
import assert from 'node:assert/strict';
import { SECRET_DEFS } from '../src/core/secrets.js';

test('Secrets has an OpenRouter slot in the AI group that says only free models are used', () => {
  const def = SECRET_DEFS.openrouter_api_key;
  assert.ok(def, 'openrouter_api_key must be a Secrets slot');
  assert.equal(def.group, 'AI');
  assert.equal(def.internal, undefined, 'he pastes this key himself, so the slot is visible');
  assert.match(def.label, /OpenRouter/);
  assert.match(def.hint, /:free/, 'the hint names the :free rule');
  assert.match(def.hint, /card/i, 'the hint says no card is needed');
});

test('Secrets has an AgentRouter slot that warns it is a third-party relay for public work only', () => {
  const def = SECRET_DEFS.agentrouter_api_key;
  assert.ok(def, 'agentrouter_api_key must be a Secrets slot');
  assert.equal(def.group, 'AI');
  assert.equal(def.internal, undefined);
  assert.match(def.label, /AgentRouter/);
  assert.match(def.hint, /third-party relay/i);
  assert.match(def.hint, /data unke server se hoke jaata hai/);
  assert.match(def.hint, /public/i, 'the hint says it is used for public work only');
});
