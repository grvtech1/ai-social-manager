// A saved progress column that cannot be read (ig_state_json / fb_state_json) must not hide the real publish error, and
// is left exactly as it is: it may hold pictures already sent or a post already made. No network: publishers are fakes.
import { freshDb, settingsFor } from './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createImagePost, getImagePost } from '../src/imageposts/store.js';
import { rememberPublishFailure, savingRefusal } from '../src/imageposts/publish-notes.js';
import { PausedError } from '../src/publishing/publisher.js';
import { IntegrationError } from '../src/core/errors.js';

const BROKEN = '{"items":["1","2"],"carouselId":"c1"'; // cut off: not JSON any more

function postWith(name, columns = {}) {
  const db = freshDb(name);
  settingsFor(db);
  const { id } = createImagePost(db, { kind: 'work', title: 'Excel', theme: 'Excel' });
  for (const [column, value] of Object.entries(columns)) db.run(`UPDATE image_posts SET ${column} = ? WHERE id = ?`, value, id);
  return { db, id };
}
const raw = (db, id) => db.get('SELECT ig_state_json, fb_state_json, last_error FROM image_posts WHERE id = ?', id);
const refuseWith = (db, id, platform, err) => savingRefusal(db, id, platform, async () => { throw err; });

test('a failure with an unreadable saved record saves the real error and leaves the record as it is', () => {
  for (const [platform, column] of [['Instagram', 'ig_state_json'], ['Facebook', 'fb_state_json']]) {
    const { db, id } = postWith(`ip-note-broken-${column}`, { [column]: BROKEN });
    rememberPublishFailure(db, id, platform, new IntegrationError(`${platform} refused picture 2`));
    assert.equal(raw(db, id).last_error, `${platform} refused picture 2`);
    assert.equal(raw(db, id)[column], BROKEN, 'saved progress is never overwritten');
  }
});

test('a refusal with an unreadable saved record throws the refusal itself and saves its note', async () => {
  const { db, id } = postWith('ip-note-broken-refusal', { ig_state_json: BROKEN });
  const refusal = new PausedError('Publishing is paused', 'Resume it in Operations.');
  await assert.rejects(refuseWith(db, id, 'Instagram', refusal), (err) => err === refusal);
  assert.equal(raw(db, id).last_error, 'Not sent to Instagram: Publishing is paused');
  assert.equal(raw(db, id).ig_state_json, BROKEN);
});

test('an unreadable record of the OTHER platform does not hide this one\'s failure', () => {
  const { db, id } = postWith('ip-note-broken-other', { fb_state_json: BROKEN });
  rememberPublishFailure(db, id, 'Instagram', new IntegrationError('Instagram refused picture 2'));
  assert.equal(raw(db, id).last_error, 'Instagram refused picture 2');
  assert.equal(raw(db, id).fb_state_json, BROKEN);
  assert.equal(getImagePost(db, id).igState.failure.note, 'Instagram refused picture 2', 'the readable column keeps its own record');
});

test('"nothing was sent" does not replace an earlier note of a platform whose record cannot be read', async () => {
  const earlier = 'Instagram carousel picture 2 failed: Timeout';
  const { db, id } = postWith('ip-note-broken-keep', { ig_state_json: BROKEN, last_error: earlier });
  await assert.rejects(refuseWith(db, id, 'Instagram', new PausedError('Publishing is paused')), /paused/);
  assert.equal(raw(db, id).last_error, earlier, 'it may have reached Instagram: the earlier note stays');
});

test('another platform\'s failure does not replace the note of a platform whose record cannot be read', () => {
  const earlier = 'Instagram carousel picture 2 failed: Timeout';
  const { db, id } = postWith('ip-note-broken-keep-other', { ig_state_json: BROKEN, last_error: earlier });
  rememberPublishFailure(db, id, 'Facebook', new IntegrationError('Facebook refused picture 1'));
  assert.equal(raw(db, id).last_error, earlier);
  assert.equal(getImagePost(db, id).fbState.failure.note, 'Facebook refused picture 1');
});
