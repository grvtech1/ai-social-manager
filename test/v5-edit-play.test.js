// App v5 P1C (PR C4): Play on the take video skips cut words (public/v5/features/edit/play.model.js). Pure: the kept
// stretches of the take, and for a playing time whether to go on, jump to the next kept stretch, or stop.
import test from 'node:test';
import assert from 'node:assert/strict';
import { playSpans, playStep, playFrom } from '../public/v5/features/edit/play.model.js';
import { buildDoc } from '../public/v5/features/edit/doc.model.js';
import { PKG, TAKE, RULES, WORDS } from './v5-edit-fixture.js';

const doc = buildDoc({ pkg: PKG, take: TAKE, rules: RULES });
const spans = playSpans(doc);

test('playSpans: runs of neighbouring kept words, on the take clock', () => {
  assert.deepEqual(spans, [
    { from: WORDS[3].start, to: WORDS[6].end },
    { from: WORDS[9].start, to: WORDS[15].end },
    { from: WORDS[17].start, to: WORDS[17].end },
  ]);
  assert.ok(Object.isFrozen(spans) && Object.isFrozen(spans[0]));
});

test('playStep: inside a kept stretch it goes on; in a cut it jumps to the next stretch; after the last it stops', () => {
  assert.deepEqual(playStep(spans, 3.0), { seek: null, stop: false });
  assert.deepEqual(playStep(spans, 1.0), { seek: WORDS[3].start, stop: false }, 'before the first kept word');
  assert.deepEqual(playStep(spans, 6.0), { seek: WORDS[9].start, stop: false }, 'the false start is skipped');
  assert.deepEqual(playStep(spans, 10.7), { seek: WORDS[17].start, stop: false }, '"umm" is skipped');
  assert.deepEqual(playStep(spans, 11.5), { seek: null, stop: true });
  assert.deepEqual(playStep([], 1), { seek: null, stop: true }, 'nothing kept: stop');
});

test('playFrom: where Play starts (inside a stretch: there; in a cut: the next stretch; at the end: from the top)', () => {
  assert.equal(playFrom(spans, 3.0), 3.0);
  assert.equal(playFrom(spans, 6.0), WORDS[9].start);
  assert.equal(playFrom(spans, 11.5), WORDS[3].start);
  assert.equal(playFrom([], 2), null);
});
