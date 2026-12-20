// 5 Dec security review (LOW): a render's folder (from the database: a restored backup can bring any value) was checked
// against the media folder as a STRING. A junction inside data/media pointing elsewhere passed, and its target then
// became the root every cover file was checked against. The folder is now resolved to its real path first.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { paths } from '../src/config.js';
import { chosenCover, coverRuns, realRenderDir } from '../src/media/cover-choice.js';
import { carryOverCover } from '../src/media/cover-carryover.js';
import { registerCovers } from '../src/web/api-covers.js';

const RUN = '20261205T120000Z';
const choice = JSON.stringify({ run: RUN, id: '1A', look: 'pro' });
const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'cover-dir-outside-'));
const inside = path.join(paths.media, `cover-dir-real-${process.pid}`);
const link = path.join(paths.media, `cover-dir-link-${process.pid}`);
for (const dir of [outside, inside]) {
  fs.mkdirSync(path.join(dir, 'covers', RUN), { recursive: true });
  fs.writeFileSync(path.join(dir, 'covers', RUN, 'cover-1A-pro.png'), 'png');
}
// A real render folder whose `covers` folder is a junction to the outside covers.
const coversLinked = path.join(paths.media, `cover-dir-covers-link-${process.pid}`);
fs.mkdirSync(coversLinked, { recursive: true });
let linked = true;
try {
  fs.symlinkSync(outside, link, 'junction');
  fs.symlinkSync(path.join(outside, 'covers'), path.join(coversLinked, 'covers'), 'junction');
} catch { linked = false; }

after(() => {
  // The links themselves first, so the clean-up never follows one into its target.
  if (fs.existsSync(link)) fs.unlinkSync(link);
  if (fs.existsSync(path.join(coversLinked, 'covers'))) fs.unlinkSync(path.join(coversLinked, 'covers'));
  fs.rmSync(coversLinked, { recursive: true, force: true });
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

test('a covers folder that is a junction out of a real render folder is refused', { skip: !linked && 'cannot make a junction here' }, () => {
  assert.equal(chosenCover(renderAt(coversLinked)), null);
  assert.throws(() => coverRuns(dbWith(renderAt(coversLinked)), 'r1'), /no finished video/);
});

test('carry-over refuses a previous render folder that is a junction out of the media folder', { skip: !linked && 'cannot make a junction here' }, async () => {
  const newRender = { id: 'r2', content_id: 'c1', status: 'succeeded', dir: inside, cover_choice_json: null };
  const prev = renderAt(link);
  const rows = [newRender, prev];
  const db = { get: () => rows.shift(), run: () => assert.fail('nothing may be written'), audit: () => {} };
  assert.deepEqual(await carryOverCover(db, 'c1', 'r2', { ffmpegFn: () => assert.fail('no ffmpeg') }), { carried: false });
});

test('the covers list still gives every picture a link (the folder now comes back as a real path)', () => {
  fs.writeFileSync(path.join(inside, 'covers', RUN, 'covers.json'), JSON.stringify({ line: 'x', candidates: [{ id: '1A', look: 'pro', file: 'cover-1A-pro.png' }] }));
  const handlers = {};
  const router = { get: (p, h) => { handlers[p] = h; }, post: () => {}, put: () => {}, del: () => {} };
  const render = renderAt(inside);
  registerCovers(router, { db: { get: (sql) => (/cover_carried_from/.test(sql) ? { cover_carried_from: null } : render) } });
  let body = '';
  handlers['/api/renders/:id/covers']({}, { writeHead: () => {}, end: (b) => { body = b; } }, { id: 'r1' });
  const { data } = JSON.parse(body);
  assert.match(data.chosen.url, /^\/files\/media\//);
  assert.match(data.runs[0].candidates[0].url, /^\/files\/media\//);
});

test('a missing render folder is refused', () => {
  const gone = path.join(paths.media, `cover-dir-gone-${process.pid}`);
  assert.equal(chosenCover(renderAt(gone)), null);
  assert.throws(() => coverRuns(dbWith(renderAt(gone)), 'r1'), /no finished video/);
});

test('the refusal is a full sentence with a full stop, so the screen can add the hint after it', () => {
  const gone = path.join(paths.media, `cover-dir-gone-${process.pid}`);
  assert.throws(() => coverRuns(dbWith(renderAt(gone)), 'r1'), (err) => err.message === 'This render has no finished video yet.' && err.hint === 'Render the video first.');
});

// 6 Dec security review (LOW-1): the stored folder is string-checked against the media folder BEFORE any disk call, so a
// UNC value from a restored backup (\\host\share) is never opened (opening it would send his Windows login hash).
test('realRenderDir refuses a UNC or out-of-media folder without touching the disk; a real folder inside still passes', () => {
  const real = fs.realpathSync.native;
  const seen = [];
  fs.realpathSync.native = (p, ...rest) => { seen.push(p); return real(p, ...rest); };
  try {
    for (const bad of ['\\\\attacker-host\\share\\x', '//attacker-host/share/x', path.join(path.dirname(paths.media), 'elsewhere'), outside]) {
      assert.equal(realRenderDir(bad), null, bad);
    }
    assert.deepEqual(seen, [], 'no realpath call for a refused folder');
  } finally {
    fs.realpathSync.native = real;
  }
  assert.equal(realRenderDir(inside), fs.realpathSync.native(inside));
});
