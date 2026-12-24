// UI3 step 4: a video held after a hand edit ("Waiting for a new AI voice" / "a new animated video") must not be told to "Create a preview render"
// (that render would stop with "Script has changed"), and it is not a video waiting for his recording.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { nextStep } from '../src/content/next-step.js';
import { readyToRecord } from '../src/web/api-core.js';
import { freshDb } from './helpers.js';
import { createContentItem } from '../src/content/store.js';

const item = (reason) => ({ id: 'cnt_1', state: 'scripted', state_reason: reason, current_version_id: 'ver_1', targetPlatforms: ['youtube'] });

test('a video that waits for a new AI voice is told to make the voice, not a preview render', () => {
  for (const recordingNeeded of [undefined, null]) {
    const n = nextStep({ item: item('Waiting for a new AI voice'), recordingNeeded });
    assert.equal(n.action, 'aivoice');
    assert.equal(n.who, 'you');
    assert.match(n.text, /voice/i);
    assert.doesNotMatch(n.text, /preview render|Record voice/);
  }
});

test('a video that waits for a new animated video is told to make a new voice first, then the animated video', () => {
  const n = nextStep({ item: item('Waiting for a new animated video'), recordingNeeded: null });
  assert.equal(n.action, 'aivoice');
  assert.match(n.text, /voice first/);
  assert.match(n.text, /animated video/);
});

test('a job already running comes first, and a video waiting for his recording is unchanged', () => {
  const working = nextStep({ item: item('Waiting for a new AI voice'), jobs: [{ type: 'content.render', status: 'running' }] });
  assert.match(working.text, /Video rendering/);
  const camera = nextStep({ item: item('Waiting for your camera clip') });
  assert.equal(camera.action, 'record');
});

test('Home does not list a held video as ready to record', () => {
  const db = freshDb('held-reasons');
  const make = (reason) => {
    const c = createContentItem(db, { title: reason, series: 's', pillar: 'p' });
    db.run("UPDATE content_items SET state = 'scripted', state_reason = ? WHERE id = ?", reason, c.id);
  };
  make('Waiting for your camera clip');
  make('Waiting for a new AI voice');
  make('Waiting for a new animated video');
  const r = readyToRecord(db);
  assert.equal(r.count, 1);
  assert.equal(r.items[0].state_reason, 'Waiting for your camera clip');
});
