// Where his head is in what he recorded: measured once a take, on this computer, from a few of its pictures with the cut-out the app already has, and kept
// under what is in the file. Shares of the height of the 9:16 picture a video shows of it (filled, the middle kept: assemble.js takePicture). Nothing is
// guessed here: without the model, or when nobody is found, the answer is null.
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../config.js';
import { jobSignal } from '../core/job-context.js';
import { keptFacts, keptFor } from './cutout/keep.js';
import { durationOf, ffmpeg } from './ffmpeg.js';
import { cutOut, matteEngine, matteModelReady } from './matte.js';
import { SAMPLE_FPS, silhouette } from './silhouette.js';

const PICTURES = 8;
const [W, H] = [540, 960];
const rootDir = () => path.join(paths.data, 'cache', 'take-face');
const keyOf = (file) => ({ what: 'take-face-1', take: file.sha256 });
const canMeasure = () => matteEngine() === 'rvm' || matteModelReady(); // never a download for this
const round = (x) => Math.round(x * 1000) / 1000;
/** The value one in eight of the pictures lies beyond, so that a single raised hand does not count as his hair. */
const nearEnd = (values, end) => [...values].sort((a, b) => (a - b) * end)[Math.floor(values.length / PICTURES)];

/** Cuts him out of eight pictures of the take and reads his head from them. The folder is left empty. */
async function measure(dir, file, { cut, read, log }) {
  const at = (name) => path.join(dir, name);
  const seconds = await durationOf(file.path);
  for (let i = 0; i < PICTURES; i += 1) {
    await ffmpeg(['-y', '-v', 'error', '-ss', ((seconds * (i + 0.5)) / PICTURES).toFixed(3), '-i', file.path, '-frames:v', '1', '-vf', `scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},setsar=1`, at(`${i}.png`)]);
  }
  await ffmpeg(['-y', '-v', 'error', '-framerate', String(SAMPLE_FPS), '-i', at('%d.png'), '-c:v', 'libx264', '-crf', '8', '-pix_fmt', 'yuv420p', at('few.mp4')]);
  const made = await cut({ video: at('few.mp4'), out: at('matte.mkv'), rate: SAMPLE_FPS, label: 'your face', log });
  const shape = made ? await read(at('matte.mkv'), { dir, seconds: PICTURES / SAMPLE_FPS }) : null;
  for (const name of fs.readdirSync(dir)) fs.rmSync(at(name), { force: true });
  if (!shape) return { face: null };
  const of = (name) => shape.samples.map((s) => s[name]);
  return { face: { faceY: shape.faceY, headTop: round(nearEnd(of('headTop'), 1)), neck: round(nearEnd(of('neck'), -1)) } };
}

/** What is kept of a take { path, sha256 }: { faceY, headTop, neck }, null (nobody was found), or undefined (not measured yet). */
export function keptFace(file, { root = rootDir() } = {}) {
  return keptFacts(keyOf(file), root)?.face;
}

/** His head in each of these files, measured where it is not known yet; null for one that cannot be measured (a video is made without it). */
export async function facesIn(files, { log = () => {}, root = rootDir(), ready = canMeasure, cut = cutOut, read = silhouette } = {}) {
  const faces = [];
  for (const file of files) {
    const kept = keptFace(file, { root });
    if (kept !== undefined || !ready()) {
      faces.push(kept ?? null);
      continue;
    }
    faces.push(await keptFor(keyOf(file), (dir) => measure(dir, file, { cut, read, log }), { root }).then((k) => k.facts.face, (err) => {
      if (jobSignal()?.aborted) throw err; // a cancelled job ends here
      log(`your face could not be measured in this take (${String(err.message).slice(0, 160)})`, null, 'warn');
      return null;
    }));
  }
  return faces;
}

/** His head over the takes of one video: his face in the middle of them, his hair where it is highest, his neck where it is lowest; null when none was measured. */
export function faceOf(faces) {
  const known = faces.filter(Boolean);
  if (!known.length) return null;
  const of = (name) => known.map((f) => f[name]).sort((a, b) => a - b);
  return { faceY: of('faceY')[Math.floor(known.length / 2)], headTop: of('headTop')[0], neck: of('neck').at(-1) };
}

/** The same head as shares of the height of a picture of iw x ih, which may be taller than the 9:16 part it was measured in. */
export function ownFace(face, { iw, ih }) {
  const over = Math.max(1, ((ih / iw) * 9) / 16); // how many times as tall
  const own = (y) => (over === 1 ? y : (y + (over - 1) / 2) / over);
  return face && { faceY: own(face.faceY), headTop: own(face.headTop), neck: own(face.neck) };
}

/** The files a video's picture of him comes from: the takes it keeps, all on this computer, else its own clip. */
export function picturesOf(db, pkg, clip) {
  const ids = [...new Set((pkg.takePlan?.lines ?? []).filter((l) => l.status === 'kept').map((l) => l.takeId))];
  const takes = ids.map((id) => db.get("SELECT path, sha256 FROM assets WHERE id = ? AND kind = 'take_video'", id)).filter((t) => t && fs.existsSync(t.path));
  if (ids.length && takes.length === ids.length) return takes;
  return clip ? [clip] : [];
}
