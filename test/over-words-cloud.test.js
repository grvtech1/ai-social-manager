// "Show something real over the words": a video made in the cloud holds his files too. The job carries the file and what
// is needed to find the words in the cut clip; a video without such a file ships what it shipped before.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { buildCloudBundle } from '../src/cloud/bundle.js';
import { clipGeometry } from '../src/media/insert-overlay.js';
import { GEOMETRY, over, overInsert, overWorld } from './over-words-fixture.js';

async function jobOf(w, name) {
  const dir = path.join(paths.data, `over-cloud-${name}`);
  await buildCloudBundle({ db: w.db, settings: w.settings, contentIds: [w.item.id], dir });
  return JSON.parse(fs.readFileSync(path.join(dir, 'job.json'), 'utf8')).jobs[0];
}
const joinedMeta = (job) => JSON.parse(job.assets.find((a) => a.id === 'ast_joined').meta_json);

test('the job carries his picture and the place of the words in the cut clip', async () => {
  const job = await jobOf(overWorld({ inserts: [overInsert(4, 8, over('ast_pic'))] }), 'with');
  assert.ok(job.assets.some((a) => a.id === 'ast_pic'), 'the file over the words is packed');
  const clip = clipGeometry({ meta_json: JSON.stringify(joinedMeta(job)) });
  assert.deepEqual(clip?.shifts, GEOMETRY.shifts);
  assert.equal(clip.segments.length, GEOMETRY.segments.length);
});

test('a video without such a file ships its clip as before', async () => {
  const job = await jobOf(overWorld(), 'without');
  assert.equal('shifts' in joinedMeta(job).joinedFrom, false);
});
