// His head in a take is measured once from a few of its pictures and kept; the takes of one video together say how much room his hair leaves.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { freshDb } from './helpers.js';
import { ffmpeg, probe } from '../src/media/ffmpeg.js';
import { svgToPng } from '../src/media/slides.js';
import { faceOf, facesIn, keptFace, ownFace, picturesOf } from '../src/media/take-face.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'take-face-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

/** A made-up person as a matte: a round head from `top` to `chin`, a neck and shoulders. */
const person = (top, chin) => `<svg xmlns="http://www.w3.org/2000/svg" width="540" height="960"><rect width="540" height="960" fill="#000"/><g fill="#fff"><ellipse cx="270" cy="${(top + chin) / 2}" rx="${(chin - top) * 0.38}" ry="${(chin - top) / 2}"/>`
  + `<rect x="235" y="${chin - 30}" width="70" height="70"/><path d="M60 960 L60 ${chin + 110} Q60 ${chin + 40} 200 ${chin + 34} L340 ${chin + 34} Q480 ${chin + 40} 480 ${chin + 110} L480 960 Z"/></g></svg>`;

async function take(name, size = '540x960', seconds = 4) {
  const file = path.join(dir, `${name}.mp4`);
  await ffmpeg(['-y', '-v', 'error', '-f', 'lavfi', '-i', `color=c=0x99aabb:s=${size}:r=30:d=${seconds}`, '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', file]);
  return { path: file, sha256: `sha-${name}` };
}
/** Stands in for the cut-out model: the matte of a person whose head is where `where` says. */
const cutWith = (where, seen = []) => async ({ video, out }) => {
  const v = (await probe(video)).streams[0];
  seen.push([v.width, v.height, Number(v.nb_frames)]);
  const png = `${out}.png`;
  fs.writeFileSync(png, svgToPng(person(...where)));
  await ffmpeg(['-y', '-v', 'error', '-loop', '1', '-framerate', '2', '-i', png, '-t', '4', '-c:v', 'ffv1', '-pix_fmt', 'gray', out]);
  return { r: {}, engine: 'test' };
};

test('a take is measured once, from eight pictures of it, and kept by what is in the file', async () => {
  const root = path.join(dir, 'kept');
  const seen = [];
  const file = await take('one');
  const opts = { root, ready: () => true, cut: cutWith([260, 470], seen) };
  assert.equal(keptFace(file, { root }), undefined, 'not measured yet');
  const [face] = await facesIn([file], opts);
  assert.ok(Math.abs(face.headTop - 260 / 960) < 0.012, `hair ${face.headTop}`);
  assert.ok(face.neck > 470 / 960 - 0.03 && face.neck < 510 / 960, `neck ${face.neck}`);
  assert.ok(face.faceY > face.headTop && face.faceY < face.neck);
  assert.deepEqual(seen, [[540, 960, 8]]);
  assert.deepEqual((await facesIn([file], opts))[0], face);
  assert.equal(seen.length, 1, 'the second time nothing is cut out');
  assert.deepEqual(keptFace(file, { root }), face);
  assert.deepEqual(fs.readdirSync(path.join(root, fs.readdirSync(root)[0])), ['facts.json'], 'no picture of him is kept');
});

test('without the model nothing is measured and nothing is kept; a take in which nobody is found is not asked again', async () => {
  const root = path.join(dir, 'none');
  const file = await take('two', '640x360', 2);
  const never = () => assert.fail('no cut-out without the model');
  assert.deepEqual(await facesIn([file], { root, ready: () => false, cut: never }), [null]);
  assert.equal(fs.existsSync(root), false);
  let asked = 0;
  const nobody = async () => { asked += 1; return null; };
  assert.deepEqual(await facesIn([file], { root, ready: () => true, cut: nobody }), [null]);
  assert.deepEqual(await facesIn([file], { root, ready: () => true, cut: nobody }), [null]);
  assert.equal(asked, 1);
  const lines = [];
  const broken = async () => { throw new Error('out of memory'); };
  assert.deepEqual(await facesIn([await take('three')], { root, ready: () => true, cut: broken, log: (line) => lines.push(line) }), [null], 'a video is made without it');
  assert.match(lines.join(' '), /out of memory/);
});

test('over the takes of one video: his face in the middle of them, his hair where it is highest, his neck where it is lowest', () => {
  assert.deepEqual(faceOf([{ faceY: 0.37, headTop: 0.27, neck: 0.48 }, null, { faceY: 0.42, headTop: 0.31, neck: 0.56 }, { faceY: 0.38, headTop: 0.28, neck: 0.5 }]), { faceY: 0.38, headTop: 0.27, neck: 0.56 });
  assert.equal(faceOf([null]), null);
  assert.equal(faceOf([]), null);
});

test('what was measured in the 9:16 picture is told as shares of a taller picture', () => {
  const face = { faceY: 0.4, headTop: 0.3, neck: 0.5 };
  assert.deepEqual(ownFace(face, { iw: 1080, ih: 1920 }), face);
  assert.deepEqual(ownFace(face, { iw: 1920, ih: 1080 }), face);
  const tall = ownFace(face, { iw: 1080, ih: 2160 });
  assert.ok(Math.abs(tall.faceY - (0.4 * 1920 + 120) / 2160) < 1e-9);
  assert.equal(ownFace(null, { iw: 1080, ih: 2160 }), null);
});

test('the pictures of a video are the takes it keeps, else its own clip', () => {
  const db = freshDb();
  const here = path.join(dir, 'one.mp4');
  for (const [id, file] of [['ast_a', here], ['ast_b', here], ['ast_gone', path.join(dir, 'gone.mp4')]]) {
    db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, license, attribution, usage_rights, created_at) VALUES (?, 'take_video', ?, 'x', ?, 'user_upload', '', '', 'owned', '2026-12-01')", id, file, `sha-${id}`);
  }
  const clip = { path: here, sha256: 'sha-clip' };
  const plan = (...takes) => ({ takePlan: { lines: takes.map(([takeId, status]) => ({ takeId, status })) } });
  assert.deepEqual(picturesOf(db, plan(['ast_a', 'kept'], ['ast_b', 'out'], ['ast_a', 'kept']), clip).map((t) => t.sha256), ['sha-ast_a']);
  assert.deepEqual(picturesOf(db, plan(['ast_a', 'kept'], ['ast_gone', 'kept']), clip), [clip], 'a take that is not on this computer');
  assert.deepEqual(picturesOf(db, {}, clip), [clip]);
  assert.deepEqual(picturesOf(db, {}, null), []);
});
