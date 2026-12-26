// How loud a tune lies under his voice on Edit: the same numbers as the render's sound graph. And a kept look and sound
// (a preset) that carries the levels and the card style, never this video's words. Made-up files.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { newId, nowIso } from '../src/core/util.js';
import { musicLevel, underVoice } from '../src/content/music-level.js';
import { audioMixGraph } from '../src/media/audio-mix.js';
import { listEditorPresets, saveEditorPreset } from '../src/content/editor-library.js';
import { applyEditorCommand } from '../src/content/edit-project.js';
import { baseProject } from './edit-diff-helpers.js';
import { windowFixture } from './editor-window-fixture.js';

const production = (over = {}) => ({ cleanup: { enabled: true }, music: { enabled: true, assetId: 'm', volumeDb: -21 }, sfx: { enabled: true }, ...over });
/** The gain the render gives the bed, read from its own graph. */
const inRender = (p, musicLufs) => Number(/\[2:a\]aresample=48000,volume=(-?[\d.]+)dB/.exec(audioMixGraph({ production: p, total: 30, loud: 'volume=9dB', music: true, musicLufs, voiceLufs: -23 }))[1]);

test('the tune plays at the render\'s own level under a take at the working level', () => {
  for (const [p, lufs] of [[production(), -14], [production(), -9.4], [production(), -31], [production({ mix: { musicDb: -6 } }), -14], [production({ mix: { voiceDb: 4 } }), -14]]) {
    assert.equal(underVoice({ production: p, musicLufs: lufs, takeLufs: -23 }).gainDb, inRender(p, lufs), JSON.stringify([p.mix, lufs]));
  }
});

test('a quieter take plays with the tune turned down as much, so the balance is the one of the video', () => {
  const at = (takeLufs, p = production()) => underVoice({ production: p, musicLufs: -14, takeLufs }).gainDb;
  assert.equal(at(-30), at(-23) - 7);
  assert.equal(at(-23, production({ mix: { voiceDb: -4 } })), at(-23) + 4, 'a quieter voice is a louder tune beside it');
  assert.equal(at(null), at(-23), 'a take that was not measured counts as one at the working level');
});

test('while he speaks the tune goes down as far as the render\'s ducker takes it', () => {
  const { duckDb } = underVoice({ production: production(), musicLufs: -14, takeLufs: -23 });
  assert.ok(duckDb > 9 && duckDb < 10.5, String(duckDb));
});

function withTune(contentId = null) {
  const f = windowFixture();
  const id = newId('ast');
  const file = path.join(paths.uploads, `${id}.mp3`);
  fs.writeFileSync(file, id);
  f.db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, content_id, created_at) VALUES (?, 'music', ?, 'tone.mp3', ?, 'user_upload', 'owned', '[]', ?, ?)", id, file, id, contentId, nowIso());
  return { ...f, tune: id, ask: (asset, measure) => musicLevel(f.db, f.settings, f.item.id, { pkg: { editSettings: {} }, assetId: asset, takeId: f.takeA }, { measure }) };
}

test('a file is measured once; a failed read is asked again', async () => {
  const f = withTune();
  let asked = 0;
  const failing = async () => { asked += 1; throw new Error('no reader'); };
  await assert.rejects(f.ask(f.tune, failing), /no reader/);
  const measure = async () => { asked += 1; return { integratedLufs: -14 }; };
  const [one, two] = await Promise.all([f.ask(f.tune, measure), f.ask(f.tune, measure)]);
  assert.deepEqual(one, two);
  assert.equal(one.assetId, f.tune);
  assert.equal(asked, 2);
});

test('a file that is not his music, or belongs to another video, is refused', async () => {
  const f = withTune();
  await assert.rejects(f.ask(f.takeA, async () => ({})), /music file/);
  await assert.rejects(f.ask('ast_none', async () => ({})), /music file/);
  const other = withTune();
  other.db.run('UPDATE assets SET content_id = ? WHERE id = ?', (() => { other.db.run('PRAGMA foreign_keys = OFF'); return 'cnt_other'; })(), other.tune);
  await assert.rejects(other.ask(other.tune, async () => ({})), /music file/);
});

test('a kept look and sound comes back on another video: captions, levels, card style; none of this video\'s words', () => {
  const { db } = windowFixture();
  const lines = [{ lineId: 'hook:1', was: 'a b', from: 'a b', text: 'a c' }];
  saveEditorPreset(db, { name: 'My usual', cardStyle: 'pink', settings: { captions: { highlightStyle: 'box', lines }, music: { assetId: 'm1', enabled: true, fadeOut: 2 }, mix: { musicDb: -3 } } });
  const [kept] = listEditorPresets(db);
  assert.deepEqual([kept.name, kept.cardStyle, kept.settings], ['My usual', 'pink', { captions: { highlightStyle: 'box' }, music: { fadeOut: 2 }, mix: { musicDb: -3 } }]);
  const project = baseProject();
  project.package.editSettings = { mix: { voiceDb: 2 }, music: { assetId: 'mine', enabled: true } };
  const { package: pkg } = applyEditorCommand(project, { type: 'preset.apply', editSettings: kept.settings, cardStyle: kept.cardStyle }).project;
  assert.deepEqual(pkg.editSettings.mix, { musicDb: -3 });
  assert.deepEqual(pkg.editSettings.music, { assetId: 'mine', enabled: true, fadeOut: 2 }, 'his tune of this video stays');
  assert.equal(pkg.cardStyle, 'pink');
  assert.throws(() => applyEditorCommand(project, { type: 'preset.apply', editSettings: { captions: { lines } } }), /caption words/);
  assert.throws(() => saveEditorPreset(db, { name: 'x', settings: {}, cardStyle: 'violet' }), /invalid/);
});
