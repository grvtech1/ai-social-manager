// object-shot.mjs - E1: from one spoken line to a 3D insert. objectShotSpec() picks the object by meaning (lib/object-pick.mjs) and builds the one-beat shot spec of templates/model3d.js;
// writeObjectShot() writes the shot folder (spec + scenes/shot.js, an existing scene is kept); insertRecord() is the small JSON a desk engine reads next to the rendered clip: size, fps,
// how to blend it, the crop rectangle, which object and why, and the licence line of the model. Pure apart from reading the model manifest and writing the folder it is given.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pickObject, explainPick } from './object-pick.mjs';
import { templateSource } from './templates.mjs';
import { MODELS_DIR } from './paths.mjs';

// none = see-through, for object-cutout.mjs: there the page moves nothing, so the pictures are the object alone
const BG = { white: { color: '#ffffff', blend: 'multiply' }, paper: { color: '#ece8df', blend: 'normal' }, none: { color: null, blend: 'normal' } };
const STILL = { glint: 0, bloom: 0 };                                   // the page's light stripe has a hard edge across an object
const ALONE = { ...STILL, drift: 0, parallax: 0, float: 0, grain: 0 };

/** { pick, spec } for a line, or null when no object is meant. Throws on a bad duration (1-15 s), bg or line. */
export function objectShotSpec({ line, duration = 5, bg = 'white', events = [], exclude = [] } = {}) {
  if (typeof line !== 'string' || !line.trim()) throw new Error('object shot: line must be the spoken line (a non-empty string)');
  if (!(typeof duration === 'number' && duration >= 1 && duration <= 15)) throw new Error(`object shot: duration must be 1-15 s, got ${duration}`);
  if (!Object.hasOwn(BG, bg)) throw new Error(`object shot: bg must be "white", "paper" or "none", got ${JSON.stringify(bg)}`);
  const pick = pickObject(line, { exclude });
  if (!pick) return null;
  const spec = {
    version: 1, title: `Object shot ${pick.id}`, fps: 30, duration, size: [1080, 1920], scenes: { shot: 'scenes/shot.js' },
    motion: { ...(bg === 'none' ? ALONE : STILL) },
    beats: [{ id: 'b1', a: 0, b: duration, scene: 'shot', theme: 'paper', ...(events.length ? { events } : {}), params: { object: pick.id, bg } }],
  };
  return { pick: { ...pick, why: explainPick(pick) }, spec, line };
}

/** writes <dir>/shot.spec.json and <dir>/scenes/shot.js for the line; -> { specFile, sceneWritten, pick } or null when no object is meant */
export function writeObjectShot(dir, opts) {
  const r = objectShotSpec(opts);
  if (!r) return null;
  const sceneFile = path.join(dir, 'scenes', 'shot.js'), specFile = path.join(dir, 'shot.spec.json');
  const sceneWritten = !fs.existsSync(sceneFile);
  fs.mkdirSync(path.dirname(sceneFile), { recursive: true });
  if (sceneWritten) fs.writeFileSync(sceneFile, templateSource('model3d', { beatId: 'b1' }));
  fs.writeFileSync(specFile, JSON.stringify(r.spec, null, 1));
  return { specFile, sceneWritten, pick: r.pick, line: r.line, spec: r.spec };
}

const assetHash = (a) => crypto.createHash('sha256').update(a.files.map((f) => `${f.path} ${f.sha256}`).sort().join('\n')).digest('hex');
/** the licence line of model `id`: {page, licence, authors, hash} from the manifest of the models folder */
export const modelOf = (id) => {
  const a = JSON.parse(fs.readFileSync(path.join(MODELS_DIR, 'manifest.json'), 'utf8')).assets.find((x) => x.id === id);
  if (!a) throw new Error(`insert record: no model ${id} in ${MODELS_DIR}`);
  return { page: a.page, licence: a.licence, authors: a.authors, hash: assetHash(a) };
};

/** the record a desk engine reads next to the clip. file / still are names inside the clip's folder; crop = the frame report's crop of model3d (pixels of the 1080x1920 frame) or null */
export function insertRecord({ pick, spec, line, file, still = null, crop = null }) {
  const plain = (f) => typeof f === 'string' && /^[A-Za-z0-9_.-]+$/.test(f) && !f.startsWith('.');
  if (!plain(file) || (still !== null && !plain(still))) throw new Error('insert record: file and still must be plain file names inside the clip folder');
  if (crop !== null && !(['x', 'y', 'w', 'h'].every((k) => Number.isInteger(crop[k])) && crop.x >= 0 && crop.y >= 0 && crop.w > 0 && crop.h > 0 && crop.x + crop.w <= 1080 && crop.y + crop.h <= 1920)) throw new Error('insert record: crop must be integer pixels inside the 1080x1920 frame');
  const [b] = spec.beats, bg = BG[b.params.bg];
  if (b.params.bg === 'none') throw new Error('insert record: a see-through object is not a clip; object-cutout.mjs writes its own record (bg "none")');
  return {
    v: 1, kind: 'aipop.insert', type: 'clip', file, still, w: spec.size[0], h: spec.size[1], fps: spec.fps, duration: spec.duration,
    alpha: false, background: bg.color, blend: bg.blend, crop,
    object: pick.id, matched: pick.matched, why: pick.why, line, model: modelOf(pick.id),
  };
}
