// How long a video cut from his takes is, and where each of its lines stands in it: as the clip joined for it is cut, and until that clip is there
// as the join's own plan cuts it (editor-plan.js). The screens that name a length read it here, so none of them counts words for one.
import { planOf } from './editor-plan.js';
import { editorSourcePackage } from './editor-source.js';
import { currentVersion } from './store.js';
import { LINES_ENGINE } from './story-plan.js';
import { FPS } from '../edit/cut.js';
import { AppError } from '../core/errors.js';
import { parseJson } from '../core/util.js';

const r3 = (x) => Math.round(x * 1000) / 1000;
const secondsOf = (s) => (s.frames ? s.frames / FPS : s.out - s.in); // a clip of an older join names no frames

/** What the joined clip of this version was cut from ({ segments, lines }), or null: it has none, or its takes are still to be joined again. */
function joinedEdit(db, version) {
  try {
    const { presenter } = editorSourcePackage(db, version);
    const clip = presenter?.assetId ? db.get('SELECT meta_json FROM assets WHERE id = ?', presenter.assetId) : null;
    return parseJson(clip?.meta_json, {})?.joinedFrom ?? null;
  } catch (err) {
    if (err instanceof AppError) return null; // the join of its edit is not there yet
    throw err;
  }
}

/** What the join would cut, or null: the video is not cut line by line, or the join refuses it as it is. */
async function plannedEdit({ db, contentId, version, ...rest }) {
  if (version.package.takePlan?.engine !== LINES_ENGINE) return null;
  try {
    return (await planOf({ db, contentId, pkg: version.package, version, ...rest })).edit;
  } catch (err) {
    if (err instanceof AppError) return null;
    throw err;
  }
}

/** A scene starts with its first word (the first one with the video, a clip of an older join with its first part) and lasts until the next one starts. */
function clockOf({ segments, lines }) {
  const parts = segments.reduce((all, s) => [...all, { sceneId: s.sceneId, start: all.at(-1)?.end ?? 0, end: (all.at(-1)?.end ?? 0) + secondsOf(s) }], []);
  const { end } = parts.at(-1);
  const starts = new Map([...(lines ?? parts)].reverse().map((x) => [x.sceneId, x.start])); // a scene stands where it is heard first
  const scenes = [...starts].sort((a, b) => a[1] - b[1]).map(([id, start], i) => [id, i ? start : 0]);
  return { seconds: r3(end), scenes: Object.fromEntries(scenes.map(([id, start], i) => [id, { start: r3(start), seconds: r3((scenes[i + 1]?.[1] ?? end) - start) }])) };
}

/** { seconds, scenes: { [scene id]: { start, seconds } } } of a saved version, in seconds of the video, or null when nothing here can tell. */
export async function videoClock({ db, settings, contentId, version, ...stubs }) {
  const cut = joinedEdit(db, version) ?? await plannedEdit({ db, settings, contentId, version, ...stubs });
  return cut?.segments?.length ? clockOf(cut) : null;
}

const SOON_MS = 300;
const late = () => new Promise((done) => { setTimeout(done, SOON_MS, null); });

/**
 * The clock of the version he has now, as a promise, or null at once for a video with no takes. An answer asks for it before it reads anything else, so that
 * all the rest of it is of one moment: a clock whose version is no longer the newest by then is none. `soon`: null when it takes longer, for the first plan
 * of a recording measures its sound for seconds, and no page waits for that; the next look has it.
 */
export function clockNow({ db, settings, contentId, levelsOf, soon = false }) {
  const version = currentVersion(db, contentId);
  if (!version?.package.takePlan) return null;
  const clock = videoClock({ db, settings, contentId, version, ...(levelsOf ? { levelsOf } : {}) });
  return (soon ? Promise.race([clock, late()]) : clock).then((told) => (currentVersion(db, contentId)?.id === version.id ? told : null));
}
