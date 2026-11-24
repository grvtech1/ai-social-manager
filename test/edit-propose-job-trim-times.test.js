// R5 P3 hardening (Opus review, SHOULD FIX 4): the editor's trim.atWord reads the take's ALIGNED word times when
// production.captions.alignedTimes is on, but the proposal checks (dry run, quarter-cut total) read the raw transcript words,
// so they judged a different cut than the one Use would make. The context now carries the words the editor's own trim reads
// (trimTakeWords in edit-drafts.js), and the checks use them for trims. Tested with the setting on and off.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/edit-propose-job-trim-times.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { settingsFor } from './helpers.js';
import * as drafts from '../src/content/edit-drafts.js';
import { proposalContext } from '../src/content/edit-propose/context.js';
import { acceptProposal } from '../src/content/edit-propose/accept.js';
import { validateProposal } from '../src/content/edit-propose/validate.js';
import { proposeEdits } from '../src/content/edit-propose/propose.js';
import { TAKE_ID, item, makeCtx, makeProject, makeWords } from './edit-propose-fixture.js';
import { answer, jobFixture, mockAi, runArgs, storeProposal } from './edit-propose-job-helpers.js';

const near = (a, b) => Math.abs(a - b) < 1e-9;
const trimAt = (point, side = 'end', offset = 13) => item({ type: 'trim.atWord', sceneIndex: point, wordIndex: 20 * point + offset, side }, 'Cut the slip at the end of the point');
const FOUR = [1, 2, 3, 4].map((point) => trimAt(point));

/** The take gets aligned times: every word 0.7 s earlier than the raw transcript says, and `edit` may change the list. */
function align(f, { delta = -0.7, edit = (list) => list } = {}) {
  const aligned = edit(makeWords().map((w) => ({ s: Math.max(0, w.start + delta), e: Math.max(0, w.end + delta) })));
  const row = f.db.get('SELECT meta_json FROM assets WHERE id = ?', TAKE_ID);
  f.db.run('UPDATE assets SET meta_json = ? WHERE id = ?', JSON.stringify({ ...JSON.parse(row.meta_json), transcriptAligned: aligned }), TAKE_ID);
}
const useAligned = (f, on) => settingsFor(f.db, { production: { captions: { alignedTimes: on } } });
const proposal = async (f, items) => proposeEdits(runArgs(f, mockAi(answer(...items))));

test('the context carries the words the editor\'s own trim reads: raw with the setting off, aligned with it on', () => {
  const f = jobFixture();
  align(f);
  const ctxOf = () => proposalContext(f.db, settingsFor(f.db), f.contentId, drafts.getEditorDraft(f.db, f.contentId).project);
  useAligned(f, false);
  assert.ok(near(ctxOf().takes[TAKE_ID].trimWords[45].end, 22.9), 'raw');
  assert.ok(near(ctxOf().takes[TAKE_ID].words[45].end, 22.9));
  useAligned(f, true);
  const take = ctxOf().takes[TAKE_ID];
  assert.ok(near(take.trimWords[45].end, 22.2), `aligned: ${take.trimWords[45].end}`);
  assert.ok(near(take.words[45].end, 22.9), 'take.exclude and the prompt still read the raw words, as the editor does for them');
  const row = f.db.get("SELECT * FROM assets WHERE id = ?", TAKE_ID);
  assert.deepEqual(take.trimWords, drafts.trimTakeWords(f.db, { ...row, meta: JSON.parse(row.meta_json) }), 'the editor\'s own function');
});

test('with the setting off the four trims are judged on the raw times: all fit under a quarter of the spoken time', async () => {
  const f = jobFixture();
  align(f);
  useAligned(f, false);
  const out = await proposal(f, FOUR);
  assert.equal(out.items.length, 4);
  assert.deepEqual(out.skipped, []);
});

test('with the setting on the same four trims are judged on the aligned times: the fourth makes the cut more than a quarter', async () => {
  const f = jobFixture();
  align(f);
  useAligned(f, true);
  const out = await proposal(f, FOUR);
  assert.equal(out.items.length, 3, 'three trims of 3.8 s = 11.4 s fit in 15 s');
  assert.equal(out.skipped.length, 1);
  assert.match(out.skipped[0].reason, /Too much cut/);
  assert.equal(out.skipped[0].index, 3);
});

test('a word the aligned clock moves outside its point is refused at the dry run, not accepted and then thrown at Use', async () => {
  const f = jobFixture();
  align(f, { delta: 0, edit: (list) => list.map((w, k) => (k === 39 ? { s: 19.5, e: 20.4 } : w)) });
  const pick = trimAt(1, 'end', 19); // word 39: the last word of point 2, ends 19.9 raw but 20.4 aligned
  useAligned(f, false);
  assert.equal((await proposal(f, [pick])).items.length, 1, 'off: raw times, it fits');
  useAligned(f, true);
  const on = await proposal(f, [pick]);
  assert.equal(on.items.length, 0);
  assert.equal(on.skipped.length, 1);
});

test('what the proposal accepts with the setting on, Use applies: no item passes the check and then fails the editor', async () => {
  const f = jobFixture();
  align(f);
  useAligned(f, true);
  const { jobId, result } = await storeProposal(f, FOUR);
  assert.equal(result.items.length, 3);
  const used = acceptProposal({ db: f.db, settings: settingsFor(f.db), contentId: f.contentId, proposalId: jobId, pick: result.items.map((i) => i.index) });
  const ranges = used.project.package.takePlan.takeExcludes.find((x) => x.takeId === TAKE_ID).ranges;
  assert.deepEqual(ranges.map((r) => Math.round(r.from * 10) / 10), [16.2, 26.2, 36.2], 'the editor cut at the aligned word ends');
});

test('the pure checks use trimWords for a trim and words for a take cut; a context without trimWords falls back to words', () => {
  const words = makeWords();
  const shifted = words.map((w) => ({ ...w, start: Math.max(0, w.start - 0.7), end: Math.max(0, w.end - 0.7) }));
  const project = makeProject();
  const withTrim = makeCtx({ takes: { [TAKE_ID]: { words, trimWords: shifted, limitS: 60 } } });
  const bare = makeCtx();
  const four = { items: FOUR, reply: '' };
  assert.equal(validateProposal(four, project, bare).accepted.length, 4);
  assert.equal(validateProposal(four, project, withTrim).accepted.length, 3);
  const malformed = makeCtx({ takes: { [TAKE_ID]: { words, trimWords: 'nope', limitS: 60 } } });
  assert.equal(validateProposal(four, project, malformed).accepted.length, 4, 'a bad trimWords is ignored: the raw words are used');
  const short = makeCtx({ takes: { [TAKE_ID]: { words, trimWords: shifted.slice(0, 5), limitS: 60 } } });
  assert.equal(validateProposal(four, project, short).accepted.length, 4, 'a list of another length is ignored');
});
