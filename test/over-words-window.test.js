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
import { overRuns, slideOf } from '../src/media/over-draw.js';
import { holdOf, slideAt } from '../public/v5/features/edit/over.shape.js';
import { slideIn } from '../public/v5/features/edit/over.stage.model.js';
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

/** Makes the section with stubs; returns what the render was given. `early`: his third sentence, to frame 360, ends so many frames before its cut does. */
async function section(f, { from = FROM, length = LENGTH, early = 0 } = {}) {
  const given = [];
  const deps = {
    plan: async () => {
      const { edit, ...rest } = planned(f);
      return { ...rest, edit: { ...edit, lines: edit.lines.map((l) => (l.id === 'ctx:2' ? { ...l, end: l.end - early / 30 } : l)) } };
    },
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
  const made = await renderEditorWindowPreview({ db: f.db, secrets: null, settings: f.settings, contentId: f.item.id, rev: f.rev, from, length, deps });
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
  assert.deepEqual(given.packageHint.editSettings.inserts.map((i) => i.file), [{ assetId: 'ast_pic', start: 1.5, place: 'above', of: 105, before: 45 }]);
  const whole = await section(fixture((x) => [insert(x.takeA, 6, 7, over('ast_pic', { place: 'above' }))]));
  assert.deepEqual(whole.given.packageHint.editSettings.inserts.map((i) => i.file), [{ assetId: 'ast_pic', start: 0, place: 'above' }]);
});

test('a file above him comes in and goes in a section as in the finished video: its own start, a file that touches it outside the section and the ends of the video count', async () => {
  // frames of the video: 90 to 120 (a clip from its fifth second on), 180 to 240, which the next one touches, 240 to 300, and one to the end, 450
  const f = fixture((x) => [
    insert(x.takeA, 5, 6, over('ast_long', { start: 5, place: 'above' })), insert(x.takeA, 8, 10, over('ast_pic', { place: 'above' })),
    insert(x.takeB, 1, 3, over('ast_long', { start: 0, place: 'above' })), insert(x.takeA, 15, 16.4, over('ast_long', { start: 5, place: 'above' })),
  ]);
  const { geometry } = planned(f);
  const ways = (parts, inserts, around) => overRuns(parts, inserts).runs.map((r) => {
    const { arrives, leaves } = slideOf(r, around);
    return [r.from + around.startsAt, r.to + around.startsAt, arrives, leaves];
  });
  const { inserts } = getEditorDraft(f.db, f.item.id).project.package.editSettings;
  const video = { startsAt: 0, total: 450, runs: overRuns(geometry, inserts).runs };
  const whole = ways(geometry, inserts, video);
  assert.deepEqual(whole, [[90, 120, true, true], [180, 240, true, false], [240, 300, false, true], [410, 450, true, false]]);
  const list = overRuns(geometry, inserts).runs.map((r) => ({ place: 'above', from: r.from / 30, to: r.to / 30, skip: r.skip / 30, of: r.of / 30 }));
  const player = list.map((one) => [one.from * 30, one.to * 30, slideIn(one, list, one.from, 15) < 1, slideIn(one, list, one.to - 0.02, 15) < 1]);
  assert.deepEqual(player, whole, 'the player');
  for (const [from, length, those] of [[3, 5, [0, 1]], [3, 10, [0, 1, 2]], [8, 5, [2, 3]]]) {
    const { given } = await section(f, { from, length });
    const { segments } = JSON.parse(given.presenterOverride.meta_json).joinedFrom;
    assert.deepEqual(ways({ ...geometry, segments }, given.packageHint.editSettings.inserts, given.sceneRange.around), those.map((n) => whole[n]), `from second ${from}`);
  }
});

test('a section that ends a few frames before a file above him does: it goes as far as it has gone in the finished video by then, and so does its caption', async () => {
  const f = fixture((x) => [insert(x.takeB, 3, 5, over('ast_long', { place: 'above' }))]); // frames 300 to 360
  const { geometry } = planned(f);
  const { runs } = overRuns(geometry, getEditorDraft(f.db, f.item.id).project.package.editSettings.inserts);
  const whole = slideOf(runs[0], { startsAt: 0, total: 450, runs });
  for (const early of [0, 1, 3, 8, 12]) {
    const { given } = await section(f, { early });
    const { segments } = JSON.parse(given.presenterOverride.meta_json).joinedFrom;
    const { around } = given.sceneRange;
    const [run] = overRuns({ ...geometry, segments }, given.packageHint.editSettings.inserts).runs;
    assert.equal(run.to + around.startsAt, 360 - early, 'the section ends so early');
    const frames = run.to - run.from;
    const slide = slideOf(run, around);
    for (let k = 0; k < frames; k += 1) assert.equal(slideAt(k, frames, slide), slideAt(k, 60, whole), `${early} frames early: frame ${k}`);
    assert.equal(Math.round(30 * holdOf(frames, slide)[1]), Math.max(0, 6 - early), `${early} frames early: the frames without a caption`);
  }
});

test('a file far away in the video that gets other words does not make the section again; one that comes to touch a file in it does', async () => {
  const f = fixture();
  const keyWith = async (...others) => {
    const { package: pkg } = currentVersion(f.db, f.item.id);
    const inserts = [insert(f.takeA, 8, 10, over('ast_pic', { place: 'above' })), ...others]; // the first: frames 180 to 240, the end of the section
    addVersion(f.db, f.item.id, { ...pkg, editSettings: { ...pkg.editSettings, inserts } }, { createdBy: 'test' });
    f.db.run('DELETE FROM edit_drafts WHERE content_id = ?', f.item.id);
    f.rev = getEditorDraft(f.db, f.item.id).rev;
    return (await section(f, { from: 5, length: 5 })).made.key;
  };
  const clip = (takeId, from, to) => insert(takeId, from, to, over('ast_long', { place: 'above' }));
  const before = await keyWith(clip(f.takeA, 14, 15));
  assert.equal(await keyWith(clip(f.takeA, 15, 16)), before);
  assert.notEqual(await keyWith(clip(f.takeB, 1, 3)), before);
});

test('a print that stands above him while his face is not measured: a section through it goes on as the finished video does', async () => {
  const f = fixture((x) => [insert(x.takeA, 2, 7, over('ast_pic', { place: 'print' }))]);
  const { given } = await section(f);
  assert.deepEqual(given.packageHint.editSettings.inserts.map((i) => i.file), [{ assetId: 'ast_pic', start: 1.5, place: 'print', of: 105, before: 45 }]);
  const keyWith = async (...inserts) => {
    const { package: pkg } = currentVersion(f.db, f.item.id);
    addVersion(f.db, f.item.id, { ...pkg, editSettings: { ...pkg.editSettings, inserts } }, { createdBy: 'test' });
    f.db.run('DELETE FROM edit_drafts WHERE content_id = ?', f.item.id);
    f.rev = getEditorDraft(f.db, f.item.id).rev;
    return (await section(f, { from: 5, length: 5 })).made.key;
  };
  const print = insert(f.takeA, 8, 10, over('ast_pic', { place: 'print' }));
  const clip = (takeId, from, to) => insert(takeId, from, to, over('ast_long', { place: 'above' }));
  assert.notEqual(await keyWith(print, clip(f.takeB, 1, 3)), await keyWith(print, clip(f.takeA, 14, 15)), 'a file that touches it: it does not slide out');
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
