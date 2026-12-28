// A word he only spells right does not join his takes again (src/content/respelled-clip.js); a mark or a capital changes only the caption. Made-up sentences.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { parseJson } from '../src/core/util.js';
import { applyEditorDraft, commandEditorDraft, getEditorDraft, resetEditorDraft } from '../src/content/edit-drafts.js';
import { planStoryJoin } from '../src/content/story-plan.js';
import { currentVersion } from '../src/content/store.js';
import { savedTranscript } from '../src/media/transcript.js';
import { madeAsset } from './joined-clip-helpers.js';
import { recordingVideo } from './heard-words-helpers.js';

const SAYS = ['kal nimbora se bana hai bhai', 'dukaan ka hisaab ab seedha hai', 'agle hafte phir milenge dosto', 'grahak ko paisa wapas turant milta hai'];

async function joinOf(v, pkg) {
  const takeRows = Object.fromEntries(v.db.all("SELECT * FROM assets WHERE kind = 'take_video'").map((a) => [a.id, { ...a, meta: parseJson(a.meta_json, {}) }]));
  const { edit } = await planStoryJoin({ db: v.db, settings: v.settings, pkg, takeRows, transcriptOf: savedTranscript, levelsOf: async () => new Float64Array(6000).fill(-20), shiftOf: async () => 0 });
  return { words: edit.words.map(({ text, start, end }) => ({ text, start, end })), lines: edit.lines, segments: edit.segments };
}

/** The made-up recording with its takes joined into a clip; save(part, text): one caption changed and saved. */
async function joinedVideo() {
  const v = recordingVideo(SAYS);
  const version = currentVersion(v.db, v.contentId);
  const { words, lines, segments } = await joinOf(v, version.package);
  fs.mkdirSync(paths.uploads, { recursive: true });
  const file = path.join(paths.uploads, 'made-up-clip.mp4');
  fs.writeFileSync(file, 'made up');
  madeAsset(v.db, v.contentId, 'ast_clip', 'presenter_video', { file, meta: { editorVersionId: version.id, transcript: { source: 'x', method: 'asr', words }, joinedFrom: { engine: 'lines', segments, lines, shifts: {} } } });
  v.db.run('UPDATE content_versions SET package_json = ? WHERE id = ?', JSON.stringify({ ...version.package, presenter: { ...version.package.presenter, mode: 'camera', assetId: 'ast_clip' } }), version.id);
  v.db.run('DELETE FROM jobs');
  resetEditorDraft(v.db, v.contentId, getEditorDraft(v.db, v.contentId).rev);
  const save = (part, text) => {
    const draft = getEditorDraft(v.db, v.contentId);
    const lineId = draft.project.package.takePlan.lines.find((l) => l.text.includes(part)).id;
    applyEditorDraft(v.db, v.settings, v.contentId, commandEditorDraft(v.db, v.contentId, draft.rev, { type: 'caption.line', lineId, text }).rev);
    return currentVersion(v.db, v.contentId);
  };
  return { ...v, before: version, save, jobs: () => v.db.all('SELECT type FROM jobs').map((j) => j.type) };
}

test('a spelling he puts right goes on with the clip he has, written the new way', async () => {
  const v = await joinedVideo();
  const { package: pkg } = v.save('nimbora', 'kal Nimbura se bana hai bhai.');
  assert.ok(!v.jobs().includes('takes.join'), v.jobs().join());
  const clip = v.db.get('SELECT * FROM assets WHERE id = ?', pkg.presenter.assetId);
  const meta = parseJson(clip.meta_json, {});
  const again = await joinOf(v, pkg);
  assert.deepEqual([meta.joinedFrom.lines, meta.transcript.words], [again.lines, again.words], 'as the join would have written it');
  assert.match(meta.joinedFrom.lines[0].text, /Nimbura/);
  assert.equal(meta.editorVersionId, undefined);
  assert.equal(fs.readFileSync(clip.path, 'utf8'), 'made up');
  const old = v.db.get("SELECT * FROM assets WHERE id = 'ast_clip'");
  assert.match(parseJson(old.meta_json, {}).joinedFrom.lines[0].text, /nimbora/, 'the older version keeps its own');
  assert.notEqual(old.path, clip.path);
});

test('a mark or a capital is the caption alone: the script and the clip stay', async () => {
  for (const text of ['kal nimbora se bana hai bhai!', 'Kal nimbora se bana hai bhai.']) {
    const v = await joinedVideo();
    const { package: pkg } = v.save('nimbora', text);
    assert.ok(!v.jobs().includes('takes.join'), text);
    assert.equal(pkg.presenter.assetId, 'ast_clip');
    assert.deepEqual(pkg.takePlan, v.before.package.takePlan);
    assert.deepEqual(pkg.editSettings.captions.lines.map((l) => l.text), [text]);
  }
});

test('without the file of the clip the takes are joined again', async () => {
  const v = await joinedVideo();
  fs.rmSync(path.join(paths.uploads, 'made-up-clip.mp4'));
  v.save('nimbora', 'kal Nimbura se bana hai bhai.');
  assert.ok(v.jobs().includes('takes.join'), v.jobs().join());
});

const uploads = () => fs.readdirSync(paths.uploads).sort();

test('a link that fails joins the takes again', async (t) => {
  const v = await joinedVideo();
  t.mock.method(fs, 'linkSync', () => { throw new Error('EXDEV: no links here'); });
  v.save('nimbora', 'kal Nimbura se bana hai bhai.');
  assert.ok(v.jobs().includes('takes.join'), v.jobs().join());
});

test('a save that fails leaves no file behind', async () => {
  const v = await joinedVideo();
  const before = uploads();
  v.db.run("CREATE TRIGGER no_version BEFORE INSERT ON content_versions BEGIN SELECT RAISE(ABORT, 'made up'); END");
  assert.throws(() => v.save('nimbora', 'kal Nimbura se bana hai bhai.'), /made up/);
  assert.deepEqual(uploads(), before);
});

test('a second spelling goes on with the clip that was carried over', async () => {
  const v = await joinedVideo();
  const first = v.save('nimbora', 'kal Nimbura se bana hai bhai.').package.presenter.assetId;
  v.db.run('DELETE FROM jobs');
  const { package: pkg } = v.save('hisaab', 'dukaan ka hisab ab sidha hai.');
  assert.ok(!v.jobs().includes('takes.join'), v.jobs().join());
  assert.notEqual(pkg.presenter.assetId, first);
  const { joinedFrom } = parseJson(v.db.get('SELECT meta_json FROM assets WHERE id = ?', pkg.presenter.assetId).meta_json, {});
  assert.deepEqual(joinedFrom.lines.map((l) => l.text), pkg.takePlan.lines.map((l) => l.text));
});
