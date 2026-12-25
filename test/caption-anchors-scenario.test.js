// Slice 5: the caption he corrected and retimed follows its word through a whole editing session, and through undo, save and reload.
// After every step the draft's package is joined again by the app's own planner (planStoryJoin); the cue must stand on its
// word as the join places it (edit.words, an account the timeline map did not make), within one frame at 30 fps, or be named for review.
import './helpers.js';
import { settingsFor } from './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyEditorDraft, commandEditorDraft, getEditorDraft, undoEditorDraft, redoEditorDraft } from '../src/content/edit-drafts.js';
import { TAKE, TAKE_B, WORDS_B, assertCuesStandOnWords, seedVideo, wordIndex, wordPlaces } from './caption-anchors-helpers.js';

const cueOn = (plan, a, b, text, lead = 0, lag = 0) => ({ start: wordPlaces(plan, wordIndex(a))[0].start + lead, end: wordPlaces(plan, wordIndex(b))[0].end + lag, text });

test('scenario: correct "OpenAI", retime it, split before it, reorder, duplicate, speed up the part before it, change the take, undo twice, save, reload', async () => {
  const { db, item, plan } = await seedVideo('caption-anchors-scenario');
  let d = getEditorDraft(db, item.id);
  const counts = [];
  const step = async (command, label) => { d = commandEditorDraft(db, item.id, d.rev, command); const n = await assertCuesStandOnWords(d.project.package, label); counts.push(`${label}:${n}`); return n; };
  const openai = () => d.project.package.editSettings.captions.cues.find((c) => c.text.startsWith('OpenAI'));

  // 1. the recorded captions of three points, with his spelling of the middle one
  const first = [cueOn(plan, 'Water', 'root', 'Water reaches every hungry root'), cueOn(plan, 'OpenAI', 'model', 'Open AI released another model'), cueOn(plan, 'Gardens', 'always', 'Gardens need patience always')];
  assert.equal(await step({ type: 'captions.set', cues: first }, 'save'), 3);
  // 2. he corrects the spelling ...
  const saved = d.project.package.editSettings.captions.cues;
  const asSent = (c) => ({ id: c.id, start: c.start, end: c.end, text: c.text }); // the app's list, as the screen sends it back
  const corrected = saved.map((c) => asSent(c.text.startsWith('Open AI') ? { ...c, text: 'OpenAI released another model' } : c));
  assert.equal(await step({ type: 'captions.set', cues: corrected }, 'correct'), 3);
  assert.deepEqual(openai().anchor, saved[1].anchor, 'only the spelling changed');
  // 3. ... and retimes it (a little earlier, a little later out)
  const retimed = d.project.package.editSettings.captions.cues.map((c) => asSent(c.id === openai().id ? { ...c, start: c.start - 0.1, end: c.end + 0.15 } : c));
  assert.equal(await step({ type: 'captions.set', cues: retimed }, 'retime'), 3);
  assert.ok(Math.abs(openai().anchor.lead - (saved[1].anchor.lead - 0.1)) < 0.002);
  // 4. split the point before the cue ("Today | OpenAI ...")
  await step({ type: 'point.split', sceneId: 's3', wordIndex: 1 }, 'split');
  const right = d.project.package.scenes.find((s) => s.narration.startsWith('OpenAI')).id;
  assert.equal(openai().anchor.sceneId, right);
  // 5. reorder: that point two places later
  const at = d.project.package.scenes.findIndex((s) => s.id === right);
  await step({ type: 'point.move', sceneId: right, toIndex: at + 1 }, 'reorder');
  // 6. duplicate it
  await step({ type: 'point.duplicate', sceneId: right }, 'duplicate');
  assert.equal(d.project.package.editSettings.captions.cues.filter((c) => c.text.startsWith('OpenAI')).length, 2);
  // 7. the part before it plays faster
  await step({ type: 'speed.range', takeId: TAKE, firstWord: wordIndex('Water'), lastWord: wordIndex('root'), speed: 1.2 }, 'speed');
  // 8. its line comes from another take
  const line = d.project.package.takePlan.lines.find((l) => l.sceneId === right && l.text.startsWith('OpenAI'));
  const beforeTake = d.rev;
  await step({ type: 'line.take', lineId: line.id, takeId: TAKE_B, firstWord: 1, lastWord: WORDS_B.length - 1 }, 'take');
  assert.ok(d.rev > beforeTake);
  // 9. undo twice: the exact earlier captions come back
  const afterSpeed = (u) => JSON.stringify(u.project.package.editSettings.captions.cues);
  const cuesNow = afterSpeed(d);
  d = undoEditorDraft(db, item.id, d.rev);
  await assertCuesStandOnWords(d.project.package, 'undo 1');
  d = undoEditorDraft(db, item.id, d.rev);
  await assertCuesStandOnWords(d.project.package, 'undo 2');
  assert.notEqual(afterSpeed(d), cuesNow);
  d = redoEditorDraft(db, item.id, d.rev);
  d = redoEditorDraft(db, item.id, d.rev);
  assert.equal(afterSpeed(d), cuesNow, 'redo twice brings back the very same cues');
  d = undoEditorDraft(db, item.id, d.rev);
  d = undoEditorDraft(db, item.id, d.rev);
  assert.deepEqual(counts, ['save:3', 'correct:3', 'retime:3', 'split:3', 'reorder:3', 'duplicate:4', 'speed:4', 'take:4'], 'every cue was checked on its word at every step');
  // 10. save (Apply) and reload
  const applied = applyEditorDraft(db, settingsFor(db), item.id, d.rev);
  assert.ok(applied.version);
  const reloaded = getEditorDraft(db, item.id);
  await assertCuesStandOnWords(reloaded.project.package, 'reload');
  assert.deepEqual(reloaded.project.package.editSettings.captions.cues, applied.version.package.editSettings.captions.cues);
});
