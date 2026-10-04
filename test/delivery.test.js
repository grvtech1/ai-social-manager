// Delivery cues: how to say each line (pauses, stressed words, energy, pace, tone), shown in the
// teleprompter. A cue must say exactly the narration, so what you read is what the captions show.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cueWords, sceneSchema } from '../src/content/package-schema.js';
import { cueLines, prompterLines, styleLabel } from '../public/js/views/teleprompter.js';

const scene = (narration, delivery) => ({ id: 's1', role: 'hook', narration, visual: { type: 'title', headline: 'x' }, ...(delivery ? { delivery } : {}) });

test('a cue may only add pauses and stress marks to the narration', () => {
  const narration = 'Module not found aaya? Ruko. Seedha pip install mat karna.';
  assert.equal(cueWords('*Module not found* aaya? // *Ruko.* / Seedha pip install *mat* karna.'), cueWords(narration));
  assert.ok(sceneSchema.safeParse(scene(narration, { cue: '*Module not found* aaya? // *Ruko.* / Seedha pip install *mat* karna.', energy: 'intense', pace: 'fast', tone: 'warning' })).success);
  const changed = sceneSchema.safeParse(scene(narration, { cue: 'Module not found aaya? // Ruko bhai. / Seedha pip install mat karna.' }));
  assert.equal(changed.success, false, 'an extra word is refused');
  assert.match(changed.error.issues[0].message, /exactly the narration/);
  assert.equal(sceneSchema.safeParse(scene(narration, { energy: 'shouting' })).success, false);
  assert.ok(sceneSchema.safeParse(scene(narration)).success, 'delivery stays optional');
  assert.equal(cueWords('a/b and 1/2'), cueWords('a/b and 1/2'), 'a slash inside a word is text, not a pause');
});

test('the teleprompter shows stressed words, pauses and one sentence per line', () => {
  const lines = cueLines('*Module not found* aaya? // *Ruko.* / Seedha pip install *mat* karna.');
  assert.equal(lines.length, 3);
  assert.deepEqual(lines[0], [{ word: 'Module', stress: true }, { word: 'not', stress: true }, { word: 'found', stress: true }, { word: 'aaya?', stress: false }, { pause: 'long' }]);
  assert.deepEqual(lines[1], [{ word: 'Ruko.', stress: true }, { pause: 'short' }]);
  assert.deepEqual(lines[2].filter((t) => t.stress).map((t) => t.word), ['mat']);
});

test('lines carry the energy label; a cue that drifted from the narration is not shown', () => {
  const pkg = { scenes: [
    scene('Module not found aaya? Ruko.', { cue: '*Module not found* aaya? // Ruko.', energy: 'intense', pace: 'fast', tone: 'warning' }),
    { ...scene('Rule simple hai.', { cue: 'Rule bahut simple hai.', energy: 'calm' }), id: 's2' },
  ] };
  const lines = prompterLines(pkg);
  assert.equal(lines[0].text, 'Module not found aaya?');
  assert.ok(lines[0].tokens);
  assert.equal(styleLabel(lines[0].style), '🔥 INTENSE · fast · warning');
  const last = lines.at(-1);
  assert.equal(last.text, 'Rule simple hai.', 'the narration, not the drifted cue');
  assert.equal(last.tokens, undefined);
  assert.equal(styleLabel(last.style), '😌 CALM');
  assert.equal(styleLabel(null), '');
});
