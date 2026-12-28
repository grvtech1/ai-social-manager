// What the Edit screen reads to put one of his files over his words (GET /api/content/:id/editor/over, GET /api/files/:id/still):
// the files that can stand there, those the video shows already, whether the words are free, where a file lies. Made-up files.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { OVER_PAGE } from '../src/content/over-files.js';
import { fileHere, PLACE_WORDS } from '../src/content/over-words.js';
import { CARD_STYLE_IDS, cardStyle } from '../src/media/card-style.js';
import { forScreen } from '../src/content/caption-anchor-context.js';
import { commandEditorDraft, getEditorDraft } from '../src/content/edit-drafts.js';
import { ffmpeg } from '../src/media/ffmpeg.js';
import { SCREEN_ANALYSIS_VERSION } from '../src/media/screen-analyze.js';
import { takeFramesDir } from '../src/media/take-frames.js';
import { createRouter } from '../src/web/http.js';
import { registerOverWords } from '../src/web/api-over-words.js';
import { call, contentRouter } from './files-fixture.js';
import { skipUnlessFfmpeg } from './insert-trace-fixture.js';
import { FACE_WHY } from '../src/content/his-face.js';
import { addFile, over, overInsert, overWorld, setOver } from './over-words-fixture.js';

const router = (w) => {
  const r = createRouter();
  registerOverWords(r, { db: w.db, getSettings: () => w.settings });
  return r;
};
const ask = async (w, query = '') => {
  const reply = await call(router(w), 'GET', `/api/content/${w.item.id}/editor/over${query}`);
  assert.equal(reply.status, 200, reply.error?.message);
  return reply.data;
};
const ids = (list) => list.map((f) => f.id);
/** The scan the app keeps with his takes: his face in them, `h` of the height from hairline to chin. */
const sits = (w, cy, h) => w.db.run("UPDATE assets SET meta_json = json_set(meta_json, '$.takeFace', json(?)) WHERE id IN ('tk_a', 'tk_b')", JSON.stringify({ fps: 2, rows: Array.from({ length: 48 }, (_, i) => [i / 2, 0.05, 0, 0.3, 100, 0.5, cy, h, 1]) }));

test('his clips and pictures of this video and of the library, newest first; no other kind, no other video, none that is gone', async () => {
  const w = overWorld();
  const { files, next } = await ask(w);
  assert.deepEqual([...ids(files)].sort(), ['ast_clip', 'ast_pic', 'ast_short', 'ast_wide']);
  assert.equal(next, null);
  addFile(w.db, null, 'ast_newest', 'stock_video', { seconds: 4 });
  w.db.run("UPDATE assets SET created_at = '2099-01-01T00:00:00.000Z' WHERE id = 'ast_newest'");
  const [first] = (await ask(w)).files;
  assert.deepEqual(first, { id: 'ast_newest', kind: 'stock_video', name: w.db.get("SELECT original_name AS n FROM assets WHERE id = 'ast_newest'").n, addedAt: '2099-01-01T00:00:00.000Z', moving: true, seconds: 4, ai: false, label: null, url: '/files/uploads/ast_newest.bin' });
});

test('a picture has no length, an AI file says so, and the answer never holds a path of this computer', async () => {
  const w = overWorld();
  addFile(w.db, null, 'ast_robot', 'generated_image', { origin: 'ai_generated' });
  const data = await ask(w);
  const of = (id) => data.files.find((f) => f.id === id);
  assert.deepEqual([of('ast_pic').moving, of('ast_pic').seconds, of('ast_pic').ai], [false, null, false]);
  assert.deepEqual([of('ast_robot').ai, of('ast_robot').label], [true, 'AI-generated'], 'the player writes on it what the video does');
  const text = JSON.stringify(data);
  assert.ok(!text.includes(JSON.stringify(paths.data).slice(1, -1)) && !text.includes(paths.data.replaceAll('\\', '/')), text.slice(0, 300));
});

test('found by its name and by the words of a page; a page of the list at a time', async () => {
  const w = overWorld();
  addFile(w.db, null, 'ast_page', 'page_still', { name: 'page.png', meta: { title: 'Release notes', words: ['quieter', 'nights'] } });
  addFile(w.db, null, 'ast_boat', 'image', { name: 'boat at sea.jpg' });
  assert.deepEqual(ids((await ask(w, '?q=boat')).files), ['ast_boat']);
  assert.deepEqual(ids((await ask(w, '?q=quieter%20nights')).files), ['ast_page']);
  assert.deepEqual((await ask(w, '?q=nothing-like-it')).files, []);
  for (let n = 0; n < OVER_PAGE; n += 1) addFile(w.db, null, `ast_many${n}`, 'image', { name: `boat ${n}.jpg` });
  const first = await ask(w, '?q=boat');
  assert.equal(first.files.length, OVER_PAGE);
  const rest = await ask(w, `?q=boat&after=${encodeURIComponent(first.next)}`);
  assert.equal(rest.files.length, 1);
  assert.equal(rest.next, null);
  assert.equal(new Set([...ids(first.files), ...ids(rest.files)]).size, OVER_PAGE + 1);
});

test('a file that is gone is not offered, whatever page it would stand on', async () => {
  const w = overWorld();
  for (let n = 0; n < OVER_PAGE; n += 1) addFile(w.db, null, `ast_lost${n}`, 'image', { onDisk: false });
  assert.deepEqual([...ids((await ask(w)).files)].sort(), ['ast_clip', 'ast_pic', 'ast_short', 'ast_wide']);
});

test('the files the draft shows over his words come with it, a lost one with the reason', async () => {
  const w = overWorld({ inserts: [overInsert(4, 9, over('ast_gone'))] });
  const { rev } = getEditorDraft(w.db, w.item.id);
  commandEditorDraft(w.db, w.item.id, rev, setOver(12, 16, over('ast_wide', { start: 3 })), {});
  const { used } = await ask(w, '?q=nothing-like-it');
  assert.deepEqual([...ids(used)].sort(), ['ast_gone', 'ast_wide']);
  const gone = used.find((f) => f.id === 'ast_gone');
  assert.equal(gone.url, null);
  assert.match(gone.why, /gone from this computer/);
  assert.equal('why' in used.find((f) => f.id === 'ast_wide'), false);
});

test('a recording whose private parts are not hidden yet is shown with what to do, not with its open picture', async () => {
  const w = overWorld();
  const row = w.db.get("SELECT * FROM assets WHERE id = 'ast_clip'");
  w.db.run('UPDATE assets SET meta_json = ? WHERE id = ?', JSON.stringify({ durationS: 10, screen: { v: 0, sha: row.sha256, privacy: { blurs: [{}] } } }), row.id);
  const clip = (await ask(w)).files.find((f) => f.id === 'ast_clip');
  assert.equal(clip.url, null);
  assert.match(clip.why, /not ready.*press Look again/);
});

test('whether the words are free: said before he chooses a file, in the words of the refusal', async () => {
  const w = overWorld();
  assert.equal((await ask(w, '?takeId=tk_a&fromWord=6&toWord=9')).taken, null);
  assert.equal((await ask(w, '?takeId=tk_a&fromWord=0&toWord=3')).taken, PLACE_WORDS.opening);
  assert.equal((await ask(w)).taken, null, 'asked without words');
  assert.equal((await ask(w, '?takeId=tk_a&fromWord=900&toWord=901')).taken, null, 'the command itself refuses those');
  const split = overWorld({ layout: 'split' });
  assert.equal((await ask(split, '?takeId=tk_a&fromWord=6&toWord=9')).taken, PLACE_WORDS['split-video']);
});

test('the small label on a file has the ink of this video\'s cards, as the finished video draws it', async () => {
  const inks = [];
  for (const id of CARD_STYLE_IDS) inks.push((await ask(overWorld({ change: (pkg) => ({ ...pkg, cardStyle: id }) }))).lay.ink);
  assert.deepEqual(inks, CARD_STYLE_IDS.map((id) => cardStyle(id).ink));
  assert.ok(new Set(inks).size > 1, 'not one colour for all');
});

test('where it can stand: the measures of this video, and no print when there is no space above his head', async () => {
  const w = overWorld();
  const usual = await ask(w);
  assert.deepEqual(usual.places.map((p) => [p.key, p.why ?? null]), [['full', null], ['above', null], ['print', FACE_WHY.no_tool]], 'nobody measured his head, and nothing here can');
  assert.equal(usual.places[2].say, true, 'the panel says why');
  assert.deepEqual(usual.lay.half, { hair: 438, chin: 1008, line: 1450, lowest: 1100, cap: 112, top: 220, x: 72, shift: 0, measured: false });
  assert.deepEqual([usual.lay.zone.x, usual.lay.zone.w], [72, 936]);
  assert.deepEqual(usual.lay.corner, { x: w.settings.production.safeArea.left, y: w.settings.production.safeArea.top + 24 });
  assert.equal(usual.lay.faceY, w.settings.presenter.focusY);
  // his hair at row 622: there is space for a print, and he stays where he filmed himself
  sits(w, 0.46, 0.16);
  const low = await ask(w);
  assert.deepEqual([low.lay.faceY, low.lay.shift, low.lay.hairAt, low.lay.zone.y, low.lay.zone.y + low.lay.zone.h], [0.46, 0, 622, 260, 622 - 30]);
  // at row 487 he comes down as far as a print of 300 px needs, and it ends above his hair there
  sits(w, 0.4, 0.172);
  const high = await ask(w);
  assert.deepEqual([high.lay.shift, high.lay.zone.h], [102, 300]);
  assert.equal(high.places.find((p) => p.key === 'print').why, undefined);
  // a face that fills the picture leaves none, however far he comes down
  sits(w, 0.45, 0.42);
  assert.match((await ask(w)).places.find((p) => p.key === 'print').why, /space above your head/);
});

test('the draft says where the finished video has him, for the player; not for a video that is not built round his face', () => {
  const placeOf = (w) => forScreen(w.db, w.item.id, getEditorDraft(w.db, w.item.id)).hisPlace;
  const w = overWorld();
  sits(w, 0.46, 0.16);
  const own = placeOf(w);
  assert.deepEqual([own.shift, own.faceAt, own.hairAt, own.measured], [0, 0.46, 622, true]);
  const { rev } = getEditorDraft(w.db, w.item.id);
  commandEditorDraft(w.db, w.item.id, rev, setOver(12, 16, over('ast_pic', { place: 'print' })), {});
  sits(w, 0.4, 0.172);
  assert.equal(placeOf(w).shift, 102, 'he comes down for the print');
  const half = (pkg) => ({ ...pkg, scenes: pkg.scenes.map((s, i) => ({ ...s, layout: i ? 'split' : 'face' })) });
  assert.equal(placeOf(overWorld({ change: half })).shift, 308, 'half screens with cards: the place that look was made for (0.56 - 0.4 of the height)');
  assert.equal(placeOf(overWorld({ layout: 'split' })), null);
});

test('a still of his screen shows what the video shows: the copy without the hidden parts, never the recording itself', { skip: skipUnlessFfmpeg() }, async () => {
  const w = overWorld();
  const made = async (name, size) => {
    const file = path.join(paths.uploads, name);
    await ffmpeg(['-y', '-v', 'error', '-f', 'lavfi', '-i', `testsrc2=size=${size}:rate=10:duration=2`, '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', file]);
    return file;
  };
  const [raw, clean] = [await made('screen-raw.mp4', '360x360'), await made('ast_screen01.clean-1.mp4', '640x360')];
  const scan = { v: SCREEN_ANALYSIS_VERSION, sha: 'sha-ast_screen01', clean: { file: clean, blurred: 1 }, privacy: { blurs: [{}] } };
  addFile(w.db, null, 'ast_screen01', 'screen_recording', { file: raw, onDisk: false, seconds: 2, meta: { screen: scan } });
  assert.deepEqual(jpegSize((await fetchStill(w, '/api/files/ast_screen01/still?t=1')).body), { w: 320, h: 180 });
  fs.rmSync(clean);
  assert.equal((await fetchStill(w, '/api/files/ast_screen01/still?t=0.5')).status >= 400, true, 'no copy that hides it: no picture');
});

test('a file on another computer is not even looked for', (t) => {
  const looked = t.mock.method(fs, 'existsSync', () => true);
  assert.equal(fileHere(String.raw`\\another-computer\share\clip.mp4`), false);
  assert.equal(looked.mock.callCount(), 0);
});

test('an unknown video is not found', async () => {
  const w = overWorld();
  assert.equal((await call(router(w), 'GET', '/api/content/cnt_nothing/editor/over')).status, 404);
});

test('a still of a clip: its whole picture, once made it is kept, and it goes with the file', { skip: skipUnlessFfmpeg() }, async () => {
  const w = overWorld();
  const file = path.join(paths.uploads, 'wide-still.mp4');
  await ffmpeg(['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=10:duration=2', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', file]);
  addFile(w.db, null, 'ast_still01', 'stock_video', { file, onDisk: false, seconds: 2 });
  const got = await fetchStill(w, '/api/files/ast_still01/still?t=1');
  assert.equal(got.status, 200);
  assert.deepEqual(jpegSize(got.body), { w: 320, h: 180 });
  assert.deepEqual(fs.readdirSync(takeFramesDir('ast_still01')), ['1000.jpg']);
  assert.equal((await fetchStill(w, '/api/files/ast_still01/still?t=-1')).status, 422);
  assert.equal((await fetchStill(w, '/api/files/ast_pic/still?t=0')).status, 404, 'a picture is shown as it is');
  assert.equal((await fetchStill(w, '/api/files/tk_a/still?t=0')).status, 404, 'a take has its own');
  assert.equal((await fetchStill(w, '/api/files/ast_nothing/still?t=0')).status, 404);
  assert.equal((await call(contentRouter(w.db), 'DELETE', '/api/assets/ast_still01')).status, 200);
  assert.equal(fs.existsSync(takeFramesDir('ast_still01')), false);
});

/** One GET that answers with a file: { status, body } (serveFile writes a stream). */
async function fetchStill(w, url) {
  const { createServer } = await import('node:http');
  const r = router(w);
  const server = createServer(async (req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    const route = r.match(req.method, u.pathname);
    try {
      await route.handler(req, res, route.params, u);
    } catch (err) {
      res.writeHead(err.status ?? 500);
      res.end(err.message);
    }
  });
  await new Promise((done) => { server.listen(0, '127.0.0.1', done); });
  try {
    const reply = await fetch(`http://127.0.0.1:${server.address().port}${url}`);
    return { status: reply.status, body: Buffer.from(await reply.arrayBuffer()) };
  } finally {
    server.closeAllConnections();
    await new Promise((done) => { server.close(done); });
  }
}

/** Width and height in a JPEG's own header. */
function jpegSize(buf) {
  for (let at = 2; at < buf.length;) {
    const [mark, size] = [buf[at + 1], buf.readUInt16BE(at + 2)];
    if (mark >= 0xc0 && mark <= 0xc3) return { w: buf.readUInt16BE(at + 7), h: buf.readUInt16BE(at + 5) };
    at += 2 + size;
  }
  return null;
}
