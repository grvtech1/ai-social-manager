// A file that something still shows must not be deletable: a video's version, a picture post, the Edit screen's unsaved
// work, or Settings. Made-up data only.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { updateSettings } from '../src/core/settings.js';
import { assetUses } from '../src/content/asset-uses.js';
import { addDraft, addFile, addPicturePost, addVideo, call, contentRouter, filesDb } from './files-fixture.js';

const kept = (db, id) => Boolean(db.get('SELECT id FROM assets WHERE id = ?', id));
const remove = (db, id) => call(contentRouter(db), 'DELETE', `/api/assets/${id}`);

test('a picture a picture post shows is kept, and the answer names the post', async () => {
  const db = filesDb();
  const id = addFile(db);
  addPicturePost(db, 'img_1', 'Three free tools', { slides: [{ type: 'cover', title: 't' }, { type: 'shot', assetId: id }] });
  const reply = await remove(db, id);
  assert.notEqual(reply.status, 200);
  assert.match(reply.error.message, /picture post "Three free tools"/);
  assert.equal(kept(db, id), true);
});

test('a file the unsaved Edit work names is kept, also when only undo history names it', async () => {
  const db = filesDb();
  const inProject = addFile(db, { kind: 'music' });
  const inHistory = addFile(db, { kind: 'music' });
  addVideo(db, 'cnt_a', 'Draft video');
  addDraft(db, 'cnt_a', { project: { editSettings: { music: { assetId: inProject } } }, commands: [{ type: 'music.set', before: { assetId: inHistory } }] });
  for (const id of [inProject, inHistory]) {
    const reply = await remove(db, id);
    assert.notEqual(reply.status, 200, id);
    assert.match(reply.error.message, /unsaved Edit work of "Draft video"/);
    assert.equal(kept(db, id), true);
  }
});

test('his photo, cut-out, voice sample and music named in Settings are kept', async () => {
  const db = filesDb();
  const photo = addFile(db, { kind: 'presenter_photo' });
  const cutout = addFile(db, { kind: 'creator_cutout' });
  const voice = addFile(db, { id: 'ast_voicesample01', kind: 'voice_ref' });
  const tune = addFile(db, { kind: 'music' });
  updateSettings(db, {
    presenter: { photoAssetId: photo },
    imagePosts: { creator: { assetId: cutout } },
    production: { voice: { indicf5RefAssetId: voice }, music: { assetId: tune } },
  }, 'test');
  const words = [[photo, /your presenter photo/], [cutout, /your photo on picture posts/], [voice, /your voice sample/], [tune, /the music for new videos/]];
  for (const [id, expected] of words) {
    const reply = await remove(db, id);
    assert.notEqual(reply.status, 200, id);
    assert.match(reply.error.message, expected);
    assert.equal(kept(db, id), true);
  }
});

test('a file an older version of a video names is kept', async () => {
  const db = filesDb();
  const id = addFile(db);
  addVideo(db, 'cnt_b', 'Old cut', [{ scenes: [{ visual: { assetId: id } }] }, { scenes: [] }]);
  const reply = await remove(db, id);
  assert.notEqual(reply.status, 200);
  assert.equal(kept(db, id), true);
  assert.deepEqual(assetUses(db, [id]).get(id), [{ type: 'video', id: 'cnt_b', title: 'Old cut', now: false }]);
});

test('a file nothing uses is deleted', async () => {
  const db = filesDb();
  const id = addFile(db);
  addPicturePost(db, 'img_2', 'Other', { slides: [{ type: 'shot', assetId: 'ast_someother' }] });
  const reply = await remove(db, id);
  assert.equal(reply.status, 200, reply.error?.message);
  assert.equal(kept(db, id), false);
});

test('a draft changed after it was read is read again', () => {
  const db = filesDb();
  const id = addFile(db, { kind: 'music' });
  addVideo(db, 'cnt_c', 'Changing');
  addDraft(db, 'cnt_c', { project: {}, rev: 1 });
  assert.deepEqual(assetUses(db, [id]).get(id), []);
  db.run('UPDATE edit_drafts SET project_json = ?, rev = 2 WHERE content_id = ?', JSON.stringify({ assetId: id }), 'cnt_c');
  assert.equal(assetUses(db, [id]).get(id).length, 1);
});

test('a saved 3D shot, an AI clip of a run and cloud clip work are kept though no saved text names them', async () => {
  const db = filesDb();
  addVideo(db, 'cnt_d', 'With clips');
  const shot = addFile(db, { kind: 'ai_video', content: 'cnt_d', meta: { shot: { look: '3d' } } });
  const run = addFile(db, { kind: 'ai_video', content: 'cnt_d', meta: { runId: 'run_1', sceneId: 's1' } });
  const reference = addFile(db, { kind: 'screenshot' });
  const own = addFile(db, { kind: 'ai_video', content: 'cnt_d' });
  db.run('UPDATE veo_state SET state_json = ? WHERE id = 1', JSON.stringify({ attempts: { a1: { intent: { contentId: 'cnt_d', references: [{ assetId: reference }] } } } }));
  for (const id of [shot, run, reference]) {
    const reply = await remove(db, id);
    assert.notEqual(reply.status, 200, id);
    assert.match(reply.error.message, /saved clips of "With clips"/);
  }
  assert.equal((await remove(db, own)).status, 200, 'a clip he added himself that nothing uses goes');
});
