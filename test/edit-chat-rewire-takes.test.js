// R5 P4: with settings.aiEdit.proposals ON, his pace, pauses and lines (the takes requests of edit-chat-takes.js) go into the draft as
// pace.set, pauses.set and line.decision in ONE batch by the rules: no version, no takes.join job, one Undo. The video ends up with the
// same effective pace, pauses and lines as the version path of test/edit-chat-takes.test.js gives. Asked-back and refused requests are as before.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/edit-chat-rewire-takes.test.js
import './helpers.js';
import { billedWithSuggestions } from './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { currentVersion } from '../src/content/store.js';
import { undoEditorDraft } from '../src/content/edit-drafts.js';
import { sameProject } from '../src/content/edit-project.js';
import { withTakesOps } from '../src/content/edit-chat-takes.js';
import { pauseScalesOf } from '../src/content/story-plan.js';
import { PLAN, draftOf, joinedVideo, say, storyboardVideo, tally } from './edit-chat-rewire-helpers.js';

const TAIL = 'added to your draft. You can undo it in the editor under Changes.';
const planOf = (f) => draftOf(f).project.package.takePlan;
const decisionOps = (db) => db.all("SELECT detail_json FROM edit_decisions WHERE kind = 'chat' ORDER BY created_at, rowid").flatMap((r) => JSON.parse(r.detail_json).ops);

test('his pace: pace.set in the draft by the rules, the version and its jobs untouched, one Undo restores the project', async () => {
  const f = joinedVideo();
  const before = { draft: draftOf(f), tally: tally(f.db, f.contentId), versionNo: currentVersion(f.db, f.contentId).version_no };
  const r = await say(f, 'thoda tez karo');
  assert.deepEqual([r.by, r.reply, r.changed, r.errors], ['rules', `Pace 1.02x: ${TAIL}`, [], []]);
  assert.equal(r.rejoining, undefined, 'nothing is joined again before he applies the draft');
  const draft = draftOf(f);
  assert.equal(planOf(f).speed, 1.02);
  assert.deepEqual([draft.history.length, draft.history[0].by, draft.history[0].why, draft.history[0].commandKinds], [1, 'rules', 'Pace 1.02x', ['pace.set']]);
  assert.deepEqual(tally(f.db, f.contentId), before.tally, 'no version, no takes.join, no render');
  assert.equal(currentVersion(f.db, f.contentId).version_no, before.versionNo);
  assert.ok(sameProject(undoEditorDraft(f.db, f.contentId, draft.rev).project, before.draft.project));
});

test('pauses over B-roll, then all of them: the same effective pauses as the version path gives', async () => {
  const f = joinedVideo();
  const first = await say(f, 'b-roll pe pause chhote karo');
  assert.equal(first.reply, `Pauses over B-roll x0.9: ${TAIL}`);
  assert.deepEqual(draftOf(f).history[0].commandKinds, ['pauses.set']);
  assert.equal((await say(f, 'pause thode lambe karo')).reply, `Pauses x1.1: ${TAIL}`);
  const wasPlan = currentVersion(f.db, f.contentId).package.takePlan;
  const versionPath = withTakesOps(withTakesOps(wasPlan, [{ op: 'pauses', layout: 'broll', pauseScale: 0.9 }]), [{ op: 'pauses', layout: 'all', pauseScale: 1.1, was: 1 }]);
  assert.deepEqual(pauseScalesOf(planOf(f), f.settings), pauseScalesOf(versionPath, f.settings));
  assert.deepEqual(pauseScalesOf(planOf(f), f.settings), { face: 1.1, broll: 1 });
  assert.equal(draftOf(f).history.length, 2);
});

test('a line left out and put back: line.decision in the draft, the line\'s status follows, the decisions are kept as values', async () => {
  const f = joinedVideo();
  assert.equal((await say(f, 'point 2 ki line 2 hata do')).reply, `Point 2, line 2 left out: ${TAIL}`);
  assert.equal(planOf(f).lines.find((l) => l.id === 'when:2').status, 'dropped');
  assert.equal((await say(f, 'point 2 ki line wapas daalo')).reply, `Point 2, line 2 put back: ${TAIL}`);
  assert.equal(planOf(f).lines.find((l) => l.id === 'when:2').status, 'kept');
  assert.deepEqual(draftOf(f).history.map((h) => h.commandKinds), [['line.decision'], ['line.decision']]);
  assert.deepEqual(decisionOps(f.db), ['line.drop', 'line.back']);
  assert.equal(tally(f.db, f.contentId).versions, 1);
});

test('pace and a line in one request are ONE step: one Undo takes both back', async () => {
  const f = joinedVideo();
  const before = draftOf(f);
  const r = await say(f, 'thoda tez karo aur point 3 ki line chhod do');
  assert.equal(r.reply, `Pace 1.02x, Point 3, line 1 left out: ${TAIL}`);
  const draft = draftOf(f);
  assert.deepEqual(draft.history.map((h) => h.commandKinds), [['pace.set', 'line.decision']]);
  assert.equal(planOf(f).lines.find((l) => l.id === 'cta:1').decision, 'leave');
  assert.ok(sameProject(undoEditorDraft(f.db, f.contentId, draft.rev).project, before.project));
});

test('asked back and refused: said as before, nothing written, the question kept as his decision', async () => {
  const f = joinedVideo();
  const rev = draftOf(f).rev;
  assert.match((await say(f, 'speed thodi off lagi')).reply, /Tez ya dheema/);
  assert.match((await say(f, 'bahut tez lag raha hai')).reply, /Already as recorded \(1x\)/);
  assert.deepEqual([draftOf(f).rev, tally(f.db, f.contentId).versions], [rev, 1]);
  assert.equal(f.db.get("SELECT COUNT(*) AS n FROM edit_decisions WHERE kind = 'chat'").n, 2);
  const g = storyboardVideo();
  assert.match((await say(g, 'thoda tez karo')).reply, /joined from your takes/, 'a video without takes');
  assert.equal(draftOf(g).history.length, 0);
});

test('a pace he already has changes nothing: no empty step', async () => {
  const f = joinedVideo({ plan: { ...PLAN, speed: 1.05 } });
  const r = await say(f, 'aur tez karo');
  assert.match(r.reply, /Already as fast as it goes \(1\.05x\)/);
  assert.equal(draftOf(f).history.length, 0);
});

test('"1x" at the pace he already has asks for nothing: said, no step', async () => {
  const f = joinedVideo({ plan: { ...PLAN, speed: 1 } });
  const r = await say(f, 'speed 1x');
  assert.deepEqual([r.reply, r.changed, r.errors], ['Nothing was changed.', [], []]);
  assert.equal(draftOf(f).history.length, 0);
});

test('the billed route (aiEdit.ai "main") does not stop his pace: the rules cost no AI', async () => {
  const video = joinedVideo();
  const f = { ...video, settings: billedWithSuggestions(video.settings) }; // the settings no longer save this pair; the pace still goes in
  assert.match((await say(f, 'thoda tez karo')).reply, /^Pace 1\.02x: added to your draft/);
  assert.equal(planOf(f).speed, 1.02);
});

test('a takes request on a baked reel is refused with the Stage/3D reason; nothing is drafted', async () => {
  const f = joinedVideo({ createdBy: 'import' });
  await assert.rejects(say(f, 'thoda tez karo'), (e) => e.status === 409 && e.message === 'Made in Stage/3D: change it there and import again');
  assert.equal(f.db.get('SELECT COUNT(*) AS n FROM edit_drafts').n, 0);
});
