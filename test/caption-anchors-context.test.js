// Slice 4: where the anchored captions meet the app: the draft's save of a hand-made list, Apply, the editor's caption list
// and the render's caption package (src/content/caption-anchor-context.js).
import './helpers.js';
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { addVersion, createContentItem, currentVersion } from '../src/content/store.js';
import { applyEditorDraft, commandEditorDraft, getEditorDraft } from '../src/content/edit-drafts.js';
import { editorCaptions } from '../src/content/editor-preview.js';
import { captionClipOf, projectedCaptionPackage, withAnchoredLegacyCues } from '../src/content/caption-anchor-context.js';
import { nowIso } from '../src/core/util.js';
import { TAKE, SECONDS, WORDS, FRAME, joinedMeta, makePackage, openDb, planJoin, wordIndex, wordPlaces } from './caption-anchors-helpers.js';

before(() => openDb('caption-anchors-context'));

function asset(db, id, contentId, kind, meta) {
  db.run('INSERT INTO assets (id,kind,path,original_name,sha256,origin,usage_rights,content_id,created_at,meta_json) VALUES (?,?,?,?,?,?,?,?,?,?)', id, kind, `${id}.mp4`, `${id}.mp4`, `hash-${id}`, 'user_upload', 'owned', contentId, nowIso(), JSON.stringify(meta));
}

/** A video whose current version is the synthetic recording joined into 'ast_joined', with the take's saved words. */
async function fixture(change = (pkg) => pkg) {
  const db = freshDb('caption-anchors-context');
  settingsFor(db);
  const item = createContentItem(db, { title: 'Anchors', series: 'ai-in-30', pillar: 'tutorial' });
  const pkg = change({ ...makePackage(), presenter: { mode: 'camera', assetId: 'ast_joined', focusY: 0.4 } });
  const plan = await planJoin(pkg);
  asset(db, 'ast_joined', item.id, 'presenter_video', joinedMeta(plan));
  asset(db, TAKE, item.id, 'take_video', { takeLook: { seconds: SECONDS }, transcript: { source: 'fixture', method: 'manual', clock: 'file', words: WORDS } });
  addVersion(db, item.id, pkg, { createdBy: 'test' });
  return { db, item, plan, version: currentVersion(db, item.id) };
}
const cueOn = (plan, a, b, text, lead = 0, lag = 0) => ({ start: wordPlaces(plan, wordIndex(a))[0].start + lead, end: wordPlaces(plan, wordIndex(b))[0].end + lag, text });
const handMade = (plan) => [cueOn(plan, 'Water', 'root', 'Water reaches every hungry root'), cueOn(plan, 'OpenAI', 'model', 'OpenAI released another model', -0.15, 0.25)];

test('a clip made by the join gives its geometry and lines; a clip without them gives none', async () => {
  const { db } = await fixture();
  const row = db.get("SELECT * FROM assets WHERE id = 'ast_joined'");
  assert.ok(captionClipOf(row));
  assert.equal(captionClipOf({ meta_json: JSON.stringify({ joinedFrom: { segments: [] } }) }), null);
  assert.equal(captionClipOf(null), null);
});

test('saving a hand-made list in the draft ties every caption to its words (the draft changes, no version or job)', async () => {
  const { db, item, plan } = await fixture();
  const draft = commandEditorDraft(db, item.id, getEditorDraft(db, item.id).rev, { type: 'captions.set', cues: handMade(plan) });
  const cues = draft.project.package.editSettings.captions.cues;
  assert.deepEqual(cues.map((c) => c.anchor?.sceneId), ['s2', 's3']);
  assert.deepEqual(cues.map((c) => c.text), ['Water reaches every hungry root', 'OpenAI released another model']);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM content_versions WHERE content_id = ?', item.id).n, 1);
});

test('a draft that already changed the structure saves its captions as sent: they cannot be read off the old picture', async () => {
  const { db, item, plan } = await fixture();
  let draft = commandEditorDraft(db, item.id, getEditorDraft(db, item.id).rev, { type: 'point.move', sceneId: 's3', toIndex: 4 });
  draft = commandEditorDraft(db, item.id, draft.rev, { type: 'captions.set', cues: handMade(plan) });
  assert.ok(draft.project.package.editSettings.captions.cues.every((c) => !c.anchor && !c.id));
  assert.throws(() => commandEditorDraft(db, item.id, draft.rev, { type: 'point.move', sceneId: 's4', toIndex: 1 }), /Reset custom caption timings before changing the point order/);
});

test('Apply anchors old captions that map exactly, and leaves the ones that cannot be mapped as they are', async () => {
  const { db, item, plan, version } = await fixture((pkg) => pkg);
  const gap = wordPlaces(plan, wordIndex('shells'))[0].end + 0.05;
  const legacy = [{ start: gap, end: gap + 0.2, text: 'over nothing' }, ...handMade(plan)].sort((a, b) => a.start - b.start);
  const old = { ...version.package, editSettings: { captions: { cues: legacy } } };
  assert.ok(old.editSettings.captions.cues.every((c) => c.anchor === undefined));
  const out = withAnchoredLegacyCues(db, { ...version, package: old }, old);
  const cues = out.editSettings.captions.cues;
  assert.deepEqual(cues.map((c) => Boolean(c.anchor)), [false, true, true]);
  assert.equal(cues[0].text, 'over nothing');
  assert.strictEqual(withAnchoredLegacyCues(db, version, version.package), version.package, 'no custom captions: the same package');
  assert.ok(item.id);
});

test('GET editor/captions: the cues are placed on the version\'s clip, and the ones to check are listed', async () => {
  const { db, item, plan } = await fixture();
  let draft = commandEditorDraft(db, item.id, getEditorDraft(db, item.id).rev, { type: 'captions.set', cues: handMade(plan) });
  draft = commandEditorDraft(db, item.id, draft.rev, { type: 'words.cut', takeId: TAKE, ranges: [{ firstWord: wordIndex('released'), lastWord: wordIndex('released') }], cut: true });
  applyEditorDraft(db, settingsFor(db), item.id, draft.rev);
  const result = editorCaptions(db, item.id);
  assert.equal(result.source, 'project');
  assert.equal(result.cues.length, 2);
  assert.deepEqual(result.needsReview.map((r) => r.text), ['OpenAI released another model']);
  // the clip is the old one (no join ran): the times are the clip's own, so they are the ones he saw
  assert.ok(Math.abs(result.cues[1].start - handMade(plan)[1].start) <= FRAME);
  assert.deepEqual(Object.keys(result.cues[0]).sort(), ['end', 'id', 'start', 'text']);
});

test('the render\'s caption package: the same package when nothing is anchored; else the cues on the clip actually rendered', async () => {
  const { db, item, plan } = await fixture();
  const plain = { ...makePackage() };
  const asset = db.get("SELECT * FROM assets WHERE id = 'ast_joined'");
  assert.strictEqual(projectedCaptionPackage(plain, asset, 100), plain);
  const draft = commandEditorDraft(db, item.id, getEditorDraft(db, item.id).rev, { type: 'captions.set', cues: handMade(plan) });
  const pkg = draft.project.package;
  const lines = [];
  const out = projectedCaptionPackage(pkg, asset, 100, (m, _a, level) => lines.push([level, m]));
  assert.notStrictEqual(out, pkg);
  assert.equal(pkg.editSettings.captions.cues[0].anchor !== undefined, true, 'the input keeps its anchors');
  assert.ok(out.editSettings.captions.cues.every((c) => !c.anchor));
  assert.ok(Math.abs(out.editSettings.captions.cues[1].start - handMade(plan)[1].start) <= 0.002);
  assert.deepEqual(lines, []);
  const old = projectedCaptionPackage(pkg, { meta_json: '{}' }, 100, (m) => lines.push(m));
  assert.equal(old.editSettings.captions.cues.length, 2, 'a clip without geometry keeps the saved times');
  assert.match(lines[0], /no cut geometry/);
});
