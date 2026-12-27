// His real outline in one picture of his take, for "Play it" on the Edit screen. The pictures here are drawn boxes, and
// the cut-out model is stood in for.
import { freshDb } from './helpers.js';
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { paths } from '../src/config.js';
import { ffmpeg } from '../src/media/ffmpeg.js';
import { outlineOf } from '../src/media/fx-outline.js';
import { createRouter } from '../src/web/http.js';
import { registerFxOutline } from '../src/web/api-fx-outline.js';
import { phoneBlocked } from '../src/web/phone.js';
import { TAKE, seedVideo } from './caption-anchors-helpers.js';

/** A head, a neck and shoulders as white boxes on black: what the model would give for a drawn figure. */
const FIGURE = 'drawbox=x=88:y=112:w=80:h=100:c=white:t=fill,drawbox=x=108:y=212:w=40:h=24:c=white:t=fill,drawbox=x=20:y=236:w=216:h=212:c=white:t=fill,format=gray';
const drawMatte = (out, figure = FIGURE) => ffmpeg(['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=black:s=256x448:r=15:d=0.2', '-vf', figure, '-c:v', 'ffv1', out]);

let video;
let cuts = [];
const cut = async ({ video: clip, out }) => { cuts.push(clip); await drawMatte(out); return { r: {} }; };
const ask = (more = {}) => outlineOf({ db: video.db, contentId: video.item.id, takeId: TAKE, time: 1, cut, ready: () => true, ...more });

before(async () => {
  video = await seedVideo('fx-outline');
  const file = path.join(paths.data, 'fx-outline-take.mp4');
  await ffmpeg(['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=360x640:r=30:d=3', '-pix_fmt', 'yuv420p', file]);
  video.db.run('UPDATE assets SET path = ? WHERE id = ?', file, TAKE);
});

test('the outline of one picture: his head box, what is under it, and the matte; the second time it is kept', async () => {
  cuts = [];
  const first = await ask();
  const [head, below] = first.boxes;
  // the drawn head: x 88..168 of 256, y 112..212 of 448, in the video's 1080 x 1920
  assert.ok(Math.abs(head.x - 371) <= 24 && Math.abs(head.w - 338) <= 40, JSON.stringify(head));
  // the neck is measured somewhere in the drawn neck (y 212..236)
  assert.ok(Math.abs(head.y - 480) <= 30 && head.y + head.h >= 900 && head.y + head.h <= 1012, JSON.stringify(head));
  assert.deepEqual([below.x, below.w, below.y], [0, 1080, head.y + head.h]);
  const png = Buffer.from(first.matte.replace('data:image/png;base64,', ''), 'base64');
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [540, 960]);
  assert.deepEqual(await ask(), first);
  assert.equal(cuts.length, 1, 'the kept one is read, the model does not run again');
  await ask({ time: 2 });
  assert.equal(cuts.length, 2, 'another picture is another cut');
});

test('refused: a take of another video, a time outside it, no cut-out model, a picture with nobody in it', async () => {
  await assert.rejects(ask({ contentId: 'vid_other' }), /not found/);
  await assert.rejects(ask({ takeId: 'ast_joined' }), /not found/);
  await assert.rejects(ask({ time: 30 }), /outside/);
  await assert.rejects(ask({ time: 1.5, ready: () => false }), /cut-out model is not on this computer/);
  const empty = async ({ out }) => { await drawMatte(out, 'format=gray'); return { r: {} }; };
  await assert.rejects(ask({ time: 1.5, cut: empty }), /could not be found/);
});

test('one at a time: the same picture asked twice is one job, another one waits its turn', async () => {
  cuts = [];
  let go;
  const held = new Promise((done) => { go = done; });
  const slow = async (given) => { await held; return cut(given); };
  const one = ask({ time: 0.5, cut: slow });
  const same = ask({ time: 0.5, cut: slow });
  await assert.rejects(ask({ time: 0.8, cut: slow }), (err) => err.status === 409 && /still being worked on/.test(err.message));
  go();
  assert.deepEqual(await same, await one);
  assert.equal(cuts.length, 1);
});

test('the route checks what it is given, and the phone cannot start it', async () => {
  assert.equal(phoneBlocked('POST', '/api/fx-outline'), true);
  const router = createRouter();
  registerFxOutline(router, { db: freshDb('fx-outline-route') });
  const post = async (body) => {
    const route = router.match('POST', '/api/fx-outline');
    const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), { headers: {} });
    try { await route.handler(req, { writeHead() {}, end() {} }, route.params); return 200; } catch (err) { return err.status ?? 500; }
  };
  assert.equal(await post({ contentId: 'vid_1', takeId: 'ast_1' }), 422);
  assert.equal(await post({ contentId: 'vid_1', takeId: 'ast_1', time: -1 }), 422);
  assert.equal(await post({ contentId: 'vid_1', takeId: 'ast_1', time: 1, path: 'x' }), 422);
  assert.equal(await post({ contentId: 'vid_1', takeId: 'ast_1', time: 1 }), 404);
});
