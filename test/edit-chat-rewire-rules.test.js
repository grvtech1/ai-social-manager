// R5 P4: with settings.aiEdit.proposals ON, a request the RULES understand ("point 2 full screen", "point 2 sirf mera chehra", "again")
// goes straight into the editor draft as ONE batch by the rules: visible in the history, one Undo, no version, no render job.
// Same videos as test/edit-chat.test.js; fresh database; the AI is never asked.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/edit-chat-rewire-rules.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { addVersion, currentVersion } from '../src/content/store.js';
import { commandEditorDraft, getEditorDraft, undoEditorDraft } from '../src/content/edit-drafts.js';
import { sameProject } from '../src/content/edit-project.js';
import { applyToDraft } from '../src/content/edit-chat-draft.js';
import { draftOf, joinedVideo, say, sceneOf, storyboardVideo, tally } from './edit-chat-rewire-helpers.js';

const decisions = (db) => db.all("SELECT detail_json FROM edit_decisions WHERE kind = 'chat' ORDER BY created_at, rowid").map((r) => JSON.parse(r.detail_json));

test('"point 2 full screen": one batch by the rules in the draft, 0 versions, 0 render jobs, the video\'s state untouched, one Undo gives back the project', async () => {
  const f = storyboardVideo();
  const before = { draft: draftOf(f), tally: tally(f.db, f.contentId) };
  const r = await say(f, 'point 2 full screen karo');
  assert.equal(r.by, 'rules');
  assert.deepEqual(r.changed, [2]);
  assert.deepEqual(r.errors, []);
  assert.equal(r.reply, 'Point 2 shown full screen: added to your draft. You can undo it in the editor under Changes.');
  const draft = draftOf(f);
  const when = sceneOf(draft, 'when');
  assert.deepEqual([when.layout, when.shot, when.broll.motion.type], ['face', 'cutaway', 'big']);
  assert.equal(draft.rev, before.draft.rev + 1);
  assert.equal(draft.history.length, 1, 'one step');
  assert.equal(draft.history[0].by, 'rules');
  assert.equal(draft.history[0].why, 'Point 2 shown full screen');
  assert.deepEqual(draft.history[0].commandKinds, ['scene.layout']);
  assert.deepEqual(tally(f.db, f.contentId), before.tally, 'no version, render, join or propose job; state and approval unchanged');
  assert.equal(currentVersion(f.db, f.contentId).id, f.version.id);
  const undone = undoEditorDraft(f.db, f.contentId, draft.rev);
  assert.ok(sameProject(undone.project, before.draft.project), 'one Undo restores the exact project');
  assert.equal(undone.canUndo, false);
});

test('switch OFF (the default): the same request is a new version as before, and the editor draft is not touched (the old chat tests run in this mode, unchanged)', async () => {
  const f = storyboardVideo({ proposals: false });
  const r = await say(f, 'point 2 full screen karo');
  assert.deepEqual([r.by, r.changed, r.reply], ['rules', [2], 'Changed point 2.']);
  assert.ok(r.waitingFor, 'no recording yet: it waits instead of rendering, as before');
  assert.equal(tally(f.db, f.contentId).versions, 2, 'a new version');
  assert.equal(f.db.get('SELECT COUNT(*) AS n FROM edit_drafts').n, 0, 'no draft made');
  assert.deepEqual(decisions(f.db), [{ text: 'point 2 full screen karo', by: 'rules', ops: ['show'], changed: 1, errors: 0 }]);
});

test('"point 2 sirf mera chehra": the card comes off the point in the draft (scene.look), one Undo puts it back', async () => {
  const f = storyboardVideo();
  const before = draftOf(f);
  const r = await say(f, 'point 2 sirf mera chehra');
  assert.deepEqual(r.changed, [2]);
  assert.equal(r.reply, 'Point 2 shows only your face: added to your draft. You can undo it in the editor under Changes.');
  const draft = draftOf(f);
  const when = sceneOf(draft, 'when');
  assert.deepEqual([when.broll, when.layout, when.shot], [undefined, 'face', undefined], 'as the storyboard\'s face choice leaves the point');
  assert.deepEqual(draft.history[0].commandKinds, ['scene.look']);
  assert.equal(currentVersion(f.db, f.contentId).id, f.version.id);
  assert.ok(sameProject(undoEditorDraft(f.db, f.contentId, draft.rev).project, before.project));
});

test('half screen after full screen is a second step; a point already shown that way is said so and leaves no step', async () => {
  const f = storyboardVideo();
  assert.match((await say(f, 'point 2 full screen')).reply, /^Point 2 shown full screen: added/);
  const half = await say(f, 'point 2 half screen');
  assert.equal(half.reply, 'Point 2 shown on half the screen: added to your draft. You can undo it in the editor under Changes.');
  assert.deepEqual(sceneOf(draftOf(f), 'when').layout, 'split');
  const rev = draftOf(f).rev;
  for (const [text, reply] of [['point 2 half screen', 'Point 2 is already shown on half the screen.'], ['point 3 sirf mera chehra', 'Point 3 already shows only your face.']]) {
    const again = await say(f, text);
    assert.deepEqual([again.changed, again.errors, again.reply], [[], [], reply]);
  }
  const draft = draftOf(f);
  assert.deepEqual([draft.rev, draft.history.length], [rev, 2], 'nothing was written for what was already so');
});

test('the same request twice does not stack a second step: the second changes nothing', async () => {
  const f = storyboardVideo();
  await say(f, 'point 2 full screen karo');
  const rev = draftOf(f).rev;
  const again = await say(f, 'point 2 full screen karo');
  assert.deepEqual([again.changed, again.reply], [[], 'Point 2 is already shown full screen.']);
  assert.deepEqual([draftOf(f).rev, draftOf(f).history.length], [rev, 1]);
  assert.equal(tally(f.db, f.contentId).versions, 1);
});

test('a point with no page or card cannot be shown full or half: the old plain reason, nothing written', async () => {
  const f = storyboardVideo();
  const rev = draftOf(f).rev;
  const r = await say(f, 'point 3 full screen');
  assert.deepEqual([r.changed, r.reply], [[], 'Nothing was changed.']);
  assert.deepEqual(r.errors, ['point 3 shows your face: choose a page or a card for it first']);
  assert.equal(draftOf(f).rev, rev);
  assert.equal(decisions(f.db).at(-1).errors, 1);
});

test('the opening keeps your face clear: the editor\'s own refusal comes back as the reason, without its "Command 1 of 1" prefix', async () => {
  const f = storyboardVideo({ hookCard: true });
  const rev = draftOf(f).rev;
  const r = await say(f, 'point 1 full screen');
  assert.deepEqual([r.changed, r.reply], [[], 'Nothing was changed.']);
  assert.deepEqual(r.errors, ['The opening keeps your face clear']);
  assert.equal(draftOf(f).rev, rev);
});

test('"again" is done by the rules: a point the rules keep on your face loses its card in the draft; a point that would need a new page or card says where that is made', async () => {
  const f = storyboardVideo({ hookCard: true });
  const hook = await say(f, 'point 1 again');
  assert.equal(hook.reply, 'Point 1 shows only your face: added to your draft. You can undo it in the editor under Changes.');
  assert.equal(sceneOf(draftOf(f), 'hook').broll, undefined);
  const rev = draftOf(f).rev;
  const cta = await say(f, 'last point dobara');
  assert.equal(cta.reply, 'Point 4 already shows only your face.', 'the closing ask stays on your face');
  assert.equal(draftOf(f).rev, rev);
  const g = storyboardVideo();
  const needs = await say(g, 'point 2 redo');
  assert.deepEqual(needs.changed, []);
  assert.match(needs.errors[0], /^point 2: the rules would choose a \w+ for it\. A new picture for a point is made in AI Edit → Storyboard/);
  assert.equal(draftOf(g).history.length, 0);
});

test('the request is kept as his decision with the ops and counts, as before', async () => {
  const f = storyboardVideo();
  await say(f, 'point 2 full screen karo');
  assert.deepEqual(decisions(f.db), [{ text: 'point 2 full screen karo', by: 'rules', ops: ['show'], changed: 1, errors: 0 }]);
});

test('a draft that was never opened is made by the chat', async () => {
  const f = storyboardVideo();
  assert.equal(f.db.get('SELECT COUNT(*) AS n FROM edit_drafts').n, 0);
  assert.deepEqual((await say(f, 'point 2 full screen')).changed, [2]);
  assert.equal(f.db.get('SELECT COUNT(*) AS n FROM edit_drafts').n, 1);
});

test('a live video (approved, scheduled or published) is refused as before, switch on or off: the same plain message, nothing drafted, nothing queued', async () => {
  for (const proposals of [true, false]) {
    for (const state of ['approved', 'scheduled', 'published']) {
      const f = storyboardVideo({ proposals });
      f.db.run('UPDATE content_items SET state = ? WHERE id = ?', state, f.contentId);
      const before = { ...tally(f.db, f.contentId) };
      for (const text of ['point 2 full screen', 'point 2 sirf mera chehra'].concat(proposals ? ['make it feel more exciting'] : [])) {
        await assert.rejects(say(f, text), (e) => e.status === 409 && e.message === `This video is ${state}` && /Edit the script first/.test(e.hint), `${proposals ? 'on' : 'off'} ${state}: ${text}`);
      }
      assert.equal(f.db.get('SELECT COUNT(*) AS n FROM edit_drafts').n, 0, 'no draft made for a live video');
      assert.deepEqual({ ...tally(f.db, f.contentId) }, before);
    }
  }
});

test('a takes request (his pace) on a live video is refused the same way', async () => {
  const f = joinedVideo();
  f.db.run("UPDATE content_items SET state = 'approved' WHERE id = ?", f.contentId);
  await assert.rejects(say(f, 'thoda tez karo'), (e) => e.message === 'This video is approved');
  assert.equal(f.db.get('SELECT COUNT(*) AS n FROM edit_drafts').n, 0);
});

test('a newer saved version than the draft: the plain message, nothing applied, no version made by the chat', async () => {
  const f = storyboardVideo();
  const before = commandEditorDraft(f.db, f.contentId, draftOf(f).rev, { type: 'style.set', cardStyle: 'neo' });
  addVersion(f.db, f.contentId, { ...f.version.package, cardStyle: 'pink' }, { createdBy: 'user' }); // both changed the card colour: the draft cannot follow
  await assert.rejects(say(f, 'point 2 full screen'), (e) => e.status === 409 && /A newer saved version is available/.test(e.message) && /Reset the draft/.test(e.hint));
  assert.equal(f.db.get('SELECT rev, cursor FROM edit_drafts WHERE content_id = ?', f.contentId).rev, before.rev);
  assert.equal(f.db.get('SELECT COUNT(*) AS n FROM content_versions WHERE content_id = ?', f.contentId).n, 2, 'only the one the test made');
  assert.equal(getEditorDraft(f.db, f.contentId).history.length, 1);
});

test('the batch is written against the revision the chat read: a draft that moved on is a conflict and nothing of the batch is applied (compare-and-swap)', async () => {
  const f = storyboardVideo();
  const seen = draftOf(f);
  commandEditorDraft(f.db, f.contentId, seen.rev, { type: 'sfx.set', volumeDb: -25 }); // the owner edits in the editor meanwhile
  const commands = [{ type: 'scene.layout', sceneId: 'when', layout: 'cutaway' }];
  await assert.rejects(async () => applyToDraft({ db: f.db, contentId: f.contentId, draft: seen, commands, why: 'Point 2 shown full screen' }), (e) => e.status === 409 && /changed in another window/.test(e.message));
  const draft = draftOf(f);
  assert.equal(draft.history.length, 1, 'only his own edit');
  assert.equal(sceneOf(draft, 'when').shot, undefined);
  assert.equal(draft.history[0].by, 'owner');
});

test('a draft that changes between the chat\'s read and its write is a conflict: nothing applied, no decision kept (a refused request is asked again)', async () => {
  const f = storyboardVideo();
  const seen = draftOf(f);
  let transactions = 0;
  const racing = { ...f.db, tx: (fn) => { transactions += 1; if (transactions === 2) commandEditorDraft(f.db, f.contentId, seen.rev, { type: 'sfx.set', volumeDb: -25 }); return f.db.tx(fn); } };
  await assert.rejects(say({ ...f, db: racing }, 'point 2 full screen'), (e) => e.status === 409 && /changed in another window/.test(e.message));
  const draft = draftOf(f);
  assert.deepEqual([draft.history.length, draft.history[0].by, sceneOf(draft, 'when').shot], [1, 'owner', undefined]);
  assert.equal(decisions(f.db).length, 0);
});

test('what the chat shows back is never his request: the reply and the step\'s reason are made by the app, so markup in a request cannot reach them', async () => {
  const f = storyboardVideo();
  const r = await say(f, 'point 2 full screen <img src=x onerror=alert(1)>');
  assert.deepEqual(r.changed, [2]);
  const draft = draftOf(f);
  for (const shown of [r.reply, draft.history[0].why]) assert.doesNotMatch(shown, /[<>]|onerror|alert/);
});

test('two requests at the same moment apply once: the second sees the first\'s result', async () => {
  const f = storyboardVideo();
  const both = await Promise.all([say(f, 'point 2 full screen'), say(f, 'point 2 full screen')]);
  assert.equal(both.filter((r) => r.changed.length === 1).length, 1);
  assert.equal(draftOf(f).history.length, 1);
});
