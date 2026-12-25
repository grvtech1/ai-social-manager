// What the recordings inside a video were promised when he saved them, asked of the very files its render reads. So the promise holds for every render,
// whoever queued it (a caption change, a new picture, Make again), and for a clip of another video shown in this one.
import { limitsOf, takePromises } from '../content/promise-limits.js';
import { parseJson } from '../core/util.js';
import { renderAssets } from './bundle.js';

/** { noCloud?, noDeepgram? } for this package: the promise of each file, and of the takes behind it (a joined clip carries none of its own). */
export function promisedLimits(db, settings, contentId, pkg) {
  const files = renderAssets(db, settings, contentId, pkg);
  const own = files.map((a) => limitsOf(a.kind, [parseJson(a.meta_json, {}).promise].filter((k) => typeof k === 'string')));
  const videos = new Set([contentId, ...files.map((a) => a.content_id).filter(Boolean)]);
  const takes = [...videos].map((id) => limitsOf('take_video', takePromises(db, id)));
  return Object.freeze(Object.assign({}, ...own, ...takes));
}
