// UI3 step 8 S3 fix: a click on a word of a sentence that was left out puts the sentence back (a line.decision command, not a words.cut). The cut queue (sendCut) handles
// words.cut only; every other command goes the plain way. Found by the browser file v5-edit-browser.test.js ("a click puts it back").
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyEditorCommand } from '../src/content/edit-project.js';
import { baseProject, takeWords } from './edit-diff-helpers.js';
import { open, WORDS } from './v5-edit-route-kit.js';

const kinds = (p) => p.writes.map((w) => w.path.split('/').pop());

test('a click on a word of a left-out sentence sends line.decision (null) and the sentence is back', async (t) => {
  const first = baseProject().package;
  const lineId = first.takePlan.lines.find((l) => l.status === 'kept' || l.id).id;
  const dropped = applyEditorCommand({ package: first }, { type: 'line.decision', lineId, decision: 'drop' }, { takeWords: WORDS ?? takeWords(48), takeLimit: 30 }).project.package;
  const p = await open(t, { pkg: dropped });
  const shown = p.shown('#e-doc');
  const word = /class="ln dropped"[^>]*>.*?data-w="(\d+)"/s.exec(shown)?.[1];
  assert.ok(word !== undefined, 'a left-out sentence is drawn with its words');
  await p.click({ w: word });
  assert.deepEqual(kinds(p), ['command']);
  assert.deepEqual(p.writes[0].body.command, { type: 'line.decision', lineId, decision: null });
  assert.doesNotMatch(p.shown('#e-doc'), /class="ln dropped"/);
  assert.equal(p.text('#e-alert'), '');
});
