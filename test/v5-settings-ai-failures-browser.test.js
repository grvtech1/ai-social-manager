// Settings > AI says in one line per service why AI calls failed. The rows are made up in a throw-away database: no AI is asked.
// Run: node --import ./test/env.mjs --test --test-concurrency=1 test/v5-settings-ai-failures-browser.test.js
import assert from 'node:assert/strict';
import test from 'node:test';
import { recordToolCall } from '../src/ops/tool-calls.js';
import { skip, startKit, count, textOf } from './v5-ui3-browser-kit.mjs';

const prepare = async (db) => {
  const failed = (provider, failClass) => recordToolCall(db, { kind: 'llm', provider, startedMs: Date.now() - 3_600_000, durationMs: 10, ok: false, errorCode: 'integration_error', failClass });
  for (const cls of ['busy', 'busy', 'limit_day']) failed('gemini', cls);
  failed('groq', 'timeout');
  return {};
};

test('AI settings: one line per service says why its calls failed, wide and on a phone', { skip }, async (t) => {
  const { page, shot } = await startKit(t, { prepare });
  for (const width of [1440, 390]) {
    await page.size(width);
    await page.go('#/settings/ai', '!!document.querySelector("#ai-fails")');
    const said = await textOf(page, '#ai-fails');
    assert.match(said, /AI calls that failed/);
    assert.match(said, /Gemini: 2 busy, 1 over the daily limit in 7 days/);
    assert.match(said, /Groq: 1 too slow in 7 days/);
    assert.equal(await count(page, '#ai-fails'), 1);
    await shot(`settings-ai-failures-${width}`);
    await page.guards(width);
  }
});
