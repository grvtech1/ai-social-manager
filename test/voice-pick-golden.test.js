// Golden test: reproduce pick_build.mjs decisions on breach-v3 run-1.
// Bug #4 fix (29 Oct 2026): pauses are derived from REAL ffmpeg silencedetect
// stderr captured from the actual WAV files.  The fixture JSON holds only ASR
// scores and heard text; it no longer carries synthetic pause values.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { parseSilencedetect, pickTake } from '../src/content/voice-pick.js';

const here      = path.dirname(fileURLToPath(import.meta.url));
const fixtureDir = path.join(here, 'fixtures');
const stderrDir  = path.join(fixtureDir, 'voice-pick-stderr');
const fixture    = JSON.parse(readFileSync(path.join(fixtureDir, 'voice-pick-golden.json'), 'utf8'));

/** Load the real silencedetect stderr for one candidate and parse it. */
function realPauses(unitId, seed) {
  const txt = readFileSync(path.join(stderrDir, `${unitId}_s${seed}.txt`), 'utf8');
  const m   = /Duration:\s+(\d+):(\d+):([\d.]+)/.exec(txt);
  const total = m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : 0;
  return parseSilencedetect(txt, total);
}

for (const unit of fixture.units) {
  test(`golden/real-stderr: ${unit.id} → seed ${unit.expectedSeed}`, () => {
    // Build candidates with pauses derived from actual WAV silencedetect output.
    const candidates = unit.candidates.map(c => {
      const { count, longest } = realPauses(unit.id, c.seed);
      return { seed: c.seed, asrScore: c.asrScore, heard: c.heard, pauses: count, longest };
    });

    const { seed, reason } = pickTake(
      { id: unit.id, text: unit.text },
      candidates,
      { manualSeed: unit.manualSeed }
    );

    assert.equal(seed, unit.expectedSeed,
      `pickTake chose seed ${seed} ("${reason}") but expected seed ${unit.expectedSeed}`);
  });
}

test('golden: fixture has at least 3 units', () => {
  assert.ok(fixture.units.length >= 3, 'fixture must have at least 3 golden units');
});
