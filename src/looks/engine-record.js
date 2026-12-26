// What made the shot a line uses, for the Make screen: shot.madeWith = { engine, id, date, newer }. Read from what the app already
// keeps; `id` null = not recorded (never guessed). Reads only: nothing is added to the script package, so an older app is not affected.
//   Paper    the pack (sha12) of the stills step that drew it; newer = another pack is active now
//   3D       the identity of the kit its engine job ran with (manifest origin.kit, reels/kit-id.js); newer = the kit has changed
//   AI clip  the model          Page  the day it was captured          a file he chose (his drawing, a Stage clip): not recorded
import { paths } from '../config.js';
import { parseJson } from '../core/util.js';
import { kitId } from '../reels/kit-id.js';
import { getActivePack } from '../riso/engine/pack.js';
import { risoRunOf } from './adapters/riso-still.js';
import { savedShotFor } from './shot-apply.js';
import { threeDJobs } from './three-d-jobs.js';
import { savedShots } from './three-d-rows.js';

const PACK = /^[0-9a-f]{12}$/;
const packId = (v) => (typeof v === 'string' && PACK.test(v) ? v : null);
const record = (engine, id, date, now = null) => Object.freeze({ engine, id: id ?? null, date: date ?? null, newer: Boolean(id && now && id !== now) });

const assetOf = (db, contentId, id) => (id ? db.get('SELECT created_at, attribution, meta_json FROM assets WHERE id = ? AND content_id = ?', id, contentId) : null);
const lastPart = (url) => (typeof url === 'string' ? url.split('/').at(-1) : null);

function chosenFile(db, contentId, pick) {
  const row = assetOf(db, contentId, lastPart(pick.url));
  return row ? record(pick.route === 'stage-range' ? 'Stage' : 'Paper', null, row.created_at) : null;
}

/** A file chosen for other words, with a shot made since: that newer one is the line's shot (the screen says the same, board.model.js). */
const madeSince = (shot) => shot.saved?.verdict === 'stale' && shot.state === 'ready' && Boolean(shot.previewUrl);

/** The saved full-size shot that goes into the video, else the preview made for the words (its engine job says which kit ran). */
function threeD(db, shot, { contentId, lines }, kitNow) {
  const line = lines.find((l) => l.lineId === shot.lineId);
  const saved = line ? savedShots(db, contentId) : [];
  const found = saved.length ? savedShotFor(saved, threeDJobs(db, contentId), contentId, line) : null;
  if (found?.shot.origin?.route === '3d-kit') return record('3D', packId(found.shot.origin.kit), assetOf(db, contentId, found.row.id)?.created_at, kitNow());
  if (shot.state !== 'ready') return null;
  const job = db.get("SELECT result_json, updated_at FROM jobs WHERE id = ? AND type = 'engine.reels'", lastPart(shot.previewUrl));
  return job ? record('3D', packId(parseJson(job.result_json, {})?.kit), job.updated_at, kitNow()) : null;
}

function paperRun(db, shot, { contentId, versionId }, packNow) {
  const step = risoRunOf(db, { contentId, versionId, lineId: shot.lineId })?.step;
  if (!step) return null;
  const ran = packId(parseJson(step.result_json, {})?.engineSha) ?? packId(step.engine_sha);
  return record('Paper', ran, step.updated_at, packNow());
}

/** The clip a clip line shows. It can be a shot saved for another look of the line: then it is named for what made that, never as an AI clip. */
function aiClip(db, contentId, shot) {
  const row = assetOf(db, contentId, lastPart(shot.previewUrl));
  if (!row) return null;
  const meta = parseJson(row.meta_json, {});
  if (meta?.shot) return meta.shot.origin?.route === '3d-kit' ? record('3D', packId(meta.shot.origin.kit), row.created_at) : null;
  const veo = meta?.veo ? /^Google Cloud (\S+)$/.exec(row.attribution ?? '')?.[1] : null;
  return record('AI clip', typeof meta?.model === 'string' ? meta.model : veo, row.created_at);
}

function page(db, contentId, pkg, lineId) {
  const broll = pkg?.scenes?.find((s) => s.id === lineId)?.broll;
  const row = broll?.kind === 'page' ? assetOf(db, contentId, broll.assetId) : null;
  return row ? record('Page', null, parseJson(row.meta_json, {})?.capturedAt) : null;
}

function madeWithOf(db, shot, ctx, { packNow, kitNow }) {
  if (shot.pick && !madeSince(shot)) return chosenFile(db, ctx.contentId, shot.pick);
  if (shot.look === '3d') return threeD(db, shot, ctx, kitNow);
  if (shot.look === 'screen') return page(db, ctx.contentId, ctx.pkg, shot.lineId);
  if (shot.look === 'clip') return aiClip(db, ctx.contentId, shot); // its address is there only when there is a clip
  return shot.look === 'riso' && shot.state === 'ready' ? paperRun(db, shot, ctx, packNow) : null;
}

/** The shots with `madeWith` added where something made them; every other shot is returned as it was. `lines` = make-state's shotLines. */
export function withEngineRecords(db, shots, { contentId, versionId, pkg, lines, packNow = () => getActivePack(paths.data)?.sha12 ?? null, kitNow = kitId }) {
  const ctx = { contentId, versionId, pkg, lines };
  return Object.freeze(shots.map((shot) => {
    const madeWith = madeWithOf(db, shot, ctx, { packNow, kitNow });
    return madeWith ? Object.freeze({ ...shot, madeWith }) : shot;
  }));
}
