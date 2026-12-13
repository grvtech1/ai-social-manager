// Studio → Cover (14 Oct): candidates from his original clip with the frame picker, the cut-out and the looks faked
// (no Python, MODNet or FFmpeg run here); choosing one, going back, and what may never be chosen.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fakeRenderAndQc, freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { newId, nowIso } from '../src/core/util.js';
import { addVersion, createContentItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { COVER_LOOKS, chooseFrames, coverRequest, listCoverRuns, makeCovers, newRunDir, wholeHead, withAiTag } from '../src/media/covers.js';
import { chooseCover, chosenCover, clearCover, coverJob, coverRuns, uploadableCover } from '../src/media/cover-choice.js';
import { svgToPng } from '../src/media/slides.js';

// coverJob refuses a run when the disk has less than 1.5 GB free (cover-choice.js). These tests are about covers, not about the
// machine's free space, so every call gets a roomy reading; the "full disk" test passes its own and wins (args are spread last).
const ROOMY_DISK = () => ({ bavail: 1e9, bsize: 4096 });
const job = (args) => coverJob({ statfs: ROOMY_DISK, ...args });

fs.mkdirSync(paths.media, { recursive: true });
fs.mkdirSync(paths.uploads, { recursive: true });

const png = (file, body) => fs.writeFileSync(file, svgToPng(`<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1920">${body}</svg>`));

/** Runners that stand in for the frame picker, MODNet, the refiner and FFmpeg. */
function fakeRunners({ frames = 2, topTouch = false, failPicker = false } = {}) {
  const calls = { picker: 0, refiner: 0, matte: 0, exec: 0 };
  return {
    calls,
    ffmpeg: 'ffmpeg', ffprobe: 'ffprobe',
    python: async ([script, ...args]) => {
      if (script.endsWith('thumb_frames.py')) {
        calls.picker += 1;
        if (failPicker) throw Object.assign(new Error('mediapipe missing'), { code: 'media_failed' });
        const [dir] = args;
        const stills = Array.from({ length: frames }, (_, i) => {
          const file = path.join(dir, `frame_0${i + 1}.png`);
          png(file, '<rect width="1080" height="1920" fill="#456"/>');
          return { file, take: 'take.mp4', t: 3 + i * 10, width: 1080, height: 1920, face: { cx: 540, cy: 600, h: 420 } };
        });
        return { stdout: `progress\n${JSON.stringify(stills)}` };
      }
      calls.refiner += 1;
      const [frame, , dir] = args;
      const name = path.basename(frame, '.png');
      const cut = path.join(dir, `${name}_cutout.png`);
      const outline = path.join(dir, `${name}_outline.png`);
      png(cut, '<ellipse cx="540" cy="700" rx="250" ry="320" fill="#a87"/>');
      png(outline, '<ellipse cx="540" cy="700" rx="262" ry="332" fill="#fff"/>');
      return { stdout: JSON.stringify({ cutout: cut, outline, edges: null, bbox: [290, topTouch ? 0 : 380, 790, 1919] }) };
    },
    matte: async () => {
      calls.matte += 1;
      return { stdout: '{"event":"done","frames":2}' };
    },
    exec: async (bin, args) => {
      calls.exec += 1;
      fs.writeFileSync(args.at(-1), 'x'); // the clip / matte / matte png it would write
      return { stdout: '' };
    },
  };
}

const tmpTake = () => {
  const file = path.join(paths.uploads, `take-${newId('t')}.mp4`);
  fs.mkdirSync(paths.uploads, { recursive: true });
  fs.writeFileSync(file, 'fake take');
  return file;
};

/** A finished render whose version uses a camera (or AI avatar) clip of him. */
async function renderWithTake(db, { mode = 'camera' } = {}) {
  const settings = settingsFor(db);
  const item = createContentItem(db, { title: 'Covers', series: 'ai-in-30', pillar: 'tutorial' });
  const pkg = packageFromIdea(getIdea('agents-explained'), settings);
  const assetId = newId('ast');
  db.run('INSERT INTO assets (id, kind, path, origin, usage_rights, created_at) VALUES (?, ?, ?, ?, ?, ?)', assetId, mode === 'avatar' ? 'avatar_video' : 'presenter_video', tmpTake(), 'upload', 'owned', nowIso());
  const v = addVersion(db, item.id, { ...pkg, presenter: { ...pkg.presenter, mode, assetId } }, { createdBy: 'template' });
  const { renderId } = await fakeRenderAndQc(db, item.id, v.id);
  png(path.join(db.get('SELECT dir FROM renders WHERE id = ?', renderId).dir, 'cover.png'), '<rect width="1080" height="1920" fill="#000"/>');
  return { renderId, contentId: item.id };
}

test('the cover request is checked: line, badge, prop, looks and frames', () => {
  assert.deepEqual(coverRequest({ line: '  ChatGPT  *BHOOL* gaya? ' }), { line: 'ChatGPT *BHOOL* gaya?', badge: '', prop: '', looks: COVER_LOOKS, frames: 3 });
  for (const bad of [{ line: 'x' }, { line: 'a'.repeat(61) }, { line: 'ok line', badge: 'a'.repeat(15) }, { line: 'ok line', prop: 'rocket' },
    { line: 'ok line', looks: ['neon'] }, { line: 'ok line', looks: [] }, { line: 'ok line', frames: 0 }, { line: 'ok line', frames: 5 }]) {
    assert.throws(() => coverRequest(bad), (err) => err.status === 422, JSON.stringify(bad));
  }
  assert.throws(() => coverRequest({ line: 'x' }), (err) => /\*stars\*/.test(err.hint));
  assert.throws(() => coverRequest({ line: 'ChatGPT ko *baar baar* intro?' }), (err) => err.status === 422 && /one word/.test(err.message), 'stars around two words would print on the cover');
  assert.equal(coverRequest({ line: 'ChatGPT ko baar baar *INTRO*?' }).line, 'ChatGPT ko baar baar *INTRO*?');
});

test('every frame is cut out once and drawn in every look; the run is written to its own new folder', async () => {
  const dir = fs.mkdtempSync(path.join(paths.media, 'covers-'));
  const run = fakeRunners({ frames: 2 });
  const manifest = await makeCovers({ take: tmpTake(), dir, request: { line: 'AI ka *FAKE* source?', badge: '3 CHECKS', prop: 'paper' }, run });
  assert.deepEqual(manifest.candidates.map((c) => c.id), ['1A', '1B', '1C', '2A', '2B', '2C']);
  assert.deepEqual([...new Set(manifest.candidates.map((c) => c.look))], ['pro', 'blast', 'depth']);
  for (const c of manifest.candidates) assert.ok(fs.statSync(path.join(dir, c.file)).size > 1000, c.file);
  assert.equal(run.calls.picker, 1);
  assert.equal(run.calls.refiner, 2, 'one cut-out per frame, shared by the looks');
  assert.equal(run.calls.matte, 2);
  assert.ok(!fs.readdirSync(dir).some((f) => /^(still|matte)_\d\.mkv$/.test(f)), 'the clips made for the cut-out are removed');
  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'covers.json'), 'utf8'));
  assert.equal(saved.line, 'AI ka *FAKE* source?');
  assert.equal(saved.take, path.basename(saved.take), 'only the clip name is kept, not its folder');
});

test('covers from the AI avatar carry the "AI avatar" label; a missing clip or no frames is named', async () => {
  assert.match(withAiTag('<svg><rect/></svg>'), /AI avatar<\/text><\/g><\/svg>$/);
  const dir = fs.mkdtempSync(path.join(paths.media, 'covers-'));
  await assert.rejects(makeCovers({ take: path.join(paths.uploads, 'gone.mp4'), dir, request: { line: 'ok line' }, run: fakeRunners() }), (err) => err.code === 'cover_take_missing');
  const none = { ...fakeRunners(), python: async () => ({ stdout: '[]' }) };
  await assert.rejects(makeCovers({ take: tmpTake(), dir, request: { line: 'ok line' }, run: none }), (err) => err.code === 'cover_no_frames');
});

test('frames: his whole head first, different moments, then whatever is left', () => {
  const at = (t, cy = 600, h = 420, take = 'a.mp4') => ({ t, take, face: { cx: 540, cy, h } });
  const cut = at(3, 366, 588); // hair above the top of the take
  assert.equal(wholeHead(cut), false);
  assert.equal(wholeHead(at(65)), true);
  assert.deepEqual(chooseFrames([cut, at(65), at(71), at(40), at(20)], 3).map((s) => s.t), [65, 40, 20], 'the cut head and the near-twin are left out');
  assert.deepEqual(chooseFrames([cut, at(65), at(71)], 3).map((s) => s.t), [65, 3, 71], 'when short, a cut head, then a near-twin');
  assert.deepEqual(chooseFrames([at(10), at(12, 600, 420, 'b.mp4')], 2).map((s) => s.t), [10, 12], 'different takes are different moments');
  assert.deepEqual(chooseFrames([], 3), []);
});

test('run folders are new every time and never reused', () => {
  const renderDir = fs.mkdtempSync(path.join(paths.media, 'render-'));
  const at = new Date('2026-10-14T01:02:03.456Z');
  const a = newRunDir(renderDir, at);
  const b = newRunDir(renderDir, at);
  assert.equal(a.name, '20261014T010203Z');
  assert.equal(b.name, '20261014T010203Z-1');
  assert.notEqual(a.dir, b.dir);
});

test('the job makes covers for a render from its original clip; a failed run leaves no half-made folder', async () => {
  const db = freshDb();
  const { renderId } = await renderWithTake(db);
  const done = await job({ db, renderId, request: { line: 'ChatGPT *BHOOL* gaya?' }, run: fakeRunners({ frames: 1 }) });
  assert.equal(done.covers, 3);
  const runs = coverRuns(db, renderId).runs;
  assert.equal(runs.length, 1);
  await assert.rejects(job({ db, renderId, request: { line: 'ok line' }, run: fakeRunners({ failPicker: true }) }), /mediapipe/);
  assert.equal(listCoverRuns(coverRuns(db, renderId).dir).length, 1, 'the failed run left nothing behind');
  assert.equal(fs.readdirSync(path.join(coverRuns(db, renderId).dir, 'covers')).length, 1);
  db.close();
});

test('a photo-only video or a missing clip cannot make covers', async () => {
  const db = freshDb();
  const { renderId } = await renderWithTake(db);
  const v = db.get('SELECT version_id FROM renders WHERE id = ?', renderId).version_id;
  const pkg = JSON.parse(db.get('SELECT package_json FROM content_versions WHERE id = ?', v).package_json);
  db.run('UPDATE content_versions SET package_json = ? WHERE id = ?', JSON.stringify({ ...pkg, presenter: { ...pkg.presenter, mode: 'photo' } }), v);
  await assert.rejects(job({ db, renderId, request: { line: 'ok line' }, run: fakeRunners() }), /clip of you/);
  db.run('UPDATE content_versions SET package_json = ? WHERE id = ?', JSON.stringify(pkg), v);
  db.run("UPDATE assets SET path = 'C:\\\\Windows\\\\win.ini' WHERE id = ?", pkg.presenter.assetId ?? JSON.parse(db.get('SELECT package_json FROM content_versions WHERE id = ?', v).package_json).presenter.assetId);
  await assert.rejects(job({ db, renderId, request: { line: 'ok line' }, run: fakeRunners() }), /missing/, 'a clip outside the data folder is never read');
  db.close();
});

test('he chooses a cover: it becomes the render cover; going back restores the automatic one', async () => {
  const db = freshDb();
  const { renderId } = await renderWithTake(db, { mode: 'avatar' });
  const { run } = await job({ db, renderId, request: { line: 'AI ko *CARD* doge?', prop: 'card' }, run: fakeRunners({ frames: 1 }) });
  assert.equal(listCoverRuns(coverRuns(db, renderId).dir)[0].avatar, true);
  const choice = chooseCover(db, renderId, { run, id: '1B' });
  assert.equal(choice.look, 'blast');
  const render = db.get('SELECT * FROM renders WHERE id = ?', renderId);
  assert.equal(render.cover_path, choice.file);
  assert.deepEqual(chosenCover(render).id, '1B');
  assert.equal(db.get("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'cover.choose'").n, 1);
  clearCover(db, renderId);
  const after = db.get('SELECT * FROM renders WHERE id = ?', renderId);
  assert.equal(chosenCover(after), null);
  assert.equal(after.cover_path, path.join(after.dir, 'cover.png'));
  db.close();
});

test('who chose the cover (v5 Post AI PICK): the AI (any actor but him), him, or nobody after going back', async () => {
  const db = freshDb();
  const { renderId } = await renderWithTake(db);
  const { run } = await job({ db, renderId, request: { line: 'AI ko *CARD* doge?' }, run: fakeRunners({ frames: 1 }) });
  assert.equal(coverRuns(db, renderId).chosenBy, null, 'nothing chosen yet');
  chooseCover(db, renderId, { run, id: '1A' }, 'claude-code'); // how the Paper drawing importer chooses (src/riso/file/cover.js)
  assert.equal(coverRuns(db, renderId).chosenBy, 'ai');
  chooseCover(db, renderId, { run, id: '1B' }); // his own pick
  assert.equal(coverRuns(db, renderId).chosenBy, 'owner');
  chooseCover(db, renderId, { run, id: '1C' }, 'phone');
  assert.equal(coverRuns(db, renderId).chosenBy, 'owner', 'a pick from his phone is his');
  clearCover(db, renderId);
  assert.equal(coverRuns(db, renderId).chosenBy, null);
  db.close();
});

test('the cover for upload is a JPEG made once next to it (real FFmpeg)', async () => {
  const dir = fs.mkdtempSync(path.join(paths.media, 'upload-'));
  const file = path.join(dir, 'cover-1A-pro.png');
  png(file, '<rect width="1080" height="1920" fill="#3a6"/><circle cx="540" cy="900" r="300" fill="#fd0"/>');
  const jpg = await uploadableCover(file);
  assert.equal(jpg, path.join(dir, 'cover-1A-pro.upload.jpg'));
  const head = fs.readFileSync(jpg).subarray(0, 3);
  assert.deepEqual([...head], [0xff, 0xd8, 0xff], 'a real JPEG');
  assert.ok(fs.statSync(jpg).size < 2 * 1024 * 1024, 'under YouTube\'s 2 MB');
  const made = fs.statSync(jpg).mtimeMs;
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(await uploadableCover(file), jpg);
  assert.equal(fs.statSync(jpg).mtimeMs, made, 'made once, then reused');
});

test('the upload JPEG is made again when its picture is newer, and a conversion never leaves a half file behind', async () => {
  const dir = fs.mkdtempSync(path.join(paths.media, 'upload-'));
  const file = path.join(dir, 'cover-1B-blast.png');
  png(file, '<rect width="1080" height="1920" fill="#36a"/>');
  const jpg = await uploadableCover(file);
  const old = new Date(Date.now() - 60_000);
  fs.utimesSync(jpg, old, old);                       // a copy from before the picture changed
  fs.writeFileSync(jpg, Buffer.from('half a jpeg'));  // …and broken, as a stopped conversion would have left it
  fs.utimesSync(jpg, old, old);
  assert.equal(await uploadableCover(file), jpg);
  assert.deepEqual([...fs.readFileSync(jpg).subarray(0, 3)], [0xff, 0xd8, 0xff], 'made again from the picture');
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.includes('.part')), [], 'no temporary file left');
});

test('a stored clip path is never handed to a program as it is: URL-like, relative or not a video', async () => {
  const db = freshDb();
  const { renderId } = await renderWithTake(db);
  const v = db.get('SELECT version_id FROM renders WHERE id = ?', renderId).version_id;
  const assetId = JSON.parse(db.get('SELECT package_json FROM content_versions WHERE id = ?', v).package_json).presenter.assetId;
  const real = db.get('SELECT path FROM assets WHERE id = ?', assetId).path;
  const notes = path.join(paths.uploads, 'notes.txt');
  fs.writeFileSync(notes, 'not a video');
  const relative = path.relative(process.cwd(), real);
  const relativeForm = path.isAbsolute(relative) ? [] : [relative]; // on another drive Windows has no relative form: it gives the real path back
  for (const bad of [`http://127.0.0.1:9/../../${real}`, ...relativeForm, notes, path.join(paths.data, 'app.db')]) {
    db.run('UPDATE assets SET path = ? WHERE id = ?', bad, assetId);
    await assert.rejects(job({ db, renderId, request: { line: 'ok line' }, run: fakeRunners() }), /missing/, bad);
  }
  db.close();
});

test('control characters never reach the drawing; covers.json is read as untrusted', () => {
  assert.throws(() => coverRequest({ line: 'AI \u0001 fix' }), (err) => err.status === 422);
  assert.throws(() => coverRequest({ line: 'AI fix', badge: 'x\uD800' }), (err) => err.status === 422);
  const renderDir = fs.mkdtempSync(path.join(paths.media, 'render-'));
  const run = '20261014T030000Z';
  fs.mkdirSync(path.join(renderDir, 'covers', run), { recursive: true });
  fs.writeFileSync(path.join(renderDir, 'covers', run, 'covers.json'), JSON.stringify({
    run: '../..', line: 'x',
    candidates: [
      { id: '1A', look: 'pro', file: 'cover-1A-pro.png' },
      { id: '1B', look: 'blast', file: '../../../app.db' },
      { id: '9Z', look: 'pro', file: 'cover-9Z-pro.png' },
      { id: '1C', look: 'neon', file: 'cover-1C-neon.png' },
      { id: '2A', look: 'pro', file: 7 },
    ],
  }));
  const [listed] = listCoverRuns(renderDir);
  assert.equal(listed.run, run, 'the folder name wins over the file');
  assert.deepEqual(listed.candidates.map((c) => c.id), ['1A'], 'only well-formed candidates are listed');
});

test('a stored choice is rebuilt from its run and id, never trusted as a path', async () => {
  const db = freshDb();
  const { renderId } = await renderWithTake(db);
  const { run } = await job({ db, renderId, request: { line: 'ok line' }, run: fakeRunners({ frames: 1 }) });
  const render = () => db.get('SELECT * FROM renders WHERE id = ?', renderId);
  chooseCover(db, renderId, { run, id: '1A' });
  const stored = JSON.parse(render().cover_choice_json);
  assert.equal(stored.file, undefined, 'no path is stored in the choice');
  db.run('UPDATE renders SET cover_choice_json = ? WHERE id = ?', JSON.stringify({ ...stored, file: path.join(paths.data, 'app.db') }), renderId);
  assert.match(chosenCover(render()).file, /cover-1A-pro\.png$/, 'a planted path is ignored');
  db.run('UPDATE renders SET cover_choice_json = ? WHERE id = ?', JSON.stringify({ ...stored, look: '../../x' }), renderId);
  assert.equal(chosenCover(render()), null);
  db.run('UPDATE renders SET cover_choice_json = ? WHERE id = ?', JSON.stringify(stored), renderId);
  assert.equal(chosenCover({ ...render(), dir: path.join(paths.data, 'elsewhere') }), null, 'a render folder outside media is never used');
  db.close();
});

test('cover sets per video are capped (the chosen one is kept) and a full disk refuses a new run', async () => {
  const db = freshDb();
  const { renderId } = await renderWithTake(db);
  const runs = [];
  for (let i = 0; i < 12; i += 1) {
    const r = await job({ db, renderId, request: { line: `set ${i}`, looks: ['pro'] }, from: runs.length ? runs[0] : null, run: fakeRunners({ frames: 1 }) });
    runs.push(r.run);
  }
  chooseCover(db, renderId, { run: runs[1], id: '1A' });
  await job({ db, renderId, request: { line: 'one more', looks: ['pro'] }, from: runs[0], run: fakeRunners({ frames: 1 }) });
  const left = listCoverRuns(coverRuns(db, renderId).dir).map((r) => r.run);
  assert.equal(left.length, 12);
  assert.ok(left.includes(runs[0]), 'frames other sets draw on are kept');
  assert.ok(left.includes(runs[1]), 'the chosen set is kept');
  assert.ok(!left.includes(runs[2]), 'the oldest set nobody needs went');
  const full = () => ({ bavail: 10, bsize: 4096 });
  await assert.rejects(job({ db, renderId, request: { line: 'ok line' }, run: fakeRunners(), statfs: full }), (err) => err.code === 'disk_low');
  db.close();
});

test('a long chain of word changes never removes the set the next change draws on', async () => {
  const db = freshDb();
  const { renderId } = await renderWithTake(db);
  const first = await job({ db, renderId, request: { line: 'set 0', looks: ['pro'] }, run: fakeRunners({ frames: 1 }) });
  chooseCover(db, renderId, { run: first.run, id: '1A' });
  let latest = first.run;
  for (let i = 1; i <= 13; i += 1) {
    latest = (await job({ db, renderId, request: { line: `set ${i}`, looks: ['pro'] }, from: latest, run: fakeRunners() })).run;
  }
  const left = listCoverRuns(coverRuns(db, renderId).dir);
  assert.equal(left.length, 12, 'capped: the sets in between went');
  assert.equal(left[0].run, latest, 'every change in the chain worked');
  assert.ok(left.some((r) => r.run === first.run), 'the set that made the frames (and is chosen) stays');
  db.close();
});

test('new words on the frames of an earlier set take no new frames or cut-outs', async () => {
  const db = freshDb();
  const { renderId } = await renderWithTake(db);
  const first = await job({ db, renderId, request: { line: 'ChatGPT *BHOOL* gaya?' }, run: fakeRunners({ frames: 2 }) });
  const counting = fakeRunners();
  const again = await job({ db, renderId, request: { line: 'AI *fix* karo', badge: 'NEW' }, from: first.run, run: counting });
  assert.equal(again.covers, 6);
  assert.deepEqual(counting.calls, { picker: 0, refiner: 0, matte: 0, exec: 0 }, 'no Python, no MODNet, no FFmpeg');
  const [latest] = listCoverRuns(coverRuns(db, renderId).dir);
  assert.equal(latest.from, first.run);
  assert.equal(latest.line, 'AI *fix* karo');
  const stillPath = path.join(coverRuns(db, renderId).dir, 'covers', latest.frames[0].still);
  assert.ok(fs.existsSync(stillPath), 'frames are referenced where they were made');
  await assert.rejects(job({ db, renderId, request: { line: 'ok line' }, from: '20991231T000000Z', run: fakeRunners() }), (err) => err.code === 'cover_frames_missing');
  db.close();
});

test('only a real candidate of that render can be chosen (no paths, no other folders)', async () => {
  const db = freshDb();
  const { renderId } = await renderWithTake(db);
  const { run } = await job({ db, renderId, request: { line: 'ok line' }, run: fakeRunners({ frames: 1 }) });
  for (const bad of [{ run: '../..', id: '1A' }, { run, id: '../../x' }, { run, id: '9Z' }, { run: '20991231T000000Z', id: '1A' }, { run: `${run}/../${run}`, id: '1A' }]) {
    assert.throws(() => chooseCover(db, renderId, bad), (err) => [404, 422].includes(err.status), JSON.stringify(bad));
  }
  assert.throws(() => chooseCover(db, 'rnd_nope', { run, id: '1A' }), (err) => err.status === 404);
  // A stored choice pointing outside the render's covers is ignored, not uploaded.
  db.run('UPDATE renders SET cover_choice_json = ? WHERE id = ?', JSON.stringify({ run, id: '1A', file: path.join(paths.data, 'app.db') }), renderId);
  assert.equal(chosenCover(db.get('SELECT * FROM renders WHERE id = ?', renderId)), null);
  db.close();
});
