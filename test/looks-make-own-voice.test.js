// His own recording (audio_narration) on the Make screen: tied to the script he read, never treated as an AI voice.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { setupScript, voiceAsset, OK_CHECKS, SIGNAL_DEPS } from './looks-make-helpers.js';
import { addVersion, currentVersion } from '../src/content/store.js';
import { readStamp } from '../src/content/read-stamp.js';
import { voiceOf } from '../src/looks/make-voice.js';
import { makeState } from '../src/looks/make-state.js';
import { lineVoiceKind } from '../src/content/line-edit-voice.js';

const state = (f) => makeState(f.ctx, f.item.id, { canWrite: true, checks: OK_CHECKS, deps: SIGNAL_DEPS });

/** A recording from the Record screen: no scene times, the stamp the server wrote. */
function recorded(f, versionId = f.version.id) {
  const id = voiceAsset(f.db, { contentId: f.item.id, ids: f.lineIds, fingerprint: 'x', kind: 'audio_narration', name: 'mine.webm' });
  f.db.run('UPDATE assets SET meta_json = ? WHERE id = ?', JSON.stringify(readStamp(f.db, f.item.id, versionId).meta), id);
  return id;
}

test('a recording stamped with the current script is his own voice and matches it', async () => {
  const f = setupScript();
  const id = recorded(f);
  const v = (await state(f)).voice;
  assert.deepEqual([v.assetId, v.matches, v.measured, v.own, v.readFrom], [id, true, false, true, 'record-screen']);
  assert.match(v.audioUrl, /mine\.webm$/);
});

test('the same recording stops matching as soon as the spoken text changes', async () => {
  const f = setupScript();
  const id = recorded(f);
  addVersion(f.db, f.item.id, { ...f.pkg, scenes: f.pkg.scenes.map((x, i) => (i ? x : { ...x, narration: 'Another first line.' })) }, { createdBy: 'test' });
  const v = (await state(f)).voice;
  assert.deepEqual([v.assetId, v.matches, v.audioUrl, v.own], [id, false, null, true]);
});

test('a recording kept without a stamp does not match, and is still his own', async () => {
  const f = setupScript();
  const id = recorded(f, 'ver_other');
  const v = voiceOf(f.db, '.', f.item.id, currentVersion(f.db, f.item.id).package);
  assert.deepEqual([v.assetId, v.matches, v.own], [id, false, true]);
});

test('an AI voice carries no own flag, and his recording is never remade line by line', () => {
  const f = setupScript({ presenter: null });
  voiceAsset(f.db, { contentId: f.item.id, ids: f.lineIds, fingerprint: 'y' });
  assert.equal('own' in voiceOf(f.db, '.', f.item.id, f.pkg), false);
  assert.notEqual(lineVoiceKind(f.db, f.settings, f.item.id, f.pkg), 'own');
  recorded(f);
  assert.equal(lineVoiceKind(f.db, f.settings, f.item.id, currentVersion(f.db, f.item.id).package), 'own');
});
