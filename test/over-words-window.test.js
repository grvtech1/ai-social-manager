// "Preview this section" with his files over his words (src/content/editor-window-preview.js): the section shows what the
// draft has now, a clip that began before the section goes on in it, and a change of the file makes a new preview. The plan
// and the render are stubs here; real frames of a section are in over-words-render.test.js.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { newId, nowIso } from '../src/core/util.js';
import { getEditorDraft } from '../src/content/edit-drafts.js';
import { renderEditorWindowPreview, windowRequest } from '../src/content/editor-window-preview.js';
import { addVersion, currentVersion } from '../src/content/store.js';
import { handEdit, windowFixture } from './editor-window-fixture.js';
import { addFile, over } from './over-words-fixture.js';

const FROM = 3.5;
const LENGTH = 10; // the section: frames 90 to 360 of the video, take A's file from 5 s, then take B's from 1 s
const insert = (takeId, from, to, file) => ({ takeId, fromWord: Math.round(from * 2), toWord: Math.round(to * 2), from, to, look: 'file', by: 'owner', file });

/** The hand-made plan with its cut geometry. */
function planned(f) {
  const edit = handEdit(f.takeA, f.takeB);
  const segments = edit.segments.map((s) => ({ ...s, wordsIn: s.in + 0.03, wordsOut: s.out - 0.1 }));
  const shifts = { [f.takeA]: 0, [f.takeB]: 0 };
  return { story: { pieces: [] }, edit, shifts, geometry: { segments, speed: edit.speed, shifts } };
}

/** A recording of two takes with `inserts(f)` in its draft; the files of the made-up library come with it. */
function fixture(inserts = () => []) {
  const f = windowFixture();
  addFile(f.db, null, 'ast_long', 'screen_recording', { seconds: 30 });
  addFile(f.db, null, 'ast_pic', 'screenshot');
  const list = inserts(f);
  if (list.length) {
    const { package: pkg } = currentVersion(f.db, f.item.id);
    addVersion(f.db, f.item.id, { ...pkg, editSettings: { ...pkg.editSettings, inserts: list } }, { createdBy: 'test' });
    f.db.run('DELETE FROM edit_drafts WHERE content_id = ?', f.item.id);
    f.rev = getEditorDraft(f.db, f.item.id).rev;
  }
  return f;
}

/** Makes the section with stubs; returns what the render was given. */
async function section(f) {
  const given = [];
  const deps = {
    plan: async () => planned(f),
    match: async () => ({ nudged: { gain: 1, du: 0, dv: 0, db: 0 } }),
    join: async (args) => { fs.writeFileSync(args.out, 'window join'); return { file: args.out, seconds: 5, matched: {}, batches: 1 }; },
    render: async (args) => {
      given.push(args);
      const renderId = newId('rnd');
      const dir = path.join(paths.media, args.contentId, renderId);
      fs.mkdirSync(dir, { recursive: true });
      const video = path.join(dir, 'final.mp4');
      fs.writeFileSync(video, 'preview');
      f.db.run("INSERT INTO renders (id, content_id, version_id, status, dir, video_path, duration_s, created_at) VALUES (?, ?, 'ver_stub', 'range_preview', ?, ?, 5, ?)", renderId, args.contentId, dir, video, nowIso());
      return { renderId, reused: false, durationSeconds: 5 };
    },
  };
  const made = await renderEditorWindowPreview({ db: f.db, secrets: null, settings: f.settings, contentId: f.item.id, rev: f.rev, from: FROM, length: LENGTH, deps });
  return { made, given: given[0] ?? null };
}
const key = (f) => windowRequest(f.db, f.settings, f.item.id, { rev: f.rev, from: FROM, length: LENGTH }).requestKey;

test('only the files whose words are in the section go into it, whatever the switch of the text cards says', async () => {
  const f = fixture((x) => [insert(x.takeA, 6, 7, over('ast_pic')), insert(x.takeB, 2, 3, over('ast_long', { start: 4, place: 'above' })), insert(x.takeA, 14, 15, over('ast_pic')), insert(x.takeB, 8, 9, over('ast_pic'))]);
  assert.equal(f.settings.production.editorCards, false);
  const all = getEditorDraft(f.db, f.item.id).project.package.editSettings.inserts;
  const { given } = await section(f);
  assert.deepEqual(given.packageHint.editSettings.inserts, [all[0], all[1]], 'as they are saved');
  assert.equal(given.sceneRange.startsAt, 3, 'the render knows where in the video the section starts, so its first second is not kept free');
});

test('a clip that began before the section goes on in it where it is by then', async () => {
  // words 2 to 7 s of take A: 2 to 3.5 s are in the hook (45 frames), 5 to 7 s in the section
  const f = fixture((x) => [insert(x.takeA, 2, 7, over('ast_long', { start: 1.5 }))]);
  const { given } = await section(f);
  assert.deepEqual(given.packageHint.editSettings.inserts.map((i) => i.file), [{ assetId: 'ast_long', start: 3, place: 'full' }]);
  assert.equal(getEditorDraft(f.db, f.item.id).project.package.editSettings.inserts[0].file.start, 1.5, 'the draft is not touched');
});

test('a picture above him that the section shows only a part of: how long it stands in all goes with it, for a tall one moves by that', async () => {
  // words 2 to 7 s of take A: 45 frames in the hook, 60 in the section; words 6 to 7 s stand in it whole
  const f = fixture((x) => [insert(x.takeA, 2, 7, over('ast_pic', { place: 'above' }))]);
  const { given } = await section(f);
  assert.deepEqual(given.packageHint.editSettings.inserts.map((i) => i.file), [{ assetId: 'ast_pic', start: 1.5, place: 'above', of: 105 }]);
  const whole = await section(fixture((x) => [insert(x.takeA, 6, 7, over('ast_pic', { place: 'above' }))]));
  assert.deepEqual(whole.given.packageHint.editSettings.inserts.map((i) => i.file), [{ assetId: 'ast_pic', start: 0, place: 'above' }]);
});

test('the section is made again when what stands over his words changes, and only then', async () => {
  const f = fixture((x) => [insert(x.takeA, 6, 7, over('ast_pic'))]);
  const before = key(f);
  assert.equal(key(f), before);
  const first = await section(f);
  assert.equal((await section(f)).made.reused, true, 'the same draft: the kept one');
  f.db.run("UPDATE assets SET sha256 = 'sha-new-picture' WHERE id = 'ast_pic'");
  assert.notEqual(key(f), before);
  const again = await section(f);
  assert.equal(again.made.reused, false);
  assert.notEqual(again.made.key, first.made.key);
});

test('a video without his files over his words: the render is given what it was always given', async () => {
  const { given } = await section(fixture());
  assert.equal('startsAt' in given.sceneRange, false);
  assert.equal('inserts' in (given.packageHint.editSettings ?? {}), false);
});
