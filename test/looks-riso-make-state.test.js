// P1D D6 round 2: the Make screen shows the real state of a Paper drawing line. The shots are built from shot.render job rows;
// withRisoStates (src/looks/riso-rows.js) puts the state of the Paper run (riso_steps) over the lines whose look is Paper drawing.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/looks-riso-make-state.test.js
import './helpers.js';
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { makeState } from '../src/looks/make-state.js';
import { applyPlan } from '../src/looks/line-looks.js';
import { withRisoStates } from '../src/looks/riso-rows.js';
import { makeRiso } from '../src/looks/adapters/riso.js';
import { lineHash, wordsOf } from '../src/looks/text-hash.js';
import { updateStep } from '../src/riso/steps-store.js';
import { slugFor } from '../src/riso/from-content/folder.js';
import { OK_CHECKS, SIGNAL_DEPS } from './looks-make-helpers.js';
import { SCENES, SHA, putStills, risoVideo, risoWorld } from './looks-riso-helpers.js';

const before = process.env.ASM_REELS_PROJECTS_ROOT;
after(() => {
  if (before === undefined) delete process.env.ASM_REELS_PROJECTS_ROOT;
  else process.env.ASM_REELS_PROJECTS_ROOT = before;
});

/** A video whose s1 and s2 are Paper drawing and s3 is Text card; the reels folder is the one the screen reads. */
function world() {
  const w = risoWorld('riso-make-state');
  process.env.ASM_REELS_PROJECTS_ROOT = w.root;
  const { contentId, versionId } = w.video;
  const put = (scene, look) => applyPlan(w.db, {
    contentId, versionId, source: 'owner', actor: 'owner', replaceOwner: true,
    entries: [{ lineId: scene.id, look, reason: '', textHash: lineHash(scene.narration), words: wordsOf(scene.narration), rev: 0 }],
  });
  put(SCENES[0], 'riso');
  put(SCENES[1], 'riso');
  put(SCENES[2], 'text');
  const settings = settingsFor(w.db);
  const ctx = { db: w.db, settings, dataDir: paths.data, secrets: { has: () => false } };
  const state = () => makeState(ctx, contentId, { canWrite: true, checks: OK_CHECKS, deps: SIGNAL_DEPS });
  const shot = async (lineId) => (await state()).shots.find((s) => s.lineId === lineId);
  const run = makeRiso({ activePack: () => ({ sha12: SHA }), root: () => w.root }).start({ db: w.db }, { contentId, versionId, lineId: 's1', look: 'riso', textHash: 'h' });
  return { ...w, state, shot, run, reelRel: slugFor(contentId, 1) };
}

test('a Paper line with no run yet is not made; a line of another look is left as it is', async () => {
  const w = risoWorld('riso-make-state-none');
  process.env.ASM_REELS_PROJECTS_ROOT = w.root;
  const settings = settingsFor(w.db);
  const { contentId, versionId } = w.video;
  applyPlan(w.db, { contentId, versionId, source: 'owner', actor: 'owner', replaceOwner: true, entries: [{ lineId: 's1', look: 'riso', reason: '', textHash: lineHash(SCENES[0].narration), words: wordsOf(SCENES[0].narration), rev: 0 }] });
  const out = await makeState({ db: w.db, settings, dataDir: paths.data, secrets: { has: () => false } }, contentId, { canWrite: true, checks: OK_CHECKS, deps: SIGNAL_DEPS });
  assert.equal(out.shots.find((s) => s.lineId === 's1').state, 'none');
});

test('a running Paper step: every Paper line is "making", with the phase and its place in the queue; Text card is not touched', async () => {
  const w = world();
  updateStep(w.db, w.run.runRef, { status: 'running', resultJson: { phase: 'drawings' } });
  for (const id of ['s1', 's2']) {
    const s = await w.shot(id);
    assert.deepEqual([s.look, s.state, s.phase, s.position], ['riso', 'making', 'drawings', 1], id);
    assert.equal(s.previewUrl, null);
  }
  const text = await w.shot('s3');
  assert.equal(text.look, 'text');
  assert.equal(text.state, 'ready');
});

test('a queued Paper step is "queued" with its place', async () => {
  const w = world();
  const s = await w.shot('s2');
  assert.deepEqual([s.state, s.position, s.phase], ['queued', 1, null]);
});

test('a finished Paper step with its stills: "ready" with the preview of the line (each line its own)', async () => {
  const w = world();
  putStills(w.root, { reelRel: w.reelRel, stepId: w.run.runRef, names: ['l01e_1.2.jpg', 'l02e_3.4.jpg', 'l03e_5.6.jpg', 'l04e_7.8.jpg'] });
  updateStep(w.db, w.run.runRef, { status: 'done', resultJson: { count: 4 } });
  for (const id of ['s1', 's2']) {
    const s = await w.shot(id);
    assert.equal(s.state, 'ready', id);
    assert.equal(s.previewUrl, `/api/content/${w.video.contentId}/shots/${id}/preview?look=riso`);
    assert.equal(s.error, null);
  }
});

test('a finished step whose pictures are not there (second drive out): "gone" with a Fix', async () => {
  const w = world();
  updateStep(w.db, w.run.runRef, { status: 'done', resultJson: { count: 4 } });
  const s = await w.shot('s1');
  assert.equal(s.state, 'gone');
  assert.equal(s.previewUrl, null);
  assert.ok(s.error.message.length > 0 && /second drive/.test(s.error.fix));
});

test('a failed step: "failed" with the plain error and a Fix; a stopped run says so', async () => {
  const w = world();
  updateStep(w.db, w.run.runRef, { status: 'failed', error: 'No free AI picked the drawings.' });
  const s = await w.shot('s1');
  assert.equal(s.state, 'failed');
  assert.equal(s.error.message, 'No free AI picked the drawings.');
  assert.ok(s.error.fix.length > 0);
  const stopped = world();
  updateStep(stopped.db, stopped.run.runRef, { status: 'running' });
  stopped.db.run('UPDATE jobs SET status = ? WHERE id = ?', 'failed', stopped.run.job.id);
  assert.equal((await stopped.shot('s1')).error.message, 'The Paper drawing run stopped. Make it again.');
});

test('the time left counts a Paper line that is not ready, and not one that is', async () => {
  const w = world();
  const waiting = (await w.state()).estimates.totals;
  assert.equal(waiting.unknownShots, 1, 'the two Paper lines are one run still to make');
  putStills(w.root, { reelRel: w.reelRel, stepId: w.run.runRef, names: ['l01e_1.2.jpg', 'l02e_3.4.jpg', 'l03e_5.6.jpg', 'l04e_7.8.jpg'] });
  updateStep(w.db, w.run.runRef, { status: 'done', resultJson: { count: 4 } });
  assert.equal((await w.state()).estimates.totals.unknownShots, 0);
});

/** A video of 8 one-sentence lines; the first two are Paper drawing; the history says a Paper line takes 90 s (2 whole minutes). */
function eightLines() {
  const w = risoWorld('riso-make-state-eight');
  process.env.ASM_REELS_PROJECTS_ROOT = w.root;
  const scenes = Array.from({ length: 8 }, (_, i) => ({ id: `e${i + 1}`, narration: `Yeh line number ${i + 1} hai aur ye chhoti hai.` }));
  const video = risoVideo(w.db, { id: 'cnt_eight', scenes });
  for (const scene of scenes.slice(0, 2)) {
    applyPlan(w.db, { contentId: video.contentId, versionId: video.versionId, source: 'owner', actor: 'owner', replaceOwner: true, entries: [{ lineId: scene.id, look: 'riso', reason: '', textHash: lineHash(scene.narration), words: wordsOf(scene.narration), rev: 0 }] });
  }
  const deps = { ...SIGNAL_DEPS, samples: () => ({ riso: [{ look: 'riso', ms: 90_000 }] }) };
  const ctx = { db: w.db, settings: settingsFor(w.db), dataDir: paths.data, secrets: { has: () => false } };
  return { ...w, video, state: () => makeState(ctx, video.contentId, { canWrite: true, checks: OK_CHECKS, deps }) };
}

test('time left: one Paper run draws every spoken line, so it is counted once (minutes per line x 8 lines), not once per Paper shot', async () => {
  const w = eightLines();
  const out = await w.state();
  assert.equal(out.shots.filter((s) => s.look === 'riso').length, 2);
  assert.deepEqual(out.estimates.totals, { remainingMinutes: 16, unknownShots: 0 });
});

test('time left: with no history the run counts as ONE shot with no history, not two', async () => {
  const w = eightLines();
  const ctx = { db: w.db, settings: settingsFor(w.db), dataDir: paths.data, secrets: { has: () => false } };
  const out = await makeState(ctx, w.video.contentId, { canWrite: true, checks: OK_CHECKS, deps: { ...SIGNAL_DEPS, samples: () => ({}) } });
  assert.deepEqual(out.estimates.totals, { remainingMinutes: null, unknownShots: 1 });
});

test('a Paper shot that is making says the whole-run minutes left (the same figure as the total)', async () => {
  const w = eightLines();
  const riso = makeRiso({ activePack: () => ({ sha12: SHA }), root: () => w.root });
  const { runRef } = riso.start({ db: w.db }, { contentId: w.video.contentId, versionId: w.video.versionId, lineId: 'e1', look: 'riso', textHash: 'h' });
  updateStep(w.db, runRef, { status: 'running', resultJson: { phase: 'drawings' } });
  const out = await w.state();
  for (const s of out.shots.filter((x) => x.look === 'riso')) assert.deepEqual([s.state, s.minutesLeft], ['making', 16]);
  assert.deepEqual(out.estimates.totals, { remainingMinutes: 16, unknownShots: 0 });
});

test('availability on the screen: a video that is not Hinglish shows Paper drawing as unavailable with the reason', async () => {
  const w = world();
  const settings = settingsFor(w.db);
  const ctx = { db: w.db, settings: { ...settings, risoReels: { ...settings.risoReels, enabled: true } }, dataDir: paths.data, secrets: { has: () => false } };
  const read = () => makeState(ctx, w.video.contentId, { canWrite: true, checks: OK_CHECKS, deps: { ...SIGNAL_DEPS, risoPack: () => ({ sha12: SHA }) } });
  assert.equal((await read()).availability.riso.available, true, 'a Hinglish video can');
  w.db.run("UPDATE content_items SET language = 'english' WHERE id = ?", w.video.contentId);
  const out = await read();
  assert.equal(out.availability.riso.available, false);
  assert.match(out.availability.riso.reason, /Hinglish/);
});

test('withRisoStates: new frozen shots, the input untouched, only Paper lines change', () => {
  const w = risoWorld('riso-make-state-pure');
  const given = Object.freeze([
    Object.freeze({ lineId: 's1', look: 'riso', state: 'none', progress: null, minutesLeft: null, position: null, ahead: Object.freeze([]), previewUrl: null, seconds: null, error: null }),
    Object.freeze({ lineId: 's3', look: 'text', state: 'ready', progress: null, minutesLeft: null, position: null, ahead: Object.freeze([]), previewUrl: null, seconds: null, error: null }),
  ]);
  const out = withRisoStates(w.db, { contentId: w.video.contentId, versionId: w.video.versionId, shots: given, minutesFor: () => null });
  assert.ok(Object.isFrozen(out));
  assert.deepEqual(out.map((s) => s.lineId), ['s1', 's3']);
  assert.equal(out[1], given[1], 'a line that is not Paper drawing is the same object');
  assert.equal(given[0].state, 'none');
});
