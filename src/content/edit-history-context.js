// What the diff of one history step may know besides its two projects: the points and length of the latest saved render of
// the draft's BASE version (never a render of another version) and the saved words of this video's takes. Read-only.
import { latestRender } from './store.js';
import { savedTranscript } from '../media/transcript.js';
import { parseJson } from '../core/util.js';

const MAX_SECONDS = 36000;
const MAX_SCENES = 12;
const MAX_TAKES = 30;
const seconds = (n) => Number.isFinite(n) && n >= 0 && n <= MAX_SECONDS;
const validScene = (s) => typeof s?.sceneId === 'string' && s.sceneId.length > 0 && s.sceneId.length <= 60 && seconds(s.start) && seconds(s.end) && s.end > s.start;

/** The context for diffProjects. A damaged render record gives a smaller context, never an error. */
export function historyContext(db, contentId, baseVersionId) {
  const render = latestRender(db, baseVersionId);
  const timed = parseJson(render?.timings_json, null)?.scenes;
  const scenes = (Array.isArray(timed) ? timed : []).filter(validScene).map(({ sceneId, start, end }) => ({ sceneId, start, end })).slice(0, MAX_SCENES);
  const takeWords = Object.fromEntries(db.all("SELECT * FROM assets WHERE content_id = ? AND kind = 'take_video' LIMIT ?", contentId, MAX_TAKES).flatMap((row) => {
    const words = savedTranscript(row)?.words;
    return words ? [[row.id, words.map(({ text, start, end }) => ({ text, start, end }))]] : [];
  }));
  const duration = render?.duration_s;
  return { takeWords, ...(scenes.length ? { scenes } : {}), ...(duration > 0 && seconds(duration) ? { duration } : {}) };
}
