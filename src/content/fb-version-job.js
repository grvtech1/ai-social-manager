// Job 'content.fb_version': after a render longer than a Facebook Reel (90 s), the Facebook version
// is made from it (src/media/fb-version.js) when Facebook is one of his platforms; it runs before
// the quality checks, which then say whether Facebook has a version that fits.
import { getVersion, activeApproval } from './store.js';
import { makeFbVersion } from '../media/fb-version.js';
import { REEL_MAX_SECONDS } from '../publishing/facebook.js';
import { parseJson } from '../core/util.js';

/** Whether a render needs a Facebook version made: longer than a Reel, with Facebook among the platforms. */
export const needsFbVersion = (settings, durationS) => settings.publishing.platforms.includes('facebook') && Number(durationS) > REEL_MAX_SECONDS;

export async function fbVersionJob({ db, settings, renderId, log = () => {} }) {
  const render = db.get('SELECT * FROM renders WHERE id = ?', renderId);
  if (!render || render.status !== 'succeeded') return { skipped: 'no finished render' };
  if (!needsFbVersion(settings, render.duration_s)) return { skipped: 'it fits a Facebook Reel, or Facebook is not used' };
  // Do not re-make the Facebook cut for a render that is already approved — the approval covers the
  // current version of the video and re-making any part of it would silently change approved content.
  const approval = activeApproval(db, render.content_id);
  if (approval && approval.render_id === renderId) return { skipped: 'render already approved' };
  const timings = parseJson(render.timings_json, {});
  // The Facebook cut is a published master too: the same care as the video's own (production.finalQuality).
  const preset = settings.production.finalQuality === 'fast' ? settings.hardware.x264Preset : 'medium';
  const made = await makeFbVersion({ pkg: getVersion(db, render.version_id).package, render, timings, preset });
  if (!made) return { skipped: 'it fits a Facebook Reel' };
  db.run('UPDATE renders SET timings_json = ? WHERE id = ?', JSON.stringify({ ...timings, fbVersion: made }), renderId);
  log(`Facebook version: ${made.seconds} s${made.dropped.length ? ` (left out: ${made.dropped.length} point(s))` : ''}`);
  return made;
}
