// One truth about a caption's time: what the server hands to a screen is the PROJECTED list (the times the video plays, in
// that order, each cue with its id), never the cache. What the screen sends back is read against that list. While a
// rebuild of the video is still running the times are not known and are not given.
import './helpers.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { addVersion, createContentItem, currentVersion } from '../src/content/store.js';
import { applyEditorDraft, commandEditorDraft, getEditorDraft } from '../src/content/edit-drafts.js';
import { editorCaptions } from '../src/content/editor-preview.js';
import { withShownCaptions } from '../src/content/caption-anchor-context.js';
import { nowIso } from '../src/core/util.js';
import { TAKE, SECONDS, WORDS, joinedMeta, makePackage, openDb, planJoin, wordIndex, wordPlaces } from './caption-anchors-helpers.js';

function asset(db, id, contentId, kind, meta, file = `${id}.mp4`) {
  db.run('INSERT INTO assets (id,kind,path,original_name,sha256,origin,usage_rights,content_id,created_at,meta_json) VALUES (?,?,?,?,?,?,?,?,?,?)', id, kind, file, `${id}.mp4`, `hash-${id}`, 'user_upload', 'owned', contentId, nowIso(), JSON.stringify(meta));
}
before(() => openDb('caption-anchors-shown'));
async function fixture() {
  const db = freshDb('caption-anchors-shown');
  settingsFor(db);
  const item = createContentItem(db, { title: 'Anchors', series: 'ai-in-30', pillar: 'tutorial' });
  const pkg = { ...makePackage(), presenter: { mode: 'camera', assetId: 'ast_joined', focusY: 0.4 } };
  const plan = await planJoin(pkg);
  asset(db, 'ast_joined', item.id, 'presenter_video', joinedMeta(plan));
  asset(db, TAKE, item.id, 'take_video', { takeLook: { seconds: SECONDS }, transcript: { source: 'fixture', method: 'manual', clock: 'file', words: WORDS } });
  addVersion(db, item.id, pkg, { createdBy: 'test' });
  return { db, item, plan };
}
const cueOn = (plan, a, b, text) => ({ start: wordPlaces(plan, wordIndex(a))[0].start, end: wordPlaces(plan, wordIndex(b))[0].end, text });
const handMade = (plan) => [cueOn(plan, 'Water', 'root', 'Water reaches every hungry root'), cueOn(plan, 'OpenAI', 'model', 'OpenAI released another model'), cueOn(plan, 'Gardens', 'always', 'Gardens need patience always')];
const stored = (db, id) => JSON.parse(db.get('SELECT project_json FROM edit_drafts WHERE content_id = ?', id).project_json).package.editSettings.captions.cues;
const screenCues = (db, id) => withShownCaptions(db, id, getEditorDraft(db, id)).project.package.editSettings.captions.cues;
const plainOf = (cues) => cues.map(({ start, end, text }) => ({ start, end, text }));

async function moved() {
  const f = await fixture();
  let draft = commandEditorDraft(f.db, f.item.id, getEditorDraft(f.db, f.item.id).rev, { type: 'captions.set', cues: handMade(f.plan) });
  const before = structuredClone(stored(f.db, f.item.id));
  draft = commandEditorDraft(f.db, f.item.id, draft.rev, { type: 'point.move', sceneId: 's4', toIndex: 1 });
  return { ...f, draft, before };
}

test('the screen is given the shown list, with ids: the same times as the video he is watching, not the cache', async () => {
  const { db, item, before } = await moved();
  const cues = screenCues(db, item.id);
  assert.deepEqual(cues.map((c) => c.id), before.map((c) => c.id));
  const near = (a, b) => Math.abs(a - b) < 0.001;
  assert.ok(cues.every((c, i) => near(c.start, before[i].start) && near(c.end, before[i].end) && c.text === before[i].text), 'the draft moved a point, the video he sees did not change yet');
  assert.ok(cues.every((c) => !('anchor' in c)), 'an anchor never goes to a screen');
});

test('the old screen saves its list with no ids after a reorder and one typo fixed: every caption keeps its words', async () => {
  const { db, item, draft, before } = await moved();
  const sent = plainOf(screenCues(db, item.id)).map((c) => (c.text.startsWith('Gardens') ? { ...c, text: 'Gardens need patience, always' } : c));
  commandEditorDraft(db, item.id, draft.rev, { type: 'captions.set', cues: sent });
  const after = stored(db, item.id);
  assert.deepEqual(after.map((c) => c.anchor.sceneId), before.map((c) => c.anchor.sceneId));
  assert.deepEqual(after.map((c) => [c.anchor.firstWord, c.anchor.lastWord, c.anchor.takeId]), before.map((c) => [c.anchor.firstWord, c.anchor.lastWord, c.anchor.takeId]));
  assert.deepEqual(after.map((c) => c.id), before.map((c) => c.id), 'the cue he was shown is the cue that is kept');
  assert.equal(after[2].text, 'Gardens need patience, always');
  assert.ok(after.every((c) => !c.anchor.review));
});

test('after a reorder a caption he really moved, or a new one, is refused (never guessed): apply the structure first', async () => {
  const { db, item, draft } = await moved();
  const shown = plainOf(screenCues(db, item.id));
  const nudged = shown.map((c, i) => (i === 1 ? { ...c, start: c.start + 0.1 } : c));
  assert.throws(() => commandEditorDraft(db, item.id, draft.rev, { type: 'captions.set', cues: nudged }), /Apply/);
  const extra = [...shown, { start: shown.at(-1).end + 0.5, end: shown.at(-1).end + 1, text: 'one more' }];
  assert.throws(() => commandEditorDraft(db, item.id, draft.rev, { type: 'captions.set', cues: extra }), /Apply/);
  assert.equal(stored(db, item.id).length, 3, 'nothing was written');
});

test('a point duplicated: a style change and the same list sent back are both accepted, and the copies are kept', async () => {
  const f = await fixture();
  let draft = commandEditorDraft(f.db, f.item.id, getEditorDraft(f.db, f.item.id).rev, { type: 'captions.set', cues: handMade(f.plan) });
  draft = commandEditorDraft(f.db, f.item.id, draft.rev, { type: 'point.duplicate', sceneId: 's3' });
  assert.equal(stored(f.db, f.item.id).length, 4);
  draft = commandEditorDraft(f.db, f.item.id, draft.rev, { type: 'captions.set', fontSize: 60 });
  assert.equal(draft.project.package.editSettings.captions.fontSize, 60);
  draft = commandEditorDraft(f.db, f.item.id, draft.rev, { type: 'captions.set', highlightStyle: 'none' });
  const sent = plainOf(screenCues(f.db, f.item.id));
  assert.equal(sent.length, 3, 'the copy has no time in the video he is watching');
  commandEditorDraft(f.db, f.item.id, draft.rev, { type: 'captions.set', cues: sent });
  assert.equal(stored(f.db, f.item.id).length, 4, 'a caption he was never shown is not dropped by his save');
});

test('while the rebuild of the video runs the times are not given, nor a list saved over them; when it is done they follow the new clip', async () => {
  const m = await moved();
  applyEditorDraft(m.db, settingsFor(m.db), m.item.id, m.draft.rev);
  const { db, item } = m;
  const draft = getEditorDraft(db, item.id);
  const view = withShownCaptions(db, item.id, draft);
  assert.equal(view.project.package.editSettings.captions.cues.length, 0, 'no anchored caption has a time yet');
  assert.match(view.captionView.waiting, /rebuilt|worked out/);
  assert.equal(view.captionView.notPlaced.length, 3);
  const listed = editorCaptions(db, item.id);
  assert.equal(listed.cues.length, 0);
  assert.match(listed.waiting, /rebuilt|worked out/);
  assert.throws(() => commandEditorDraft(db, item.id, draft.rev, { type: 'captions.set', cues: [{ start: 1, end: 2, text: 'x' }] }), /rebuilt|worked out/);
  assert.throws(() => commandEditorDraft(db, item.id, draft.rev, { type: 'caption.override', cueIndex: 0, startMs: 1000, endMs: 2500, text: 'x' }), /rebuilt|worked out/, 'a per-caption time edit counts cues of the shown list: none is known now');
  // the join finishes: its clip is the one the caption times are read on
  const version = currentVersion(db, item.id);
  const plan = await planJoin(version.package);
  const file = path.join(os.tmpdir(), `ast_join_${item.id}.mp4`);
  fs.writeFileSync(file, 'x');
  asset(db, 'ast_join2', item.id, 'presenter_video', joinedMeta(plan, { editorVersionId: version.id }), file);
  const done = editorCaptions(db, item.id);
  assert.equal(done.waiting, undefined);
  assert.equal(done.cues.length, 3);
  const order = done.cues.map((c) => c.text);
  assert.deepEqual(order, ['Gardens need patience always', 'Water reaches every hungry root', 'OpenAI released another model'], 'the moved point plays first of the three now');
  assert.ok(done.cues.every((c, i) => i === 0 || c.start >= done.cues[i - 1].end));
  fs.rmSync(file, { force: true });
});
