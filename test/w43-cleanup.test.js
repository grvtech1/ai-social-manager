import { planStoryJoin } from '../src/content/story-plan.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { recordingVideo, wordsOf } from './editor-ai-pass-helpers.js';
import { runCleanup, undoCleanup } from '../src/content/editor-cleanup.js';
import { withEditSettings } from '../src/media/edit-settings.js';
import { cleanupReport } from '../src/content/cleanup-results.js';
import { commandEditorDraft, getEditorDraft, applyEditorDraft, undoEditorDraft, redoEditorDraft, resetEditorDraft } from '../src/content/edit-drafts.js';
import { createContentItem, addVersion } from '../src/content/store.js';
import { getIdea } from '../src/research/ideas.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { MAX_HISTORY } from '../src/content/edit-history.js';

const clean = f => runCleanup(f.db, f.settings, f.id, getEditorDraft(f.db, f.id).rev);
const change = (f, rev, voiceDb = 2) => commandEditorDraft(f.db, f.id, rev, { type: 'mix.set', voiceDb });
const cursor = f => f.db.get('SELECT cursor FROM edit_drafts WHERE content_id=?', f.id).cursor;
const apply = (f, draft) => applyEditorDraft(f.db, f.settings, f.id, draft.rev);

test('one draft step, only new cuts counted, exact undo keeps earlier changes and cursor', () => {
  const f = recordingVideo();
  const start = change(f, f.draft.rev);
  const before = commandEditorDraft(f.db, f.id, start.rev, { type: 'words.cut', cut: true, takeId: f.takeId,
    ranges: [{ firstWord: f.words.findIndex(w => w.text === 'umm'), lastWord: f.words.findIndex(w => w.text === 'umm') }] });
  const n = cursor(f);
  const jobs = f.db.all('SELECT id FROM jobs');
  const { draft, summary } = clean(f);
  assert.equal(cursor(f), n + 1);
  assert.equal(draft.history.at(-1).kind, 'cleanup');
  assert.equal(summary.wordsCut, 1);
  assert.deepEqual(summary, { wordsCut: 1, pausesShortened: 0, partsLevelled: 0, captionsOn: false });
  assert.equal('levelVoice' in draft.project.package.editSettings.mix, false);
  assert.deepEqual(draft.history.at(-1).summary, summary);
  assert.deepEqual(draft.history.at(-1).commandKinds, ['words.cut']);
  assert.throws(() => clean(f), { status: 409 });
  assert.throws(() => undoCleanup(f.db, f.id, before.rev), { status: 409 });
  const restored = undoCleanup(f.db, f.id, draft.rev);
  assert.equal(restored.mode, 'undo');
  assert.deepEqual(restored.draft.project, before.project);
  assert.equal(cursor(f), n);
  assert.deepEqual(f.db.all('SELECT id FROM jobs'), jobs);
  assert.throws(() => undoCleanup(f.db, f.id, restored.draft.rev), { status: 409 });
});

test('newer edits, stale revisions and unrelated videos are refused without mutations', () => {
  const f = recordingVideo();
  assert.throws(() => runCleanup(f.db, f.settings, f.id, 7), { status: 409 });
  const { draft } = clean(f);
  const later = change(f, draft.rev);
  assert.throws(() => undoCleanup(f.db, f.id, later.rev), /later|newer/i);
  assert.deepEqual(getEditorDraft(f.db, f.id), later);
  const idea = getIdea('counter-arguments');
  const item = createContentItem(f.db, { title: idea.title, series: idea.series, pillar: idea.pillar });
  addVersion(f.db, item.id, packageFromIdea(idea, f.settings), { createdBy: 'template' });
  assert.throws(() => runCleanup(f.db, f.settings, item.id, 0), { status: 409 });
});

for (const result of ['kept', 'changed', 'undone', 'branched', 'redo', 'reset']) {
  test('apply outcome, counts only, once: ' + result, () => {
    const f = recordingVideo();
    let { draft } = clean(f);
    if (['undone', 'branched', 'redo'].includes(result)) draft = undoEditorDraft(f.db, f.id, draft.rev);
    if (['changed', 'branched'].includes(result)) draft = change(f, draft.rev);
    if (result === 'redo') draft = redoEditorDraft(f.db, f.id, draft.rev);
    if (result === 'reset') draft = resetEditorDraft(f.db, f.id, draft.rev);
    assert.equal(cleanupReport(f.db).total, Number(['undone', 'branched', 'reset'].includes(result)));
    assert.throws(() => apply(f, { rev: draft.rev - 1 }), { status: 409 });
    assert.equal(cleanupReport(f.db).total, Number(['undone', 'branched', 'reset'].includes(result)));
    const saved = apply(f, draft);
    apply(f, saved.draft);
    const expected = ({ branched: 'undone', redo: 'kept', reset: 'undone' })[result] ?? result;
    const counts = { kept: 0, changed: 0, undone: 0, [expected]: 1 };
    assert.deepEqual(cleanupReport(f.db), { ...counts, total: 1, keptPct: counts.kept * 100 });
    const details = f.db.all("SELECT details_json FROM audit_log WHERE action='editor.cleanup.applied'");
    assert.deepEqual(details.map(r => JSON.parse(r.details_json)), [counts]);
  });
}

test('full history cannot lose an earlier step and an expired cleanup is never partially undone', () => {
  const f = recordingVideo();
  let { draft } = clean(f);
  for (let i = 0; i < MAX_HISTORY; i++) draft = change(f, draft.rev, i % 2 ? 2 : 3);
  assert.throws(() => undoCleanup(f.db, f.id, draft.rev), /too old/);
  assert.throws(() => clean(f), { status: 409 });
  assert.deepEqual(getEditorDraft(f.db, f.id), draft);
  apply(f, draft);
  assert.equal(cleanupReport(f.db).changed, 1);
});
test('no edit loss at the history limit even on the very first cleanup', () => {
  const f = recordingVideo();
  let draft = f.draft;
  for (let i = 0; i < MAX_HISTORY; i++) draft = change(f, draft.rev, i % 2 ? 2 : 3);
  assert.throws(() => clean(f), /Apply your changes first/);
  assert.deepEqual(getEditorDraft(f.db, f.id), draft);
});

test('keep custom sound balance, current caption style and shorter pause choices through cleanup', () => {
  const f = recordingVideo();
  const a = commandEditorDraft(f.db, f.id, f.draft.rev, { type: 'captions.set', style: 'kinetic', highlightStyle: 'none' });
  const b = commandEditorDraft(f.db, f.id, a.rev, { type: 'pauses.set', face: 0.7, broll: 1.4 });
  commandEditorDraft(f.db, f.id, b.rev, { type: 'mix.set', voiceDb: 2, musicDb: -3, sfxDb: -6 });
  const pkg = clean(f).draft.project.package;
  assert.deepEqual(pkg.editSettings.captions, { style: 'kinetic', highlightStyle: 'none' });
  assert.deepEqual(pkg.takePlan.pauseScales, { face: 0.7, broll: 1.4 });
  assert.deepEqual(pkg.editSettings.mix, { voiceDb: 2, musicDb: -3, sfxDb: -6 });
});
test('undo then reset still records the undone decision on Apply', () => {
  const f = recordingVideo();
  const { draft } = clean(f);
  const restored = undoCleanup(f.db, f.id, draft.rev).draft;
  apply(f, resetEditorDraft(f.db, f.id, restored.rev));
  assert.equal(cleanupReport(f.db).undone, 1);
});

test('an explicit cleanup honours existing script spelling and cannot silently skip voice processing', () => {
  const f = recordingVideo();
  const settings = { ...f.settings, production: { ...f.settings.production, cleanup: { enabled: false } } };
  const { draft } = runCleanup(f.db, settings, f.id, f.draft.rev);
  assert.equal(withEditSettings(settings, draft.project.package).production.cleanup.enabled, true);
  assert.equal(settings.production.cleanup.enabled, false);
  assert.deepEqual(draft.project.package.scenes, f.draft.project.package.scenes);
  assert.deepEqual(undoCleanup(f.db, f.id, draft.rev).draft.project, f.draft.project);
});

const cleanWords = () => wordsOf([['One two three four.', 0.44], ['Five six seven eight.', 1.2], ['Nine ten eleven twelve.', 0.2]]);
const emptySummary = { wordsCut: 0, pausesShortened: 0, partsLevelled: 0, captionsOn: false };

test('already handled means no new overrides, revision, history, audit marker or kept decision', () => {
  const f = recordingVideo(cleanWords());
  const audit = () => f.db.get('SELECT count(*) AS n FROM audit_log').n;
  const n = audit();
  const result = clean(f);
  assert.equal(result.unchanged, true);
  assert.deepEqual(result.summary, emptySummary);
  assert.deepEqual(result.draft, f.draft);
  assert.equal(audit(), n);
  apply(f, result.draft);
  assert.deepEqual(cleanupReport(f.db), { total: 0, kept: 0, changed: 0, undone: 0, keptPct: null });
});

test('only the extra pause between 0.36 and 0.504 seconds in the split layout counts at scale 1.4', () => {
  const f = recordingVideo(cleanWords());
  commandEditorDraft(f.db, f.id, f.draft.rev, { type: 'pauses.set', broll: 1.4 });
  const { draft, summary } = clean(f);
  assert.deepEqual(summary, { ...emptySummary, pausesShortened: 1 });
  assert.deepEqual(draft.history.at(-1).commandKinds, ['pauses.set']);
  assert.equal(draft.project.package.takePlan.pauseScales.broll, 1);
});

test('an undo survives closing without Apply, redo clears it, Apply counts it exactly once', () => {
  const f = recordingVideo();
  const undo = undoCleanup(f.db, f.id, clean(f).draft.rev).draft;
  const expected = { total: 1, kept: 0, changed: 0, undone: 1, keptPct: 0 };
  assert.deepEqual(cleanupReport(f.db), expected);
  const redo = redoEditorDraft(f.db, f.id, undo.rev);
  assert.equal(cleanupReport(f.db).total, 0);
  apply(f, undoCleanup(f.db, f.id, redo.rev).draft);
  assert.deepEqual(cleanupReport(f.db), expected);
});

async function effect(f, pkg) {
  const levels = new Float64Array(7000).fill(-70);
  for (const w of f.words) levels.fill(-20, Math.round(w.start * 100), Math.round(w.end * 100));
  const { edit } = await planStoryJoin({ db: f.db, settings: f.settings, pkg,
    takeRows: { [f.takeId]: { id: f.takeId, meta: {} } }, transcriptOf: () => ({ words: f.words }),
    levelsOf: async () => levels, shiftOf: async () => 0 });
  return { edit, production: withEditSettings(f.settings, pkg).production };
}

for (const mode of ['nothing', 'words', 'voice', 'pauses']) {
  test('summary matches actual join and render changes for ' + mode, async () => {
    const f = recordingVideo(mode === 'words' ? undefined : cleanWords());
    if (mode === 'voice') f.settings = { ...f.settings, production: { ...f.settings.production, cleanup: { enabled: false } } };
    if (mode === 'pauses') commandEditorDraft(f.db, f.id, f.draft.rev, { type: 'pauses.set', broll: 1.4 });
    const before = await effect(f, getEditorDraft(f.db, f.id).project.package);
    const { draft, summary } = clean(f);
    const after = await effect(f, draft.project.package);
    const changed = Object.values(summary).some(Boolean);
    assert.equal(changed, mode !== 'nothing');
    if (changed) assert.notDeepEqual(after, before);
    else assert.deepEqual(after, before);
    assert.equal(Boolean(draft.project.package.editSettings?.mix?.levelVoice), mode === 'voice');
  });
}
