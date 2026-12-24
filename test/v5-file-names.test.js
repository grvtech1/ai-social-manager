// UI3 step 5b (F18): no internal file name on the Script and Make screens. The reasons beside a line and a hook come from the server; one that
// names a file is replaced by plain words, so the note keeps its Undo. His own words are never touched.
import test from 'node:test';
import assert from 'node:assert/strict';
import { withoutFileNames } from '../public/v5/core/file-names.js';
import { fromLooks } from '../public/v5/features/script/script.data.js';

const PLAIN = 'The AI chose this.';
const LEAK = 'Uses take_0007.mp4 because the face is clear.';

test('a reason that names a file becomes plain words; a normal sentence, a model name or a number is not', () => {
  for (const bad of [LEAK, 'From SHOT-3.PNG', 'see voice-final.wav', 'scene.mjs changed']) assert.equal(withoutFileNames(bad), PLAIN, bad);
  for (const good of ['', 'A number needs a picture.', 'Shows GPT-5.2 on screen.', 'Opens google.com and node.js', 'Lasts 3.5 s']) assert.equal(withoutFileNames(good), good);
});

test('Script: the reasons beside a line, a hook and the picked hook never show a file name; his own words stay as they are', () => {
  const d = fromLooks({ script: { state: 'ready' }, lines: [{ lineId: 'l1', narration: LEAK, reason: LEAK }, { lineId: 'l2', narration: 'b', reason: 'Clear picture.' }],
    hooks: [{ index: 0, text: LEAK, rationale: LEAK }], hookPick: { reason: LEAK, undoId: 'u1' } });
  assert.deepEqual(d.lines.map((l) => l.reason), [PLAIN, 'Clear picture.']);
  assert.deepEqual([d.hooks[0].rationale, d.hookPick.reason, d.hookPick.undoId], [PLAIN, PLAIN, 'u1']);
  assert.deepEqual([d.lines[0].narration, d.hooks[0].text], [LEAK, LEAK]);
});
