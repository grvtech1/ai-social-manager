// Nothing in his recording is uncuttable but the last sentence of the video: the commands of the Edit screen, his saved draft, the version made from it, the
// plan of the joined video and the quality checks, with the app's own functions. A video from a script keeps every point it has. Made-up sentences only.
import { freshDb, settingsFor } from './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { forScreen } from '../src/content/caption-anchor-context.js';
import { applyEditorDraft, commandEditorDraft, commandsEditorDraft, getEditorDraft, undoEditorDraft } from '../src/content/edit-drafts.js';
import { applyEditorCommand } from '../src/content/edit-project.js';
import { windowRequest } from '../src/content/editor-window-preview.js';
import { overChoices } from '../src/content/over-files.js';
import { PLACE_WORDS } from '../src/content/over-words.js';
import { validatePackage } from '../src/content/package-schema.js';
import { createRecording, startRecordingEdit } from '../src/content/recording-start.js';
import { currentVersion } from '../src/content/store.js';
import { planStoryJoin } from '../src/content/story-plan.js';
import { takesOf } from '../src/content/takes-job.js';
import { savedTranscript } from '../src/media/transcript.js';
import { contentChecks } from '../src/qc/checks.js';
import { recordingChecks } from '../src/qc/recording-facts.js';
import { addTake, madeSentences } from './first-edit-db-helpers.js';
import { baseProject } from './edit-diff-helpers.js';
import { addFile, over } from './over-words-fixture.js';
import { shape } from './recording-points-helpers.js';
import { scanOf } from './room-fixture.js';

const KEEP = { use: true, reason: null, sameAs: null };
/** His recording in a database, with its first edit made: five takes, each a point of two sentences. */
function recorded() {
  const db = freshDb();
  const settings = settingsFor(db, { aiEdit: { firstEdit: 'all' } });
  const { contentId: id } = createRecording(db, settings, { title: 'Water your plants', language: 'en' });
  const said = madeSentences(10, 7, 18);
  for (let i = 0; i < 5; i += 1) addTake(db, id, said.slice(2 * i, 2 * i + 2));
  startRecordingEdit(db, id, () => {}, { answer: said.map(() => KEEP) });
  const draft = () => getEditorDraft(db, id);
  const send = (command) => commandEditorDraft(db, id, draft().rev, command);
  const cut = (...lineIds) => send({ type: 'lines.decision', lineIds, decision: 'drop' });
  return { db, settings, id, said, draft, send, cut, version: () => currentVersion(db, id), save: () => applyEditorDraft(db, settings, id, draft().rev) };
}
const status = (pkg) => pkg.takePlan.lines.map((l) => l.status);
const refusal = (run) => { try { run(); } catch (err) { return { status: err.status, message: err.message, details: err.details }; } return null; };

test('the only sentence of a point: cut in his draft, one Undo brings it back', () => {
  const v = recorded();
  const before = v.draft().project.package;
  assert.deepEqual(shape(before), ['hook hook: in in', 'p1 explanation: in in', 'p2 explanation: in in', 'p3 explanation: in in', 'p4 takeaway: in in']);
  v.send({ type: 'line.decision', lineId: 'p2:1', decision: 'drop' });
  const gone = v.send({ type: 'line.decision', lineId: 'p2:2', decision: 'drop' });
  assert.deepEqual(shape(gone.project.package)[2], 'p2 explanation: out out');
  const back = undoEditorDraft(v.db, v.id, gone.rev);
  assert.deepEqual(shape(back.project.package)[2], 'p2 explanation: out in');
});

test('the last sentence of the video stays, with one plain sentence; a change that would take it is not made at all', () => {
  const v = recorded();
  const all = v.draft().project.package.takePlan.lines.map((l) => l.id);
  assert.deepEqual(refusal(() => v.cut(...all)), { status: 422, message: 'This is the last sentence of your video.', details: { rule: 'lastSentence' } });
  assert.ok(status(v.draft().project.package).every((s) => s === 'kept'), 'nothing half cut');
  v.cut(...all.slice(1));
  assert.equal(refusal(() => v.send({ type: 'line.decision', lineId: all[0], decision: 'drop' })).message, 'This is the last sentence of your video.');
  const batch = refusal(() => commandsEditorDraft(v.db, v.id, { commands: [{ type: 'words.cut', takeId: v.draft().project.package.takePlan.lines[0].takeId, ranges: [{ firstWord: 0, lastWord: 1 }], cut: true }, { type: 'line.decision', lineId: all[0], decision: 'drop' }], by: 'owner', expectedRev: v.draft().rev }));
  assert.equal(batch.details.cause.rule, 'lastSentence');
  assert.equal(v.draft().project.package.takePlan.wordCuts, undefined);
});

test('a video from a script keeps every point: a short sentence, and what the page needs to offer the script', () => {
  const project = baseProject();
  const drop = (command) => refusal(() => applyEditorCommand(project, { decision: 'drop', ...command }));
  const said = { status: 422, message: 'This is the only sentence of point 2 of your script.', details: { rule: 'onlyOfPoint', point: 2 } };
  assert.deepEqual(drop({ type: 'lines.decision', lineIds: ['s2:1', 's2:2'] }), said);
  const one = applyEditorCommand(project, { type: 'line.decision', lineId: 's2:1', decision: 'drop' }).project;
  assert.deepEqual(refusal(() => applyEditorCommand(one, { type: 'line.decision', lineId: 's2:2', decision: 'drop' })), said);
});

test('saved: the version has no point without a sentence, and the sentence can still be put back at its place in the text', () => {
  const v = recorded();
  v.cut('p2:1', 'p2:2');
  const text = v.draft().project.package.takePlan.lines.map((l) => l.text);
  const { version } = v.save();
  assert.deepEqual(shape(version.package), ['hook hook: in in', 'p1 explanation: in in out out', 'p3 explanation: in in', 'p4 takeaway: in in']);
  assert.deepEqual(version.package.takePlan.lines.map((l) => l.text), text);
  assert.deepEqual(shape(v.draft().project.package), shape(version.package), 'his draft goes on from there');
  const back = v.send({ type: 'line.decision', lineId: 'p1:3', decision: null }).project.package;
  assert.deepEqual(status(back), ['kept', 'kept', 'kept', 'kept', 'kept', 'dropped', 'kept', 'kept', 'kept', 'kept']);
  assert.deepEqual(back.takePlan.lines.map((l) => l.text), text);
});

test('the preview of a section is made from the same points as the video', () => {
  const v = recorded();
  v.cut('hook:1', 'hook:2', 'p3:1', 'p3:2');
  const { pkg } = windowRequest(v.db, v.settings, v.id, { rev: v.draft().rev, from: 0, length: 8 });
  assert.deepEqual(shape(pkg), ['p1 hook: out out in in', 'p2 explanation: in in out out', 'p4 takeaway: in in']);
});

test('what stands in the picture is read from the video as it will be: the point that opens it now has no split picture', () => {
  const v = recorded();
  const words = { takeId: v.draft().project.package.takePlan.lines[2].takeId, fromWord: 20, toWord: 25 };
  v.db.run("UPDATE edit_drafts SET project_json = json_set(project_json, '$.package.scenes[1].layout', 'split')");
  v.db.run("UPDATE assets SET meta_json = json_set(meta_json, '$.takeFace', json(?)) WHERE kind = 'take_video'", JSON.stringify(scanOf({ hair: 330, face: 578, seconds: 60 })));
  addFile(v.db, null, 'ast_pic', 'screenshot');
  const taken = () => overChoices(v.db, v.settings, v.id, { words }, (file) => file).taken;
  const put = () => v.send({ type: 'insert.set', ...words, look: 'file', file: over('ast_pic', { place: 'print' }) });
  assert.equal(taken(), PLACE_WORDS.split);
  assert.equal(refusal(put).message, PLACE_WORDS.split);
  v.cut('hook:1', 'hook:2');
  assert.equal(taken(), null);
  assert.equal(put().insertNotes, undefined, 'nothing keeps his print out of the video');
  const seen = () => { const { hisPlace, captionFace } = forScreen(v.db, v.id, v.draft()); return { hisPlace, captionFace }; };
  const before = seen();
  assert.equal(before.hisPlace.measured, true);
  v.save();
  assert.deepEqual(before, seen(), 'and the player has him where the saved video has him');
});

/** 10 ms levels: his voice on each word, the room between them. */
function levelsOf(words) {
  const levels = new Float64Array(6500).fill(-60);
  for (const w of words) levels.fill(-20, Math.round(w.start * 100), Math.round(w.end * 100));
  return levels;
}

test('cut down to two sentences, and to one: the version is saved, the video can be planned, and no check says something about it that he cannot mend', async () => {
  for (const stays of [['hook:2', 'p3:1'], ['p3:1']]) {
    const v = recorded();
    v.cut(...v.draft().project.package.takePlan.lines.map((l) => l.id).filter((id) => !stays.includes(id)));
    const { version } = v.save();
    assert.equal(version.package.scenes.length, stays.length);
    const takeRows = Object.fromEntries(takesOf(v.db, v.id).map((t) => [t.id, t]));
    const byPath = new Map(Object.values(takeRows).map((t) => [t.path, savedTranscript(t).words]));
    const { story, edit } = await planStoryJoin({ db: v.db, settings: v.settings, pkg: version.package, takeRows, transcriptOf: savedTranscript, levelsOf: async (path) => levelsOf(byPath.get(path)), shiftOf: async () => 0 });
    assert.equal(story.lines.filter((l) => l.status === 'kept').length, stays.length);
    assert.equal(edit.markers.length, stays.length - 1);
    assert.ok(edit.seconds > 5, `${edit.seconds} s`);
    const failed = (pkg) => recordingChecks(v.db, v.id, pkg, contentChecks(pkg, { settings: v.settings })).filter((c) => c.status === 'fail').map((c) => c.id);
    assert.deepEqual(failed(version.package), failed(recorded().version().package), 'the same as for the whole recording');
  }
});

test('a long talk cut to one sentence: one point holds all the text that can come back', () => {
  const v = recorded();
  const { package: pkg } = v.version();
  const long = (s) => Array.from({ length: 80 }, (_, i) => `word${i}`).join(' ').concat(` ${s.id}.`);
  const many = { ...pkg, scenes: pkg.scenes.map((s) => ({ ...s, narration: `${long(s)} ${long(s)} ${long(s)}`, delivery: undefined })) };
  assert.equal(validatePackage(many).ok, true, 'as today: a point of a long recording');
  const whole = { ...pkg, scenes: [{ ...pkg.scenes[0], delivery: undefined, narration: Array.from({ length: 10 }, () => many.scenes[1].narration).join(' ').slice(0, 16000) }] };
  assert.equal(validatePackage({ ...whole, takePlan: undefined }).ok, true, JSON.stringify(validatePackage({ ...whole, takePlan: undefined }).issues));
  const script = { ...whole, takePlan: undefined, generation: { ...pkg.generation, method: 'ai', provider: 'gemini' } };
  assert.deepEqual(validatePackage(script).issues.map((i) => i.path), ['scenes', 'scenes.0.narration'], 'a video from a script keeps three points and short ones');
});
