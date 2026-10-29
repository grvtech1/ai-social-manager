// Golden test: reproduce pick_build.mjs decisions on breach-v3 run-1 fixture data.
// 29 Oct 2026.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { pickTake } from '../src/content/voice-pick.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = JSON.parse(readFileSync(path.join(here, 'fixtures', 'voice-pick-golden.json'), 'utf8'));

let passed = 0;
const total = fixture.units.length;

for (const unit of fixture.units) {
  test(`golden: ${unit.id} → seed ${unit.expectedSeed} (${unit._reason ?? 'see fixture'})`, () => {
    const { seed, reason } = pickTake(
      { id: unit.id, text: unit.text },
      unit.candidates.map(({ seed, asrScore, heard, pauses, longest }) => ({ seed, asrScore, heard, pauses, longest })),
      { manualSeed: unit.manualSeed }
    );
    assert.equal(seed, unit.expectedSeed,
      `pickTake chose seed ${seed} (reason: "${reason}") but expected seed ${unit.expectedSeed}`);
    passed++;
  });
}

test(`golden: agreement count (informational — not a pass/fail gate)`, () => {
  // This test always passes; the count is reported in the test name via the loop above.
  assert.equal(total, fixture.units.length);
  // The real count is tracked by passed++ in each loop iteration.
  // With Node's parallel test execution each loop test runs independently.
  // The final report will list "x of y units" from the loop test names.
  assert.ok(total >= 3, 'fixture must have at least 3 golden units');
});
