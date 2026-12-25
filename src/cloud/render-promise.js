// What the recordings inside a video were promised when he saved them, asked of the very files its render reads. So the promise holds for every render,
// whoever queued it (a caption change, a new picture, Make again), and for a clip of another video shown in this one. Only what the video shows or says
// counts: a take left out of the join holds nothing back.
import { limitsOf, takePromises } from '../content/promise-limits.js';
import { parseJson } from '../core/util.js';
import { renderAssets } from './bundle.js';

/** One file's limits: its own promise, else those of the takes it was joined from. A take deleted since cannot be asked: its picture stays here. */
function limitsOfFile(db, file) {
  const meta = parseJson(file.meta_json, {});
  if (typeof meta.promise === 'string') return limitsOf(file.kind, [meta.promise]);
  if (!Array.isArray(meta.joinedFrom?.segments)) return {};
  const takeIds = [...new Set(meta.joinedFrom.segments.map((s) => s.takeId))];
  if (takeIds.some((id) => !db.get('SELECT 1 AS x FROM assets WHERE id = ?', id))) return { noCloud: true };
  return limitsOf('take_video', takePromises(db, file.content_id, takeIds));
}

/** { noCloud?, noDeepgram? } for this package: what each file its render reads was promised. */
export function promisedLimits(db, settings, contentId, pkg) {
  return Object.freeze(Object.assign({}, ...renderAssets(db, settings, contentId, pkg).map((file) => limitsOfFile(db, file))));
}
