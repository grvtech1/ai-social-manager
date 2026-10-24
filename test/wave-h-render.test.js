// Wave H — fix 10: ElevenLabs word timing is labelled 'elevenlabs_aligned', not 'whisper_aligned'.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('Fix 10: render.js uses elevenlabs_aligned not whisper_aligned for TTS word timing', () => {
  const src = fs.readFileSync(path.join(root, 'src/media/render.js'), 'utf8');
  assert.ok(
    src.includes("'elevenlabs_aligned'") || src.includes('"elevenlabs_aligned"'),
    "render.js must label ElevenLabs word timing as 'elevenlabs_aligned'",
  );
  // The old label must not appear on the TTS path
  // (whisper_aligned is still valid for the whisper/ASR path — we check it's gone from TTS path)
  // We find the ttsWordsForRender call site and check the timing label near it.
  const ttsSection = src.slice(
    src.indexOf('ttsWordsForRender'),
    src.indexOf('ttsWordsForRender') + 500,
  );
  assert.ok(
    !ttsSection.includes("'whisper_aligned'"),
    "the ttsWordsForRender path must not use 'whisper_aligned'; it must use 'elevenlabs_aligned'",
  );
});

test('Fix 10: ttsWordsForRender is a pure function with correct mapping', async () => {
  const { ttsWordsForRender } = await import('../src/media/render.js');

  // Two scenes, each with 1 word
  const ttsWords = {
    sc1: [{ text: 'hello', start: 0, end: 0.3 }],
    sc2: [{ text: 'world', start: 0, end: 0.4 }],
  };
  const sceneIds = ['sc1', 'sc2'];
  const durations = [1.5, 1.5]; // each scene is 1.5 s
  const result = ttsWordsForRender(ttsWords, sceneIds, durations);

  assert.ok(Array.isArray(result), 'result must be an array');
  assert.equal(result.length, 2);
  // sc1: start=0+0=0, end=0.3+0=0.3 (offset 0)
  assert.equal(result[0][0].start, 0);
  assert.equal(result[0][0].end, 0.3);
  // sc2: start offset = durations[0] = 1.5
  assert.equal(result[1][0].start, 1.5);
  assert.equal(result[1][0].end, 1.9); // 0.4 + 1.5
  // Input is not mutated
  assert.equal(ttsWords.sc1[0].start, 0, 'input must not be mutated');
  assert.equal(ttsWords.sc2[0].start, 0, 'input must not be mutated');
});

test('Fix 10: ttsWordsForRender returns null when ttsWords is null', async () => {
  const { ttsWordsForRender } = await import('../src/media/render.js');
  assert.equal(ttsWordsForRender(null, ['sc1'], [1]), null);
  assert.equal(ttsWordsForRender(undefined, ['sc1'], [1]), null);
});

test('Fix 10: ttsWordsForRender returns null at index for scene with no words', async () => {
  const { ttsWordsForRender } = await import('../src/media/render.js');
  const ttsWords = { sc1: [{ text: 'hello', start: 0, end: 0.3 }] };
  const result = ttsWordsForRender(ttsWords, ['sc1', 'sc2_missing'], [1, 1]);
  assert.ok(Array.isArray(result));
  assert.ok(Array.isArray(result[0]));
  assert.equal(result[1], null, 'scene with no words must be null');
});
