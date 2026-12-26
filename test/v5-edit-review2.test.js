// UI3 step 8, second review of the Edit screen: a later success must never hide a warning about an earlier change, and a Retry must never put an
// older wish over a newer one. The REAL Edit route runs on a stand-in page (test/v5-edit-route-kit.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { open } from './v5-edit-route-kit.js';
import { baseProject } from './edit-diff-helpers.js';

const word = (i) => ({ w: String(i) });
const LOST = { message: 'oops' };

test('a lost reply to one cut stays on the chip when the next cut is saved, and leaving still asks', async (t) => {
  const p = await open(t);
  p.hold();
  await p.click(word(3));
  await p.click(word(5));
  p.refuseWrite(1, 500, LOST);
  await p.release();
  assert.match(p.text('#e-status'), /Not sure this was saved/, 'the later save did not clear the doubt');
  assert.doesNotMatch(p.text('#e-status'), /Saved in your draft/);
  assert.equal(p.leave(), true, 'leaving still asks');
});

test('Dismiss clears the doubt of a lost reply', async (t) => {
  const p = await open(t);
  p.refuseWrite(1, 500, LOST);
  await p.click(word(3));
  assert.match(p.text('#e-status'), /Not sure this was saved/);
  await p.click({ dismiss: '' });
  assert.doesNotMatch(p.text('#e-status'), /Not sure/);
});

const FULL = { code: 'validation_failed', message: 'The draft is full' };
const cutsOf = (p) => JSON.stringify(p.truth().takePlan.lines.map((l) => l.cuts));

test('a second Retry never puts an old cut back over his newer keep of the same word', async (t) => {
  const p = await open(t);
  p.refuseWrite(1, 422, FULL);
  p.refuseWrite(2, 422, FULL);
  await p.click(word(3));
  await p.click({ retry: '' }); // refused again: still a failure that remembers its words
  await p.click(word(3)); // cut, saved
  await p.click(word(3)); // keep, saved
  const before = cutsOf(p);
  const writes = p.writes.length;
  await p.click({ retry: '' });
  assert.equal(p.writes.length, writes, 'nothing old is sent again');
  assert.equal(cutsOf(p), before);
});

const sentPaths = (p) => p.writes.map((w) => w.path.split('/').pop());

test('Undo behind a refused change of any kind does nothing, so it never undoes an older edit', async (t) => {
  const p = await open(t);
  await p.click(word(3)); // an older saved cut
  const before = cutsOf(p);
  p.hold();
  await p.click({ cap: 'clean' });
  await p.ctrlZ();
  p.refuseWrite(2, 422, FULL);
  await p.release();
  assert.ok(!sentPaths(p).includes('undo'), `no undo was sent: ${sentPaths(p)}`);
  assert.equal(cutsOf(p), before, 'the older cut is still there');
});

test('Undo while a Retry is sending does not say the change was not saved when it was', async (t) => {
  const p = await open(t);
  p.refuseWrite(1, 422, FULL);
  await p.click(word(3));
  p.hold();
  await p.click({ retry: '' });
  await p.ctrlZ();
  await p.release();
  assert.ok(sentPaths(p).includes('undo'), `the Undo was sent after the Retry saved: ${sentPaths(p)}`);
  assert.doesNotMatch(p.shown('#e-head'), /not saved/i);
});

test('Space on a menu title (More) is for that title, not for the player', async (t) => {
  const p = await open(t);
  assert.equal(await p.key(' ', { on: 'summary' }), false, 'the page left Space to the focused title');
  assert.equal(await p.key(' ', { on: 'button' }), false);
  assert.equal(await p.key(' '), true, 'with nothing focused Space still plays');
});

test('a refused Next, Suggest or Compare is not an unsaved change: leaving does not ask, and Next is not blocked by it', async (t) => {
  const p = await open(t);
  p.refuseWrite(1, 507, { code: 'disk_full', message: 'Not enough disk' });
  await p.click({}, { id: 'e-next' });
  assert.equal(p.leave(), false, 'nothing of his was lost, so leaving does not ask');
  await p.click({}, { id: 'e-next' });
  assert.doesNotMatch(p.shown('#e-head'), /Retry|not saved|before you continue/i);
  const q = await open(t);
  q.refuseWrite(1, 503, { code: 'unavailable', message: 'AI is busy' });
  await q.click({ lineAction: 'suggest' });
  assert.equal(q.leave(), false);
});

test('after a cut the sentence tools are drawn again even when the transcript is patched in place', async (t) => {
  const p = await open(t, { patchable: true });
  await p.click(word(3)); // first draw of the transcript was whole; this cut is a patch
  const drawn = p.draws('#e-line-actions');
  await p.click(word(5));
  assert.ok(p.draws('#e-line-actions') > drawn, 'the tools were drawn again for the new draft');
  assert.equal(p.draws('#e-doc'), 1, 'the transcript itself was patched, not drawn again');
});

test('a refused caption place or sound level gets no Retry: sent again later it could undo his newer choice', async (t) => {
  const p = await open(t);
  p.refuseWrite(1, 422, FULL);
  p.refuseWrite(2, 422, FULL);
  await p.click({ place: 'top' });
  assert.doesNotMatch(p.shown('#e-sacts'), /data-retry/);
  await p.click({ mix: 'music-down' });
  assert.doesNotMatch(p.shown('#e-sacts'), /data-retry/);
  assert.match(p.text('#e-alert'), /Could not save/, 'he is still told');
});

test('the More menu stays open while the head is drawn again for something else, and Clean up closes it', async (t) => {
  const pkg = baseProject().package;
  const p = await open(t, { pkg: { ...pkg, generation: { ...pkg.generation, provider: 'recording' } } });
  assert.match(p.shown('#e-head'), /class="emore"/, 'the recording has a More menu');
  await p.toggleMore(true);
  await p.click(word(3)); // a save redraws the head
  assert.match(p.shown('#e-head'), /<details class="emore" open/, 'still open');
  assert.match(p.shown('#e-head'), /id="e-more"/, 'its title can keep the focus');
  await p.toggleMore(false);
  await p.click(word(5));
  assert.doesNotMatch(p.shown('#e-head'), /<details class="emore" open/, 'closed when he closed it');
});

test('pressing Clean up in the More menu puts the menu away', async (t) => {
  const pkg = baseProject().package;
  const p = await open(t, { pkg: { ...pkg, generation: { ...pkg.generation, provider: 'recording' } } });
  await p.toggleMore(true);
  await p.click({}, { id: 'e-cleanup' });
  assert.doesNotMatch(p.shown('#e-head'), /<details class="emore" open/);
});

test('a menu he just opened stays open when the page is drawn before its toggle event has arrived', async (t) => {
  const pkg = baseProject().package;
  const p = await open(t, { pkg: { ...pkg, generation: { ...pkg.generation, provider: 'recording' } } });
  p.node('.emore').open = true; // opened on the page; the `toggle` event comes a moment later
  await p.click(word(3)); // a cut draws the head again
  assert.match(p.shown('#e-head'), /<details class="emore" open/);
});

test('the Reset question names no number: cuts in his saved video stay after a Reset, so a count could be wrong', async (t) => {
  const p = await open(t);
  await p.click(word(3));
  await p.click({ reset: '' });
  assert.match(p.shown('#e-dialog'), /removes the changes saved in this edit\./);
  assert.doesNotMatch(p.shown('#e-dialog'), /\d+ cuts?\b|other changes/);
});

test('a refused Next then a lost cut: Dismiss lets go of the doubt first, then of the step, and the chip never says "Saved" while one is left', async (t) => {
  const p = await open(t);
  p.refuseWrite(1, 507, { code: 'disk_full', message: 'Not enough disk' });
  await p.click({}, { id: 'e-next' });
  p.refuseWrite(2, 500, LOST);
  await p.click(word(3));
  assert.match(p.text('#e-status'), /Not sure this was saved/, 'the doubt shows first');
  await p.click({ dismiss: '' });
  assert.match(p.text('#e-alert'), /did not work/i, 'now the failed step shows');
  assert.doesNotMatch(p.text('#e-status'), /Saved in your draft/);
  await p.click({ dismiss: '' });
  assert.equal(p.text('#e-alert'), '');
});

test('with only a doubt showing, Next names Dismiss and not Retry', async (t) => {
  const p = await open(t);
  p.refuseWrite(1, 500, LOST);
  await p.click(word(3));
  await p.click({}, { id: 'e-next' });
  assert.match(p.shown('#e-head'), /Use Dismiss above|use Dismiss above/);
  assert.doesNotMatch(p.shown('#e-head'), /Retry/);
});

test('a refused sentence-tool change (apply, lock, undo) gets no Retry: it was made for one revision and would send nothing, then say saved', async (t) => {
  const p = await open(t);
  p.refuseWrites(422, FULL);
  await p.click({ lineAction: 'lock', choice: 'a1' });
  assert.doesNotMatch(p.shown('#e-sacts'), /data-retry/);
  assert.match(p.text('#e-alert'), /Could not save/, 'he is still told');
});

test('the sentence tools keep the focus on the same tool when they are drawn again after a cut', async (t) => {
  const p = await open(t, { patchable: true });
  const tools = p.node('#e-line-actions');
  const focused = [];
  tools.contains = () => true;
  tools.querySelector = (sel) => ({ focus() { focused.push(sel); } });
  globalThis.document.activeElement = { dataset: { lineAction: 'compare' } };
  await p.click(word(3));
  assert.ok(focused.includes('[data-line-action="compare"]:not([disabled])'), `focus came back to Compare takes: ${focused}`);
});

test('a Suggest or Compare refused because the edit changed in another window reads the draft again', async (t) => {
  const p = await open(t);
  const reads = () => p.gets.filter((g) => g.endsWith('/editor')).length;
  const before = reads();
  p.refuseWrite(1, 409, { code: 'conflict', message: 'This edit changed in another window. Reload to see it.' });
  await p.click({ lineAction: 'suggest' });
  assert.equal(reads(), before + 1, 'the draft was read again');
});

test('a Suggest or Compare that is still running is not an unsaved change when he leaves', async (t) => {
  const p = await open(t);
  p.hold();
  await p.click({ lineAction: 'suggest' });
  assert.equal(p.leave(), false, 'only a change of his is worth the question');
  await p.release();
});

test('a running Suggest or Compare does not say "Saving": nothing is saved, and it would cover a "Not sure"', async (t) => {
  const p = await open(t);
  p.refuseWrite(1, 500, LOST);
  await p.click(word(3));
  assert.match(p.text('#e-status'), /Not sure this was saved/);
  p.hold();
  await p.click({ lineAction: 'suggest' });
  assert.equal(p.hiddenNode('#e-status'), false, 'the "Not sure" is still on the screen');
  assert.match(p.text('#e-status'), /Not sure this was saved/);
  await p.release();
});
