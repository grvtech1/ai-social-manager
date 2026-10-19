// Editor plan Phase 4.5: the PLAYBOOK's lessons as tests (src/learning/lessons.js). Each check reads the code that
// keeps the lesson; a change that loosens one (a pace cap raised, a pause floor lowered, a protected check freed, a
// generative filter in the polish) fails here with the lesson it breaks.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { LESSONS, lessonStatus } from '../src/learning/lessons.js';

for (const lesson of LESSONS) {
  test(`PLAYBOOK ${lesson.section} (${lesson.id}): ${lesson.lesson}`, () => {
    assert.equal(lesson.check(), true, `the app no longer keeps this lesson: ${lesson.lesson}`);
  });
}

test('every lesson has its own id, its PLAYBOOK section and a sentence; the status lists them all as kept', () => {
  assert.ok(LESSONS.length >= 15);
  assert.equal(new Set(LESSONS.map((l) => l.id)).size, LESSONS.length);
  for (const l of LESSONS) assert.ok(/§\d/.test(l.section) && l.lesson.length > 20, l.id);
  assert.deepEqual(lessonStatus().filter((l) => !l.kept).map((l) => l.id), []);
});
