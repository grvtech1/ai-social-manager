// 5 Dec security review (LOW): a render's folder (from the database: a restored backup can bring any value) was checked
// against the media folder as a STRING. A junction inside data/media pointing elsewhere passed, and its target then
// became the root every cover file was checked against. The folder is now resolved to its real path first.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { paths } from '../src/config.js';
import { chosenCover, coverRuns } from '../src/media/cover-choice.js';

const RUN = '20261205T120000Z';
const choice = JSON.stringify({ run: RUN, id: '1A', look: 'pro' });
const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'cover-dir-outside-'));
const inside = path.join(paths.media, `cover-dir-real-${process.pid}`);
const link = path.join(paths.media, `cover-dir-link-${process.pid}`);
for (const dir of [outside, inside]) {
  fs.mkdirSync(path.join(dir, 'covers', RUN), { recursive: true });
  fs.writeFileSync(path.join(dir, 'covers', RUN, 'cover-1A-pro.png'), 'png');
}
let linked = true;
try { fs.symlinkSync(outside, link, 'junction'); } catch { linked = false; }

after(() => {
  // The link itself first, so the clean-up never follows it into the target.
  if (fs.existsSync(link)) fs.unlinkSync(link);
  fs.rmSync(outside, { recursive: true, force: true });
  fs.rmSync(inside, { recursive: true, force: true });
});

const renderAt = (dir) => ({ id: 'r1', content_id: 'c1', status: 'succeeded', dir, cover_choice_json: choice });
const dbWith = (render) => ({ get: () => render });

test('a render folder really inside the media folder still works', () => {
  assert.ok(chosenCover(renderAt(inside))?.file);
  assert.equal(coverRuns(dbWith(renderAt(inside)), 'r1').renderId, 'r1');
});

test('chosenCover refuses a render folder that is a junction out of the media folder', { skip: !linked && 'cannot make a junction here' }, () => {
  assert.equal(chosenCover(renderAt(link)), null);
});

test('the cover screens refuse a render folder that is a junction out of the media folder', { skip: !linked && 'cannot make a junction here' }, () => {
  assert.throws(() => coverRuns(dbWith(renderAt(link)), 'r1'), /no finished video/);
});

test('a missing render folder is refused', () => {
  const gone = path.join(paths.media, `cover-dir-gone-${process.pid}`);
  assert.equal(chosenCover(renderAt(gone)), null);
  assert.throws(() => coverRuns(dbWith(renderAt(gone)), 'r1'), /no finished video/);
});
